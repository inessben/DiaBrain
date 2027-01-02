import { FEATURES, type FeatureId } from './features.js';

/** Modèle freemium : offre gratuite et abonnement DiaBrain+. */
export const PLANS = ['free', 'plus'] as const;
export type Plan = (typeof PLANS)[number];

export const PLAN_LABELS: Record<Plan, string> = {
  free: 'Gratuit',
  plus: 'DiaBrain+',
};

export const PLAN_SUMMARIES: Record<Plan, string> = {
  free: "L'essentiel pour s'organiser seul : stocks, sacs, rappels, coffre-fort et carte d'urgence.",
  plus:
    'Toute la famille et les proches : mode parent, partage avec les proches, voyages, ' +
    'analyse de documents, sans limite de sacs ni de rappels.',
};

export interface PlanLimits {
  /** Nombre maximal de bénéficiaires (profils) gérés par le compte. */
  maxProfiles: number;
  /** Nombre maximal de sacs (Smart Bags), par bénéficiaire. */
  maxBags: number;
  /** Espace DiaVault en mégaoctets, pour tout le compte. */
  vaultStorageMb: number;
  /** Nombre maximal de rappels manuels actifs, par bénéficiaire. */
  maxActiveReminders: number;
  /** Nombre maximal de proches dans DiaCircle, par bénéficiaire. */
  maxCircleMembers: number;
  /** Analyses Brain Scan par mois, pour tout le compte. */
  maxScansPerMonth: number;
}

export type QuotaKey = keyof PlanLimits;

/**
 * Portée d'un quota : le compte (tous bénéficiaires confondus) ou chaque bénéficiaire.
 * Les rappels automatiques et les liens de carte d'urgence ne sont jamais limités par l'offre :
 * la sécurité ne dépend pas de l'abonnement.
 */
export const QUOTA_SCOPE: Record<QuotaKey, 'account' | 'profile'> = {
  maxProfiles: 'account',
  maxBags: 'profile',
  vaultStorageMb: 'account',
  maxActiveReminders: 'profile',
  maxCircleMembers: 'profile',
  maxScansPerMonth: 'account',
};

export const QUOTA_LABELS: Record<QuotaKey, string> = {
  maxProfiles: 'Bénéficiaires',
  maxBags: 'Sacs par bénéficiaire',
  vaultStorageMb: 'Espace du coffre-fort (Mo)',
  maxActiveReminders: 'Rappels actifs par bénéficiaire',
  maxCircleMembers: 'Proches par bénéficiaire',
  maxScansPerMonth: 'Analyses de documents par mois',
};

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: {
    maxProfiles: 1,
    maxBags: 2,
    vaultStorageMb: 100,
    maxActiveReminders: 5,
    maxCircleMembers: 0,
    maxScansPerMonth: 0,
  },
  plus: {
    maxProfiles: 10,
    maxBags: Number.POSITIVE_INFINITY,
    vaultStorageMb: 5_000,
    maxActiveReminders: Number.POSITIVE_INFINITY,
    maxCircleMembers: 10,
    maxScansPerMonth: 100,
  },
};

const PLAN_RANK: Record<Plan, number> = { free: 0, plus: 1 };

export function hasFeature(plan: Plan, featureId: FeatureId): boolean {
  const feature = FEATURES.find((f) => f.id === featureId);
  if (!feature) return false;
  return PLAN_RANK[plan] >= PLAN_RANK[feature.minPlan];
}

export function featuresForPlan(plan: Plan): FeatureId[] {
  return FEATURES.filter((f) => hasFeature(plan, f.id)).map((f) => f.id);
}

/** JSON ne sait pas représenter Infinity : null signifie « illimité ». */
export const jsonLimit = (n: number): number | null => (Number.isFinite(n) ? n : null);

export function jsonLimits(plan: Plan): Record<QuotaKey, number | null> {
  return Object.fromEntries(
    Object.entries(PLAN_LIMITS[plan]).map(([k, v]) => [k, jsonLimit(v)]),
  ) as Record<QuotaKey, number | null>;
}

export interface QuotaStatus {
  used: number;
  /** null : illimité. */
  limit: number | null;
  remaining: number | null;
  /** Limite atteinte : toute nouvelle création est refusée (402). */
  reached: boolean;
  /** Au-delà de la limite (après un passage à l'offre gratuite) : rien n'est supprimé. */
  exceeded: boolean;
}

export function quotaStatus(limit: number, used: number): QuotaStatus {
  const finite = Number.isFinite(limit);
  return {
    used,
    limit: finite ? limit : null,
    remaining: finite ? Math.max(0, limit - used) : null,
    reached: used >= limit,
    exceeded: used > limit,
  };
}

/** Peut-on ajouter `amount` (1 objet, n octets…) sans dépasser la limite ? */
export function withinQuota(limit: number, used: number, amount = 1): boolean {
  return used + amount <= limit;
}

/** Comparatif des offres, tel qu'affiché sur la page d'abonnement. */
export function planComparison() {
  return {
    features: FEATURES.map((f) => ({
      id: f.id,
      name: f.name,
      summary: f.summary,
      plans: Object.fromEntries(PLANS.map((p) => [p, hasFeature(p, f.id)])) as Record<
        Plan,
        boolean
      >,
    })),
    quotas: (Object.keys(QUOTA_LABELS) as QuotaKey[]).map((key) => ({
      key,
      label: QUOTA_LABELS[key],
      scope: QUOTA_SCOPE[key],
      plans: Object.fromEntries(PLANS.map((p) => [p, jsonLimit(PLAN_LIMITS[p][key])])) as Record<
        Plan,
        number | null
      >,
    })),
  };
}

/**
 * Offre effective d'un compte. `User.plan` est un cache tenu à jour par les abonnements ;
 * `planExpiresAt` borne DiaBrain+ (fin d'essai, de période ou de délai de grâce) sans
 * dépendre d'une tâche planifiée : passé cette date, le compte est en offre gratuite.
 */
export function effectivePlan(
  account: { plan: Plan; planExpiresAt: Date | null },
  now = new Date(),
): Plan {
  if (account.plan === 'free') return 'free';
  if (account.planExpiresAt && account.planExpiresAt <= now) return 'free';
  return account.plan;
}
