import { billingEventSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { badRequest } from '../../lib/errors.js';

/** Abonnement du compte connecté : offre, essai, résiliation, quotas. */
export async function subscriptionRoutes(app: FastifyInstance) {
  const { subscriptions } = app.services;
  app.addHook('preHandler', app.authenticateAccount);

  app.get('/me/subscription', async (req) => subscriptions.summary(req.user.sub));
  app.get('/me/usage', async (req) => subscriptions.usage(req.user.sub));

  app.post('/me/subscription/trial', async (req, reply) => {
    reply.status(201);
    return subscriptions.startTrial(req.user.sub);
  });

  app.post('/me/subscription/cancel', async (req) => subscriptions.cancel(req.user.sub));
  app.post('/me/subscription/resume', async (req) => subscriptions.resume(req.user.sub));
}

/**
 * Notifications des fournisseurs de paiement, normalisées par un adaptateur (voir
 * `billingEventSchema`) et signées : HMAC-SHA256 du corps brut, en-tête
 * `x-diabrain-signature: t=<horodatage unix>,v1=<hex>`. Désactivé sans BILLING_WEBHOOK_SECRET.
 */
export async function billingWebhookRoutes(app: FastifyInstance) {
  const { subscriptions } = app.services;

  // Corps brut conservé : la signature porte sur les octets reçus, pas sur un JSON reformaté.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) =>
    done(null, body),
  );

  app.post('/billing/events', async (req) => {
    const raw = typeof req.body === 'string' ? req.body : '';
    const header = req.headers['x-diabrain-signature'];
    subscriptions.verifySignature(raw, Array.isArray(header) ? header[0] : header);
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw badRequest('INVALID_JSON', 'Corps JSON invalide.');
    }
    return subscriptions.applyEvent(billingEventSchema.parse(json));
  });
}
