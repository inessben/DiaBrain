import { MAX_QUANTITY, bagResetSchema, bagSchema, idSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parsePatch } from '../../lib/validation.js';
import { profileParams } from '../profiles/routes.js';

const bagParams = profileParams.extend({ id: idSchema });
const itemParams = bagParams.extend({ itemId: idSchema });

export async function bagRoutes(app: FastifyInstance) {
  const { bags } = app.services;
  app.addHook('preHandler', app.authenticate);
  const base = '/profiles/:profileId/bags';

  app.get(base, async (req) => {
    const { profileId } = profileParams.parse(req.params);
    return { bags: await bags.list(req.user.sub, profileId) };
  });

  app.post(base, async (req, reply) => {
    const { profileId } = profileParams.parse(req.params);
    reply.status(201);
    return bags.create(req.user.sub, profileId, bagSchema.parse(req.body));
  });

  app.get(`${base}/:id`, async (req) => {
    const { profileId, id } = bagParams.parse(req.params);
    return bags.get(req.user.sub, profileId, id);
  });

  app.patch(`${base}/:id`, async (req) => {
    const { profileId, id } = bagParams.parse(req.params);
    return bags.update(req.user.sub, profileId, id, parsePatch(bagSchema, req.body));
  });

  app.delete(`${base}/:id`, async (req, reply) => {
    const { profileId, id } = bagParams.parse(req.params);
    await bags.delete(req.user.sub, profileId, id);
    reply.status(204);
  });

  app.patch(`${base}/:id/items/:itemId`, async (req) => {
    const { profileId, id, itemId } = itemParams.parse(req.params);
    const { packedQuantity } = z
      .object({ packedQuantity: z.number().int().min(0).max(MAX_QUANTITY) })
      .parse(req.body);
    return bags.pack(req.user.sub, profileId, id, itemId, packedQuantity);
  });

  app.post(`${base}/:id/ready-check`, async (req) => {
    const { profileId, id } = bagParams.parse(req.params);
    return bags.check(req.user.sub, profileId, id);
  });

  app.post(`${base}/:id/reset`, async (req) => {
    const { profileId, id } = bagParams.parse(req.params);
    const { returnToStock } = bagResetSchema.parse(req.body ?? {});
    return bags.reset(req.user.sub, profileId, id, returnToStock);
  });

  app.post(`${base}/:id/refill`, async (req) => {
    const { profileId, id } = bagParams.parse(req.params);
    return bags.refill(req.user.sub, profileId, id);
  });
}
