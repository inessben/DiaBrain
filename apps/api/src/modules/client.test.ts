import { randomUUID } from 'node:crypto';
import { DiaBrain, createMemoryLock, type KeyValueStore, type Supply } from '@diabrain/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, hasTestDb, signUp } from '../test/helpers.js';

/** Stockage d'un appareil : survit à un redémarrage de l'application (nouveau `DiaBrain`). */
function memoryDevice() {
  const data = new Map<string, string>();
  let secret: string | null = null;
  const store: KeyValueStore = {
    get: async (k) => data.get(k) ?? null,
    entries: async (prefix) =>
      [...data].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)),
    write: async (changes) => {
      for (const [k, v] of changes) v === null ? data.delete(k) : data.set(k, v);
    },
  };
  return {
    data,
    store,
    secrets: { get: async () => secret, set: async (v: string | null) => void (secret = v) },
    lock: createMemoryLock(),
    uuid: randomUUID,
  };
}

/** Le vrai client partagé, branché sur la vraie API (base PostgreSQL de test). */
describe.skipIf(!hasTestDb)('client partagé : hors ligne et synchronisation', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t?.close());

  function device(storage = memoryDevice()) {
    const net = { online: true, loseResponses: 0, calls: [] as string[], offset: 0 };
    const client = new DiaBrain({
      ...storage,
      apiUrl: '',
      now: () => Date.now() + net.offset,
      fetch: (async (url: string, init: RequestInit) => {
        if (!net.online) throw new TypeError('Failed to fetch');
        net.calls.push(`${init.method} ${url}`);
        const res = await t.app.inject({
          method: init.method as 'GET',
          url,
          headers: init.headers as Record<string, string>,
          ...(init.body && { payload: init.body as string }),
        });
        if (init.method !== 'GET' && net.loseResponses > 0) {
          net.loseResponses--;
          throw new TypeError('Connexion perdue après traitement');
        }
        return new Response(res.statusCode === 204 ? null : res.body, { status: res.statusCode });
      }) as unknown as typeof fetch,
    });
    return { client, net, storage };
  }

  async function account(opts: { plan?: 'FREE' | 'PLUS' } = {}) {
    const u = await signUp(t.app, { db: t.db, plan: opts.plan ?? 'PLUS' });
    const profile = (await u.call('POST', '/v1/profiles', { firstName: 'Léa' })).json();
    const connect = async (storage?: ReturnType<typeof memoryDevice>) => {
      const d = device(storage);
      await d.client.login({ email: u.email, password: u.password });
      return d;
    };
    return { ...u, profileId: profile.id as string, connect };
  }

  const supplies = (c: DiaBrain) => Object.values(c.getState().tables.supply) as Supply[];
  const input = {
    name: 'Capteurs',
    category: 'sensor',
    quantity: 5,
    lowStockThreshold: 2,
  } as const;

  it('une saisie hors ligne s’affiche, survit au redémarrage, puis arrive sur l’autre appareil', async () => {
    const u = await account();
    const phone = await u.connect();
    const web = await u.connect();
    const { profileId } = u;

    phone.net.online = false;
    const tempId = phone.client.newId();
    await phone.client.mutate({ type: 'supply.create', profileId, tempId, input });
    await phone.client.mutate({
      type: 'supply.move',
      profileId,
      id: tempId,
      input: { delta: -4, reason: 'use' },
    });
    await phone.client.mutate({
      type: 'bag.create',
      profileId,
      tempId: 'local-00000000-0000-4000-8000-000000000001',
      input: {
        name: 'École',
        activity: 'school',
        items: [
          { label: 'Capteur', requiredQuantity: 1, packedQuantity: 0, supplyItemId: tempId },
          { label: 'Biscuits', requiredQuantity: 2, packedQuantity: 0 },
        ],
      },
    });
    // Cocher un article d'un sac qui n'existe pas encore côté serveur.
    await phone.client.mutate({
      type: 'bag.pack',
      profileId,
      id: 'local-00000000-0000-4000-8000-000000000001',
      itemId: 'local-00000000-0000-4000-8000-000000000001:1',
      packedQuantity: 2,
    });
    await phone.client.sync();
    expect(phone.client.getState()).toMatchObject({ problem: 'network' });
    expect(supplies(phone.client)).toMatchObject([{ quantity: 1, level: 'low' }]);

    // Application fermée puis rouverte, toujours sans réseau.
    const restarted = device(phone.storage);
    restarted.net.online = false;
    await restarted.client.load();
    expect(restarted.client.getState().pending).toHaveLength(4);
    expect(supplies(restarted.client)).toMatchObject([{ name: 'Capteurs', quantity: 1 }]);

    restarted.net.online = true;
    await restarted.client.sync();
    const after = restarted.client.getState();
    expect(after).toMatchObject({ pending: [], failed: [], problem: null });
    expect(supplies(restarted.client)).toHaveLength(1);

    await web.client.sync();
    const [synced] = supplies(web.client);
    expect(synced).toMatchObject({ name: 'Capteurs', quantity: 1, level: 'low' });
    expect(restarted.client.resolveId(tempId)).toBe(synced!.id);
    const [bag] = Object.values(web.client.getState().tables.bag);
    expect(bag!.items.find((i) => i.label === 'Capteur')!.supplyItemId).toBe(synced!.id);
    expect(bag!.items.find((i) => i.label === 'Biscuits')!.packedQuantity).toBe(2);
  });

  it('réponse perdue : le mouvement renvoyé ne compte qu’une fois', async () => {
    const u = await account();
    const d = await u.connect();
    const { profileId } = u;
    await d.client.mutate({ type: 'supply.create', profileId, tempId: d.client.newId(), input });
    await d.client.sync();
    const { id } = supplies(d.client)[0]!;

    d.net.loseResponses = 1;
    await d.client.mutate({
      type: 'supply.move',
      profileId,
      id,
      input: { delta: -2, reason: 'use' },
    });
    await d.client.sync();
    // Que le premier passage ait échoué ou déjà relancé, l'écran montre 3 à tout moment.
    expect(supplies(d.client)[0]!.quantity).toBe(3);
    await d.client.sync();
    expect(d.client.getState().pending).toHaveLength(0);
    expect(supplies(d.client)[0]!.quantity).toBe(3);
    const server = (await u.call('GET', `/v1/profiles/${profileId}/supplies`)).json().supplies;
    expect(server[0].quantity).toBe(3);
  });

  it('deux appareils hors ligne : les mouvements s’additionnent, rien n’est écrasé', async () => {
    const u = await account();
    const [a, b] = [await u.connect(), await u.connect()];
    const { profileId } = u;
    await a.client.mutate({ type: 'supply.create', profileId, tempId: a.client.newId(), input });
    await a.client.sync();
    await b.client.sync();
    const { id } = supplies(b.client)[0]!;
    a.net.online = b.net.online = false;
    await a.client.mutate({
      type: 'supply.move',
      profileId,
      id,
      input: { delta: -1, reason: 'use' },
    });
    await b.client.mutate({
      type: 'supply.move',
      profileId,
      id,
      input: { delta: 10, reason: 'restock' },
    });
    a.net.online = b.net.online = true;
    await a.client.sync();
    await b.client.sync();
    await a.client.sync();
    expect(supplies(a.client)[0]!.quantity).toBe(14);
    expect(supplies(b.client)[0]!.quantity).toBe(14);
  });

  it('refus de l’API : la modification est signalée, l’écran revient à l’état réel', async () => {
    const u = await account();
    const [a, b] = [await u.connect(), await u.connect()];
    const { profileId } = u;
    await a.client.mutate({ type: 'supply.create', profileId, tempId: a.client.newId(), input });
    await a.client.sync();
    await b.client.sync();
    const { id } = supplies(a.client)[0]!;
    b.net.online = false;
    await b.client.mutate({
      type: 'supply.move',
      profileId,
      id,
      input: { delta: -4, reason: 'use' },
    });
    await a.client.mutate({
      type: 'supply.move',
      profileId,
      id,
      input: { delta: -3, reason: 'use' },
    });
    await a.client.sync();
    b.net.online = true;
    await b.client.sync();
    const state = b.client.getState();
    expect(state.pending).toHaveLength(0);
    expect(state.failed).toMatchObject([{ code: 'INSUFFICIENT_STOCK' }]);
    expect(supplies(b.client)[0]!.quantity).toBe(2);

    // Réapprovisionné entre-temps : renvoyer fonctionne, malgré l'ancienne clé déjà refusée.
    await a.client.mutate({
      type: 'supply.move',
      profileId,
      id,
      input: { delta: 9, reason: 'restock' },
    });
    await a.client.sync();
    await b.client.retry(state.failed[0]!.id);
    expect(b.client.getState().failed).toHaveLength(0);
    expect(supplies(b.client)[0]!.quantity).toBe(7);
  });

  it('envoi interrompu depuis plus de 23 h : jamais renvoyé sans l’avis de l’utilisateur', async () => {
    const u = await account();
    const d = await u.connect();
    const { profileId } = u;
    d.net.loseResponses = 1;
    await d.client.mutate({ type: 'supply.create', profileId, tempId: d.client.newId(), input });
    await d.client.sync();
    expect(d.client.getState()).toMatchObject({ problem: 'network', pending: [{}] });
    d.net.offset = 24 * 3600_000;
    await d.client.sync();
    expect(d.client.getState().failed).toMatchObject([{ code: 'UNCERTAIN' }]);
    const server = (await u.call('GET', `/v1/profiles/${profileId}/supplies`)).json().supplies;
    expect(server).toHaveLength(1);
  });

  it('efface une date ou une récurrence facultative', async () => {
    const u = await account();
    const d = await u.connect();
    const { profileId } = u;
    await d.client.mutate({
      type: 'reminder.create',
      profileId,
      tempId: d.client.newId(),
      input: {
        title: 'Capteur',
        kind: 'routine',
        rrule: 'FREQ=DAILY',
        firstAt: '2027-01-05T08:00:00.000Z',
        active: true,
      },
    });
    await d.client.sync();
    const id = Object.keys(d.client.getState().tables.reminder)[0]!;
    await d.client.mutate({ type: 'reminder.update', profileId, id, input: { rrule: null } });
    await d.client.sync();
    expect(d.client.getState()).toMatchObject({ failed: [], pending: [] });
    expect(d.client.getState().tables.reminder[id]!.rrule).toBeNull();
  });

  it('rafraîchissements simultanés : le jeton à usage unique n’est présenté qu’une fois', async () => {
    const u = await account();
    const d = await u.connect();
    d.net.offset = 20 * 60_000;
    d.net.calls.length = 0;
    await Promise.all([1, 2, 3].map(() => d.client.online('GET', '/v1/me')));
    expect(d.net.calls.filter((c) => c === 'POST /v1/auth/refresh')).toHaveLength(1);
    expect(d.client.getState().status).toBe('ready');
  });

  it('session révoquée à distance : copie effacée, carte d’urgence et saisies non envoyées gardées', async () => {
    const u = await account();
    const { profileId } = u;
    const d = await u.connect();
    await d.client.mutate({
      type: 'card.put',
      profileId,
      input: {
        displayName: 'Léa',
        condition: 'Diabète de type 1',
        allergies: [],
        equipment: ['Pompe'],
        contacts: [{ name: 'Nora', phone: '0600000000' }],
      },
    });
    await d.client.mutate({ type: 'supply.create', profileId, tempId: d.client.newId(), input });
    await d.client.sync();
    d.net.online = false;
    await d.client.mutate({
      type: 'supply.create',
      profileId,
      tempId: d.client.newId(),
      input: { ...input, name: 'Lancettes' },
    });
    await u.call('POST', '/v1/auth/logout-all');
    d.net.online = true;
    d.net.offset = 20 * 60_000;
    await d.client.sync();
    const locked = d.client.getState();
    expect(locked.status).toBe('expired');
    expect(supplies(d.client)).toHaveLength(0);
    expect(locked.tables['emergency-card'][profileId]).toMatchObject({ displayName: 'Léa' });
    expect(d.storage.data.get('snapshot')).not.toContain('Capteurs');

    d.net.offset = 0;
    await d.client.login({ email: u.email, password: u.password });
    expect(
      supplies(d.client)
        .map((s) => s.name)
        .sort(),
    ).toEqual(['Capteurs', 'Lancettes']);
  });

  it('autre compte sur le même appareil : rien du précédent ne reste', async () => {
    const [first, second] = [await account(), await account()];
    const d = await first.connect();
    await d.client.mutate({
      type: 'supply.create',
      profileId: first.profileId,
      tempId: d.client.newId(),
      input,
    });
    await d.client.sync();
    d.net.online = false;
    await d.client.mutate({
      type: 'supply.create',
      profileId: first.profileId,
      tempId: d.client.newId(),
      input: { ...input, name: 'Secret' },
    });
    d.net.online = true;
    await d.client.login({ email: second.email, password: second.password });
    expect(supplies(d.client)).toHaveLength(0);
    expect(JSON.stringify([...d.storage.data])).not.toContain('Secret');
    await d.client.logout();
    expect(d.storage.data.size).toBe(0);
    expect(d.client.getState().status).toBe('signed-out');
  });

  it('partage retiré : les données du proche quittent l’appareil', async () => {
    const owner = await account();
    const guest = await account();
    await owner.call('POST', `/v1/profiles/${owner.profileId}/supplies`, input);
    const d = await guest.connect();
    expect(supplies(d.client)).toHaveLength(0);
    const invite = (
      await owner.call('POST', `/v1/profiles/${owner.profileId}/circle`, {
        email: guest.email,
        role: 'viewer',
        sharedFeatures: ['stocks'],
      })
    ).json();
    const member = await t.db.circleMember.findFirstOrThrow({
      where: { profileId: owner.profileId },
    });
    const guestUser = await t.db.user.findUniqueOrThrow({ where: { email: guest.email } });
    await t.db.circleMember.update({
      where: { id: member.id },
      data: { userId: guestUser.id, acceptedAt: new Date() },
    });
    expect(invite).toBeTruthy();
    await d.client.sync();
    expect(supplies(d.client)).toMatchObject([{ name: 'Capteurs' }]);
    expect(d.client.canWrite(owner.profileId, 'stocks')).toBe(false);

    await t.db.circleMember.update({
      where: { id: member.id },
      data: { revokedAt: new Date() },
    });
    await d.client.sync();
    expect(supplies(d.client)).toHaveLength(0);
    expect(d.storage.data.get('snapshot')).not.toContain('Capteurs');
  });

  it('consentement retiré : la file attend, puis repart une fois l’accord redonné', async () => {
    const u = await account();
    const d = await u.connect();
    const user = { where: { email: u.email } };
    const before = await t.db.user.findUniqueOrThrow(user);
    await t.db.user.update({ ...user, data: { termsAcceptedAt: null } });
    await d.client.mutate({
      type: 'supply.create',
      profileId: u.profileId,
      tempId: d.client.newId(),
      input,
    });
    await d.client.sync();
    expect(d.client.getState()).toMatchObject({ consentRequired: true, failed: [] });
    expect(d.client.getState().pending).toHaveLength(1);
    await t.db.user.update({ ...user, data: { termsAcceptedAt: before.termsAcceptedAt } });
    await d.client.sync();
    expect(d.client.getState()).toMatchObject({ consentRequired: false, pending: [], failed: [] });
  });

  it('rappel récurrent : même heure locale sur l’appareil, dans l’API et à l’envoi', async () => {
    const u = await account();
    await u.call('PATCH', '/v1/me', { timezone: 'Europe/Paris' });
    const created = await u.call('POST', `/v1/profiles/${u.profileId}/reminders`, {
      title: 'Capteur',
      kind: 'routine',
      rrule: 'FREQ=DAILY',
      firstAt: '2026-01-10T07:00:00.000Z', // 8 h à Paris
    });
    const { id, nextAt } = created.json();
    const d = await u.connect();
    expect(d.client.getState().scope[0]).toMatchObject({ timeZone: 'Europe/Paris' });
    expect(d.client.getState().tables.reminder[id]!.nextAt).toBe(nextAt);

    const sentAt = async (now: string) => {
      await t.app.services.reminderNotifier.tick(new Date(now));
      return t.db.notification.count({ where: { profileId: u.profileId, kind: 'reminder' } });
    };
    // En été, 8 h à Paris est 6 h UTC.
    expect(await sentAt('2030-07-01T05:59:00.000Z')).toBe(0);
    expect(await sentAt('2030-07-01T06:00:00.000Z')).toBe(1);
  });

  it('accord retiré depuis l’application : suspendu même après un redémarrage hors ligne', async () => {
    const u = await account();
    const d = await u.connect();
    await d.client.setConsent('health-data', false);
    expect(d.client.getState()).toMatchObject({ status: 'ready', consentRequired: true });

    const restarted = device(d.storage);
    restarted.net.online = false;
    await restarted.client.load();
    expect(restarted.client.getState().consentRequired).toBe(true);

    restarted.net.online = true;
    await restarted.client.setConsent('health-data', true);
    expect(restarted.client.getState()).toMatchObject({ consentRequired: false, problem: null });
  });

  it('suppression du compte : mot de passe refusé sans effet, puis rien ne reste', async () => {
    const u = await account();
    await u.call('POST', `/v1/profiles/${u.profileId}/supplies`, input);
    const d = await u.connect();
    await expect(d.client.deleteAccount('mauvais-mot-de-passe')).rejects.toThrow(
      'Mot de passe incorrect.',
    );
    expect(d.client.getState().status).toBe('ready');
    expect(supplies(d.client)).toHaveLength(1);

    await d.client.deleteAccount(u.password);
    expect(d.client.getState()).toMatchObject({ status: 'signed-out', account: null });
    expect(d.storage.data.size).toBe(0);
    expect(await d.storage.secrets.get()).toBeNull();
    expect(await t.db.user.count({ where: { email: u.email } })).toBe(0);
  });

  it('rappel programmé sur le téléphone : pas de push en double, sauf s’il change ailleurs', async () => {
    const u = await account();
    const token = `ExponentPushToken[${randomUUID()}]`;
    const push = (await u.call('POST', '/v1/me/push-devices', { platform: 'expo', token })).json();
    const at = new Date(Date.now() - 60_000);
    const create = (title: string) =>
      u.call('POST', `/v1/profiles/${u.profileId}/reminders`, {
        title,
        kind: 'routine',
        firstAt: at.toISOString(),
      });
    const kept = (await create('Local')).json();
    const changed = (await create('Modifié')).json();
    const declare = await u.call('PUT', `/v1/me/push-devices/${push.id}/local-reminders`, {
      until: new Date(Date.now() + 3600_000).toISOString(),
      reminders: { [kept.id]: kept.updatedAt, [changed.id]: changed.updatedAt },
    });
    expect(declare.statusCode).toBe(204);
    await u.call('PATCH', `/v1/profiles/${u.profileId}/reminders/${changed.id}`, {
      title: 'Autre',
    });
    await t.app.services.reminderNotifier.tick(new Date());
    const inbox = (await u.call('GET', '/v1/notifications')).json().notifications;
    expect(inbox.filter((n: { kind: string }) => n.kind === 'reminder')).toHaveLength(2);
    const deliveries = await t.db.notificationDelivery.findMany({
      where: { deviceId: push.id },
      include: { notification: true },
    });
    expect(deliveries.map((x) => x.notification.title)).toEqual(['Autre']);

    const stranger = await account();
    const denied = await stranger.call('PUT', `/v1/me/push-devices/${push.id}/local-reminders`, {
      until: new Date().toISOString(),
      reminders: {},
    });
    expect(denied.statusCode).toBe(404);
  });
});
