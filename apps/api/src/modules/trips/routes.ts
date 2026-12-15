import { idSchema, tripFieldsSchema, tripSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { parsePatch } from '../../lib/validation.js';
import { profileParams } from '../profiles/routes.js';

const itemParams = profileParams.extend({ id: idSchema });

export async function tripRoutes(app: FastifyInstance) {
  const { trips } = app.services;
  app.addHook('preHandler', app.authenticate);
  const base = '/profiles/:profileId/trips';

  app.get(base, async (req) => {
    const { profileId } = profileParams.parse(req.params);
    return { trips: await trips.list(req.user.sub, profileId) };
  });

  app.post(base, async (req, reply) => {
    const { profileId } = profileParams.parse(req.params);
    reply.status(201);
    return trips.create(req.user.sub, profileId, tripSchema.parse(req.body));
  });

  app.patch(`${base}/:id`, async (req) => {
    const { profileId, id } = itemParams.parse(req.params);
    return trips.update(req.user.sub, profileId, id, parsePatch(tripFieldsSchema, req.body));
  });

  app.delete(`${base}/:id`, async (req, reply) => {
    const { profileId, id } = itemParams.parse(req.params);
    await trips.delete(req.user.sub, profileId, id);
    reply.status(204);
  });

  app.get(`${base}/:id/plan`, async (req) => {
    const { profileId, id } = itemParams.parse(req.params);
    return trips.plan(req.user.sub, profileId, id);
  });

  app.post(`${base}/:id/prepare`, async (req) => {
    const { profileId, id } = itemParams.parse(req.params);
    return trips.prepare(req.user.sub, profileId, id);
  });
}
