import { syncQuerySchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { profileParams } from '../profiles/routes.js';

/** Synchronisation des appareils : instantané puis modifications depuis un curseur. */
export async function syncRoutes(app: FastifyInstance) {
  const { sync } = app.services;
  app.addHook('preHandler', app.authenticate);

  app.get('/sync/changes', async (req) =>
    sync.changes(req.user.sub, syncQuerySchema.parse(req.query)),
  );

  app.get('/sync/profiles/:profileId/snapshot', async (req) =>
    sync.profileSnapshot(req.user.sub, profileParams.parse(req.params).profileId),
  );
}
