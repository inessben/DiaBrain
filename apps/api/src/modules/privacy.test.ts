import * as core from '@diabrain/core';
import { CONSENT_VERSIONS, OUT_OF_SCOPE_FIELD } from '@diabrain/core';
import { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createTestApp, hasTestDb, signUp } from '../test/helpers.js';

const HEALTH = CONSENT_VERSIONS['health-data'];

/**
 * Protection des données : consentements, journal d'accès, export et effacement ; périmètre
 * non médical du modèle de données.
 */
describe.skipIf(!hasTestDb)('protection des données', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  async function owner(plan: 'FREE' | 'PLUS' = 'PLUS') {
    const user = await signUp(t.app, { plan, db: t.db });
    const profile = (await user.call('POST', '/v1/profiles', { firstName: 'Alex' })).json();
    return { ...user, profileId: profile.id as string, p: `/v1/profiles/${profile.id}` };
  }

  async function shareWith(from: Awaited<ReturnType<typeof owner>>) {
    const to = await signUp(t.app);
    const res = await from.call('POST', `${from.p}/circle`, {
      email: to.email,
      role: 'viewer',
      sharedFeatures: ['stocks'],
    });
    expect(res.statusCode).toBe(201);
    const id = res.json().id as string;
    if (res.json().status === 'pending') {
      expect((await to.call('POST', `/v1/circle/invitations/${id}/accept`)).statusCode).toBe(200);
    }
    return to;
  }

  describe('consentements', () => {
    it('l’inscription enregistre la preuve du consentement ; les e-mails produit sont facultatifs', async () => {
      const u = await signUp(t.app);
      const res = await u.call('GET', '/v1/me/consents');
      expect(res.statusCode).toBe(200);
      const { consents, history, disclaimer } = res.json();
      expect(disclaimer).toBe(core.MEDICAL_DISCLAIMER);
      expect(consents).toEqual([
        expect.objectContaining({
          purpose: 'health-data',
          required: true,
          granted: true,
          upToDate: true,
          version: HEALTH,
        }),
        expect.objectContaining({ purpose: 'product-news', required: false, granted: false }),
      ]);
      expect(history).toHaveLength(2);
      expect((await u.call('GET', '/v1/me')).json().healthConsent).toBe(true);
    });

    it('retrait : service, partages, notifications et lien d’urgence suspendus ; rien n’est effacé', async () => {
      const alice = await owner();
      await alice.call('POST', `${alice.p}/supplies`, {
        name: 'Capteurs',
        category: 'sensor',
        quantity: 3,
      });
      await alice.call('PUT', `${alice.p}/emergency-card`, { displayName: 'Alex' });
      const { path } = (
        await alice.call('POST', `${alice.p}/emergency-card/shares`, { label: 'Écran' })
      ).json();
      const bob = await shareWith(alice);
      expect((await bob.call('GET', `${alice.p}/supplies`)).statusCode).toBe(200);

      const withdrawn = await alice.call('PUT', '/v1/me/consents/health-data', { granted: false });
      expect(withdrawn.statusCode).toBe(200);
      expect(withdrawn.json().consents[0]).toMatchObject({ granted: false, upToDate: false });

      // Le titulaire : 403 CONSENT_REQUIRED sur les données, effet immédiat (même jeton).
      const blocked = await alice.call('GET', `${alice.p}/supplies`);
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json().error.code).toBe('CONSENT_REQUIRED');
      // Gestion du compte toujours possible : compte, export, sessions, consentements.
      expect((await alice.call('GET', '/v1/me')).json().healthConsent).toBe(false);
      expect((await alice.call('GET', '/v1/me/export')).statusCode).toBe(200);
      expect((await alice.call('GET', '/v1/auth/sessions')).statusCode).toBe(200);
      // Les proches et le lien public : comme si le profil n'existait pas.
      expect((await bob.call('GET', `${alice.p}/supplies`)).statusCode).toBe(404);
      expect((await t.app.inject({ method: 'GET', url: path })).statusCode).toBe(404);
      const { profileRecipients } = await import('../services/notification-policy.js');
      expect(await profileRecipients(t.db, alice.profileId, 'stocks')).toEqual([]);

      // Nouvel accord : il porte sur le texte en vigueur.
      const stale = await alice.call('PUT', '/v1/me/consents/health-data', {
        granted: true,
        version: '2020-01',
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().error.code).toBe('CONSENT_VERSION_OUTDATED');
      await alice.call('PUT', '/v1/me/consents/health-data', { granted: true, version: HEALTH });
      const supplies = (await alice.call('GET', `${alice.p}/supplies`)).json();
      expect(JSON.stringify(supplies)).toContain('Capteurs');
      expect((await bob.call('GET', `${alice.p}/supplies`)).statusCode).toBe(200);
      expect((await t.app.inject({ method: 'GET', url: path })).statusCode).toBe(200);

      const { history } = (await alice.call('GET', '/v1/me/consents')).json();
      expect(history.filter((h: { purpose: string }) => h.purpose === 'health-data')).toHaveLength(
        3,
      );
    });

    it('nouvelle version des conditions : nouvel accord exigé', async () => {
      const u = await owner();
      // Simule une version antérieure acceptée : sur le compte et dans le journal.
      const { id } = await t.db.user.update({
        where: { email: u.email },
        data: { termsVersion: '2025-01' },
      });
      await t.db.consentRecord.updateMany({
        where: { userId: id, purpose: 'health-data' },
        data: { version: '2025-01' },
      });
      const consents = (await u.call('GET', '/v1/me/consents')).json().consents;
      expect(consents[0]).toMatchObject({ granted: true, upToDate: false, version: '2025-01' });
      const res = await u.call('GET', `${u.p}/supplies`);
      expect(res.json().error.code).toBe('CONSENT_REQUIRED');
      await u.call('PUT', '/v1/me/consents/health-data', { granted: true, version: HEALTH });
      expect((await u.call('GET', `${u.p}/supplies`)).statusCode).toBe(200);
    });

    it('accord facultatif réversible ; une demande identique ne duplique pas le journal', async () => {
      const u = await signUp(t.app);
      const body = { granted: true, version: CONSENT_VERSIONS['product-news'] };
      await u.call('PUT', '/v1/me/consents/product-news', body);
      const again = await u.call('PUT', '/v1/me/consents/product-news', body);
      expect(again.json().consents[1]).toMatchObject({ granted: true, upToDate: true });
      expect(again.json().history).toHaveLength(3);
      expect(
        (await u.call('PUT', '/v1/me/consents/product-news', { granted: false })).json().consents[1]
          .granted,
      ).toBe(false);
      expect((await u.call('PUT', '/v1/me/consents/tracking', body)).statusCode).toBe(400);
      expect(
        (await u.call('PUT', '/v1/me/consents/product-news', { granted: true })).statusCode,
      ).toBe(400);
    });
  });

  it('journal d’accès : accès des proches et sécurité du compte, sans contenu', async () => {
    const alice = await owner();
    const bob = await shareWith(alice);
    await bob.call('GET', `${alice.p}/supplies`);
    await alice.call('GET', `${alice.p}/supplies`);

    const { entries, nextBefore } = (await alice.call('GET', '/v1/me/access-log')).json();
    expect(nextBefore).toBeNull();
    const byBob = entries.find((e: { actor: { type: string } }) => e.actor.type === 'member');
    expect(byBob).toMatchObject({
      action: 'read-shared',
      entity: 'stocks',
      profile: { id: alice.profileId, firstName: 'Alex' },
      actor: { name: bob.email },
    });
    // Ses propres consultations n'y figurent pas ; ses événements de compte, si.
    expect(
      entries.some(
        (e: { actor: { type: string }; profile: unknown }) =>
          e.actor.type === 'self' && e.profile !== null,
      ),
    ).toBe(false);
    expect(entries.some((e: { action: string }) => e.action === 'verify-email')).toBe(true);
    // Bob ne voit pas les accès aux données d'Alice.
    const bobLog = (await bob.call('GET', '/v1/me/access-log')).json().entries;
    expect(bobLog.every((e: { profile: unknown }) => e.profile === null)).toBe(true);

    const page = (await alice.call('GET', '/v1/me/access-log?limit=1')).json();
    expect(page.entries).toHaveLength(1);
    expect(page.nextBefore).not.toBeNull();
  });

  it('export : complet, sans secret, téléchargement des fichiers indiqué, audité', async () => {
    const alice = await owner();
    await shareWith(alice);
    await alice.call('POST', `${alice.p}/vault/documents`, {
      title: 'Ordonnance',
      kind: 'prescription',
      mimeType: 'application/pdf',
      sizeBytes: 100,
    });
    const res = await alice.call('GET', '/v1/me/export');
    expect(res.headers['content-disposition']).toContain('attachment');
    const data = res.json();
    expect(data.format).toEqual({ name: 'diabrain-export', version: 2 });
    expect(data.disclaimer).toBe(core.MEDICAL_DISCLAIMER);
    expect(data.user.consents.length).toBeGreaterThanOrEqual(2);
    expect(data.user.profiles[0].documents[0].download).toMatch(
      new RegExp(`^/v1/profiles/${alice.profileId}/vault/documents/[^/]+/download$`),
    );
    expect(Array.isArray(data.accessLog)).toBe(true);
    for (const secret of ['passwordHash', 'tokenHash', 'storageKey', 'tokenSealed']) {
      expect(res.body).not.toContain(`"${secret}"`);
    }
    const log = (await alice.call('GET', '/v1/me/access-log')).json().entries;
    expect(log[0]).toMatchObject({ action: 'export', actor: { type: 'self' } });
  });

  it('effacement : fichiers, données et traces dérivées ; confirmation par mot de passe', async () => {
    const alice = await owner();
    const bob = await shareWith(alice);
    const created = await alice.call('POST', `${alice.p}/vault/documents`, {
      title: 'Ordonnance',
      kind: 'prescription',
      mimeType: 'application/pdf',
      sizeBytes: 100,
    });
    const docId = created.json().document.id as string;
    const { storageKey } = await t.db.vaultDocument.findUniqueOrThrow({ where: { id: docId } });
    t.storage.put(storageKey, 100);
    const bobUser = await t.db.user.findUniqueOrThrow({ where: { email: bob.email } });
    const aliceUser = await t.db.user.findUniqueOrThrow({ where: { email: alice.email } });
    // Traces sans clé étrangère : notification reçue par un proche, événement, rejeu.
    await t.db.notification.create({
      data: {
        userId: bobUser.id,
        profileId: alice.profileId,
        category: 'stocks',
        kind: 'test',
        title: 'Capteurs bientôt épuisés',
        dedupeKey: `privacy-test:${alice.profileId}`,
      },
    });
    await t.db.outboxEvent.create({
      data: { type: 'test', profileId: alice.profileId, payload: {}, pending: [] },
    });
    await t.db.idempotencyRecord.create({
      data: {
        userId: aliceUser.id,
        key: 'k',
        requestHash: '0'.repeat(64),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });

    const wrong = await t.app.inject({
      method: 'DELETE',
      url: '/v1/me',
      headers: alice.headers,
      payload: { password: 'mauvais-mot-de-passe' },
    });
    expect(wrong.statusCode).toBe(401);

    const res = await t.app.inject({
      method: 'DELETE',
      url: '/v1/me',
      headers: alice.headers,
      payload: { password: alice.password },
    });
    expect(res.statusCode).toBe(204);
    expect(t.storage.files.has(storageKey)).toBe(false);
    expect(await t.db.profile.count({ where: { id: alice.profileId } })).toBe(0);
    expect(await t.db.notification.count({ where: { profileId: alice.profileId } })).toBe(0);
    expect(await t.db.outboxEvent.count({ where: { profileId: alice.profileId } })).toBe(0);
    expect(await t.db.idempotencyRecord.count({ where: { userId: aliceUser.id } })).toBe(0);
    expect(await t.db.consentRecord.count({ where: { userId: aliceUser.id } })).toBe(0);
    // Le jeton d'accès encore valide ne donne plus rien.
    expect((await alice.call('GET', `${alice.p}/supplies`)).statusCode).toBe(401);
    expect((await bob.call('GET', `${alice.p}/supplies`)).statusCode).toBe(404);
  });
});

/** Clés de premier niveau d'un schéma zod objet (éventuellement raffiné ou optionnel). */
function objectKeys(schema: unknown): string[] {
  let s = schema as z.ZodType;
  for (let i = 0; i < 5 && s; i++) {
    if (s instanceof z.ZodObject) return Object.keys(s.shape);
    const def = (s as { def?: { innerType?: z.ZodType; in?: z.ZodType; schema?: z.ZodType } }).def;
    s = (def?.innerType ?? def?.in ?? def?.schema) as z.ZodType;
  }
  return [];
}

describe('périmètre : assistant d’organisation, jamais de décision médicale', () => {
  it('aucun modèle de données ne porte de dose, de glycémie ni de paramètre de traitement', () => {
    const offending = Prisma.dmmf.datamodel.models.flatMap((m) =>
      [m.name, ...m.fields.map((f) => f.name)]
        .filter((name) => OUT_OF_SCOPE_FIELD.test(name))
        .map((name) => `${m.name}.${name}`),
    );
    expect(offending).toEqual([]);
  });

  it('aucun schéma d’entrée n’accepte de tels champs', () => {
    const schemas = Object.entries(core).filter(([, v]) => v instanceof z.ZodType);
    expect(schemas.length).toBeGreaterThan(20);
    const offending = schemas.flatMap(([name, schema]) =>
      objectKeys(schema)
        .filter((key) => OUT_OF_SCOPE_FIELD.test(key))
        .map((key) => `${name}.${key}`),
    );
    expect(offending).toEqual([]);
  });

  it('le motif reconnaît bien le vocabulaire visé', () => {
    for (const name of ['insulinDose', 'bolusUnits', 'basalRate', 'glucoseTarget', 'carbRatio']) {
      expect(OUT_OF_SCOPE_FIELD.test(name)).toBe(true);
    }
    for (const name of ['diagnosisYear', 'quantity', 'expiresAt', 'dailyUsage']) {
      expect(OUT_OF_SCOPE_FIELD.test(name)).toBe(false);
    }
  });
});
