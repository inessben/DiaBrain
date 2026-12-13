import { emergencyCardSchema, idSchema, profileSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parsePatch } from '../../lib/validation.js';

export const profileParams = z.object({ profileId: idSchema });

export async function profileRoutes(app: FastifyInstance) {
  const { profiles } = app.services;
  app.addHook('preHandler', app.authenticate);

  app.get('/profiles', async (req) => ({ profiles: await profiles.list(req.user.sub) }));

  app.post('/profiles', async (req, reply) => {
    reply.status(201);
    return profiles.create(req.user.sub, profileSchema.parse(req.body));
  });

  app.get('/profiles/:profileId', async (req) =>
    profiles.get(req.user.sub, profileParams.parse(req.params).profileId),
  );

  app.patch('/profiles/:profileId', async (req) =>
    profiles.update(
      req.user.sub,
      profileParams.parse(req.params).profileId,
      parsePatch(profileSchema, req.body),
    ),
  );

  app.delete('/profiles/:profileId', async (req, reply) => {
    await profiles.delete(req.user.sub, profileParams.parse(req.params).profileId);
    reply.status(204);
  });

  app.get('/profiles/:profileId/emergency-card', async (req) =>
    profiles.getEmergencyCard(req.user.sub, profileParams.parse(req.params).profileId),
  );

  app.put('/profiles/:profileId/emergency-card', async (req) =>
    profiles.putEmergencyCard(
      req.user.sub,
      profileParams.parse(req.params).profileId,
      emergencyCardSchema.parse(req.body),
    ),
  );
}
