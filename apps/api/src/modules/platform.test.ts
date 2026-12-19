import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, hasTestDb, signUp } from '../test/helpers.js';

const PDF = (text = 'ordonnance') =>
  Buffer.from(`%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n% ${text}\n%%EOF\n`);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const EXPO_TOKEN = () => `ExponentPushToken[${randomUUID().slice(0, 22)}]`;

describe.skipIf(!hasTestDb)(
  'plateforme : stockage, traitement, synchronisation, notifications',
  () => {
    let t: Awaited<ReturnType<typeof createTestApp>>;
    beforeAll(async () => {
      t = await createTestApp();
    });
    afterAll(() => t.close());

    async function owner(plan: 'FREE' | 'PLUS' = 'PLUS') {
      const user = await signUp(t.app, { plan, db: t.db });
      const profileId = (await user.call('POST', '/v1/profiles', { firstName: 'Alex' })).json()
        .id as string;
      const userId = (await t.db.user.findUniqueOrThrow({ where: { email: user.email } })).id;
      return { ...user, userId, profileId, p: `/v1/profiles/${profileId}` };
    }

    /** Envoi DiaVault complet : demande, dépôt du contenu, finalisation. */
    async function upload(
      u: Awaited<ReturnType<typeof owner>>,
      content: Buffer,
      meta: { mimeType?: string; title?: string; expiresAt?: string } = {},
    ) {
      const created = await u.call('POST', `${u.p}/vault/documents`, {
        title: meta.title ?? 'Ordonnance',
        kind: 'prescription',
        mimeType: meta.mimeType ?? 'application/pdf',
        sizeBytes: content.length,
        ...(meta.expiresAt && { expiresAt: meta.expiresAt }),
      });
      expect(created.statusCode).toBe(201);
      const id = created.json().document.id as string;
      const { storageKey } = await t.db.vaultDocument.findUniqueOrThrow({ where: { id } });
      t.storage.put(storageKey, content);
      const done = await u.call('POST', `${u.p}/vault/documents/${id}/complete`);
      expect(done.statusCode).toBe(200);
      return { id, storageKey, document: done.json() };
    }

    it('DiaVault : vérifie le fichier envoyé (type réel, empreinte, doublon)', async () => {
      const u = await owner();
      const first = await upload(u, PDF());
      expect(first.document.processing).toMatchObject({ status: 'pending', reason: null });
      expect(first.document).not.toHaveProperty('storageKey');

      const outcome = await t.app.services.documents.processDue(50);
      expect(outcome.ready).toBeGreaterThanOrEqual(1);
      const [doc] = (await u.call('GET', `${u.p}/vault/documents`)).json().documents;
      expect(doc.processing).toMatchObject({ status: 'ready', duplicateOfId: null });
      const stored = await t.db.vaultDocument.findUniqueOrThrow({ where: { id: first.id } });
      expect(stored.sha256).toMatch(/^[0-9a-f]{64}$/);

      // Même fichier renvoyé : accepté, mais signalé comme doublon du premier.
      const second = await upload(u, PDF(), { title: 'Ordonnance (copie)' });
      await t.app.services.documents.process(second.id);
      const copy = (await u.call('GET', `${u.p}/vault/documents`))
        .json()
        .documents.find((d: { id: string }) => d.id === second.id);
      expect(copy.processing).toMatchObject({ status: 'ready', duplicateOfId: first.id });
    });

    it('DiaVault : refuse un fichier déguisé ou infecté, le supprime et prévient', async () => {
      const u = await owner();
      // Déclaré PDF, mais c'est une image : refusé, fichier supprimé, place libérée.
      const disguised = await upload(u, PNG, {
        title: 'Faux PDF',
        expiresAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
      });
      // Le rappel de renouvellement existe tant que le fichier n'est pas refusé.
      expect(
        await t.db.reminder.count({ where: { sourceType: 'document', sourceId: disguised.id } }),
      ).toBe(1);
      expect(await t.app.services.documents.process(disguised.id)).toBe('rejected');
      expect(t.storage.files.has(disguised.storageKey)).toBe(false);
      const listed = (await u.call('GET', `${u.p}/vault/documents`)).json().documents[0];
      expect(listed.processing).toMatchObject({ status: 'rejected', reason: 'type-mismatch' });
      const download = await u.call('GET', `${u.p}/vault/documents/${disguised.id}/download`);
      expect(download.statusCode).toBe(409);
      expect(download.json().error.code).toBe('DOCUMENT_REJECTED');
      expect(
        await t.db.reminder.count({ where: { sourceType: 'document', sourceId: disguised.id } }),
      ).toBe(0);

      // PDF avec JavaScript, puis fichier reconnu par l'antivirus.
      const active = await upload(
        u,
        Buffer.from('%PDF-1.7\n<< /OpenAction << /S /JavaScript >> >>'),
      );
      expect(await t.app.services.documents.process(active.id)).toBe('rejected');
      const eicar = await upload(u, PDF('EICAR-STANDARD-ANTIVIRUS-TEST-FILE'));
      expect(await t.app.services.documents.process(eicar.id)).toBe('rejected');
      const reasons = await t.db.vaultDocument.findMany({
        where: { id: { in: [active.id, eicar.id] } },
        select: { id: true, processingError: true },
      });
      expect(Object.fromEntries(reasons.map((r) => [r.id, r.processingError]))).toEqual({
        [active.id]: 'active-content',
        [eicar.id]: 'malware',
      });

      // Le titulaire est prévenu (boîte de réception) et la Timeline garde la trace.
      const inbox = (await u.call('GET', '/v1/notifications')).json();
      expect(inbox.notifications.map((n: { kind: string }) => n.kind)).toContain(
        'document-rejected',
      );
      expect(inbox.unread).toBeGreaterThanOrEqual(3);
      const timeline = (await u.call('GET', `${u.p}/timeline?feature=dia-vault`)).json();
      expect(JSON.stringify(timeline)).toContain('Document refusé');
    });

    it('DiaVault : supprime les envois jamais finalisés', async () => {
      const u = await owner();
      const created = await u.call('POST', `${u.p}/vault/documents`, {
        title: 'Abandonné',
        kind: 'other',
        mimeType: 'application/pdf',
        sizeBytes: 100,
      });
      const id = created.json().document.id;
      const { storageKey } = await t.db.vaultDocument.findUniqueOrThrow({ where: { id } });
      t.storage.put(storageKey, 100);
      await t.db.vaultDocument.update({
        where: { id },
        data: { createdAt: new Date(Date.now() - 48 * 3600_000) },
      });
      expect(
        await t.app.services.documents.cleanupAbandoned(new Date(Date.now() - 24 * 3600_000)),
      ).toBeGreaterThanOrEqual(1);
      expect(await t.db.vaultDocument.count({ where: { id } })).toBe(0);
      expect(t.storage.files.has(storageKey)).toBe(false);
    });

    it('outbox : un abonné en échec ne bloque rien et il est relancé', async () => {
      const u = await owner();
      let calls = 0;
      t.app.services.events.subscribe(`test-flaky-${u.profileId}`, (e) => {
        if (e.profileId !== u.profileId) return;
        calls++;
        if (calls === 1) throw new Error('indisponible');
      });
      const res = await u.call('POST', `${u.p}/supplies`, {
        name: 'Capteurs',
        category: 'sensor',
        quantity: 1,
        lowStockThreshold: 2,
      });
      // L'écriture et les autres abonnés (Timeline, rappels) ne sont pas affectés.
      expect(res.statusCode).toBe(201);
      expect(
        await t.db.reminder.count({ where: { profileId: u.profileId, kind: 'RESTOCK' } }),
      ).toBe(1);
      const pending = await t.db.outboxEvent.findFirstOrThrow({
        where: { profileId: u.profileId, type: 'supply.created' },
      });
      expect(pending).toMatchObject({
        pending: [`test-flaky-${u.profileId}`],
        attempts: 1,
        completedAt: null,
      });
      expect(pending.lastError).toContain('indisponible');

      // Le worker relance quand l'échéance est passée.
      await t.db.outboxEvent.update({
        where: { id: pending.id },
        data: { nextAttemptAt: new Date(0) },
      });
      await t.app.services.events.retryDue(500);
      const done = await t.db.outboxEvent.findUniqueOrThrow({ where: { id: pending.id } });
      expect(done.completedAt).not.toBeNull();
      expect(done.pending).toEqual([]);
      expect(calls).toBe(2);

      // Rejouer l'événement en entier ne duplique pas la Timeline (idempotence).
      await t.db.outboxEvent.update({
        where: { id: pending.id },
        data: {
          completedAt: null,
          pending: ['timeline', 'auto-reminders'],
          nextAttemptAt: new Date(0),
        },
      });
      await t.app.services.events.retryDue(500);
      expect(await t.db.timelineEvent.count({ where: { sourceEventId: pending.id } })).toBe(1);
    });

    it('outbox : Brain Scan enregistre ses événements dans sa transaction', async () => {
      const u = await owner();
      const { id } = await upload(u, PDF());
      await u.call('POST', `${u.p}/vault/documents/${id}/scan`, {
        text: 'Ordonnance\nCapteurs FreeStyle Libre 2 : 3 boîtes',
      });
      const scan = (await u.call('GET', `${u.p}/vault/documents/${id}/scan`)).json();
      const applied = await u.call('POST', `${u.p}/vault/documents/${id}/scan/apply`, {
        supplies: scan.result.supplies.map((_: unknown, index: number) => ({ index, quantity: 3 })),
      });
      expect(applied.statusCode).toBe(200);
      const events = await t.db.outboxEvent.findMany({
        where: { profileId: u.profileId, type: { in: ['scan.applied', 'document.updated'] } },
      });
      expect(events.map((e) => e.type).sort()).toEqual(['document.updated', 'scan.applied']);
      expect(events.every((e) => e.completedAt)).toBe(true);
    });

    it('synchronisation : instantané, modifications, suppressions, curseur', async () => {
      const u = await owner();
      const supply = (
        await u.call('POST', `${u.p}/supplies`, {
          name: 'Lancettes',
          category: 'lancet',
          quantity: 10,
        })
      ).json();
      const bag = (
        await u.call('POST', `${u.p}/bags`, { name: 'Sport', activity: 'sport', items: [] })
      ).json();

      const first = await u.call('GET', '/v1/sync/changes');
      expect(first.statusCode).toBe(200);
      const snap = first.json();
      expect(snap.mode).toBe('snapshot');
      expect(snap.scope).toEqual([
        expect.objectContaining({ profileId: u.profileId, role: 'owner' }),
      ]);
      const ids = snap.changes.map((c: { entity: string; id: string }) => `${c.entity}:${c.id}`);
      expect(ids).toEqual(
        expect.arrayContaining([`supply:${supply.id}`, `bag:${bag.id}`, `profile:${u.profileId}`]),
      );

      // Rien de neuf : aucune modification, curseur utilisable à nouveau.
      const idle = (await u.call('GET', `/v1/sync/changes?cursor=${snap.cursor}`)).json();
      expect(idle).toMatchObject({ mode: 'changes', changes: [], hasMore: false });

      // Modification, ajout d'un objet dans un sac (le sac change), suppression.
      await u.call('PATCH', `${u.p}/supplies/${supply.id}`, { quantity: 4 });
      await u.call('PATCH', `${u.p}/supplies/${supply.id}`, { quantity: 3 });
      await u.call('DELETE', `${u.p}/bags/${bag.id}`);
      const delta = (await u.call('GET', `/v1/sync/changes?cursor=${idle.cursor}`)).json();
      const bySupply = delta.changes.filter((c: { id: string }) => c.id === supply.id);
      // Deux modifications, une seule entrée, dans l'état courant.
      expect(bySupply).toHaveLength(1);
      expect(bySupply[0]).toMatchObject({
        entity: 'supply',
        deleted: false,
        data: { quantity: 3 },
      });
      expect(delta.changes).toContainEqual(
        expect.objectContaining({ entity: 'bag', id: bag.id, deleted: true }),
      );

      // Les données d'un autre compte n'apparaissent jamais.
      const other = await owner();
      await other.call('POST', `${other.p}/supplies`, {
        name: 'Autre',
        category: 'other',
        quantity: 1,
      });
      const after = (await u.call('GET', `/v1/sync/changes?cursor=${delta.cursor}`)).json();
      expect(
        after.changes.filter((c: { profileId: string }) => c.profileId !== u.profileId),
      ).toEqual([]);

      // Pagination.
      for (let i = 0; i < 3; i++) {
        await u.call('POST', `${u.p}/supplies`, { name: `S${i}`, category: 'other', quantity: 1 });
      }
      const page = (await u.call('GET', `/v1/sync/changes?cursor=${after.cursor}&limit=2`)).json();
      expect(page).toMatchObject({ hasMore: true });
      const rest = (await u.call('GET', `/v1/sync/changes?cursor=${page.cursor}`)).json();
      expect(page.changes.length + rest.changes.length).toBeGreaterThanOrEqual(3);

      // Curseur illisible ou trop ancien : repartir d'un instantané.
      const bad = await u.call('GET', '/v1/sync/changes?cursor=nimporte-quoi');
      expect(bad.statusCode).toBe(410);
      expect(bad.json().error.code).toBe('SYNC_RESET');
      const [txid, seq] = rest.cursor.split('.');
      const stale = await u.call('GET', `/v1/sync/changes?cursor=${txid}.${seq}.1000`);
      expect(stale.statusCode).toBe(410);

      const profileSnap = (await u.call('GET', `/v1/sync/profiles/${u.profileId}/snapshot`)).json();
      expect(profileSnap.scope.profileId).toBe(u.profileId);
      expect(
        (await other.call('GET', `/v1/sync/profiles/${u.profileId}/snapshot`)).statusCode,
      ).toBe(404);
    });

    it('notifications : rappels dus, envoi push générique, déduplication, préférences', async () => {
      const u = await owner();
      const token = EXPO_TOKEN();
      const device = await u.call('POST', '/v1/me/push-devices', {
        platform: 'expo',
        token,
        label: 'iPhone',
      });
      expect(device.statusCode).toBe(201);
      expect(device.json()).toMatchObject({ platform: 'expo', active: true });
      expect(JSON.stringify(device.json())).not.toContain(token);
      // Le jeton est chiffré en base.
      const stored = await t.db.pushDevice.findUniqueOrThrow({ where: { id: device.json().id } });
      expect(stored.tokenSealed).not.toContain(token);

      const now = new Date();
      await u.call('POST', `${u.p}/reminders`, {
        title: 'Changer le capteur',
        kind: 'routine',
        firstAt: new Date(now.getTime() - 60_000).toISOString(),
      });
      const notifier = t.app.services.reminderNotifier;
      expect(await notifier.tick(now)).toBeGreaterThanOrEqual(1);
      // Fenêtres qui se recouvrent, second worker : aucune notification en double.
      await notifier.tick(new Date(now.getTime() + 30_000));
      const inbox = (await u.call('GET', '/v1/notifications?unread=true')).json();
      const reminders = inbox.notifications.filter((n: { kind: string }) => n.kind === 'reminder');
      expect(reminders).toHaveLength(1);
      expect(reminders[0]).toMatchObject({ title: 'Changer le capteur', category: 'reminders' });

      await t.app.services.pushDispatcher.deliverDue(500);
      const sent = t.push.sent.filter((s) => s.token === token);
      expect(sent).toHaveLength(1);
      // Le fournisseur push ne reçoit qu'un texte générique et des identifiants.
      expect(sent[0]!.message.body).toBe('Vous avez un rappel.');
      expect(JSON.stringify(sent[0]!.message)).not.toContain('capteur');

      // Lu, puis catégorie coupée : la notification reste dans la boîte, sans push.
      await u.call('POST', `/v1/notifications/${reminders[0].id}/read`);
      expect((await u.call('GET', '/v1/notifications?unread=true')).json().unread).toBe(0);
      const prefs = await u.call('PUT', '/v1/me/notifications/preferences', {
        muted: ['reminders'],
      });
      expect(prefs.json().categories).toContainEqual({ id: 'reminders', muted: true });
      await u.call('POST', `${u.p}/reminders`, {
        title: 'Bandelettes',
        kind: 'custom',
        firstAt: new Date(now.getTime() - 30_000).toISOString(),
      });
      await notifier.tick(now);
      await t.app.services.pushDispatcher.deliverDue(500);
      expect(t.push.sent.filter((s) => s.token === token)).toHaveLength(1);
      expect((await u.call('GET', '/v1/notifications?unread=true')).json().unread).toBe(1);
    });

    it('notifications : un jeton refusé désactive l’appareil, un échec temporaire est relancé', async () => {
      const u = await owner();
      const dead = EXPO_TOKEN();
      const flaky = EXPO_TOKEN();
      for (const token of [dead, flaky]) {
        await u.call('POST', '/v1/me/push-devices', { platform: 'expo', token });
      }
      t.push.failures.set(dead, { ok: false, permanent: true, error: 'expo DeviceNotRegistered' });
      t.push.failures.set(flaky, { ok: false, permanent: false, error: 'expo 503' });
      await t.app.services.notifications.notify({
        userId: u.userId,
        category: 'account',
        kind: 'test',
        title: 'Test',
        dedupeKey: `test:${u.userId}`,
      });
      await t.app.services.pushDispatcher.deliverDue(500);
      const devices = (await u.call('GET', '/v1/me/push-devices')).json().devices;
      expect(devices).toHaveLength(2);
      const deliveries = await t.db.notificationDelivery.findMany({
        where: { notification: { userId: u.userId } },
        include: { device: true },
      });
      const byToken = (hashPart: boolean) =>
        deliveries.find((d) => (d.device.disabledAt !== null) === hashPart)!;
      expect(byToken(true).status).toBe('DEAD');
      expect(byToken(false)).toMatchObject({ status: 'FAILED', attempts: 1 });

      // Le fournisseur revient : la relance aboutit.
      t.push.failures.delete(flaky);
      await t.db.notificationDelivery.updateMany({
        where: { id: byToken(false).id },
        data: { nextAttemptAt: new Date(0) },
      });
      await t.app.services.pushDispatcher.deliverDue(500);
      expect(
        (await t.db.notificationDelivery.findUniqueOrThrow({ where: { id: byToken(false).id } }))
          .status,
      ).toBe('SENT');

      // Web Push : seuls les services push des navigateurs sont acceptés (pas d'adresse interne).
      const ssrf = await u.call('POST', '/v1/me/push-devices', {
        platform: 'web',
        subscription: {
          endpoint: 'https://169.254.169.254/latest/meta-data',
          keys: { p256dh: 'x', auth: 'y' },
        },
      });
      expect(ssrf.statusCode).toBe(400);
      expect(ssrf.json().error.code).toBe('PUSH_ENDPOINT');
    });

    it('écritures rejouables : Idempotency-Key', async () => {
      const u = await owner();
      const key = randomUUID();
      const send = (body: object) =>
        t.app.inject({
          method: 'POST',
          url: `${u.p}/supplies`,
          headers: { ...u.headers, 'idempotency-key': key },
          payload: body,
        });
      const body = { name: 'Réservoirs', category: 'pump-consumable', quantity: 10 };
      const first = await send(body);
      const retry = await send(body);
      expect(first.statusCode).toBe(201);
      expect(retry.statusCode).toBe(201);
      expect(retry.headers['idempotent-replayed']).toBe('true');
      expect(retry.json().id).toBe(first.json().id);
      expect(await t.db.supplyItem.count({ where: { profileId: u.profileId } })).toBe(1);

      const reused = await send({ ...body, quantity: 11 });
      expect(reused.statusCode).toBe(422);
      expect(reused.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');

      // La clé est propre au compte : un autre compte peut utiliser la même.
      const other = await owner();
      const elsewhere = await t.app.inject({
        method: 'POST',
        url: `${other.p}/supplies`,
        headers: { ...other.headers, 'idempotency-key': key },
        payload: body,
      });
      expect(elsewhere.statusCode).toBe(201);
      expect(elsewhere.headers['idempotent-replayed']).toBeUndefined();
    });
  },
);
