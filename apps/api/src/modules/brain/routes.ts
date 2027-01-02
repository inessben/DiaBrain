import type { FastifyInstance } from 'fastify';
import { profileParams } from '../profiles/routes.js';

/** Mon Brain (accueil d'un profil) et Mode parent (vue d'ensemble des enfants suivis). */
export async function brainRoutes(app: FastifyInstance) {
  const { brain } = app.services;
  app.addHook('preHandler', app.authenticate);

  app.get('/profiles/:profileId/brain', async (req) =>
    brain.summary(req.user.sub, profileParams.parse(req.params).profileId),
  );

  app.get('/parent/overview', async (req) => brain.parentOverview(req.user.sub));
}
