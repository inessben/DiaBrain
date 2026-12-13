import { idSchema, supplyItemSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { parsePatch } from '../../lib/validation.js';
import { profileParams } from '../profiles/routes.js';

const itemParams = profileParams.extend({ id: idSchema });

export async function supplyRoutes(app: FastifyInstance) {
  const { supplies } = app.services;
  app.addHook('preHandler', app.authenticate);
  const base = '/profiles/:profileId/supplies';

  app.get(base, async (req) => {
    const { profileId } = profileParams.parse(req.params);
    return { supplies: await supplies.list(req.user.sub, profileId) };
  });

  app.post(base, async (req, reply) => {
    const { profileId } = profileParams.parse(req.params);
    reply.status(201);
    return supplies.create(req.user.sub, profileId, supplyItemSchema.parse(req.body));
  });

  app.patch(`${base}/:id`, async (req) => {
    const { profileId, id } = itemParams.parse(req.params);
    return supplies.update(req.user.sub, profileId, id, parsePatch(supplyItemSchema, req.body));
  });

  app.delete(`${base}/:id`, async (req, reply) => {
    const { profileId, id } = itemParams.parse(req.params);
    await supplies.delete(req.user.sub, profileId, id);
    reply.status(204);
  });
}
