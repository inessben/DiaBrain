import {
  SYNC_ENTITIES,
  isRetryableStatus,
  retryDelayMs,
  CONSENT_VERSIONS,
  type AuthTokens,
  type ConsentPurpose,
  type FeatureId,
  type LoginInput,
  type RegisterInput,
  type SyncEntity,
} from '@diabrain/core';
import { Api, ApiError, NetworkError, SessionExpiredError, type RequestOptions } from './api.js';
import {
  emptyTables,
  type Account,
  type AppNotification,
  type EntityTypes,
  type ProfileScope,
  type Tables,
} from './entities.js';
import {
  applyMutation,
  applyToNotifications,
  derive,
  describeMutation,
  isRepeatable,
  tempIdOf,
  toRequest,
  type Mutation,
} from './mutations.js';
import type { Platform } from './platform.js';

/** Écriture en file d'attente. `key` est l'Idempotency-Key : stable d'un essai à l'autre. */
export interface Pending {
  id: string;
  key: string;
  mutation: Mutation;
  at: string;
  label: string;
  /** Premier envoi dont l'issue est inconnue (réseau coupé avant la réponse). */
  sentAt?: number;
}

/** Écriture refusée par l'API : à l'utilisateur de la renvoyer ou de l'abandonner. */
export interface Failed extends Pending {
  code: string;
  message: string;
}

interface Snapshot {
  userId: string;
  cursor: string | null;
  scope: ProfileScope[];
  tables: Tables;
  account: Account | null;
  notifications: AppNotification[];
  unread: number;
  syncedAt: string | null;
  /** Identifiants provisoires (créés hors ligne) vers identifiants définitifs. */
  ids: Record<string, string>;
}

export type Status = 'loading' | 'signed-out' | 'expired' | 'ready';

export interface State {
  status: Status;
  account: Account | null;
  scope: ProfileScope[];
  tables: Tables;
  notifications: AppNotification[];
  unread: number;
  pending: Pending[];
  failed: Failed[];
  syncing: boolean;
  syncedAt: string | null;
  /** Dernière synchronisation impossible : `network` se résout seule. */
  problem: 'network' | 'server' | null;
  /** L'accord sur les données de santé a été retiré ou doit être renouvelé. */
  consentRequired: boolean;
}

interface ChangeOut {
  entity: SyncEntity;
  id: string;
  profileId: string;
  deleted: boolean;
  data?: unknown;
}

interface ChangesPage {
  mode: 'snapshot' | 'changes';
  cursor: string;
  hasMore: boolean;
  scope: ProfileScope[];
  changes: ChangeOut[];
}

const SNAPSHOT = 'snapshot';
const OUTBOX = 'outbox:';
const FAILED = 'failed:';
/** L'API garde une Idempotency-Key 24 h ; au-delà, un renvoi pourrait compter deux fois. */
const REPLAY_WINDOW_MS = 23 * 60 * 60 * 1000;
const IN_PROGRESS_RETRY_MS = 2_000;
const MAX_IDS = 300;

const emptySnapshot = (userId = ''): Snapshot => ({
  userId,
  cursor: null,
  scope: [],
  tables: emptyTables(),
  account: null,
  notifications: [],
  unread: 0,
  syncedAt: null,
  ids: {},
});

/**
 * Client DiaBrain : copie locale, écritures hors ligne et synchronisation.
 *
 * Ce que l'écran affiche = dernière copie reçue + écritures en attente rejouées par-dessus.
 * Une écriture quitte la file dans la même transaction que le rangement de sa réponse : elle
 * n'est jamais comptée deux fois ni perdue, même si l'application s'arrête entre-temps.
 */
export class DiaBrain {
  readonly api: Api;
  private snapshot = emptySnapshot();
  private pending: Pending[] = [];
  private failed: Failed[] = [];
  private status: Status = 'loading';
  private syncing = false;
  private problem: State['problem'] = null;
  private consentRequired = false;
  private attempts = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private again = false;
  private counter = 0;
  private writes = 0;
  private listeners = new Set<() => void>();
  private view: State;

  constructor(private readonly platform: Platform) {
    this.api = new Api(platform);
    this.view = this.compute();
  }

  // --- Lecture ---

  getState = (): State => this.view;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Identifiant définitif d'un objet créé hors ligne (ou le même s'il l'est déjà). */
  resolveId = (id: string): string => this.snapshot.ids[id] ?? id;

  canRead = (profileId: string, feature: FeatureId) =>
    this.hasAccess(profileId, feature, 'readable');

  canWrite = (profileId: string, feature: FeatureId) =>
    this.hasAccess(profileId, feature, 'writable');

  private hasAccess(profileId: string, feature: FeatureId, level: 'readable' | 'writable') {
    const scope = this.snapshot.scope.find((s) => s.profileId === profileId);
    return scope?.[level].includes(feature) ?? false;
  }

  /** Recalcule ce qui dépend de l'heure (péremptions, prochains rappels). */
  refresh = (): void => this.emit();

  // --- Démarrage et session ---

  /** Relit le stockage au démarrage et à chaque synchronisation. */
  async load(): Promise<void> {
    const read = () =>
      Promise.all([
        this.api.session(),
        this.platform.store.get(SNAPSHOT),
        this.platform.store.entries(OUTBOX),
        this.platform.store.entries(FAILED),
      ]);
    let writes: number;
    let result: Awaited<ReturnType<typeof read>>;
    do {
      // Une saisie enregistrée pendant la lecture manquerait au résultat : on relit.
      writes = this.writes;
      result = await read();
    } while (writes !== this.writes);
    const [session, raw, outbox, failed] = result;
    this.snapshot = raw ? (JSON.parse(raw) as Snapshot) : emptySnapshot();
    this.pending = outbox.map(([, v]) => JSON.parse(v) as Pending);
    this.failed = failed.map(([, v]) => JSON.parse(v) as Failed);
    this.status = session ? 'ready' : this.snapshot.userId ? 'expired' : 'signed-out';
    this.emit();
  }

  /** Un autre onglet (ou le service worker) a modifié le stockage. */
  async reload(): Promise<void> {
    // En cours de synchronisation, la mémoire est en avance sur le stockage : on refera un passage.
    if (this.running) this.again = true;
    else await this.load();
  }

  private async write(changes: Parameters<Platform['store']['write']>[0]): Promise<void> {
    this.writes++;
    await this.platform.store.write(changes);
    this.writes++;
  }

  async register(input: RegisterInput): Promise<void> {
    const body = { body: input, auth: false };
    await this.open(await this.api.request<AuthTokens>('POST', '/v1/auth/register', body));
  }

  async login(input: LoginInput): Promise<void> {
    const body = { body: input, auth: false };
    await this.open(await this.api.request<AuthTokens>('POST', '/v1/auth/login', body));
  }

  private async open(tokens: AuthTokens): Promise<void> {
    await this.platform.lock('diabrain-sync', async () => {
      await this.api.setSession(tokens);
      const account = await this.api.request<Account>('GET', '/v1/me');
      await this.load();
      if (this.snapshot.userId !== account.id) {
        // Autre compte sur cet appareil : rien du précédent ne doit rester.
        await this.erase();
        this.snapshot = emptySnapshot(account.id);
      }
      this.snapshot = { ...this.snapshot, account };
      await this.write([[SNAPSHOT, JSON.stringify(this.snapshot)]]);
      this.status = 'ready';
      this.changed();
    });
    await this.sync();
  }

  /** Efface la copie locale, y compris les modifications non envoyées. */
  async logout(): Promise<void> {
    const session = await this.api.session();
    if (session) {
      // Au mieux : hors ligne, la session côté serveur expirera d'elle-même.
      const body = { refreshToken: session.refreshToken };
      await this.api
        .request('POST', '/v1/auth/logout', { body, auth: false })
        .catch(() => undefined);
    }
    await this.close();
  }

  private async close(): Promise<void> {
    await this.platform.lock('diabrain-sync', async () => {
      await this.api.setSession(null);
      await this.erase();
      this.status = 'signed-out';
      this.changed();
    });
  }

  /** Supprime le compte, puis toute la copie locale. Mot de passe refusé : rien ne change. */
  async deleteAccount(password: string): Promise<void> {
    await this.api.request('DELETE', '/v1/me', { body: { password } });
    await this.close();
  }

  /** Accord ou retrait ; l'accord porte sur le texte livré avec cette version de l'application. */
  async setConsent(purpose: ConsentPurpose, granted: boolean): Promise<void> {
    await this.api.request('PUT', `/v1/me/consents/${purpose}`, {
      body: granted ? { granted, version: CONSENT_VERSIONS[purpose] } : { granted },
    });
    if (purpose !== 'health-data') return;
    await this.platform.lock('diabrain-sync', async () => {
      await this.load();
      const { account } = this.snapshot;
      if (!account) return;
      // Gardé sur l'appareil : la suspension tient aussi après un redémarrage hors ligne.
      this.snapshot = { ...this.snapshot, account: { ...account, healthConsent: granted } };
      await this.write([[SNAPSHOT, JSON.stringify(this.snapshot)]]);
      this.consentRequired = !granted;
      this.changed();
    });
    await this.sync();
  }

  private async erase(): Promise<void> {
    const keys = (await this.platform.store.entries('')).map(([k]) => k);
    await this.write(keys.map((k) => [k, null] as const));
    this.snapshot = emptySnapshot();
    this.pending = [];
    this.failed = [];
    this.problem = null;
    this.consentRequired = false;
    this.attempts = 0;
    clearTimeout(this.timer);
  }

  /**
   * Session révoquée (appareil perdu, mot de passe changé) : la copie locale est effacée, sauf
   * la carte d'urgence, faite pour être lue par un tiers, et les modifications non envoyées,
   * qui partiront si le même compte se reconnecte.
   */
  private async expire(): Promise<void> {
    const { userId, scope, tables, ids } = this.snapshot;
    this.snapshot = {
      ...emptySnapshot(userId),
      scope: scope
        .filter((s) => tables['emergency-card'][s.profileId])
        .map((s) => ({ ...s, readable: ['emergency-card'], writable: [] })),
      tables: { ...emptyTables(), 'emergency-card': tables['emergency-card'] },
      ids,
    };
    await this.write([[SNAPSHOT, JSON.stringify(this.snapshot)]]);
    this.status = 'expired';
  }

  // --- Écritures ---

  /** Enregistre sur l'appareil et affiche aussitôt ; l'envoi suit dès que le réseau répond. */
  async mutate(mutation: Mutation): Promise<void> {
    const at = this.now();
    const order = `${String(at).padStart(15, '0')}-${String(this.counter++).padStart(6, '0')}`;
    const op: Pending = {
      id: `${order}-${this.platform.uuid()}`,
      key: this.platform.uuid(),
      mutation,
      at: new Date(at).toISOString(),
      label: describeMutation(mutation, this.view.tables),
    };
    await this.write([[OUTBOX + op.id, JSON.stringify(op)]]);
    // Une synchronisation a pu relire le stockage entre-temps.
    if (!this.pending.some((p) => p.id === op.id)) this.pending = [...this.pending, op];
    this.changed();
    void this.sync();
  }

  newId = (): string => `local-${this.platform.uuid()}`;

  /** Remet en file une écriture refusée, avec une nouvelle clé : l'ancienne réponse est oubliée. */
  async retry(id: string): Promise<void> {
    const op = this.failed.find((f) => f.id === id);
    if (!op) return;
    const { code: _code, message: _message, sentAt: _sentAt, ...rest } = op;
    const next: Pending = { ...rest, key: this.platform.uuid() };
    await this.write([
      [FAILED + id, null],
      [OUTBOX + id, JSON.stringify(next)],
    ]);
    this.failed = this.failed.filter((f) => f.id !== id);
    this.pending = [...this.pending, next].sort((a, b) => (a.id < b.id ? -1 : 1));
    this.changed();
    await this.sync();
  }

  async dismiss(id: string): Promise<void> {
    await this.write([[FAILED + id, null]]);
    this.failed = this.failed.filter((f) => f.id !== id);
    this.changed();
  }

  /** Action qui exige le réseau (fichiers, réglages du compte) ; met ensuite la copie à jour. */
  async online<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
    try {
      const result = await this.api.request<T>(method, path, options);
      if (method !== 'GET') void this.sync();
      return result;
    } catch (err) {
      if (err instanceof SessionExpiredError) await this.sync();
      throw err;
    }
  }

  // --- Synchronisation ---

  /** Envoie la file, puis reçoit les changements. Appelée pendant un passage, en demande un autre. */
  sync = (): Promise<void> => {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.loop().finally(() => {
      this.running = null;
    });
    return this.running;
  };

  private async loop(): Promise<void> {
    do {
      this.again = false;
      clearTimeout(this.timer);
      if (this.platform.online?.() === false) {
        this.problem = 'network';
        this.emit();
        return;
      }
      this.syncing = true;
      this.emit();
      try {
        await this.platform.lock('diabrain-sync', async () => {
          await this.load();
          // « expired » sans session : l'effacement a pu être interrompu, il est refait.
          if (this.status === 'expired') await this.expire();
          if (this.status !== 'ready') return;
          try {
            await this.push();
            await this.pull();
          } catch (err) {
            if (!(err instanceof SessionExpiredError)) throw err;
            await this.expire();
          }
        });
        this.problem = null;
        this.consentRequired = false;
        this.attempts = 0;
      } catch (err) {
        this.onSyncError(err);
      } finally {
        this.syncing = false;
        this.changed();
      }
    } while (this.again && !this.problem && this.status === 'ready');
  }

  private onSyncError(err: unknown): void {
    if (err instanceof ApiError && err.code === 'CONSENT_REQUIRED') {
      this.consentRequired = true;
      return;
    }
    if (err instanceof ApiError && err.code === 'REQUEST_IN_PROGRESS') {
      // Un autre onglet ou le service worker l'a déjà envoyée : pas une panne, sa réponse arrive.
      this.problem = null;
      this.retryIn(IN_PROGRESS_RETRY_MS);
      return;
    }
    this.problem = err instanceof NetworkError ? 'network' : 'server';
    this.retryIn(retryDelayMs(++this.attempts, { baseMs: 4_000, maxMs: 5 * 60_000 }));
  }

  private retryIn(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.sync(), delay);
    // Node : ce minuteur ne doit pas retenir un processus de test.
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** Envoi dans l'ordre de saisie : une écriture peut dépendre de la précédente. */
  private async push(): Promise<void> {
    for (const op of [...this.pending]) {
      if (this.unresolved(op.mutation)) {
        await this.fail(op, 'DEPENDENCY', "L'élément concerné n'a pas pu être créé.");
        continue;
      }
      const expired = op.sentAt !== undefined && this.now() - op.sentAt > REPLAY_WINDOW_MS;
      if (expired && !isRepeatable(op.mutation)) {
        await this.fail(
          op,
          'UNCERTAIN',
          "L'envoi a été interrompu il y a presque un jour ou plus. Vérifiez s'il a été pris en compte avant de le renvoyer.",
        );
        continue;
      }
      const request = this.resolve(toRequest(op.mutation));
      if (op.sentAt === undefined) {
        op.sentAt = this.now();
        await this.write([[OUTBOX + op.id, JSON.stringify(op)]]);
      }
      try {
        const data = await this.api.request<unknown>(request.method, request.path, {
          body: request.body,
          idempotencyKey: op.key,
        });
        await this.settle(op, request.entity, data);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status === 401) throw err;
        if (isRetryableStatus(err.status) || err.code === 'REQUEST_IN_PROGRESS') throw err;
        if (err.code === 'CONSENT_REQUIRED') {
          // Refus certain, conservé 24 h par l'API sous cette clé : il en faut une nouvelle.
          const { sentAt: _sentAt, ...rest } = op;
          const next = { ...rest, key: this.platform.uuid() };
          await this.write([[OUTBOX + op.id, JSON.stringify(next)]]);
          throw err;
        }
        if (err.status === 404 && request.method === 'DELETE') {
          // Déjà supprimé ailleurs : le résultat voulu est atteint.
          await this.settle(op, request.entity, undefined);
          continue;
        }
        await this.fail(op, err.code, err.message);
      }
    }
  }

  /** Range la réponse et retire l'écriture de la file, en une seule transaction. */
  private async settle(
    op: Pending,
    entity: keyof Tables | undefined,
    data: unknown,
  ): Promise<void> {
    const m = op.mutation;
    const tables = { ...this.snapshot.tables };
    let ids = this.snapshot.ids;
    if (entity) {
      const saved = data as { id: string } | undefined;
      const temp = tempIdOf(m);
      const id =
        entity === 'emergency-card'
          ? (m as { profileId: string }).profileId
          : (saved?.id ?? this.resolveId((m as { id: string }).id));
      const table = { ...tables[entity] } as Record<string, unknown>;
      if (saved) table[id] = saved;
      else delete table[id];
      (tables as Record<string, unknown>)[entity] = table;

      const added: Record<string, string> = {};
      if (temp) added[temp] = id;
      if ((m.type === 'bag.create' || m.type === 'bag.update') && m.input.items && saved) {
        // Les articles provisoires (« sac:0 ») retrouvent leur identifiant par leur libellé.
        const free = [...(data as EntityTypes['bag']).items];
        m.input.items.forEach((item, i) => {
          const at = free.findIndex((s) => s.label === item.label);
          if (at >= 0) added[`${temp ?? id}:${i}`] = free.splice(at, 1)[0]!.id;
        });
      }
      if (Object.keys(added).length > 0) {
        ids = Object.fromEntries(Object.entries({ ...ids, ...added }).slice(-MAX_IDS));
      }
    }
    const before = this.snapshot.notifications;
    const notifications = applyToNotifications(before, m, op.at);
    const read = notifications.filter((n, i) => n.readAt && !before[i]?.readAt).length;
    this.snapshot = {
      ...this.snapshot,
      tables,
      ids,
      notifications,
      unread: Math.max(0, this.snapshot.unread - read),
    };
    this.pending = this.pending.filter((p) => p.id !== op.id);
    await this.write([
      [SNAPSHOT, JSON.stringify(this.snapshot)],
      [OUTBOX + op.id, null],
    ]);
    this.emit();
  }

  private async fail(op: Pending, code: string, message: string): Promise<void> {
    const failed: Failed = { ...op, code, message };
    this.pending = this.pending.filter((p) => p.id !== op.id);
    this.failed = [...this.failed, failed];
    await this.write([
      [OUTBOX + op.id, null],
      [FAILED + op.id, JSON.stringify(failed)],
    ]);
    this.emit();
  }

  /** Identifiant provisoire sans équivalent : la création dont il dépend a échoué. */
  private unresolved(m: Mutation): boolean {
    const { tempId: _tempId, ...rest } = m as Mutation & { tempId?: string };
    const found = JSON.stringify(rest).match(/local-[0-9a-f-]+(:\d+)?/g) ?? [];
    return found.some((id) => !this.snapshot.ids[id]);
  }

  private resolve<T>(request: T): T {
    const { ids } = this.snapshot;
    return JSON.parse(JSON.stringify(request), (_key, v: unknown) => {
      if (typeof v !== 'string') return v;
      if (ids[v]) return ids[v];
      if (!v.startsWith('/v1/')) return v;
      return v
        .split('/')
        .map((part) => ids[part] ?? part)
        .join('/');
    }) as T;
  }

  private async pull(): Promise<void> {
    let { cursor, tables, scope } = this.snapshot;
    const account = await this.api.request<Account>('GET', '/v1/me');
    let page: ChangesPage;
    do {
      try {
        page = await this.page(cursor);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 410) || !cursor) throw err;
        page = await this.page(null);
      }
      if (page.mode === 'snapshot') tables = emptyTables();
      else tables = await this.enter(page.scope, scope, tables);
      tables = applyChanges(tables, page.changes);
      cursor = page.cursor;
      scope = page.scope;
    } while (page.hasMore);
    const inbox = await this.api.request<{ notifications: AppNotification[]; unread: number }>(
      'GET',
      '/v1/notifications?limit=50',
    );
    this.snapshot = {
      ...this.snapshot,
      userId: account.id,
      account,
      cursor,
      scope,
      tables: restrict(tables, scope),
      notifications: inbox.notifications,
      unread: inbox.unread,
      syncedAt: new Date(this.now()).toISOString(),
    };
    await this.write([[SNAPSHOT, JSON.stringify(this.snapshot)]]);
  }

  private page(cursor: string | null): Promise<ChangesPage> {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.api.request<ChangesPage>('GET', `/v1/sync/changes${query}`);
  }

  /** Un profil ou un module devient lisible : ses données antérieures ne sont pas dans le flux. */
  private async enter(next: ProfileScope[], previous: ProfileScope[], tables: Tables) {
    const synced = new Set<FeatureId>(Object.values(SYNC_ENTITIES));
    for (const s of next) {
      const before = previous.find((p) => p.profileId === s.profileId);
      if (!s.readable.some((f) => synced.has(f) && !before?.readable.includes(f))) continue;
      const full = await this.api.request<{ changes: ChangeOut[] }>(
        'GET',
        `/v1/sync/profiles/${s.profileId}/snapshot`,
      );
      tables = applyChanges(tables, full.changes);
    }
    return tables;
  }

  // --- État affiché ---

  private now() {
    return this.platform.now?.() ?? Date.now();
  }

  private compute(): State {
    const tables = { ...this.snapshot.tables };
    const stored = this.snapshot.notifications;
    let notifications = stored;
    // Session expirée : les écritures en attente sont gardées, mais plus affichées.
    if (this.status === 'ready') {
      for (const op of this.pending) {
        const m = this.resolve(op.mutation);
        applyMutation(tables, m, op.at);
        notifications = applyToNotifications(notifications, m, op.at);
      }
    }
    const newlyRead = notifications.filter((n, i) => n.readAt && !stored[i]?.readAt).length;
    return {
      status: this.status,
      account: this.snapshot.account,
      scope: this.snapshot.scope,
      tables: derive(tables, new Date(this.now()), this.snapshot.scope),
      notifications,
      unread: Math.max(0, this.snapshot.unread - newlyRead),
      pending: this.pending,
      failed: this.failed,
      syncing: this.syncing,
      syncedAt: this.snapshot.syncedAt,
      problem: this.problem,
      consentRequired: this.consentRequired || this.snapshot.account?.healthConsent === false,
    };
  }

  private emit(): void {
    this.view = this.compute();
    for (const listener of this.listeners) listener();
  }

  /** Le stockage a changé : cet écran et les autres onglets se mettent à jour. */
  private changed(): void {
    this.emit();
    this.platform.announce?.();
  }
}

function applyChanges(tables: Tables, changes: ChangeOut[]): Tables {
  const next = { ...tables } as unknown as Record<string, Record<string, unknown>>;
  const copied = new Set<string>();
  for (const c of changes) {
    if (!(c.entity in next)) continue;
    if (!copied.has(c.entity)) {
      next[c.entity] = { ...next[c.entity] };
      copied.add(c.entity);
    }
    if (c.deleted) delete next[c.entity]![c.id];
    else next[c.entity]![c.id] = c.data;
  }
  return next as unknown as Tables;
}

/** Retire ce qui n'est plus partagé : profil quitté, ou module retiré du partage. */
function restrict(tables: Tables, scope: ProfileScope[]): Tables {
  const readable = new Map(scope.map((s) => [s.profileId, new Set(s.readable)]));
  return Object.fromEntries(
    Object.entries(tables).map(([entity, table]) => [
      entity,
      Object.fromEntries(
        Object.entries(table as Record<string, { profileId?: string }>).filter(([id, value]) =>
          readable.get(value.profileId ?? id)?.has(SYNC_ENTITIES[entity as SyncEntity]),
        ),
      ),
    ]),
  ) as unknown as Tables;
}
