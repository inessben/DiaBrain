import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, hasTestDb, signUp } from '../test/helpers.js';

/**
 * Parcours utilisateurs de bout en bout : vérifie l'interconnexion des modules
 * (événements → Timeline et rappels automatiques, stocks ↔ sacs, DiaVault → Brain Scan…).
 */
describe.skipIf(!hasTestDb)('parcours inter-modules', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const DAY = 24 * 60 * 60 * 1000;
  const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();

  async function owner(plan: 'FREE' | 'PLUS' = 'PLUS', body: object = { firstName: 'Alex' }) {
    const user = await signUp(t.app, { plan, db: t.db });
    const profileId = (await user.call('POST', '/v1/profiles', body)).json().id as string;
    return { ...user, profileId, p: `/v1/profiles/${profileId}` };
  }

  type Reminder = { title: string; kind: string; automatic: boolean; source: { type: string } };
  const reminders = async (u: Awaited<ReturnType<typeof owner>>) =>
    (await u.call('GET', `${u.p}/reminders`)).json().reminders as Reminder[];
  const titles = async (u: Awaited<ReturnType<typeof owner>>, feature?: string) =>
    (await u.call('GET', `${u.p}/timeline${feature ? `?feature=${feature}` : ''}`))
      .json()
      .events.map((e: { title: string }) => e.title) as string[];

  async function uploadDocument(u: Awaited<ReturnType<typeof owner>>, body: object) {
    const { document } = (
      await u.call('POST', `${u.p}/vault/documents`, {
        mimeType: 'application/pdf',
        sizeBytes: 100,
        ...body,
      })
    ).json();
    const { storageKey } = await t.db.vaultDocument.findUniqueOrThrow({
      where: { id: document.id },
    });
    t.storage.put(storageKey, 100);
    return (await u.call('POST', `${u.p}/vault/documents/${document.id}/complete`)).json();
  }

  it('stocks → rappels automatiques et historique des mouvements', async () => {
    const u = await owner('FREE');
    const supply = (
      await u.call('POST', `${u.p}/supplies`, {
        name: 'Capteurs',
        category: 'sensor',
        quantity: 3,
        lowStockThreshold: 2,
        expiresAt: inDays(10),
      })
    ).json();
    // Péremption dans 10 jours : rappel immédiat ; stock au-dessus du seuil : pas de réappro.
    expect((await reminders(u)).map((r) => [r.kind, r.title])).toEqual([
      ['expiry', 'Péremption proche : Capteurs'],
    ]);

    const used = await u.call('POST', `${u.p}/supplies/${supply.id}/movements`, {
      delta: -2,
      reason: 'use',
    });
    expect(used.json()).toMatchObject({ quantity: 1, level: 'low' });
    expect((await reminders(u)).map((r) => r.title)).toContain('Réapprovisionner : Capteurs');

    // Jamais de stock négatif.
    const over = await u.call('POST', `${u.p}/supplies/${supply.id}/movements`, {
      delta: -5,
      reason: 'use',
    });
    expect(over.statusCode).toBe(409);
    expect(over.json().error.code).toBe('INSUFFICIENT_STOCK');

    await u.call('POST', `${u.p}/supplies/${supply.id}/movements`, {
      delta: 10,
      reason: 'restock',
    });
    expect((await reminders(u)).map((r) => r.kind)).toEqual(['expiry']);

    // Inventaire par PATCH : l'écart est historisé.
    await u.call('PATCH', `${u.p}/supplies/${supply.id}`, { quantity: 4 });
    const movements = (await u.call('GET', `${u.p}/supplies/${supply.id}/movements`)).json()
      .movements as { delta: number; reason: string; quantityAfter: number }[];
    expect(movements.map((m) => [m.reason, m.delta, m.quantityAfter])).toEqual([
      ['adjust', -7, 4],
      ['restock', 10, 11],
      ['use', -2, 1],
      ['adjust', 3, 3],
    ]);
    expect(await titles(u, 'stocks')).toEqual(
      expect.arrayContaining([
        'Utilisation : Capteurs (-2)',
        'Réapprovisionnement : Capteurs (+10)',
      ]),
    );

    // Les rappels automatiques ne comptent pas dans le quota gratuit (5 rappels manuels).
    const manual = { title: 'Routine', kind: 'routine', firstAt: inDays(1) };
    for (let i = 0; i < 5; i++) await u.call('POST', `${u.p}/reminders`, manual);
    expect((await u.call('POST', `${u.p}/reminders`, manual)).statusCode).toBe(402);

    await u.call('DELETE', `${u.p}/supplies/${supply.id}`);
    expect((await reminders(u)).some((r) => r.automatic)).toBe(false);
  });

  it('Smart Bags ↔ stocks : compléter depuis le stock, Bag Reset avec retour au stock', async () => {
    const u = await owner();
    const supply = (
      await u.call('POST', `${u.p}/supplies`, {
        name: 'Sucres',
        category: 'hypo-kit',
        quantity: 4,
        lowStockThreshold: 1,
      })
    ).json();
    const bag = (
      await u.call('POST', `${u.p}/bags`, {
        name: 'Sport',
        activity: 'sport',
        items: [
          { label: 'Sucres', requiredQuantity: 3, supplyItemId: supply.id },
          { label: 'Gourde', requiredQuantity: 1 },
        ],
      })
    ).json();
    expect(bag.readiness.missing).toEqual(
      expect.arrayContaining([
        { label: 'Sucres', missing: 3, supplyItemId: supply.id, inStock: 4 },
        { label: 'Gourde', missing: 1, inStock: null },
      ]),
    );
    expect(bag.readiness.canRefill).toBe(true);

    const refilled = (await u.call('POST', `${u.p}/bags/${bag.id}/refill`)).json();
    expect(refilled.readiness.missing).toEqual([{ label: 'Gourde', missing: 1, inStock: null }]);
    const stock = (await u.call('GET', `${u.p}/supplies`)).json().supplies[0];
    expect(stock).toMatchObject({ quantity: 1, level: 'low' });
    expect((await reminders(u)).map((r) => r.title)).toContain('Réapprovisionner : Sucres');

    const reset = await u.call('POST', `${u.p}/bags/${bag.id}/reset`, { returnToStock: true });
    expect(
      reset.json().items.every((i: { packedQuantity: number }) => i.packedQuantity === 0),
    ).toBe(true);
    expect((await u.call('GET', `${u.p}/supplies`)).json().supplies[0].quantity).toBe(4);
    // Retour au-dessus du seuil : le rappel de réapprovisionnement disparaît.
    expect((await reminders(u)).some((r) => r.kind === 'restock')).toBe(false);
    expect(await titles(u)).toEqual(
      expect.arrayContaining(['Sac complété depuis le stock : Sport', 'Sac rangé : Sport']),
    );
  });

  it('DiaVault → Brain Scan → stocks, document et rappel de renouvellement', async () => {
    const u = await owner();
    const strips = (
      await u.call('POST', `${u.p}/supplies`, {
        name: 'Bandelettes',
        category: 'test-strip',
        quantity: 10,
      })
    ).json();
    const doc = await uploadDocument(u, { title: 'Ordonnance janvier', kind: 'other' });

    // Offre gratuite : Brain Scan réservé à DiaBrain+.
    const free = await owner('FREE');
    const freeDoc = await uploadDocument(free, { title: 'x', kind: 'other' });
    expect(
      (await free.call('POST', `${free.p}/vault/documents/${freeDoc.id}/scan`, { text: 'x' }))
        .statusCode,
    ).toBe(402);

    const expires = new Date(Date.now() + 20 * DAY);
    const fr = (d: Date) =>
      `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
    const text = [
      'ORDONNANCE',
      `Fait le ${fr(new Date())}`,
      'Bandelettes : 2 boîtes',
      'Capteurs : 3 boîtes',
      'Insuline lente 24 UI le soir',
      `Valable jusqu'au ${fr(expires)}`,
    ].join('\n');
    const scan = (await u.call('POST', `${u.p}/vault/documents/${doc.id}/scan`, { text })).json();
    expect(scan.document.scanStatus).toBe('done');
    expect(scan.result.detectedKind).toBe('prescription');
    expect(scan.result.supplies).toEqual([
      expect.objectContaining({
        category: 'test-strip',
        quantity: 2,
        matchedSupplyItemId: strips.id,
      }),
      expect.objectContaining({ category: 'sensor', quantity: 3 }),
      expect.not.objectContaining({ quantity: expect.anything() }),
    ]);
    // Le texte n'est pas conservé.
    const stored = await t.db.vaultDocument.findUniqueOrThrow({ where: { id: doc.id } });
    expect(JSON.stringify(stored)).not.toContain('24 UI');

    const applied = await u.call('POST', `${u.p}/vault/documents/${doc.id}/scan/apply`, {
      supplies: [
        { index: 0, quantity: 100, supplyItemId: strips.id },
        { index: 1, quantity: 3, name: 'Capteurs' },
      ],
    });
    expect(applied.json()).toMatchObject({ created: 1, restocked: 1 });
    expect(applied.json().document).toMatchObject({ kind: 'prescription' });
    const supplies = (await u.call('GET', `${u.p}/supplies`)).json().supplies;
    expect(supplies.map((s: { name: string; quantity: number }) => [s.name, s.quantity])).toEqual([
      ['Bandelettes', 110],
      ['Capteurs', 3],
    ]);
    expect((await reminders(u)).map((r) => [r.kind, r.title, r.source.type])).toContainEqual([
      'expiry',
      'Renouveler : Ordonnance janvier',
      'document',
    ]);
    expect(
      (await u.call('POST', `${u.p}/vault/documents/${doc.id}/scan/apply`, { supplies: [] }))
        .statusCode,
    ).toBe(409);
    expect(await titles(u, 'brain-scan')).toEqual([
      'Analyse appliquée : Ordonnance janvier',
      'Document analysé : Ordonnance janvier',
    ]);

    await u.call('DELETE', `${u.p}/vault/documents/${doc.id}`);
    expect((await reminders(u)).some((r) => r.source?.type === 'document')).toBe(false);
  });

  it('DiaTravel : plan, préparation du sac, rappels de départ et de réapprovisionnement', async () => {
    const u = await owner();
    const sensors = (
      await u.call('POST', `${u.p}/supplies`, {
        name: 'Capteurs',
        category: 'sensor',
        quantity: 1,
        daysPerUnit: 10,
      })
    ).json();
    await u.call('PUT', `${u.p}/emergency-card`, { displayName: 'Alex' });
    const trip = (
      await u.call('POST', `${u.p}/trips`, {
        destination: 'Rome',
        startDate: inDays(10),
        endDate: inDays(23),
        spareUnits: 1,
      })
    ).json();
    expect((await reminders(u)).map((r) => r.title)).toEqual(['Vérifier le sac avant Rome']);

    const { plan } = (await u.call('GET', `${u.p}/trips/${trip.id}/plan`)).json();
    expect(plan.lines).toEqual([
      expect.objectContaining({ supplyItemId: sensors.id, needed: 3, inStock: 1, shortfall: 2 }),
    ]);
    expect(plan.ready).toBe(false);

    const prepared = (await u.call('POST', `${u.p}/trips/${trip.id}/prepare`)).json();
    expect(prepared.trip.bagId).toBeTruthy();
    const bag = (await u.call('GET', `${u.p}/bags/${prepared.trip.bagId}`)).json();
    expect(bag).toMatchObject({ activity: 'travel', name: 'Voyage : Rome' });
    expect(bag.items).toEqual([
      expect.objectContaining({ label: 'Capteurs', requiredQuantity: 3, supplyItemId: sensors.id }),
    ]);
    expect((await reminders(u)).map((r) => r.title).sort()).toEqual([
      'Avant Rome, compléter : Capteurs',
      'Vérifier le sac avant Rome',
    ]);

    // Préparer à nouveau ne duplique ni le sac ni les articles.
    const again = (await u.call('POST', `${u.p}/trips/${trip.id}/prepare`)).json();
    expect(again.trip.bagId).toBe(prepared.trip.bagId);
    expect((await u.call('GET', `${u.p}/bags`)).json().bags).toHaveLength(1);

    await u.call('DELETE', `${u.p}/trips/${trip.id}`);
    expect(await reminders(u)).toEqual([]);
    expect(await titles(u, 'dia-travel')).toContain('Voyage annulé : Rome');
  });

  it('Mon Brain : synthèse et actions prioritaires de tous les modules', async () => {
    const u = await owner();
    await u.call('POST', `${u.p}/supplies`, {
      name: 'Aiguilles',
      category: 'pen-needle',
      quantity: 0,
    });
    await u.call('POST', `${u.p}/bags`, {
      name: 'Quotidien',
      activity: 'daily',
      items: [{ label: 'Sucres', requiredQuantity: 2 }],
    });
    await u.call('POST', `${u.p}/trips`, {
      destination: 'Nice',
      startDate: inDays(1),
      endDate: inDays(3),
    });

    const brain = (await u.call('GET', `${u.p}/brain`)).json();
    expect(brain.access).toMatchObject({ role: 'owner', canWrite: true });
    expect(brain.actions.map((a: { id: string; priority: string }) => a.priority)).toEqual(
      [...brain.actions.map((a: { priority: string }) => a.priority)].sort(
        (a: string, b: string) =>
          ['urgent', 'soon', 'info'].indexOf(a) - ['urgent', 'soon', 'info'].indexOf(b),
      ),
    );
    expect(brain.actions.map((a: { title: string }) => a.title)).toEqual(
      expect.arrayContaining([
        'Stock épuisé : Aiguilles',
        'Préparer le voyage : Nice',
        'Sac incomplet : Quotidien',
        "Créer la carte d'urgence",
      ]),
    );
    expect(brain.stocks.alerts).toHaveLength(1);
    expect(brain.trip).toMatchObject({ destination: 'Nice', prepared: false });
    expect(brain.reminders.map((r: { title: string }) => r.title)).toContain(
      'Stock épuisé : Aiguilles',
    );
    expect(brain.timeline.length).toBeGreaterThan(0);
  });

  it('DiaCircle : un proche ne voit que les sections et l’historique partagés', async () => {
    const parent = await owner();
    const helper = await signUp(t.app);
    await parent.call('POST', `${parent.p}/supplies`, {
      name: 'Capteurs',
      category: 'sensor',
      quantity: 0,
    });
    await uploadDocument(parent, { title: 'Document privé', kind: 'medical-report' });
    const invite = (
      await parent.call('POST', `${parent.p}/circle`, {
        email: helper.email,
        role: 'helper',
        sharedFeatures: ['stocks', 'timeline', 'my-brain'],
      })
    ).json();
    await helper.call('POST', `/v1/circle/invitations/${invite.id}/accept`);

    const brain = (await helper.call('GET', `${parent.p}/brain`)).json();
    expect(brain.access).toMatchObject({ role: 'helper', canWrite: true });
    expect(brain.documents).toBeNull();
    expect(brain.bags).toBeNull();
    expect(brain.stocks.alerts).toHaveLength(1);

    const shared = await titles({ ...parent, call: helper.call } as Awaited<
      ReturnType<typeof owner>
    >);
    expect(shared).toContain('Ajout au stock : Capteurs');
    expect(shared.join(' ')).not.toContain('Document privé');
    expect(await titles(parent)).toContain('Document ajouté : Document privé');

    // Les actions du proche sont attribuées dans la Timeline.
    const supply = (await helper.call('GET', `${parent.p}/supplies`)).json().supplies[0];
    await helper.call('POST', `${parent.p}/supplies/${supply.id}/movements`, {
      delta: 5,
      reason: 'restock',
    });
    const last = await t.db.timelineEvent.findFirstOrThrow({
      where: { profileId: parent.profileId, feature: 'stocks' },
      orderBy: { occurredAt: 'desc' },
    });
    const helperUser = await t.db.user.findUniqueOrThrow({ where: { email: helper.email } });
    expect(last.actorId).toBe(helperUser.id);
  });

  it('Mode parent : vue d’ensemble des enfants (école, PAI, carte d’urgence)', async () => {
    const parent = await owner();
    const child = (
      await parent.call('POST', '/v1/profiles', { firstName: 'Léa', isManagedChild: true })
    ).json();
    const c = `/v1/profiles/${child.id}`;
    await parent.call('POST', `${c}/bags`, {
      name: 'Cartable',
      activity: 'school',
      items: [{ label: 'Sucres', requiredQuantity: 1, packedQuantity: 1 }],
    });
    await parent.call('POST', `${c}/vault/documents`, {
      title: 'PAI',
      kind: 'school-plan',
      mimeType: 'application/pdf',
      sizeBytes: 100,
    });
    const doc = await t.db.vaultDocument.findFirstOrThrow({ where: { profileId: child.id } });
    await t.db.vaultDocument.update({
      where: { id: doc.id },
      data: { expiresAt: new Date(Date.now() - DAY) },
    });
    t.storage.put(doc.storageKey, 100);
    await parent.call('POST', `${c}/vault/documents/${doc.id}/complete`);

    const { children } = (await parent.call('GET', '/v1/parent/overview')).json();
    expect(children).toHaveLength(1);
    expect(children[0]).toMatchObject({
      profile: { firstName: 'Léa', isManagedChild: true },
      school: { bag: { name: 'Cartable', ready: true }, plan: { expiry: 'expired' } },
      emergencyCard: { exists: false },
    });
    // PAI expiré d'un enfant : action urgente.
    expect(children[0].actions[0]).toMatchObject({
      priority: 'urgent',
      title: 'Document expiré : PAI',
    });
    expect(children[0].urgentCount).toBe(1);

    // Un co-parent (tuteur DiaCircle) voit aussi l'enfant.
    const coParent = await signUp(t.app);
    const invite = (
      await parent.call('POST', `${c}/circle`, {
        email: coParent.email,
        role: 'guardian',
        sharedFeatures: ['my-brain', 'smart-bags', 'emergency-card'],
      })
    ).json();
    await coParent.call('POST', `/v1/circle/invitations/${invite.id}/accept`);
    const co = (await coParent.call('GET', '/v1/parent/overview')).json().children;
    expect(co).toHaveLength(1);
    expect(co[0].school).toMatchObject({ bag: { ready: true }, plan: null });
  });

  it("carte d'urgence : lien public révocable, jeton jamais stocké en clair", async () => {
    const u = await owner('FREE');
    expect(
      (await u.call('POST', `${u.p}/emergency-card/shares`, { label: 'Écran verrouillé' }))
        .statusCode,
    ).toBe(404);
    await u.call('PUT', `${u.p}/emergency-card`, {
      displayName: 'Alex',
      allergies: ['Pénicilline'],
      contacts: [{ name: 'Sam', phone: '+33 6 00 00 00 00' }],
    });
    const share = await u.call('POST', `${u.p}/emergency-card/shares`, {
      label: 'Écran verrouillé',
    });
    expect(share.statusCode).toBe(201);
    const { token, id, path } = share.json();
    expect(await t.db.emergencyShare.count({ where: { tokenHash: token } })).toBe(0);

    const pub = await t.app.inject({ method: 'GET', url: path });
    expect(pub.statusCode).toBe(200);
    expect(pub.headers['cache-control']).toBe('no-store');
    expect(pub.json()).toMatchObject({
      displayName: 'Alex',
      condition: 'Diabète de type 1',
      contacts: [{ name: 'Sam', phone: '+33 6 00 00 00 00' }],
    });
    expect(pub.json()).not.toHaveProperty('profileId');
    expect(
      await t.db.auditLog.count({ where: { profileId: u.profileId, action: 'read-public' } }),
    ).toBe(1);

    const listed = (await u.call('GET', `${u.p}/emergency-card/shares`)).json().shares;
    expect(listed[0].lastAccessAt).not.toBeNull();
    expect(listed[0]).not.toHaveProperty('tokenHash');

    await u.call('DELETE', `${u.p}/emergency-card/shares/${id}`);
    expect((await t.app.inject({ method: 'GET', url: path })).statusCode).toBe(404);
    expect(await titles(u, 'emergency-card')).toContain(
      "Lien d'urgence révoqué : Écran verrouillé",
    );
  });

  it('rappels : prochaine occurrence et agenda à venir', async () => {
    const u = await owner();
    const r = (
      await u.call('POST', `${u.p}/reminders`, {
        title: 'Changer le capteur',
        kind: 'routine',
        firstAt: new Date(Date.now() - 3 * DAY).toISOString(),
        rrule: 'FREQ=DAILY;INTERVAL=2',
      })
    ).json();
    expect(new Date(r.nextAt).getTime()).toBeGreaterThan(Date.now());
    expect(r.automatic).toBe(false);
    const { occurrences } = (await u.call('GET', `${u.p}/reminders/upcoming?days=7`)).json();
    expect(occurrences.length).toBeGreaterThanOrEqual(3);
    expect(
      (
        await u.call('POST', `${u.p}/reminders`, {
          title: 'x',
          kind: 'routine',
          firstAt: inDays(1),
          rrule: 'FREQ=SECONDLY',
        })
      ).statusCode,
    ).toBe(400);
  });
});
