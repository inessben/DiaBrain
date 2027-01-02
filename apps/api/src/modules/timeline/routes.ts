import { FEATURE_IDS, dateSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { profileParams } from '../profiles/routes.js';

const query = z.object({
  before: dateSchema.optional(),
  cursor: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  feature: z.enum(FEATURE_IDS).optional(),
});

export async function timelineRoutes(app: FastifyInstance) {
  const { timeline } = app.services;
  app.addHook('preHandler', app.authenticate);

  app.get('/profiles/:profileId/timeline', async (req) => {
    const { profileId } = profileParams.parse(req.params);
    return timeline.list(req.user.sub, profileId, query.parse(req.query));
  });
}
