import type { FastifyInstance } from 'fastify';
import {
  FEATURES,
  MEDICAL_DISCLAIMER,
  PLAN_LABELS,
  PLAN_LIMITS,
  PLANS,
  featuresForPlan,
} from '@diabrain/core';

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

  app.get('/v1/plans', async () => ({
    plans: PLANS.map((plan) => ({
      id: plan,
      label: PLAN_LABELS[plan],
      // JSON ne sait pas représenter Infinity : null signifie « illimité ».
      limits: Object.fromEntries(
        Object.entries(PLAN_LIMITS[plan]).map(([k, v]) => [k, Number.isFinite(v) ? v : null]),
      ),
      features: featuresForPlan(plan),
    })),
  }));
}
