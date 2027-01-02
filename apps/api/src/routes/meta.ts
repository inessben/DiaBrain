import type { FastifyInstance } from 'fastify';
import {
  BENEFICIARY_KIND_LABELS,
  CIRCLE_ROLE_LABELS,
  CIRCLE_ROLES,
  FEATURES,
  LOCALES,
  MEDICAL_DISCLAIMER,
  PLAN_LABELS,
  PLAN_SUMMARIES,
  PLANS,
  RELATION_KIND_LABELS,
  SHAREABLE_FEATURES,
  featuresForPlan,
  jsonLimits,
  planComparison,
  regionDirectory,
} from '@diabrain/core';
import { z } from 'zod';

/** Routes publiques décrivant le produit : utilisées par les clients au démarrage. */
export async function metaRoutes(app: FastifyInstance) {
  // Vivacité : le processus répond (sonde « liveness »).
  app.get('/health', async () => ({ status: 'ok' }));

  // Disponibilité : la base répond (sonde « readiness » du load balancer).
  app.get('/health/ready', async (_req, reply) => {
    try {
      await app.db.$queryRaw`SELECT 1`;
      return { status: 'ok' };
    } catch {
      return reply.status(503).send({ status: 'unavailable' });
    }
  });

  app.get('/v1/features', async () => ({ features: FEATURES, disclaimer: MEDICAL_DISCLAIMER }));

  // Choix de la région : régions du monde et pays, noms dans la langue demandée.
  app.get('/v1/regions', async (req) => {
    const { locale } = z.object({ locale: z.enum(LOCALES).default('fr') }).parse(req.query);
    return { regions: regionDirectory(locale) };
  });

  // Offres Free et DiaBrain+ : fonctionnalités, limites (null : illimité), comparatif.
  // Les prix viennent des boutiques (App Store, Google Play, Stripe), pas de l'API.
  app.get('/v1/plans', async () => ({
    plans: PLANS.map((plan) => ({
      id: plan,
      label: PLAN_LABELS[plan],
      summary: PLAN_SUMMARIES[plan],
      limits: jsonLimits(plan),
      features: featuresForPlan(plan),
    })),
    comparison: planComparison(),
    trialDays: app.env.PLUS_TRIAL_DAYS,
  }));

  // Vocabulaire du partage : rôles, fonctionnalités partageables, relations, bénéficiaires.
  app.get('/v1/sharing/options', async () => ({
    roles: CIRCLE_ROLES.map((id) => ({ id, label: CIRCLE_ROLE_LABELS[id] })),
    shareableFeatures: SHAREABLE_FEATURES,
    relationKinds: Object.entries(RELATION_KIND_LABELS).map(([id, label]) => ({ id, label })),
    beneficiaryKinds: Object.entries(BENEFICIARY_KIND_LABELS).map(([id, label]) => ({ id, label })),
  }));
}
