import { SYNC_ENTITIES, type FeatureId, type SyncEntity } from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/errors.js';
import type { AccessService, ProfileScope } from '../../services/access.js';
import { presentBag, withItems } from '../bags/service.js';
import { presentDevice } from '../devices/service.js';
import { presentProfile } from '../profiles/service.js';
import { presentReminder } from '../reminders/service.js';
import { presentSupply } from '../supplies/service.js';
import { presentTrip } from '../trips/service.js';
import { presentDocument } from '../vault/service.js';

export interface SyncChangeOut {
  entity: SyncEntity;
  id: string;
  profileId: string;
  deleted: boolean;
  /** État courant (absent pour une suppression). */
  data?: unknown;
}

interface Cursor {
  txid: string;
  seq: string;
  issuedAt: number;
}

const DAY_MS = 24 * 3600_000;
const MAX_BIGINT = 2n ** 63n - 1n;

/** Curseur opaque : « txid.seq.émission(s) ». */
const encodeCursor = (c: Cursor) => `${c.txid}.${c.seq}.${Math.floor(c.issuedAt / 1000)}`;
function decodeCursor(raw: string): Cursor | null {
  const m = raw.match(/^(\d{1,20})\.(\d{1,20})\.(\d{1,12})$/);
  // Au-delà d'un entier 64 bits, PostgreSQL refuserait la requête : curseur invalide.
  if (!m || BigInt(m[1]!) > MAX_BIGINT || BigInt(m[2]!) > MAX_BIGINT) return null;
  return { txid: m[1]!, seq: m[2]!, issuedAt: Number(m[3]) * 1000 };
}

const syncReset = (message: string) => new AppError(410, 'SYNC_RESET', message);

/**
 * Synchronisation des appareils (hors ligne → en ligne).
 *
 * Les modifications sont captées par des déclencheurs PostgreSQL (`SyncChange`), y compris
 * les suppressions en cascade et les écritures automatiques (rappels, stocks).
 *
 * Ordre sans trou : chaque ligne porte l'identifiant de sa transaction (`txid`). On ne sert
 * que les lignes des transactions terminées (`txid < xmin` de l'instantané courant), triées
 * par (txid, seq) : une transaction longue ne peut pas valider « derrière » le curseur d'un
 * appareil, contrairement à un simple compteur ou à `updatedAt`.
 *
 * Contrat client :
 *  1. sans curseur → instantané complet + curseur ;
 *  2. avec curseur → modifications (état courant ou suppression) + nouveau curseur, jusqu'à
 *     `hasMore = false` ;
 *  3. `scope` liste les profils lisibles et leurs fonctionnalités : le client supprime ce qui
 *     en sort, et demande l'instantané d'un profil ou d'une fonctionnalité qui y entre ;
 *  4. 410 SYNC_RESET (curseur trop ancien ou invalide) → repartir de l'étape 1.
 * Rejouer une modification est sans effet : le client applique toujours l'état courant.
 */
export class SyncService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly retentionDays: number,
  ) {}

  async changes(userId: string, query: { cursor?: string; limit: number }) {
    const scopes = new Map((await this.access.scopes(userId)).map((s) => [s.profileId, s]));
    if (!query.cursor) return this.snapshot(userId, scopes);

    const cursor = decodeCursor(query.cursor);
    // Marge d'un jour : la purge peut retirer des lignes écrites un peu avant l'émission.
    const oldest = Date.now() - (this.retentionDays - 1) * DAY_MS;
    if (!cursor) throw syncReset('Curseur de synchronisation invalide.');
    if (cursor.issuedAt < oldest) {
      throw syncReset('Dernière synchronisation trop ancienne : instantané nécessaire.');
    }
    const profileIds = [...scopes.keys()];
    const xmin = await this.horizon();
    const rows =
      profileIds.length === 0
        ? []
        : await this.db.$queryRaw<
            {
              seq: bigint;
              txid: string;
              profileId: string;
              entity: string;
              entityId: string;
              deleted: boolean;
            }[]
          >`
            SELECT seq, txid::text AS txid, "profileId", entity, "entityId", deleted
            FROM "SyncChange"
            WHERE "profileId" = ANY(${profileIds})
              AND (txid, seq) > (${cursor.txid}::xid8, ${cursor.seq}::bigint)
              AND txid < ${xmin}::xid8
            ORDER BY txid, seq
            LIMIT ${query.limit}`;
    const hasMore = rows.length === query.limit;
    const last = rows.at(-1);
    // Sans autre ligne pour ces profils avant xmin, le curseur avance jusqu'à xmin : les
    // transactions antérieures sont toutes terminées, rien ne peut plus s'y ajouter.
    // (xmin ne recule jamais : le curseur non plus.)
    const next: Cursor = hasMore
      ? { txid: last!.txid, seq: String(last!.seq), issuedAt: Date.now() }
      : { txid: xmin, seq: '0', issuedAt: Date.now() };

    // Une entité modifiée plusieurs fois n'est envoyée qu'une fois, dans son état courant.
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      const key = `${row.entity}:${row.entityId}`;
      latest.delete(key);
      latest.set(key, row);
    }
    const wanted = [...latest.values()].filter((r) => {
      const feature = SYNC_ENTITIES[r.entity as SyncEntity] as FeatureId | undefined;
      return feature && scopes.get(r.profileId)?.readable.includes(feature);
    });
    const changes = await this.load(
      wanted.map((r) => ({
        entity: r.entity as SyncEntity,
        id: r.entityId,
        profileId: r.profileId,
        deleted: r.deleted,
      })),
      scopes,
    );
    await this.recordReads(userId, scopes, changes);
    return {
      mode: 'changes' as const,
      cursor: encodeCursor(next),
      hasMore,
      scope: presentScopes(scopes),
      changes,
    };
  }

  /** Plus petite transaction encore en cours : tout ce qui précède est définitif. */
  private async horizon(): Promise<string> {
    const rows = await this.db.$queryRaw<{ xmin: string }[]>`
      SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS xmin`;
    return rows[0]!.xmin;
  }

  /** Purge de l'historique au-delà de la rétention (worker). */
  async purge(now = new Date()): Promise<number> {
    const { count } = await this.db.syncChange.deleteMany({
      where: { changedAt: { lt: new Date(now.getTime() - this.retentionDays * DAY_MS) } },
    });
    return count;
  }

  /** Instantané d'un profil (profil ou fonctionnalité qui entre dans le périmètre). */
  async profileSnapshot(userId: string, profileId: string) {
    const scope = await this.access.scope(userId, profileId);
    return {
      scope: presentScopes(new Map([[profileId, scope]]))[0],
      changes: await this.all(scope),
    };
  }

  /**
   * Trace ce qui a réellement été transmis : un appareil interroge l'API sans arrêt, et un
   * passage sans nouveauté ne doit pas noyer l'activité des proches.
   */
  private async recordReads(
    userId: string,
    scopes: Map<string, ProfileScope>,
    changes: readonly SyncChangeOut[],
  ) {
    const read = [...new Set(changes.map((c) => c.profileId))];
    await this.access.recordRead(
      userId,
      read.filter((id) => scopes.get(id)?.isOwner === false),
    );
  }

  private async snapshot(userId: string, scopes: Map<string, ProfileScope>) {
    // Curseur pris avant la lecture : toute transaction terminée avant est dans l'instantané,
    // toute autre sera servie ensuite (au pire deux fois, sans effet).
    const xmin = await this.horizon();
    const changes: SyncChangeOut[] = [];
    for (const scope of scopes.values()) changes.push(...(await this.all(scope)));
    await this.recordReads(userId, scopes, changes);
    return {
      mode: 'snapshot' as const,
      cursor: encodeCursor({ txid: xmin, seq: '0', issuedAt: Date.now() }),
      hasMore: false,
      scope: presentScopes(scopes),
      changes,
    };
  }

  private async all(scope: ProfileScope): Promise<SyncChangeOut[]> {
    const profileId = scope.profileId;
    const can = (entity: SyncEntity) => scope.readable.includes(SYNC_ENTITIES[entity]);
    const ids = async (entity: SyncEntity, rows: Promise<{ id: string }[]>) =>
      can(entity) ? (await rows).map((r) => ({ entity, id: r.id, profileId, deleted: false })) : [];
    const refs = (
      await Promise.all([
        ids('profile', Promise.resolve([{ id: profileId }])),
        ids('supply', this.db.supplyItem.findMany({ where: { profileId }, select: { id: true } })),
        ids('bag', this.db.bag.findMany({ where: { profileId }, select: { id: true } })),
        ids('reminder', this.db.reminder.findMany({ where: { profileId }, select: { id: true } })),
        ids('trip', this.db.trip.findMany({ where: { profileId }, select: { id: true } })),
        ids(
          'document',
          this.db.vaultDocument.findMany({
            where: { profileId, uploadedAt: { not: null } },
            select: { id: true },
          }),
        ),
        ids(
          'device',
          this.db.profileDevice.findMany({ where: { profileId }, select: { id: true } }),
        ),
        ids(
          'emergency-card',
          this.db.emergencyCard
            .findMany({ where: { profileId }, select: { profileId: true } })
            .then((cards) => cards.map((c) => ({ id: c.profileId }))),
        ),
      ])
    ).flat();
    return this.load(refs, new Map([[profileId, scope]]));
  }

  /** Charge l'état courant ; une entité disparue entre-temps devient une suppression. */
  private async load(
    refs: Omit<SyncChangeOut, 'data'>[],
    scopes: Map<string, ProfileScope>,
  ): Promise<SyncChangeOut[]> {
    const byEntity = new Map<SyncEntity, string[]>();
    for (const r of refs) {
      if (!r.deleted) byEntity.set(r.entity, [...(byEntity.get(r.entity) ?? []), r.id]);
    }
    const data = new Map<string, unknown>();
    const put = (entity: SyncEntity, id: string, value: unknown) =>
      data.set(`${entity}:${id}`, value);
    const now = new Date();
    const idsOf = (e: SyncEntity) => byEntity.get(e) ?? [];

    await Promise.all([
      idsOf('profile').length &&
        this.db.profile
          .findMany({ where: { id: { in: idsOf('profile') } } })
          .then((rows) => rows.forEach((r) => put('profile', r.id, presentProfile(r)))),
      idsOf('supply').length &&
        this.db.supplyItem
          .findMany({ where: { id: { in: idsOf('supply') } } })
          .then((rows) => rows.forEach((r) => put('supply', r.id, presentSupply(r, now)))),
      idsOf('bag').length &&
        this.db.bag
          .findMany({ where: { id: { in: idsOf('bag') } }, include: withItems })
          .then((rows) => rows.forEach((r) => put('bag', r.id, presentBag(r)))),
      idsOf('reminder').length &&
        this.db.reminder
          .findMany({ where: { id: { in: idsOf('reminder') } } })
          .then((rows) =>
            rows.forEach((r) =>
              put('reminder', r.id, presentReminder(r, scopes.get(r.profileId)!.timeZone, now)),
            ),
          ),
      idsOf('trip').length &&
        this.db.trip
          .findMany({ where: { id: { in: idsOf('trip') } } })
          .then((rows) => rows.forEach((r) => put('trip', r.id, presentTrip(r)))),
      idsOf('document').length &&
        this.db.vaultDocument
          .findMany({ where: { id: { in: idsOf('document') }, uploadedAt: { not: null } } })
          .then((rows) => rows.forEach((r) => put('document', r.id, presentDocument(r)))),
      idsOf('device').length &&
        this.db.profileDevice
          .findMany({ where: { id: { in: idsOf('device') } } })
          .then((rows) => rows.forEach((r) => put('device', r.id, presentDevice(r)))),
      idsOf('emergency-card').length &&
        this.db.emergencyCard
          .findMany({
            where: { profileId: { in: idsOf('emergency-card') } },
            include: { contacts: { select: { name: true, relationship: true, phone: true } } },
          })
          .then((rows) => rows.forEach((r) => put('emergency-card', r.profileId, r))),
    ]);

    return refs.flatMap((r): SyncChangeOut[] => {
      if (r.deleted) return [{ ...r, deleted: true }];
      const value = data.get(`${r.entity}:${r.id}`);
      // Disparue depuis (ou envoi DiaVault non finalisé) : suppression, sans effet si absente.
      return value === undefined ? [{ ...r, deleted: true }] : [{ ...r, data: value }];
    });
  }
}

function presentScopes(scopes: Map<string, ProfileScope>) {
  return [...scopes.values()].map((s) => ({
    profileId: s.profileId,
    firstName: s.firstName,
    role: s.role,
    readable: s.readable,
    writable: s.writable,
    timeZone: s.timeZone,
  }));
}
