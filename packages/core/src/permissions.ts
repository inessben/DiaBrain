import { FEATURE_IDS, type FeatureId } from './features.js';
import { hasFeature, type Plan } from './plans.js';

/**
 * Bénéficiaire : la personne vivant avec un DT1 dont le compte organise le quotidien.
 * - self     : le titulaire du compte lui-même (un seul par compte) ;
 * - child    : un enfant suivi en Mode parent ;
 * - relative : un autre proche aidé (parent âgé, conjoint…), géré comme un enfant.
 */
export const BENEFICIARY_KINDS = ['self', 'child', 'relative'] as const;
export type BeneficiaryKind = (typeof BENEFICIARY_KINDS)[number];

export const BENEFICIARY_KIND_LABELS: Record<BeneficiaryKind, string> = {
  self: 'Moi',
  child: 'Enfant',
  relative: 'Proche aidé',
};

/**
 * Rôles DiaCircle d'un proche sur un bénéficiaire :
 * - viewer   : consulte ce qui est partagé ;
 * - helper   : consulte et modifie les fonctionnalités partagées en écriture ;
 * - guardian : comme helper, et gère le bénéficiaire (informations du profil, liens de carte
 *              d'urgence) sur ces fonctionnalités. Pensé pour un co-parent ou un tuteur.
 * Supprimer le bénéficiaire, gérer ses partages et le transférer restent réservés au titulaire.
 */
export const CIRCLE_ROLES = ['viewer', 'helper', 'guardian'] as const;
export type CircleRole = (typeof CIRCLE_ROLES)[number];

export const CIRCLE_ROLE_LABELS: Record<CircleRole, string> = {
  viewer: 'Lecture seule',
  helper: 'Aidant',
  guardian: 'Tuteur / co-parent',
};

/** Niveaux d'accès, du plus faible au plus fort. */
export const ACCESS_LEVELS = ['none', 'read', 'write', 'manage'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

const RANK: Record<AccessLevel, number> = { none: 0, read: 1, write: 2, manage: 3 };
export const atLeast = (level: AccessLevel, min: AccessLevel) => RANK[level] >= RANK[min];

/**
 * Fonctionnalités partageables. DiaCircle (gérer les partages) et le Mode parent (vue de
 * tous les enfants du compte) ne se délèguent pas.
 */
export const SHAREABLE_FEATURES = FEATURE_IDS.filter(
  (f): f is Exclude<FeatureId, 'dia-circle' | 'parent-mode'> =>
    f !== 'dia-circle' && f !== 'parent-mode',
);
export type ShareableFeature = (typeof SHAREABLE_FEATURES)[number];

/** Une fonctionnalité n'a pas de sens sans celles dont elle lit les données. */
export const FEATURE_DEPENDENCIES: Partial<Record<FeatureId, readonly ShareableFeature[]>> = {
  'ready-check': ['smart-bags'],
  'brain-scan': ['dia-vault'],
};

/**
 * Le Mode parent couvre la gestion des bénéficiaires autres que soi : en offre gratuite,
 * ils restent consultables mais ne sont plus modifiables, sauf leur carte d'urgence.
 */
const ALWAYS_WRITABLE: readonly FeatureId[] = ['emergency-card'];

export interface ShareInput {
  role: CircleRole;
  sharedFeatures: readonly ShareableFeature[];
  /** Sous-ensemble modifiable. Absent : tout ce qui est partagé, sauf pour un viewer. */
  writeFeatures?: readonly ShareableFeature[] | undefined;
}

export type ShareProblem = 'VIEWER_CANNOT_WRITE' | 'WRITE_NOT_SHARED';

export function validateShare(input: ShareInput): ShareProblem | null {
  if (!input.writeFeatures) return null;
  if (input.role === 'viewer' && input.writeFeatures.length > 0) return 'VIEWER_CANNOT_WRITE';
  if (input.writeFeatures.some((f) => !input.sharedFeatures.includes(f))) return 'WRITE_NOT_SHARED';
  return null;
}

function withDependencies(features: readonly ShareableFeature[]): ShareableFeature[] {
  const out = new Set<ShareableFeature>(features);
  for (const f of features) for (const dep of FEATURE_DEPENDENCIES[f] ?? []) out.add(dep);
  return SHAREABLE_FEATURES.filter((f) => out.has(f));
}

/**
 * Forme canonique d'un partage : dépendances ajoutées en lecture, écriture par défaut pour
 * helper et guardian (tout ce qui est partagé), jamais pour viewer.
 * Les dépendances d'une fonctionnalité modifiable restent en lecture seule.
 */
export function normalizeShare(input: ShareInput): {
  sharedFeatures: ShareableFeature[];
  writeFeatures: ShareableFeature[];
} {
  const sharedFeatures = withDependencies(input.sharedFeatures);
  const write =
    input.role === 'viewer' ? [] : (input.writeFeatures ?? input.sharedFeatures).slice();
  return {
    sharedFeatures,
    writeFeatures: SHAREABLE_FEATURES.filter((f) => write.includes(f)),
  };
}

/** Niveau du titulaire : tout en lecture ; l'écriture suit son offre (une baisse d'offre ne cache rien). */
export function ownerLevel(plan: Plan, feature: FeatureId, kind: BeneficiaryKind): AccessLevel {
  if (!hasFeature(plan, feature)) return 'read';
  if (kind !== 'self' && !hasFeature(plan, 'parent-mode') && !ALWAYS_WRITABLE.includes(feature)) {
    return 'read';
  }
  return 'manage';
}

export interface MemberShare {
  role: CircleRole;
  sharedFeatures: readonly string[];
  writeFeatures: readonly string[];
}

/**
 * Niveau d'un proche. Le partage est une fonctionnalité DiaBrain+ du titulaire : s'il repasse
 * en offre gratuite, ses partages sont suspendus (pas supprimés) et reprennent à l'abonnement.
 */
export function memberLevel(plan: Plan, feature: FeatureId, share: MemberShare): AccessLevel {
  if (!hasFeature(plan, 'dia-circle') || !hasFeature(plan, feature)) return 'none';
  if (!share.sharedFeatures.includes(feature)) return 'none';
  if (share.role === 'viewer' || !share.writeFeatures.includes(feature)) return 'read';
  return share.role === 'guardian' ? 'manage' : 'write';
}

export type PermissionMap = Record<FeatureId, AccessLevel>;

export function permissionMap(level: (feature: FeatureId) => AccessLevel): PermissionMap {
  return Object.fromEntries(FEATURE_IDS.map((f) => [f, level(f)])) as PermissionMap;
}
