import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, hasTestDb, signUp } from '../test/helpers.js';

describe.skipIf(!hasTestDb)('modules fonctionnels', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  async function owner(plan: 'FREE' | 'PLUS' = 'FREE') {
    const user = await signUp(t.app, { plan, db: t.db });
    const profileId = (await user.call('POST', '/v1/profiles', { firstName: 'Alex' })).json()
      .id as string;
    return { ...user, profileId, p: `/v1/profiles/${profileId}` };
  }

  it('stocks : CRUD et statuts calculés par les règles partagées', async () => {
    const u = await owner();
    const created = await u.call('POST', `${u.p}/supplies`, {
      name: 'Aiguilles',
      category: 'pen-needle',
      quantity: 2,
      lowStockThreshold: 5,
      expiresAt: '2000-01-01',
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      category: 'pen-needle',
      level: 'low',
      expiry: 'expired',
    });

    const id = created.json().id;
    const patched = await u.call('PATCH', `${u.p}/supplies/${id}`, { quantity: 0 });
    // Le seuil n'est pas remis à sa valeur par défaut par la mise à jour partielle.
    expect(patched.json()).toMatchObject({ quantity: 0, lowStockThreshold: 5, level: 'empty' });

    const invalid = await u.call('POST', `${u.p}/supplies`, {
      name: '',
      category: 'inconnue',
      quantity: -1,
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('VALIDATION_ERROR');

    expect((await u.call('DELETE', `${u.p}/supplies/${id}`)).statusCode).toBe(204);
    expect((await u.call('GET', `${u.p}/supplies`)).json().supplies).toHaveLength(0);
  });

  it('Smart Bags : limite de l’offre, Ready Check et Bag Reset', async () => {
    const u = await owner();
    const bag = {
      name: 'Sport',
      activity: 'sport',
      items: [{ label: 'Resucrage', requiredQuantity: 2 }],
    };
    const created = (await u.call('POST', `${u.p}/bags`, bag)).json();
    expect(created.readiness).toMatchObject({ ready: false, completion: 0 });
    await u.call('POST', `${u.p}/bags`, { ...bag, name: 'École' });
    expect((await u.call('POST', `${u.p}/bags`, { ...bag, name: 'Trop' })).statusCode).toBe(402);

    const itemId = created.items[0].id;
    const packed = await u.call('PATCH', `${u.p}/bags/${created.id}/items/${itemId}`, {
      packedQuantity: 2,
    });
    expect(packed.json().readiness.ready).toBe(true);

    const check = (await u.call('POST', `${u.p}/bags/${created.id}/ready-check`)).json();
    expect(check.lastCheckAt).not.toBeNull();

    const reset = (await u.call('POST', `${u.p}/bags/${created.id}/reset`)).json();
    expect(reset.items[0].packedQuantity).toBe(0);
    expect(reset.readiness.ready).toBe(false);

    const timeline = (await u.call('GET', `${u.p}/timeline`)).json();
    expect(timeline.events.map((e: { title: string }) => e.title)).toEqual(
      expect.arrayContaining(['Ready Check : Sport', 'Bag Reset : Sport']),
    );
  });

  it('rappels : quota de rappels actifs de l’offre gratuite', async () => {
    const u = await owner();
    const reminder = {
      title: 'Changer le capteur',
      kind: 'routine',
      firstAt: '2027-01-01T08:00:00Z',
      rrule: 'FREQ=DAILY;INTERVAL=10',
    };
    for (let i = 0; i < 5; i++)
      expect((await u.call('POST', `${u.p}/reminders`, reminder)).statusCode).toBe(201);
    expect((await u.call('POST', `${u.p}/reminders`, reminder)).statusCode).toBe(402);
    // Un rappel inactif ne compte pas.
    expect(
      (await u.call('POST', `${u.p}/reminders`, { ...reminder, active: false })).statusCode,
    ).toBe(201);
  });

  it('DiaTravel : la règle des dates est vérifiée aussi en mise à jour partielle', async () => {
    const u = await owner('PLUS');
    const trip = (
      await u.call('POST', `${u.p}/trips`, {
        destination: 'Montréal',
        startDate: '2027-03-01',
        endDate: '2027-03-10',
      })
    ).json();
    expect(trip.days).toBe(10);
    const bad = await u.call('PATCH', `${u.p}/trips/${trip.id}`, { endDate: '2027-02-01' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('INVALID_DATES');
  });

  it('carte d’urgence : remplacement complet, contacts inclus', async () => {
    const u = await owner();
    const card = {
      displayName: 'Alex',
      allergies: ['Pénicilline'],
      contacts: [{ name: 'Sam', phone: '+33 6 00 00 00 00' }],
    };
    const put = await u.call('PUT', `${u.p}/emergency-card`, card);
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({
      condition: 'Diabète de type 1',
      contacts: [{ name: 'Sam' }],
    });
    const again = await u.call('PUT', `${u.p}/emergency-card`, { ...card, contacts: [] });
    expect(again.json().contacts).toHaveLength(0);
  });

  it('DiaVault : envoi en deux temps, vérification du fichier, clé de stockage jamais exposée', async () => {
    const u = await owner();
    const create = await u.call('POST', `${u.p}/vault/documents`, {
      title: 'Ordonnance',
      kind: 'prescription',
      mimeType: 'application/pdf',
      sizeBytes: 1000,
    });
    expect(create.statusCode).toBe(201);
    const { document, upload } = create.json();
    expect(document).not.toHaveProperty('storageKey');
    expect(upload.url).toMatch(/^memory:\/\/upload\//);

    // Fichier pas encore reçu.
    expect(
      (await u.call('POST', `${u.p}/vault/documents/${document.id}/complete`)).statusCode,
    ).toBe(409);
    const key = (await t.db.vaultDocument.findUniqueOrThrow({ where: { id: document.id } }))
      .storageKey;
    t.storage.put(key, 1000);
    const done = await u.call('POST', `${u.p}/vault/documents/${document.id}/complete`);
    expect(done.json().uploadedAt).not.toBeNull();
    expect((await u.call('GET', `${u.p}/vault/documents`)).json().documents).toHaveLength(1);
    expect(
      (await u.call('GET', `${u.p}/vault/documents/${document.id}/download`)).json().url,
    ).toContain(key);

    // Types non autorisés et quota de l'offre gratuite (100 Mo).
    const exe = await u.call('POST', `${u.p}/vault/documents`, {
      title: 'x',
      kind: 'other',
      mimeType: 'application/x-msdownload',
      sizeBytes: 10,
    });
    expect(exe.statusCode).toBe(400);
    await t.db.vaultDocument.update({
      where: { id: document.id },
      data: { sizeBytes: 100 * 1024 * 1024 },
    });
    const over = await u.call('POST', `${u.p}/vault/documents`, {
      title: 'x',
      kind: 'other',
      mimeType: 'image/png',
      sizeBytes: 10,
    });
    expect(over.statusCode).toBe(402);

    expect((await u.call('DELETE', `${u.p}/vault/documents/${document.id}`)).statusCode).toBe(204);
    expect(t.storage.files.has(key)).toBe(false);
  });

  it('compte : export RGPD puis suppression complète', async () => {
    const u = await owner();
    await u.call('POST', `${u.p}/supplies`, {
      name: 'Bandelettes',
      category: 'test-strip',
      quantity: 50,
    });
    const exported = await u.call('GET', '/v1/me/export');
    expect(exported.json().user.profiles[0].supplies).toHaveLength(1);
    expect(JSON.stringify(exported.json())).not.toContain('passwordHash');

    expect((await u.call('DELETE', '/v1/me', { password: 'mauvais' })).statusCode).toBe(401);
    expect((await u.call('DELETE', '/v1/me', { password: u.password })).statusCode).toBe(204);
    expect(await t.db.profile.count({ where: { id: u.profileId } })).toBe(0);
    expect(await t.db.user.count({ where: { email: u.email } })).toBe(0);
  });
});
