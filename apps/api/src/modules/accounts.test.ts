import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_WEBHOOK_SECRET, createTestApp, hasTestDb, signUp } from '../test/helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const supply = { name: 'Capteurs', category: 'sensor', quantity: 3 };

/**
 * Comptes et partage : bénéficiaires, relations entre comptes, permissions par
 * fonctionnalité, transferts ; offres Free / DiaBrain+, quotas et abonnements.
 */
describe.skipIf(!hasTestDb)('comptes, bénéficiaires et partage', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  async function owner(plan: 'FREE' | 'PLUS' = 'FREE') {
    const user = await signUp(t.app, { plan, db: t.db });
    const profile = (await user.call('POST', '/v1/profiles', { firstName: 'Alex' })).json();
    return { ...user, profileId: profile.id as string, p: `/v1/profiles/${profile.id}` };
  }

  async function share(
    from: Awaited<ReturnType<typeof owner>>,
    to: Awaited<ReturnType<typeof signUp>>,
    body: object,
  ) {
    const res = await from.call('POST', `${from.p}/circle`, { email: to.email, ...body });
    expect(res.statusCode).toBe(201);
    const id = res.json().id as string;
    if (res.json().status === 'pending') {
      expect((await to.call('POST', `/v1/circle/invitations/${id}/accept`)).statusCode).toBe(200);
    }
    return id;
  }

  describe('bénéficiaires', () => {
    it('un seul « soi-même » ; enfants et proches aidés relèvent du Mode parent', async () => {
      const free = await owner('FREE');
      const me = (await free.call('GET', free.p)).json();
      expect(me.kind).toBe('self');
      expect((await free.call('POST', '/v1/profiles', { firstName: 'Bis' })).statusCode).toBe(409);
      const child = await free.call('POST', '/v1/profiles', { firstName: 'Léo', kind: 'child' });
      expect(child.statusCode).toBe(402);

      const plus = await owner('PLUS');
      const leo = await plus.call('POST', '/v1/profiles', { firstName: 'Léo', kind: 'child' });
      expect(leo.statusCode).toBe(201);
      expect(leo.json()).toMatchObject({ kind: 'child', isManagedChild: true });
      // Ancien champ toujours compris.
      const old = await plus.call('POST', '/v1/profiles', {
        firstName: 'Mia',
        isManagedChild: true,
      });
      expect(old.json().kind).toBe('child');
      const mamie = await plus.call('POST', '/v1/profiles', {
        firstName: 'Mamie',
        kind: 'relative',
      });
      expect(mamie.json()).toMatchObject({ kind: 'relative', isManagedChild: false });

      const list = (await plus.call('GET', '/v1/beneficiaries')).json().beneficiaries;
      expect(list.map((b: { kind: string }) => b.kind)).toEqual([
        'self',
        'child',
        'child',
        'relative',
      ]);
      expect(list[0]).toMatchObject({ role: 'owner', canWrite: true, suspended: false });
    });

    it('limite le nombre de bénéficiaires selon l’offre (402 QUOTA_EXCEEDED)', async () => {
      const plus = await owner('PLUS');
      const user = await t.db.user.findUniqueOrThrow({ where: { email: plus.email } });
      await t.db.profile.createMany({
        data: Array.from({ length: 9 }, (_, i) => ({
          ownerId: user.id,
          firstName: `Enfant ${i}`,
          kind: 'CHILD' as const,
          isManagedChild: true,
        })),
      });
      const over = await plus.call('POST', '/v1/profiles', { firstName: 'Onze', kind: 'child' });
      expect(over.statusCode).toBe(402);
      expect(over.json().error).toMatchObject({
        code: 'QUOTA_EXCEEDED',
        details: { quota: 'maxProfiles', limit: 10, used: 10 },
      });
    });
  });

  describe('permissions et partage de données', () => {
    it('droits par fonctionnalité : lecture ici, écriture là', async () => {
      const alice = await owner('PLUS');
      const bob = await signUp(t.app);
      await share(alice, bob, {
        role: 'helper',
        sharedFeatures: ['stocks', 'reminders'],
        writeFeatures: ['reminders'],
      });
      expect((await bob.call('GET', `${alice.p}/supplies`)).statusCode).toBe(200);
      expect((await bob.call('POST', `${alice.p}/supplies`, supply)).statusCode).toBe(403);
      const reminder = {
        title: 'Changer le capteur',
        kind: 'routine',
        firstAt: new Date(Date.now() + DAY).toISOString(),
      };
      expect((await bob.call('POST', `${alice.p}/reminders`, reminder)).statusCode).toBe(201);

      const perms = (await bob.call('GET', `${alice.p}/permissions`)).json();
      expect(perms).toMatchObject({ role: 'helper', isOwner: false });
      expect(perms.permissions).toMatchObject({
        stocks: 'read',
        reminders: 'write',
        'dia-vault': 'none',
      });
    });

    it('ajoute les dépendances d’une fonctionnalité partagée', async () => {
      const alice = await owner('PLUS');
      const bob = await signUp(t.app);
      const id = await share(alice, bob, { role: 'helper', sharedFeatures: ['ready-check'] });
      const member = (await alice.call('GET', `${alice.p}/circle`))
        .json()
        .members.find((m: { id: string }) => m.id === id);
      expect(member.sharedFeatures).toEqual(['smart-bags', 'ready-check']);
      expect(member.writeFeatures).toEqual(['ready-check']);
      expect((await bob.call('GET', `${alice.p}/bags`)).statusCode).toBe(200);
      expect(
        (await bob.call('POST', `${alice.p}/bags`, { name: 'Sport', activity: 'sport', items: [] }))
          .statusCode,
      ).toBe(403);
    });

    it('un tuteur gère le profil ; un aidant non', async () => {
      const alice = await owner('PLUS');
      const helper = await signUp(t.app);
      const guardian = await signUp(t.app);
      await share(alice, helper, { role: 'helper', sharedFeatures: ['my-brain'] });
      await share(alice, guardian, { role: 'guardian', sharedFeatures: ['my-brain'] });
      expect((await helper.call('PATCH', alice.p, { notes: 'x' })).statusCode).toBe(403);
      expect((await guardian.call('PATCH', alice.p, { notes: 'Allergie' })).statusCode).toBe(200);
      // Requalifier, supprimer ou partager : titulaire seulement.
      expect((await guardian.call('PATCH', alice.p, { kind: 'relative' })).statusCode).toBe(404);
      expect((await guardian.call('DELETE', alice.p)).statusCode).toBe(404);
      expect((await guardian.call('GET', `${alice.p}/circle`)).statusCode).toBe(404);
    });

    it('partage temporaire : sans effet après son échéance', async () => {
      const alice = await owner('PLUS');
      const bob = await signUp(t.app);
      const id = await share(alice, bob, {
        role: 'viewer',
        sharedFeatures: ['stocks'],
        expiresAt: new Date(Date.now() + DAY).toISOString(),
      });
      expect((await bob.call('GET', `${alice.p}/supplies`)).statusCode).toBe(200);
      await t.db.circleMember.update({
        where: { id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect((await bob.call('GET', `${alice.p}/supplies`)).statusCode).toBe(404);
      const overview = (await bob.call('GET', '/v1/sharing')).json();
      expect(
        overview.incoming.find((s: { membershipId: string }) => s.membershipId === id),
      ).toMatchObject({
        status: 'expired',
      });
    });

    it('accepter un partage exige une adresse vérifiée', async () => {
      const alice = await owner('PLUS');
      const bob = await signUp(t.app, { verified: false });
      const id = (
        await alice.call('POST', `${alice.p}/circle`, {
          email: bob.email,
          role: 'viewer',
          sharedFeatures: ['stocks'],
        })
      ).json().id;
      expect(t.mailer.last(bob.email, 'circle-invitation')).toBeDefined();
      const res = await bob.call('POST', `/v1/circle/invitations/${id}/accept`);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('EMAIL_NOT_VERIFIED');
    });

    it('le titulaire voit qui a consulté ou modifié ses données', async () => {
      const alice = await owner('PLUS');
      const bob = await signUp(t.app);
      await share(alice, bob, { role: 'viewer', sharedFeatures: ['stocks'] });
      await bob.call('GET', `${alice.p}/supplies`);
      const activity = (await alice.call('GET', `${alice.p}/circle/activity`)).json().activity;
      expect(activity[0]).toMatchObject({ action: 'read', feature: 'stocks' });
      expect(activity[0].actor.name).toBe(bob.email);
    });
  });

  describe('relations entre comptes', () => {
    it('relation acceptée : partage immédiat ; fin de relation : partages révoqués', async () => {
      const alice = await owner('PLUS');
      const bob = await owner('PLUS');
      const rel = await alice.call('POST', '/v1/relations', {
        email: bob.email,
        kind: 'co-parent',
      });
      expect(rel.statusCode).toBe(201);
      expect(rel.json()).toMatchObject({ status: 'pending', direction: 'sent' });
      expect(t.mailer.last(bob.email, 'relation-invitation')).toBeDefined();
      // Doublon, dans un sens comme dans l'autre.
      expect(
        (await bob.call('POST', '/v1/relations', { email: alice.email, kind: 'family' }))
          .statusCode,
      ).toBe(409);

      const relationId = rel.json().id as string;
      const received = (await bob.call('GET', '/v1/relations')).json().relations;
      expect(received[0]).toMatchObject({ id: relationId, direction: 'received' });
      expect((await bob.call('POST', `/v1/relations/${relationId}/accept`)).json().status).toBe(
        'active',
      );

      // Partage par la relation : accepté d'emblée, dans les deux sens.
      const s1 = await alice.call('POST', `${alice.p}/circle`, {
        relationId,
        role: 'guardian',
        sharedFeatures: ['stocks'],
      });
      expect(s1.json()).toMatchObject({ status: 'active', relationId });
      // Par e-mail d'un compte lié : accepté d'emblée aussi.
      const s2 = await bob.call('POST', `${bob.p}/circle`, {
        email: alice.email,
        role: 'viewer',
        sharedFeatures: ['stocks'],
      });
      expect(s2.json().status).toBe('active');
      expect((await bob.call('GET', `${alice.p}/supplies`)).statusCode).toBe(200);
      expect((await alice.call('GET', `${bob.p}/supplies`)).statusCode).toBe(200);

      expect((await bob.call('DELETE', `/v1/relations/${relationId}`)).statusCode).toBe(204);
      expect((await bob.call('GET', `${alice.p}/supplies`)).statusCode).toBe(404);
      expect((await alice.call('GET', `${bob.p}/supplies`)).statusCode).toBe(404);
    });

    it('refus d’une relation ; pas de relation avec soi-même', async () => {
      const alice = await signUp(t.app);
      const bob = await signUp(t.app);
      expect(
        (await alice.call('POST', '/v1/relations', { email: alice.email, kind: 'other' }))
          .statusCode,
      ).toBe(400);
      const id = (
        await alice.call('POST', '/v1/relations', { email: bob.email, kind: 'family' })
      ).json().id;
      expect((await bob.call('POST', `/v1/relations/${id}/decline`)).statusCode).toBe(204);
      expect((await alice.call('GET', '/v1/relations')).json().relations).toHaveLength(0);
    });
  });

  describe('transfert de bénéficiaire', () => {
    it('un enfant devenu majeur reprend son profil ; le parent garde un accès tuteur', async () => {
      const parent = await owner('PLUS');
      const leo = (
        await parent.call('POST', '/v1/profiles', { firstName: 'Léo', kind: 'child' })
      ).json();
      await parent.call('POST', `/v1/profiles/${leo.id}/supplies`, supply);
      const adult = await signUp(t.app);

      const transfer = await parent.call('POST', `/v1/profiles/${leo.id}/transfer`, {
        email: adult.email,
        keepAccess: true,
      });
      expect(transfer.statusCode).toBe(201);
      expect(t.mailer.last(adult.email, 'profile-transfer')).toBeDefined();
      const incoming = (await adult.call('GET', '/v1/transfers')).json().transfers;
      expect(incoming[0]).toMatchObject({ direction: 'received', profileFirstName: 'Léo' });

      const accepted = await adult.call('POST', `/v1/transfers/${transfer.json().id}/accept`, {
        kind: 'self',
      });
      expect(accepted.statusCode).toBe(200);
      expect(accepted.json()).toMatchObject({ kind: 'self', isManagedChild: false });

      // Les données suivent le bénéficiaire.
      expect(
        (await adult.call('GET', `/v1/profiles/${leo.id}/supplies`)).json().supplies,
      ).toHaveLength(1);
      // L'ancien titulaire n'est plus titulaire ; son accès tuteur dépend de l'offre du nouveau.
      expect((await parent.call('DELETE', `/v1/profiles/${leo.id}`)).statusCode).toBe(404);
      expect((await parent.call('GET', `/v1/profiles/${leo.id}/supplies`)).statusCode).toBe(404);
      await t.db.user.update({ where: { email: adult.email }, data: { plan: 'PLUS' } });
      expect((await parent.call('GET', `/v1/profiles/${leo.id}/supplies`)).statusCode).toBe(200);
      const perms = (await parent.call('GET', `/v1/profiles/${leo.id}/permissions`)).json();
      expect(perms.role).toBe('guardian');
    });

    it('refuse un second « soi-même » ; seul le destinataire accepte', async () => {
      const parent = await owner('PLUS');
      const mia = (
        await parent.call('POST', '/v1/profiles', { firstName: 'Mia', kind: 'child' })
      ).json();
      const other = await owner('FREE');
      const intruder = await signUp(t.app);
      const id = (
        await parent.call('POST', `/v1/profiles/${mia.id}/transfer`, { email: other.email })
      ).json().id;
      expect((await intruder.call('POST', `/v1/transfers/${id}/accept`)).statusCode).toBe(404);
      const res = await other.call('POST', `/v1/transfers/${id}/accept`, { kind: 'self' });
      expect(res.statusCode).toBe(409);
      // Gérer un enfant : Mode parent requis pour le destinataire.
      expect((await other.call('POST', `/v1/transfers/${id}/accept`)).statusCode).toBe(402);
      expect((await parent.call('DELETE', `/v1/transfers/${id}`)).statusCode).toBe(204);
    });
  });
});

describe.skipIf(!hasTestDb)('offres, quotas et abonnements', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  async function owner(opts: { plan?: 'FREE' | 'PLUS'; verified?: boolean } = {}) {
    const user = await signUp(t.app, { ...opts, db: t.db });
    const profile = (await user.call('POST', '/v1/profiles', { firstName: 'Alex' })).json();
    const row = await t.db.user.findUniqueOrThrow({ where: { email: user.email } });
    return {
      ...user,
      userId: row.id,
      profileId: profile.id as string,
      p: `/v1/profiles/${profile.id}`,
    };
  }

  function signed(body: object, secret = TEST_WEBHOOK_SECRET, at = Math.floor(Date.now() / 1000)) {
    const raw = JSON.stringify(body);
    const sig = createHmac('sha256', secret).update(`${at}.${raw}`).digest('hex');
    return t.app.inject({
      method: 'POST',
      url: '/v1/billing/events',
      headers: { 'content-type': 'application/json', 'x-diabrain-signature': `t=${at},v1=${sig}` },
      payload: raw,
    });
  }

  it('publie les offres et le comparatif', async () => {
    const res = (await t.app.inject({ method: 'GET', url: '/v1/plans' })).json();
    expect(res.plans.map((p: { id: string }) => p.id)).toEqual(['free', 'plus']);
    expect(res.plans[0].limits).toMatchObject({ maxProfiles: 1, maxBags: 2 });
    expect(res.plans[1].limits.maxBags).toBeNull();
    expect(
      res.comparison.features.find((f: { id: string }) => f.id === 'dia-circle').plans,
    ).toEqual({
      free: false,
      plus: true,
    });
    expect(res.trialDays).toBe(14);
  });

  it('expose l’usage du compte, par bénéficiaire', async () => {
    const u = await owner();
    await u.call('POST', `${u.p}/bags`, { name: 'Sport', activity: 'sport', items: [] });
    const usage = (await u.call('GET', '/v1/me/usage')).json();
    expect(usage.plan).toBe('free');
    const bags = usage.quotas.find((q: { key: string }) => q.key === 'maxBags');
    expect(bags.profiles[0]).toMatchObject({ profileId: u.profileId, used: 1, limit: 2 });
    expect(usage.quotas.find((q: { key: string }) => q.key === 'maxProfiles')).toMatchObject({
      used: 1,
      limit: 1,
      reached: true,
    });
  });

  it('essai DiaBrain+ : adresse vérifiée, une seule fois, résiliable puis réactivable', async () => {
    const unverified = await owner({ verified: false });
    expect((await unverified.call('POST', '/v1/me/subscription/trial')).statusCode).toBe(403);

    const u = await owner();
    const before = (await u.call('GET', '/v1/me/subscription')).json();
    expect(before).toMatchObject({ plan: 'free', trial: { available: true, days: 14 } });

    const trial = await u.call('POST', '/v1/me/subscription/trial');
    expect(trial.statusCode).toBe(201);
    expect(trial.json()).toMatchObject({
      plan: 'plus',
      subscription: { provider: 'diabrain', status: 'trialing', period: 'trial' },
      trial: { available: false },
    });
    // DiaBrain+ ouvert immédiatement.
    expect(
      (await u.call('POST', '/v1/profiles', { firstName: 'Léo', kind: 'child' })).statusCode,
    ).toBe(201);
    expect((await u.call('POST', '/v1/me/subscription/trial')).statusCode).toBe(409);

    const canceled = (await u.call('POST', '/v1/me/subscription/cancel')).json();
    expect(canceled).toMatchObject({ plan: 'plus', subscription: { cancelAtPeriodEnd: true } });
    const resumed = (await u.call('POST', '/v1/me/subscription/resume')).json();
    expect(resumed.subscription).toMatchObject({ status: 'trialing', cancelAtPeriodEnd: false });
  });

  it('fin de DiaBrain+ : rien n’est supprimé, tout passe en lecture seule', async () => {
    const u = await owner({ plan: 'PLUS' });
    const leo = (await u.call('POST', '/v1/profiles', { firstName: 'Léo', kind: 'child' })).json();
    const lp = `/v1/profiles/${leo.id}`;
    await u.call('POST', `${lp}/supplies`, { name: 'Capteurs', category: 'sensor', quantity: 3 });
    const trip = { destination: 'Lisbonne', startDate: '2027-01-10', endDate: '2027-01-15' };
    expect((await u.call('POST', `${u.p}/trips`, trip)).statusCode).toBe(201);
    const bob = await signUp(t.app);
    const id = (
      await u.call('POST', `${u.p}/circle`, {
        email: bob.email,
        role: 'viewer',
        sharedFeatures: ['dia-travel'],
      })
    ).json().id;
    await bob.call('POST', `/v1/circle/invitations/${id}/accept`);
    expect((await bob.call('GET', `${u.p}/trips`)).statusCode).toBe(200);

    // Période terminée, sans notification : planExpiresAt suffit.
    await t.db.user.update({
      where: { id: u.userId },
      data: { planExpiresAt: new Date(Date.now() - 1000) },
    });
    expect((await u.call('GET', '/v1/me')).json().plan).toBe('free');
    // Lecture conservée, écriture DiaBrain+ refusée.
    expect((await u.call('GET', `${u.p}/trips`)).json().trips).toHaveLength(1);
    expect((await u.call('POST', `${u.p}/trips`, trip)).statusCode).toBe(402);
    // Enfant : consultable, plus modifiable, sauf sa carte d'urgence.
    expect((await u.call('GET', `${lp}/supplies`)).statusCode).toBe(200);
    expect((await u.call('POST', `${lp}/supplies`, supply)).statusCode).toBe(402);
    const card = { displayName: 'Léo', contacts: [{ name: 'Papa', phone: '0600000000' }] };
    expect((await u.call('PUT', `${lp}/emergency-card`, card)).statusCode).toBe(200);
    // Partages suspendus (non supprimés).
    expect((await bob.call('GET', `${u.p}/trips`)).statusCode).toBe(404);
    const incoming = (await bob.call('GET', '/v1/beneficiaries')).json().beneficiaries;
    expect(incoming.find((b: { id: string }) => b.id === u.profileId)).toMatchObject({
      suspended: true,
    });
    // Quota dépassé signalé, sans suppression.
    const usage = (await u.call('GET', '/v1/me/usage')).json();
    expect(usage.quotas.find((q: { key: string }) => q.key === 'maxProfiles')).toMatchObject({
      used: 2,
      exceeded: true,
    });
  });

  it('notifications de paiement : signature, idempotence, ordre, droits', async () => {
    const u = await owner();
    const event = (id: string, status: string, occurredAt: Date, end = Date.now() + 30 * DAY) => ({
      // Identifiant unique par compte : la base de test est conservée d'une exécution à l'autre.
      id: `${u.userId}-${id}`,
      provider: 'app-store',
      occurredAt: occurredAt.toISOString(),
      subscription: {
        externalId: `orig-${u.userId}`,
        userId: u.userId,
        status,
        period: 'monthly',
        currentPeriodEnd: new Date(end).toISOString(),
        cancelAtPeriodEnd: false,
      },
    });
    const t0 = new Date();

    // Signature absente, fausse ou trop ancienne : refusée.
    const forged = await signed(event('e0', 'active', t0), 'mauvais-secret-mauvais-secret-mauvais');
    expect(forged.statusCode).toBe(401);
    const old = await signed(event('e0', 'active', t0), TEST_WEBHOOK_SECRET, 1_000_000);
    expect(old.statusCode).toBe(401);

    const ok = await signed(event('e1', 'active', t0));
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ applied: true });
    expect((await u.call('GET', '/v1/me')).json().plan).toBe('plus');
    // Rejouée : sans effet.
    expect((await signed(event('e1', 'active', t0))).json()).toEqual({
      applied: false,
      reason: 'duplicate',
    });
    // Résiliation côté boutique : DiaBrain ne peut pas résilier lui-même.
    const cancel = await u.call('POST', '/v1/me/subscription/cancel');
    expect(cancel.statusCode).toBe(409);
    expect(cancel.json().error).toMatchObject({
      code: 'MANAGED_BY_PROVIDER',
      details: { provider: 'app-store' },
    });

    // Expiration, puis un événement plus ancien arrivé en retard : ignoré.
    const t2 = new Date(t0.getTime() + 2000);
    expect((await signed(event('e2', 'expired', t2))).json()).toEqual({ applied: true });
    expect((await u.call('GET', '/v1/me')).json().plan).toBe('free');
    const late = await signed(event('e3', 'active', new Date(t0.getTime() + 1000)));
    expect(late.json()).toEqual({ applied: false, reason: 'stale' });
    expect((await u.call('GET', '/v1/me')).json().plan).toBe('free');

    // Échec de paiement : délai de grâce.
    const t4 = new Date(t0.getTime() + 3000);
    await signed(event('e4', 'past-due', t4, Date.now() - DAY));
    const sub = (await u.call('GET', '/v1/me/subscription')).json();
    expect(sub.plan).toBe('plus');
    expect(new Date(sub.plusUntil).getTime()).toBeGreaterThan(Date.now() + 5 * DAY);
  });

  it('applique les quotas avec le détail attendu par les clients', async () => {
    const u = await owner();
    const bag = { name: 'Sac', activity: 'daily', items: [] };
    await u.call('POST', `${u.p}/bags`, bag);
    await u.call('POST', `${u.p}/bags`, bag);
    const over = await u.call('POST', `${u.p}/bags`, bag);
    expect(over.statusCode).toBe(402);
    expect(over.json().error).toMatchObject({
      code: 'QUOTA_EXCEEDED',
      details: { quota: 'maxBags', plan: 'free', limit: 2, used: 2, upgradeAvailable: true },
    });
  });
});
