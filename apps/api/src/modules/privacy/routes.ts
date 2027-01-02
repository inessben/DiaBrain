import { accessLogQuerySchema, consentPurposeSchema, consentUpdateSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

/**
 * Protection des données du compte connecté : consentements et journal d'accès.
 * Accessible sans consentement en vigueur (c'est ici qu'on le donne ou le renouvelle).
 */
export async function privacyRoutes(app: FastifyInstance) {
  const { privacy } = app.services;
  app.addHook('preHandler', app.authenticateAccount);

  app.get('/me/consents', async (req) => privacy.consents(req.user.sub));

  app.put('/me/consents/:purpose', async (req) => {
    const { purpose } = z.object({ purpose: consentPurposeSchema }).parse(req.params);
    return privacy.update(req.user.sub, purpose, consentUpdateSchema.parse(req.body));
  });

  app.get('/me/access-log', async (req) =>
    privacy.accessLog(req.user.sub, accessLogQuerySchema.parse(req.query)),
  );
}
