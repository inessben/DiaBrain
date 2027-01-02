import { z } from 'zod';
import type { Plan } from './plans.js';
import { dateSchema } from './schemas/common.js';

/**
 * Abonnement DiaBrain+.
 *
 * Le paiement est délégué aux fournisseurs (App Store, Google Play, Stripe pour le web) :
 * DiaBrain ne voit jamais de moyen de paiement. Chaque fournisseur notifie l'API d'un état
 * d'abonnement ; l'offre du compte en est déduite (`entitlementFrom`). L'essai gratuit et les
 * abonnements offerts sont gérés par DiaBrain lui-même (fournisseur `diabrain`).
 */
export const SUBSCRIPTION_PROVIDERS = ['diabrain', 'app-store', 'google-play', 'stripe'] as const;
export type SubscriptionProvider = (typeof SUBSCRIPTION_PROVIDERS)[number];

/** Fournisseurs externes : seul le fournisseur peut résilier ou modifier l'abonnement. */
export const EXTERNAL_PROVIDERS = ['app-store', 'google-play', 'stripe'] as const;
export type ExternalProvider = (typeof EXTERNAL_PROVIDERS)[number];

export const SUBSCRIPTION_STATUSES = [
  'trialing', // essai gratuit en cours
  'active', // payé, renouvelé automatiquement
  'past-due', // échec de paiement : DiaBrain+ maintenu pendant le délai de grâce
  'canceled', // résilié : DiaBrain+ jusqu'à la fin de la période payée
  'expired', // terminé
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const BILLING_PERIODS = ['monthly', 'yearly', 'trial', 'offered'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];

export const BILLING_PERIOD_LABELS: Record<BillingPeriod, string> = {
  monthly: 'Mensuel',
  yearly: 'Annuel',
  trial: 'Essai gratuit',
  offered: 'Offert',
};

export interface SubscriptionState {
  status: SubscriptionStatus;
  currentPeriodEnd: Date;
}

export interface Entitlement {
  plan: Plan;
  /** Fin des droits DiaBrain+ ; null en offre gratuite. */
  expiresAt: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Date jusqu'à laquelle un abonnement ouvre DiaBrain+ (null : aucun droit). */
export function grantsUntil(sub: SubscriptionState, graceDays: number): Date | null {
  switch (sub.status) {
    case 'trialing':
    case 'active':
    case 'canceled':
      return sub.currentPeriodEnd;
    case 'past-due':
      return new Date(sub.currentPeriodEnd.getTime() + graceDays * DAY_MS);
    case 'expired':
      return null;
  }
}

/**
 * Droits d'un compte à partir de tous ses abonnements : DiaBrain+ tant qu'au moins un
 * abonnement en ouvre les droits, jusqu'à la plus lointaine des échéances.
 */
export function entitlementFrom(
  subs: readonly SubscriptionState[],
  now = new Date(),
  graceDays = 7,
): Entitlement {
  let until: Date | null = null;
  for (const sub of subs) {
    const end = grantsUntil(sub, graceDays);
    if (end && end > now && (!until || end > until)) until = end;
  }
  return until ? { plan: 'plus', expiresAt: until } : { plan: 'free', expiresAt: null };
}

/**
 * Notification d'un fournisseur de paiement, normalisée. Un adaptateur par fournisseur
 * (notifications App Store Server v2, Google RTDN, webhooks Stripe) traduit ses événements
 * dans ce format, puis l'envoie signé à `POST /v1/billing/events`.
 * L'état est complet (instantané) : rejouer ou recevoir dans le désordre est sans effet.
 */
export const billingEventSchema = z.object({
  /** Identifiant unique de l'événement chez le fournisseur (idempotence). */
  id: z.string().min(1).max(200),
  provider: z.enum(EXTERNAL_PROVIDERS),
  occurredAt: dateSchema,
  subscription: z.object({
    externalId: z.string().min(1).max(200),
    /** Compte DiaBrain, transmis au fournisseur à l'achat (appAccountToken, client_reference_id…). */
    userId: z.string().min(1).max(100),
    status: z.enum(SUBSCRIPTION_STATUSES),
    period: z.enum(['monthly', 'yearly']),
    currentPeriodEnd: dateSchema,
    cancelAtPeriodEnd: z.boolean().default(false),
  }),
});
export type BillingEvent = z.infer<typeof billingEventSchema>;
