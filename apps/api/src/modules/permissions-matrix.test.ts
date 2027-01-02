import {
  FEATURE_IDS,
  SHAREABLE_FEATURES,
  TERMS_VERSION,
  type AccessLevel,
  type FeatureId,
  type ShareableFeature,
} from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, hasTestDb, signUp } from '../test/helpers.js';

/**
 * Matrice des droits : chaque route d'un profil, appelée par chaque type d'accès.
 *
 * Les règles attendues sont écrites ici en clair, sans passer par `core/permissions` : une
 * erreur dans les règles partagées ne peut pas valider son propre test. Une route de profil
 * ajoutée sans ligne dans `ROUTES` fait échouer le premier test.
 */
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
type Need = [FeatureId, 'read' | 'write' | 'manage'];

interface Route {
  method: Method;
  path: string;
  /** Droits exigés, tous nécessaires ; `any` : au moins une fonctionnalité lisible. */
  needs: Need[] | 'any' | 'owner';
  ok: number;
  /** Objet créé pour l'appel, dont l'identifiant remplace `:id`. */
  target?: (db: PrismaClient, profileId: string) => Promise<Record<string, string>>;
  body?: object;
}

const supply = async (db: PrismaClient, profileId: string) => ({
  id: (
    await db.supplyItem.create({
      data: { profileId, name: 'Capteur', category: 'SENSOR', quantity: 5 },
    })
  ).id,
});
const bag = async (db: PrismaClient, profileId: string) => {
  const { id: supplyItemId } = await supply(db, profileId);
  const b = await db.bag.create({
    data: {
      profileId,
      name: 'Sport',
      activity: 'SPORT',
      items: { create: [{ label: 'Capteur', requiredQuantity: 1, supplyItemId }] },
    },
    include: { items: true },
  });
  return { id: b.id, itemId: b.items[0]!.id };
};
const reminder = async (db: PrismaClient, profileId: string) => ({
  id: (
    await db.reminder.create({
      data: { profileId, title: 'Rappel', kind: 'ROUTINE', firstAt: new Date(), active: false },
    })
  ).id,
});
const trip = async (db: PrismaClient, profileId: string) => ({
  id: (
    await db.trip.create({
      data: {
        profileId,
        destination: 'Lisbonne',
        startDate: new Date('2030-01-01'),
        endDate: new Date('2030-01-05'),
      },
    })
  ).id,
});
const doc = async (db: PrismaClient, profileId: string) => ({
  id: (
    await db.vaultDocument.create({
      data: {
        profileId,
        title: 'Ordonnance',
        kind: 'PRESCRIPTION',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        storageKey: `test/${randomUUID()}`,
        uploadedAt: new Date(),
        processingStatus: 'READY',
        scanStatus: 'DONE',
        scanResult: { supplies: [] },
      },
    })
  ).id,
});
const device = async (db: PrismaClient, profileId: string) => ({
  id: (
    await db.profileDevice.create({
      data: { profileId, kind: 'CGM_SENSOR', brand: 'Marque', model: 'Modèle', custom: true },
    })
  ).id,
});
const emergencyShare = async (db: PrismaClient, profileId: string) => ({
  id: (
    await db.emergencyShare.create({
      data: { profileId, label: 'École', tokenHash: randomUUID() },
    })
  ).id,
});
const member = async (db: PrismaClient, profileId: string) => ({
  id: (
    await db.circleMember.create({
      data: {
        profileId,
        invitedEmail: `${randomUUID()}@test.local`,
        role: 'VIEWER',
        sharedFeatures: ['stocks'],
      },
    })
  ).id,
});

const P = '/v1/profiles/:profileId';
const ROUTES: Route[] = [
  { method: 'GET', path: P, needs: [['my-brain', 'read']], ok: 200 },
  {
    method: 'PATCH',
    path: P,
    needs: [['my-brain', 'manage']],
    ok: 200,
    body: { notes: 'Essai' },
  },
  { method: 'DELETE', path: P, needs: 'owner', ok: 204 },
  { method: 'GET', path: `${P}/permissions`, needs: 'any', ok: 200 },
  { method: 'GET', path: `${P}/brain`, needs: 'any', ok: 200 },
  { method: 'GET', path: '/v1/sync/profiles/:profileId/snapshot', needs: 'any', ok: 200 },
  {
    method: 'POST',
    path: `${P}/transfer`,
    needs: 'owner',
    ok: 201,
    body: { email: 'destinataire@test.local', keepAccess: true },
  },
  { method: 'GET', path: `${P}/timeline`, needs: [['timeline', 'read']], ok: 200 },

  { method: 'GET', path: `${P}/emergency-card`, needs: [['emergency-card', 'read']], ok: 200 },
  {
    method: 'PUT',
    path: `${P}/emergency-card`,
    needs: [['emergency-card', 'write']],
    ok: 200,
    body: { displayName: 'Camille' },
  },
  {
    method: 'GET',
    path: `${P}/emergency-card/shares`,
    needs: [['emergency-card', 'manage']],
    ok: 200,
  },
  {
    method: 'POST',
    path: `${P}/emergency-card/shares`,
    needs: [['emergency-card', 'manage']],
    ok: 201,
    body: { label: 'École' },
  },
  {
    method: 'DELETE',
    path: `${P}/emergency-card/shares/:id`,
    needs: [['emergency-card', 'manage']],
    ok: 204,
    target: emergencyShare,
  },

  { method: 'GET', path: `${P}/supplies`, needs: [['stocks', 'read']], ok: 200 },
  {
    method: 'POST',
    path: `${P}/supplies`,
    needs: [['stocks', 'write']],
    ok: 201,
    body: { name: 'Aiguilles', category: 'pen-needle', quantity: 3 },
  },
  {
    method: 'PATCH',
    path: `${P}/supplies/:id`,
    needs: [['stocks', 'write']],
    ok: 200,
    target: supply,
    body: { name: 'Autre' },
  },
  {
    method: 'DELETE',
    path: `${P}/supplies/:id`,
    needs: [['stocks', 'write']],
    ok: 204,
    target: supply,
  },
  {
    method: 'GET',
    path: `${P}/supplies/:id/movements`,
    needs: [['stocks', 'read']],
    ok: 200,
    target: supply,
  },
  {
    method: 'POST',
    path: `${P}/supplies/:id/movements`,
    needs: [['stocks', 'write']],
    ok: 200,
    target: supply,
    body: { delta: -1, reason: 'use' },
  },

  { method: 'GET', path: `${P}/bags`, needs: [['smart-bags', 'read']], ok: 200 },
  {
    method: 'POST',
    path: `${P}/bags`,
    needs: [['smart-bags', 'write']],
    ok: 201,
    body: { name: 'École', activity: 'school' },
  },
  { method: 'GET', path: `${P}/bags/:id`, needs: [['smart-bags', 'read']], ok: 200, target: bag },
  {
    method: 'PATCH',
    path: `${P}/bags/:id`,
    needs: [['smart-bags', 'write']],
    ok: 200,
    target: bag,
    body: { name: 'Autre' },
  },
  {
    method: 'DELETE',
    path: `${P}/bags/:id`,
    needs: [['smart-bags', 'write']],
    ok: 204,
    target: bag,
  },
  {
    method: 'PATCH',
    path: `${P}/bags/:id/items/:itemId`,
    needs: [['ready-check', 'write']],
    ok: 200,
    target: bag,
    body: { packedQuantity: 1 },
  },
  {
    method: 'POST',
    path: `${P}/bags/:id/ready-check`,
    needs: [['ready-check', 'write']],
    ok: 200,
    target: bag,
  },
  {
    method: 'POST',
    path: `${P}/bags/:id/reset`,
    needs: [
      ['ready-check', 'write'],
      ['stocks', 'write'],
    ],
    ok: 200,
    target: bag,
    body: { returnToStock: true },
  },
  {
    method: 'POST',
    path: `${P}/bags/:id/refill`,
    needs: [
      ['ready-check', 'write'],
      ['stocks', 'write'],
    ],
    ok: 200,
    target: bag,
  },

  { method: 'GET', path: `${P}/reminders`, needs: [['reminders', 'read']], ok: 200 },
  { method: 'GET', path: `${P}/reminders/upcoming`, needs: [['reminders', 'read']], ok: 200 },
  {
    method: 'POST',
    path: `${P}/reminders`,
    needs: [['reminders', 'write']],
    ok: 201,
    body: { title: 'Essai', kind: 'routine', firstAt: '2030-01-01T08:00:00Z', active: false },
  },
  {
    method: 'PATCH',
    path: `${P}/reminders/:id`,
    needs: [['reminders', 'write']],
    ok: 200,
    target: reminder,
    body: { title: 'Autre' },
  },
  {
    method: 'DELETE',
    path: `${P}/reminders/:id`,
    needs: [['reminders', 'write']],
    ok: 204,
    target: reminder,
  },

  { method: 'GET', path: `${P}/trips`, needs: [['dia-travel', 'read']], ok: 200 },
  {
    method: 'POST',
    path: `${P}/trips`,
    needs: [['dia-travel', 'write']],
    ok: 201,
    body: { destination: 'Rome', startDate: '2030-02-01', endDate: '2030-02-03' },
  },
  {
    method: 'PATCH',
    path: `${P}/trips/:id`,
    needs: [['dia-travel', 'write']],
    ok: 200,
    target: trip,
    body: { destination: 'Naples' },
  },
  {
    method: 'DELETE',
    path: `${P}/trips/:id`,
    needs: [['dia-travel', 'write']],
    ok: 204,
    target: trip,
  },
  {
    method: 'GET',
    path: `${P}/trips/:id/plan`,
    needs: [['dia-travel', 'read']],
    ok: 200,
    target: trip,
  },
  {
    method: 'POST',
    path: `${P}/trips/:id/prepare`,
    needs: [
      ['dia-travel', 'write'],
      ['smart-bags', 'write'],
    ],
    ok: 200,
    target: trip,
  },

  { method: 'GET', path: `${P}/vault/documents`, needs: [['dia-vault', 'read']], ok: 200 },
  {
    method: 'POST',
    path: `${P}/vault/documents`,
    needs: [['dia-vault', 'write']],
    ok: 201,
    body: { title: 'PAI', kind: 'school-plan', mimeType: 'application/pdf', sizeBytes: 100 },
  },
  {
    method: 'POST',
    path: `${P}/vault/documents/:id/complete`,
    needs: [['dia-vault', 'write']],
    ok: 200,
    target: doc,
  },
  {
    method: 'GET',
    path: `${P}/vault/documents/:id/download`,
    needs: [['dia-vault', 'read']],
    ok: 200,
    target: doc,
  },
  {
    method: 'PATCH',
    path: `${P}/vault/documents/:id`,
    needs: [['dia-vault', 'write']],
    ok: 200,
    target: doc,
    body: { title: 'Autre' },
  },
  {
    method: 'DELETE',
    path: `${P}/vault/documents/:id`,
    needs: [['dia-vault', 'write']],
    ok: 204,
    target: doc,
  },
  {
    method: 'POST',
    path: `${P}/vault/documents/:id/scan`,
    needs: [
      ['brain-scan', 'write'],
      ['dia-vault', 'write'],
    ],
    ok: 200,
    target: doc,
    body: { text: 'Capteur de glucose, 2 boîtes' },
  },
  {
    method: 'GET',
    path: `${P}/vault/documents/:id/scan`,
    needs: [
      ['brain-scan', 'read'],
      ['dia-vault', 'read'],
    ],
    ok: 200,
    target: doc,
  },
  {
    method: 'POST',
    path: `${P}/vault/documents/:id/scan/apply`,
    needs: [
      ['brain-scan', 'write'],
      ['dia-vault', 'write'],
    ],
    ok: 200,
    target: doc,
    body: { supplies: [], updateDocument: true },
  },

  { method: 'GET', path: `${P}/devices`, needs: [['equipment-catalog', 'read']], ok: 200 },
  {
    method: 'GET',
    path: `${P}/devices/compatibility`,
    needs: [['equipment-catalog', 'read']],
    ok: 200,
  },
  {
    method: 'POST',
    path: `${P}/devices`,
    needs: [['equipment-catalog', 'write']],
    ok: 201,
    body: { kind: 'cgm-sensor', brand: 'Marque', model: 'Modèle' },
  },
  {
    method: 'PATCH',
    path: `${P}/devices/:id`,
    needs: [['equipment-catalog', 'write']],
    ok: 200,
    target: device,
    body: { notes: 'Essai' },
  },
  {
    method: 'DELETE',
    path: `${P}/devices/:id`,
    needs: [['equipment-catalog', 'write']],
    ok: 204,
    target: device,
  },

  { method: 'GET', path: `${P}/circle`, needs: 'owner', ok: 200 },
  { method: 'GET', path: `${P}/circle/activity`, needs: 'owner', ok: 200 },
  {
    method: 'POST',
    path: `${P}/circle`,
    needs: 'owner',
    ok: 201,
    body: { email: 'nouveau@test.local', role: 'viewer', sharedFeatures: ['stocks'] },
  },
  {
    method: 'PATCH',
    path: `${P}/circle/:id`,
    needs: 'owner',
    ok: 200,
    target: member,
    body: { role: 'helper' },
  },
  { method: 'DELETE', path: `${P}/circle/:id`, needs: 'owner', ok: 204, target: member },
];

/** DiaBrain+ : ce que l'offre gratuite ne laisse que consulter. */
const PLUS_ONLY: FeatureId[] = ['brain-scan', 'dia-travel', 'dia-circle', 'parent-mode'];
const RANK = { none: 0, read: 1, write: 2, manage: 3 } as const;

interface Actor {
  name: string;
  /** Offre du titulaire et nature du bénéficiaire au moment de l'appel. */
  ownerPlan?: 'FREE';
  child?: boolean;
  consentWithdrawn?: boolean;
  /** Absent : le titulaire ; null : compte sans lien ; 'none' : sans session. */
  share?: {
    role: 'VIEWER' | 'HELPER' | 'GUARDIAN';
    read: readonly ShareableFeature[];
    write: readonly ShareableFeature[];
    state?: 'expired' | 'revoked' | 'pending';
  } | null;
  anonymous?: boolean;
  level: (feature: FeatureId) => AccessLevel;
}

const all = SHAREABLE_FEATURES;
const shared = (f: FeatureId, level: AccessLevel): AccessLevel =>
  (all as readonly string[]).includes(f) ? level : 'none';
const nothing = () => 'none' as const;

const ACTORS: Actor[] = [
  { name: 'titulaire DiaBrain+', level: () => 'manage' },
  {
    name: 'titulaire en offre gratuite',
    ownerPlan: 'FREE',
    level: (f) => (PLUS_ONLY.includes(f) ? 'read' : 'manage'),
  },
  {
    name: 'titulaire en offre gratuite, pour son enfant',
    ownerPlan: 'FREE',
    child: true,
    level: (f) => (f === 'emergency-card' ? 'manage' : 'read'),
  },
  {
    name: 'proche en lecture seule',
    share: { role: 'VIEWER', read: all, write: [] },
    level: (f) => shared(f, 'read'),
  },
  {
    name: 'aidant',
    share: { role: 'HELPER', read: all, write: all },
    level: (f) => shared(f, 'write'),
  },
  {
    name: 'tuteur',
    share: { role: 'GUARDIAN', read: all, write: all },
    level: (f) => shared(f, 'manage'),
  },
  {
    name: 'aidant limité (stocks modifiables, sacs visibles)',
    share: { role: 'HELPER', read: ['stocks', 'smart-bags'], write: ['stocks'] },
    level: (f) => (f === 'stocks' ? 'write' : f === 'smart-bags' ? 'read' : 'none'),
  },
  {
    name: 'partage échu',
    share: { role: 'GUARDIAN', read: all, write: all, state: 'expired' },
    level: nothing,
  },
  {
    name: 'partage révoqué',
    share: { role: 'GUARDIAN', read: all, write: all, state: 'revoked' },
    level: nothing,
  },
  {
    name: 'invitation non acceptée',
    share: { role: 'GUARDIAN', read: all, write: all, state: 'pending' },
    level: nothing,
  },
  {
    name: 'tuteur, titulaire repassé en offre gratuite',
    ownerPlan: 'FREE',
    share: { role: 'GUARDIAN', read: all, write: all },
    level: nothing,
  },
  {
    name: 'tuteur, consentement du titulaire retiré',
    consentWithdrawn: true,
    share: { role: 'GUARDIAN', read: all, write: all },
    level: nothing,
  },
  { name: 'compte sans lien', share: null, level: nothing },
  { name: 'sans session', share: null, anonymous: true, level: nothing },
];

function expected(route: Route, actor: Actor): number {
  if (actor.anonymous) return 401;
  const owner = actor.share === undefined;
  if (route.needs === 'owner') {
    if (!owner) return 404;
    // Inviter un proche : quota nul en offre gratuite.
    const invite = route.method === 'POST' && route.path.endsWith('/circle');
    return invite && actor.ownerPlan === 'FREE' ? 402 : route.ok;
  }
  if (route.needs === 'any') {
    return FEATURE_IDS.some((f) => actor.level(f) !== 'none') ? route.ok : 404;
  }
  // Premier droit manquant, dans l'ordre : c'est lui qui donne la réponse.
  for (const [feature, need] of route.needs) {
    const level = actor.level(feature);
    if (level === 'none') return 404;
    if (RANK[level] < RANK[need]) return owner ? 402 : 403;
  }
  return route.ok;
}

describe.skipIf(!hasTestDb)('matrice des droits', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  it('couvre toutes les routes d’un profil', () => {
    const declared = new Set(ROUTES.map((r) => `${r.method} ${r.path}`));
    const exposed = t.routes.filter((r) => r.includes('/:profileId') && !r.startsWith('HEAD'));
    expect(exposed.length).toBeGreaterThan(40);
    expect(exposed.filter((r) => !declared.has(r))).toEqual([]);
    expect([...declared].filter((r) => !exposed.includes(r))).toEqual([]);
  });

  it.concurrent.each(ACTORS.map((a) => [a.name, a] as const))(
    '%s',
    async (_name, actor) => {
      const owner = await signUp(t.app, { plan: 'PLUS', db: t.db });
      const caller = actor.share === undefined ? owner : await signUp(t.app);
      const { id: ownerId } = await t.db.user.findUniqueOrThrow({ where: { email: owner.email } });
      const { id: callerId } = await t.db.user.findUniqueOrThrow({
        where: { email: caller.email },
      });
      const createProfile = async () => {
        const profile = await t.db.profile.create({
          data: {
            ownerId,
            firstName: 'Camille',
            kind: actor.child ? 'CHILD' : 'SELF',
            isManagedChild: actor.child ?? false,
            emergencyCard: { create: { displayName: 'Camille', condition: 'Diabète de type 1' } },
          },
        });
        if (actor.share) {
          const past = new Date(Date.now() - 1000);
          await t.db.circleMember.create({
            data: {
              profileId: profile.id,
              invitedEmail: caller.email,
              userId: callerId,
              role: actor.share.role,
              sharedFeatures: [...actor.share.read],
              writeFeatures: [...actor.share.write],
              acceptedAt: actor.share.state === 'pending' ? null : past,
              revokedAt: actor.share.state === 'revoked' ? past : null,
              expiresAt: actor.share.state === 'expired' ? past : null,
            },
          });
        }
        return profile.id;
      };
      await t.db.user.update({
        where: { id: ownerId },
        data: {
          ...(actor.ownerPlan && { plan: actor.ownerPlan }),
          ...(actor.consentWithdrawn && { termsAcceptedAt: null, termsVersion: TERMS_VERSION }),
        },
      });

      let profileId = await createProfile();
      const wrong: string[] = [];
      for (const route of ROUTES) {
        const params = { profileId, ...(await route.target?.(t.db, profileId)) };
        const url = Object.entries(params).reduce(
          (path, [k, v]) => path.replace(new RegExp(`:${k}(?=/|$)`), v),
          route.path,
        );
        const res = await t.app.inject({
          method: route.method,
          url,
          ...(!actor.anonymous && { headers: caller.headers }),
          ...(route.body && { payload: route.body }),
        });
        const want = expected(route, actor);
        if (res.statusCode !== want) {
          wrong.push(`${route.method} ${route.path} : ${res.statusCode}, attendu ${want}`);
        }
        if (route.method === 'DELETE' && route.path === P && res.statusCode === 204) {
          profileId = await createProfile();
        }
      }
      expect(wrong).toEqual([]);
    },
    60_000,
  );
});
