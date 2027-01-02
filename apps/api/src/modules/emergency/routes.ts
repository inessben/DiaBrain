import { emergencyShareSchema, idSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { profileParams } from '../profiles/routes.js';

const shareParams = profileParams.extend({ id: idSchema });
const tokenParams = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/) });

/** Liens d'accès rapide à la carte d'urgence (titulaire) et consultation publique. */
export async function emergencyRoutes(app: FastifyInstance) {
  const { emergency } = app.services;
  const base = '/profiles/:profileId/emergency-card/shares';
  const auth = { preHandler: app.authenticate };

  app.get(base, auth, async (req) => ({
    shares: await emergency.listShares(req.user.sub, profileParams.parse(req.params).profileId),
  }));

  app.post(base, auth, async (req, reply) => {
    reply.status(201);
    return emergency.createShare(
      req.user.sub,
      profileParams.parse(req.params).profileId,
      emergencyShareSchema.parse(req.body),
    );
  });

  app.delete(`${base}/:id`, auth, async (req, reply) => {
    const { profileId, id } = shareParams.parse(req.params);
    await emergency.revokeShare(req.user.sub, profileId, id);
    reply.status(204);
  });

  // Public : lu par un tiers (secours, école) qui scanne le QR code. Limite renforcée.
  app.get(
    '/emergency/:token',
    { config: { rateLimit: { max: app.env.AUTH_RATE_LIMIT_MAX * 3, timeWindow: '1 minute' } } },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Robots-Tag', 'noindex, nofollow');
      return emergency.publicCard(tokenParams.parse(req.params).token);
    },
  );
}
