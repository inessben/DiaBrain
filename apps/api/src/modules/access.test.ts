import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, hasTestDb, signUp } from '../test/helpers.js';

const supply = { name: 'Capteurs', category: 'sensor', quantity: 3 };

describe.skipIf(!hasTestDb)('contrôle d’accès', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  async function owner(plan: 'FREE' | 'PLUS' = 'FREE') {
    const user = await signUp(t.app, { plan, db: t.db });
    const profile = (await user.call('POST', '/v1/profiles', { firstName: 'Alex' })).json();
    return { ...user, profileId: profile.id as string };
  }

  it('isole les données entre comptes (404, pas 403)', async () => {
    const alice = await owner();
    const bob = await signUp(t.app);
    const res = await bob.call('GET', `/v1/profiles/${alice.profileId}/supplies`);
    expect(res.statusCode).toBe(404);
    const write = await bob.call('POST', `/v1/profiles/${alice.profileId}/supplies`, supply);
    expect(write.statusCode).toBe(404);
  });

  it('n’accède pas à un objet d’un autre profil via son identifiant', async () => {
    const alice = await owner();
    const bob = await owner();
    const item = (
      await alice.call('POST', `/v1/profiles/${alice.profileId}/supplies`, supply)
    ).json();
    const res = await bob.call('PATCH', `/v1/profiles/${bob.profileId}/supplies/${item.id}`, {
      quantity: 0,
    });
    expect(res.statusCode).toBe(404);
  });

  it('réserve les fonctionnalités DiaBrain+ (402)', async () => {
    const free = await owner('FREE');
    const trip = { destination: 'Lisbonne', startDate: '2027-01-10', endDate: '2027-01-15' };
    expect((await free.call('POST', `/v1/profiles/${free.profileId}/trips`, trip)).statusCode).toBe(
      402,
    );
    // Mode parent : un second profil exige DiaBrain+.
    expect(
      (await free.call('POST', '/v1/profiles', { firstName: 'Enfant', isManagedChild: true }))
        .statusCode,
    ).toBe(402);

    const plus = await owner('PLUS');
    expect((await plus.call('POST', `/v1/profiles/${plus.profileId}/trips`, trip)).statusCode).toBe(
      201,
    );
    expect(
      (await plus.call('POST', '/v1/profiles', { firstName: 'Enfant', isManagedChild: true }))
        .statusCode,
    ).toBe(201);
  });

  it('DiaCircle : partage explicite, par fonctionnalité, en lecture seule, révocable', async () => {
    const alice = await owner('PLUS');
    const bob = await signUp(t.app);
    await alice.call('POST', `/v1/profiles/${alice.profileId}/supplies`, supply);

    const invite = await alice.call('POST', `/v1/profiles/${alice.profileId}/circle`, {
      email: bob.email,
      role: 'viewer',
      sharedFeatures: ['stocks'],
    });
    expect(invite.statusCode).toBe(201);
    const memberId = invite.json().id as string;

    // Avant acceptation : aucun accès.
    expect((await bob.call('GET', `/v1/profiles/${alice.profileId}/supplies`)).statusCode).toBe(
      404,
    );

    const invitations = (await bob.call('GET', '/v1/circle/invitations')).json().invitations;
    expect(invitations).toHaveLength(1);
    expect((await bob.call('POST', `/v1/circle/invitations/${memberId}/accept`)).statusCode).toBe(
      200,
    );

    // Lecture du module partagé uniquement.
    const read = await bob.call('GET', `/v1/profiles/${alice.profileId}/supplies`);
    expect(read.statusCode).toBe(200);
    expect(read.json().supplies).toHaveLength(1);
    expect((await bob.call('GET', `/v1/profiles/${alice.profileId}/bags`)).statusCode).toBe(404);
    expect(
      (await bob.call('POST', `/v1/profiles/${alice.profileId}/supplies`, supply)).statusCode,
    ).toBe(403);
    expect((await bob.call('GET', `/v1/profiles/${alice.profileId}/circle`)).statusCode).toBe(404);

    // Les accès d'un proche sont tracés.
    const audit = await t.db.auditLog.count({
      where: { profileId: alice.profileId, action: 'read-shared' },
    });
    expect(audit).toBeGreaterThan(0);

    expect(
      (await alice.call('DELETE', `/v1/profiles/${alice.profileId}/circle/${memberId}`)).statusCode,
    ).toBe(204);
    expect((await bob.call('GET', `/v1/profiles/${alice.profileId}/supplies`)).statusCode).toBe(
      404,
    );
  });

  it('un proche « helper » peut modifier ce qui lui est partagé', async () => {
    const alice = await owner('PLUS');
    const bob = await signUp(t.app);
    const memberId = (
      await alice.call('POST', `/v1/profiles/${alice.profileId}/circle`, {
        email: bob.email,
        role: 'helper',
        sharedFeatures: ['stocks'],
      })
    ).json().id;
    await bob.call('POST', `/v1/circle/invitations/${memberId}/accept`);
    expect(
      (await bob.call('POST', `/v1/profiles/${alice.profileId}/supplies`, supply)).statusCode,
    ).toBe(201);
  });

  it('l’offre gratuite ne permet pas DiaCircle', async () => {
    const free = await owner('FREE');
    const res = await free.call('POST', `/v1/profiles/${free.profileId}/circle`, {
      email: 'proche@test.local',
      role: 'viewer',
      sharedFeatures: ['stocks'],
    });
    expect(res.statusCode).toBe(402);
  });
});
