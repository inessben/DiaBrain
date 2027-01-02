import { createHmac, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_WEBHOOK_SECRET, createTestApp, hasTestDb, signUp } from '../test/helpers.js';

const DAY_MS = 24 * 3600_000;

/** Demandes simultanées, pannes au mauvais moment, entrées extrêmes. */
describe.skipIf(!hasTestDb)('robustesse', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => t.close());

  async function account(plan: 'FREE' | 'PLUS' = 'PLUS') {
    const user = await signUp(t.app, { plan, db: t.db });
    const { id: userId } = await t.db.user.findUniqueOrThrow({ where: { email: user.email } });
    const res = await user.call('POST', '/v1/profiles', { firstName: 'Camille', kind: 'self' });
    const profileId = res.json().id as string;
    return { ...user, userId, profileId, base: `/v1/profiles/${profileId}` };
  }
  const times = <T>(n: number, run: (i: number) => Promise<T>) =>
    Promise.all(Array.from({ length: n }, (_, i) => run(i)));
  const codes = (responses: { statusCode: number }[]) => responses.map((r) => r.statusCode).sort();

  const sendEvent = (event: object) => {
    const raw = JSON.stringify(event);
    const ts = Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', TEST_WEBHOOK_SECRET).update(`${ts}.${raw}`).digest('hex');
    return t.app.inject({
      method: 'POST',
      url: '/v1/billing/events',
      headers: {
        'content-type': 'application/json',
        'x-diabrain-signature': `t=${ts},v1=${v1}`,
      },
      payload: raw,
    });
  };
  const billingEvent = (userId: string, subscription: object = {}) => ({
    id: `evt-${randomUUID()}`,
    provider: 'stripe',
    occurredAt: new Date().toISOString(),
    subscription: {
      externalId: `sub-${userId}`,
      userId,
      status: 'active',
      period: 'monthly',
      currentPeriodEnd: new Date(Date.now() + 30 * DAY_MS).toISOString(),
      ...subscription,
    },
  });

  describe('demandes simultanées', () => {
    it('un quota ne se dépasse pas en envoyant plusieurs créations à la fois', async () => {
      const free = await account('FREE');
      const bags = await times(6, (i) =>
        free.call('POST', `${free.base}/bags`, { name: `Sac ${i}`, activity: 'daily' }),
      );
      expect(codes(bags)).toEqual([201, 201, 402, 402, 402, 402]);
      const reminders = await times(8, (i) =>
        free.call('POST', `${free.base}/reminders`, {
          title: `Rappel ${i}`,
          kind: 'routine',
          firstAt: '2030-01-01T08:00:00Z',
        }),
      );
      expect(codes(reminders)).toEqual([201, 201, 201, 201, 201, 402, 402, 402]);
      const uploads = await times(6, (i) =>
        free.call('POST', `${free.base}/vault/documents`, {
          title: `Document ${i}`,
          kind: 'other',
          mimeType: 'application/pdf',
          sizeBytes: 19 * 1024 * 1024,
        }),
      );
      expect(codes(uploads)).toEqual([201, 201, 201, 201, 201, 402]);

      const plus = await account();
      const invites = await times(12, (i) =>
        plus.call('POST', `${plus.base}/circle`, {
          email: `proche-${i}-${randomUUID()}@test.local`,
          role: 'viewer',
          sharedFeatures: ['stocks'],
        }),
      );
      expect(codes(invites).filter((c) => c === 201)).toHaveLength(10);
    });

    it('un compte ne peut pas avoir deux profils « soi-même »', async () => {
      const user = await signUp(t.app, { plan: 'PLUS', db: t.db });
      const created = await times(4, () =>
        user.call('POST', '/v1/profiles', { firstName: 'Camille', kind: 'self' }),
      );
      expect(codes(created)).toEqual([201, 409, 409, 409]);
    });

    it('un sac rangé deux fois ne rend son contenu au stock qu’une fois', async () => {
      const a = await account();
      const supply = await t.db.supplyItem.create({
        data: { profileId: a.profileId, name: 'Capteur', category: 'SENSOR', quantity: 10 },
      });
      const bag = await t.db.bag.create({
        data: {
          profileId: a.profileId,
          name: 'Sport',
          activity: 'SPORT',
          items: { create: [{ label: 'Capteur', requiredQuantity: 3, supplyItemId: supply.id }] },
        },
      });
      const quantity = async () =>
        (await t.db.supplyItem.findUniqueOrThrow({ where: { id: supply.id } })).quantity;
      const packed = async () =>
        (await t.db.bagItem.findFirstOrThrow({ where: { bagId: bag.id } })).packedQuantity;

      await times(4, () => a.call('POST', `${a.base}/bags/${bag.id}/refill`));
      expect([await quantity(), await packed()]).toEqual([7, 3]);
      await times(4, () =>
        a.call('POST', `${a.base}/bags/${bag.id}/reset`, { returnToStock: true }),
      );
      expect([await quantity(), await packed()]).toEqual([10, 0]);
    });

    it('un inventaire envoyé deux fois donne la quantité saisie, pas la somme', async () => {
      const a = await account();
      const supply = await t.db.supplyItem.create({
        data: { profileId: a.profileId, name: 'Capteur', category: 'SENSOR', quantity: 5 },
      });
      await times(5, () => a.call('PATCH', `${a.base}/supplies/${supply.id}`, { quantity: 10 }));
      const after = await t.db.supplyItem.findUniqueOrThrow({ where: { id: supply.id } });
      expect(after.quantity).toBe(10);
    });

    it('une analyse de document ne s’applique qu’une fois', async () => {
      const a = await account();
      const doc = await t.db.vaultDocument.create({
        data: {
          profileId: a.profileId,
          title: 'Ordonnance',
          kind: 'PRESCRIPTION',
          mimeType: 'application/pdf',
          sizeBytes: 10,
          storageKey: `test/${randomUUID()}`,
          uploadedAt: new Date(),
          processingStatus: 'READY',
          scanStatus: 'DONE',
          scanResult: { supplies: [{ label: 'Capteur', category: 'sensor', quantity: 2 }] },
        },
      });
      const applied = await times(4, () =>
        a.call('POST', `${a.base}/vault/documents/${doc.id}/scan/apply`, {
          supplies: [{ index: 0, quantity: 2 }],
          updateDocument: false,
        }),
      );
      expect(codes(applied)).toEqual([200, 409, 409, 409]);
      expect(await t.db.supplyItem.count({ where: { profileId: a.profileId } })).toBe(1);
    });

    it('un voyage préparé deux fois n’a qu’un sac', async () => {
      const a = await account();
      const trip = await t.db.trip.create({
        data: {
          profileId: a.profileId,
          destination: 'Rome',
          startDate: new Date('2030-01-01'),
          endDate: new Date('2030-01-03'),
        },
      });
      const prepared = await times(4, () => a.call('POST', `${a.base}/trips/${trip.id}/prepare`));
      expect(codes(prepared)).toEqual([200, 200, 200, 200]);
      expect(await t.db.bag.count({ where: { profileId: a.profileId } })).toBe(1);
    });

    it('trente inscriptions simultanées aboutissent', async () => {
      const users = await times(30, () => signUp(t.app));
      expect(users).toHaveLength(30);
    }, 60_000);
  });

  describe('pannes', () => {
    it('abonnement payé : un échec en cours de traitement est rattrapé au renvoi', async () => {
      const a = await account('FREE');
      const event = billingEvent(a.userId);
      vi.spyOn(t.app.services.subscriptions, 'refresh').mockRejectedValueOnce(new Error('panne'));
      expect((await sendEvent(event)).statusCode).toBe(500);
      const again = await sendEvent(event);
      expect(again.json()).toEqual({ applied: true });
      expect((await a.call('GET', '/v1/me')).json().plan).toBe('plus');
      expect((await sendEvent(event)).json()).toEqual({ applied: false, reason: 'duplicate' });
    });

    it('essai : un échec à l’ouverture ne consomme pas l’unique essai du compte', async () => {
      const a = await account('FREE');
      vi.spyOn(t.app.services.subscriptions, 'refresh').mockRejectedValueOnce(new Error('panne'));
      expect((await a.call('POST', '/v1/me/subscription/trial')).statusCode).toBe(500);
      const again = await a.call('POST', '/v1/me/subscription/trial');
      expect(again.statusCode).toBe(201);
      expect(again.json().plan).toBe('plus');
    });

    it('synchronisation : une panne de la base n’est pas prise pour un partage retiré', async () => {
      const a = await account();
      vi.spyOn(t.app.services.access, 'scopes').mockRejectedValue(new Error('panne'));

      // Un périmètre vide ferait effacer aux appareils les données du profil.
      expect((await a.call('GET', '/v1/sync/changes')).statusCode).toBe(500);
    });

    it('coffre-fort : un fichier impossible à effacer reste listé, la suppression se refait', async () => {
      const a = await account();
      const doc = await t.db.vaultDocument.create({
        data: {
          profileId: a.profileId,
          title: 'Ordonnance',
          kind: 'PRESCRIPTION',
          mimeType: 'application/pdf',
          sizeBytes: 10,
          storageKey: `test/${randomUUID()}`,
          uploadedAt: new Date(),
          processingStatus: 'READY',
        },
      });
      const url = `${a.base}/vault/documents/${doc.id}`;
      vi.spyOn(t.storage, 'delete').mockRejectedValueOnce(new Error('stockage indisponible'));
      expect((await a.call('DELETE', url)).statusCode).toBe(500);
      expect((await a.call('DELETE', url)).statusCode).toBe(204);
    });

    it('base saturée ou injoignable : 503, à réessayer', async () => {
      const a = await account();
      for (const code of ['P2024', 'P2028', 'P1001']) {
        vi.spyOn(t.app.services.access, 'profile').mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('panne', { code, clientVersion: '6' }),
        );
        const res = await a.call('GET', `${a.base}/supplies`);
        expect([res.statusCode, res.json().error.code]).toEqual([503, 'UNAVAILABLE']);
        expect(res.headers['retry-after']).toBeDefined();
      }
    });

    it('suppression du compte avec une clé de rejeu', async () => {
      const a = await account();
      const res = await t.app.inject({
        method: 'DELETE',
        url: '/v1/me',
        headers: { ...a.headers, 'idempotency-key': randomUUID() },
        payload: { password: a.password },
      });
      expect(res.statusCode).toBe(204);
    });
  });

  describe('cohérence de l’affichage', () => {
    async function shared() {
      const owner = await account();
      const member = await account('FREE');
      const invite = await owner.call('POST', `${owner.base}/circle`, {
        email: member.email,
        role: 'helper',
        sharedFeatures: ['stocks', 'dia-vault'],
      });
      await member.call('POST', `/v1/circle/invitations/${invite.json().id}/accept`);
      return { owner, member };
    }

    it('consentement du titulaire retiré : le proche voit un partage suspendu', async () => {
      const { owner, member } = await shared();
      await owner.call('PUT', '/v1/me/consents/health-data', { granted: false });
      expect((await member.call('GET', `${owner.base}/supplies`)).statusCode).toBe(404);

      const incoming = (await member.call('GET', '/v1/sharing')).json().incoming[0];
      expect(incoming.status).toBe('suspended');
      expect(incoming.permissions.stocks).toBe('none');
      const listed = (await member.call('GET', '/v1/beneficiaries'))
        .json()
        .beneficiaries.find((b: { id: string }) => b.id === owner.profileId);
      expect([listed.suspended, listed.canWrite]).toEqual([true, false]);
    });

    it('activité des proches : les actions du titulaire n’y figurent pas', async () => {
      const { owner, member } = await shared();
      const doc = await t.db.vaultDocument.create({
        data: {
          profileId: owner.profileId,
          title: 'Ordonnance',
          kind: 'PRESCRIPTION',
          mimeType: 'application/pdf',
          sizeBytes: 10,
          storageKey: `test/${randomUUID()}`,
          uploadedAt: new Date(),
          processingStatus: 'READY',
        },
      });
      const url = `${owner.base}/vault/documents/${doc.id}/download`;
      expect((await owner.call('GET', url)).statusCode).toBe(200);
      expect((await member.call('GET', url)).statusCode).toBe(200);
      const { activity } = (await owner.call('GET', `${owner.base}/circle/activity`)).json();
      const actors = new Set(activity.map((a: { actor: { id: string } }) => a.actor.id));
      expect([...actors]).toEqual([member.userId]);
    });

    it('un voyage reste affiché jusqu’à son dernier jour inclus', async () => {
      const a = await account();
      const today = new Date(new Date().toISOString().slice(0, 10));
      await t.db.trip.create({
        data: {
          profileId: a.profileId,
          destination: 'Rome',
          startDate: new Date(today.getTime() - 3 * DAY_MS),
          endDate: today,
        },
      });
      const { trip } = (await a.call('GET', `${a.base}/brain`)).json();
      expect(trip.destination).toBe('Rome');
    });

    it('paiement en retard : la résiliation renvoie vers la boutique', async () => {
      const a = await account('FREE');
      await sendEvent(
        billingEvent(a.userId, {
          status: 'past-due',
          currentPeriodEnd: new Date(Date.now() - DAY_MS).toISOString(),
        }),
      );
      expect((await a.call('GET', '/v1/me')).json().plan).toBe('plus');
      const res = await a.call('POST', '/v1/me/subscription/cancel');
      expect([res.statusCode, res.json().error.code]).toEqual([409, 'MANAGED_BY_PROVIDER']);
    });

    it('historique : aucun événement sauté quand plusieurs ont la même date', async () => {
      const a = await account();
      const occurredAt = new Date('2026-01-01T10:00:00Z');
      await t.db.timelineEvent.deleteMany({ where: { profileId: a.profileId } });
      await t.db.timelineEvent.createMany({
        data: Array.from({ length: 5 }, (_, i) => ({
          profileId: a.profileId,
          feature: 'stocks',
          title: `Événement ${i}`,
          occurredAt,
        })),
      });
      const seen = new Set<string>();
      let query = '?limit=2';
      for (let page = 0; page < 5; page++) {
        const { events, next } = (await a.call('GET', `${a.base}/timeline${query}`)).json();
        for (const e of events) seen.add(e.title);
        if (!next) break;
        query = `?limit=2&cursor=${encodeURIComponent(next)}`;
      }
      expect(seen.size).toBe(5);
    });
  });

  describe('entrées extrêmes : refusées proprement, jamais une erreur interne', () => {
    const NUL = 'a\u0000b';
    const HUGE = 9_007_199_254_740_991;
    const BAD_DATES = ['+275760-09-13T00:00:00Z', '-271821-04-20T00:00:00Z', null, true, ''];

    it('textes, nombres et dates', async () => {
      const a = await account();
      const supply = { name: 'Capteur', category: 'sensor', quantity: 1 };
      const trip = { destination: 'Rome', startDate: '2030-01-01', endDate: '2030-01-02' };
      const reminder = { title: 'Rappel', kind: 'routine', firstAt: '2030-01-01T08:00:00Z' };
      const cases: [string, 'POST' | 'PUT' | 'PATCH', string, object][] = [
        ['texte NUL', 'POST', `${a.base}/supplies`, { ...supply, name: NUL }],
        ['note NUL', 'POST', `${a.base}/supplies`, { ...supply, notes: NUL }],
        ['quantité', 'POST', `${a.base}/supplies`, { ...supply, quantity: HUGE }],
        ['seuil', 'POST', `${a.base}/supplies`, { ...supply, lowStockThreshold: HUGE }],
        [
          'article de sac',
          'POST',
          `${a.base}/bags`,
          { name: 'Sac', activity: 'daily', items: [{ label: 'x', requiredQuantity: HUGE }] },
        ],
        ['prénom NUL', 'PATCH', '/v1/me', { firstName: NUL }],
        ['carte NUL', 'PUT', `${a.base}/emergency-card`, { displayName: NUL }],
        ...BAD_DATES.flatMap((d): [string, 'POST', string, object][] => [
          [`péremption ${d}`, 'POST', `${a.base}/supplies`, { ...supply, expiresAt: d }],
          [`départ ${d}`, 'POST', `${a.base}/trips`, { ...trip, startDate: d }],
          [`rappel ${d}`, 'POST', `${a.base}/reminders`, { ...reminder, firstAt: d }],
          [
            `naissance ${d}`,
            'POST',
            '/v1/profiles',
            { firstName: 'x', kind: 'child', birthDate: d },
          ],
        ]),
      ];
      const wrong: string[] = [];
      for (const [label, method, url, body] of cases) {
        const { statusCode } = await a.call(method, url, body);
        if (statusCode !== 400) wrong.push(`${label} : ${statusCode}`);
      }
      expect(wrong).toEqual([]);
    });

    it('identifiants et adresses', async () => {
      const a = await account();
      const wrong: string[] = [];
      for (const url of [
        '/v1/profiles/a%00b',
        `${a.base}/bags/a%00b`,
        `/v1/catalog?q=a%00b`,
        '/v1/sync/changes?cursor=99999999999999999999.99999999999999999999.999999999999',
        `${a.base}/timeline?before=%2B275760-09-13T00:00:00Z`,
      ]) {
        const { statusCode } = await a.call('GET', url);
        if (statusCode >= 500) wrong.push(`${url} : ${statusCode}`);
      }
      expect(wrong).toEqual([]);
    });

    it('un réapprovisionnement ne dépasse pas la capacité d’un compteur', async () => {
      const a = await account();
      const { id } = await t.db.supplyItem.create({
        data: { profileId: a.profileId, name: 'x', category: 'OTHER', quantity: 999_999 },
      });
      const res = await a.call('POST', `${a.base}/supplies/${id}/movements`, {
        delta: 10_000,
        reason: 'restock',
      });
      expect(res.statusCode).toBe(409);
    });
  });

  describe('appareils et sessions', () => {
    async function phone(user: { email: string; password: string }) {
      const login = await t.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: user.email, password: user.password },
      });
      const { accessToken, refreshToken } = login.json();
      const headers = { authorization: `Bearer ${accessToken}` };
      const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
        t.app.inject({ method, url, headers, ...(payload && { payload }) });
      const token = `ExponentPushToken[${randomUUID()}]`;
      const push = await call('POST', '/v1/me/push-devices', { platform: 'expo', token });
      const sessions = (await call('GET', '/v1/auth/sessions')).json().sessions;
      const sessionId = sessions.find((s: { current: boolean }) => s.current).id as string;
      return { call, refreshToken, pushId: push.json().id as string, sessionId };
    }
    const pushIds = async (userId: string) =>
      (await t.db.pushDevice.findMany({ where: { userId }, select: { id: true } })).map(
        (d) => d.id,
      );

    it('téléphone perdu : le déconnecter à distance arrête aussi ses notifications', async () => {
      const a = await account();
      const [lost, kept] = [await phone(a), await phone(a)];
      const res = await kept.call('DELETE', `/v1/auth/sessions/${lost.sessionId}`);
      expect(res.statusCode).toBe(204);
      expect(await pushIds(a.userId)).toEqual([kept.pushId]);
      const refresh = await t.app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refreshToken: lost.refreshToken },
      });
      expect(refresh.statusCode).toBe(401);
    });

    it('mot de passe changé : seul l’appareil qui l’a changé garde ses notifications', async () => {
      const a = await account();
      const [, current] = [await phone(a), await phone(a)];
      const res = await current.call('POST', '/v1/auth/password/change', {
        currentPassword: a.password,
        newPassword: 'another-long-password-1',
      });
      expect(res.statusCode).toBe(200);
      expect(await pushIds(a.userId)).toEqual([current.pushId]);
    });

    it('synchroniser sans nouveauté ne remplit pas l’activité des proches', async () => {
      const owner = await account();
      const member = await account('FREE');
      const invite = await owner.call('POST', `${owner.base}/circle`, {
        email: member.email,
        role: 'viewer',
        sharedFeatures: ['stocks'],
      });
      await member.call('POST', `/v1/circle/invitations/${invite.json().id}/accept`);
      let { cursor } = (await member.call('GET', '/v1/sync/changes')).json();
      const where = {
        actorId: member.userId,
        profileId: owner.profileId,
        action: 'read-shared',
      };
      const before = await t.db.auditLog.count({ where });
      for (let i = 0; i < 5; i++) {
        const res = await member.call('GET', `/v1/sync/changes?cursor=${cursor}`);
        ({ cursor } = res.json());
      }
      expect(await t.db.auditLog.count({ where })).toBe(before);
    });

    it('retour à l’offre gratuite : la vue des enfants reste consultable', async () => {
      const a = await account();
      const child = await a.call('POST', '/v1/profiles', { firstName: 'Lou', kind: 'child' });
      await t.db.user.update({ where: { id: a.userId }, data: { plan: 'FREE' } });
      const res = await a.call('GET', '/v1/parent/overview');
      expect(res.statusCode).toBe(200);
      expect(res.json().children).toHaveLength(1);
      // Lecture seule, sauf la carte d'urgence.
      const base = `/v1/profiles/${child.json().id}`;
      const bag = await a.call('POST', `${base}/bags`, { name: 'École', activity: 'school' });
      expect(bag.statusCode).toBe(402);
      const card = await a.call('PUT', `${base}/emergency-card`, { displayName: 'Lou' });
      expect(card.statusCode).toBe(200);
    });

    it('prolonger un partage échu respecte le nombre de proches', async () => {
      const a = await account();
      const member = (i: number, expiresAt: Date | null) => ({
        profileId: a.profileId,
        invitedEmail: `proche-${i}-${randomUUID()}@test.local`,
        role: 'VIEWER' as const,
        sharedFeatures: ['stocks'],
        expiresAt,
      });
      const old = await t.db.circleMember.create({
        data: member(0, new Date(Date.now() - DAY_MS)),
      });
      await t.db.circleMember.createMany({
        data: Array.from({ length: 10 }, (_, i) => member(i + 1, null)),
      });
      const res = await a.call('PATCH', `${a.base}/circle/${old.id}`, { expiresAt: null });
      expect(res.statusCode).toBe(402);
    });

    it('les rappels déjà envoyés ne sont pas retentés à chaque minute', async () => {
      const a = await account();
      await a.call('POST', `${a.base}/reminders`, {
        title: 'Vérifier le sac',
        kind: 'routine',
        firstAt: new Date(Date.now() - 60_000).toISOString(),
      });
      const notify = vi.spyOn(t.app.services.notifications, 'notify');
      const mine = () => notify.mock.calls.filter(([n]) => n.userId === a.userId).length;
      await t.app.services.reminderNotifier.tick();
      expect(mine()).toBe(1);
      await t.app.services.reminderNotifier.tick();
      expect(mine()).toBe(1);
    });
  });
});
