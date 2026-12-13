import { FEATURES, type FeatureId } from './features.js';

/** Modèle freemium : offre gratuite et abonnement DiaBrain+. */
export const PLANS = ['free', 'plus'] as const;
export type Plan = (typeof PLANS)[number];

export const PLAN_LABELS: Record<Plan, string> = {
  free: 'Gratuit',
  plus: 'DiaBrain+',
};

export interface PlanLimits {
  /** Nombre maximal de sacs (Smart Bags). */
  maxBags: number;
  /** Espace DiaVault en mégaoctets. */
  vaultStorageMb: number;
  /** Nombre maximal de rappels actifs. */
  maxActiveReminders: number;
  /** Nombre maximal de proches dans DiaCircle. */
  maxCircleMembers: number;
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: { maxBags: 2, vaultStorageMb: 100, maxActiveReminders: 5, maxCircleMembers: 0 },
  plus: {
    maxBags: Number.POSITIVE_INFINITY,
    vaultStorageMb: 5_000,
    maxActiveReminders: Number.POSITIVE_INFINITY,
    maxCircleMembers: 10,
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
