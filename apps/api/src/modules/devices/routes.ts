import {
  countryCodeSchema,
  idSchema,
  profileDeviceCreateSchema,
  profileDeviceSchema,
} from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parsePatch } from '../../lib/validation.js';
import { profileParams } from '../profiles/routes.js';

const deviceParams = profileParams.extend({ id: idSchema });

/** Mon matériel : appareils du catalogue ou personnalisés, et leurs compatibilités. */
export async function deviceRoutes(app: FastifyInstance) {
  const { devices } = app.services;
  app.addHook('preHandler', app.authenticate);
  const base = '/profiles/:profileId/devices';

  app.get(base, async (req) => ({
    devices: await devices.list(req.user.sub, profileParams.parse(req.params).profileId),
  }));

  app.post(base, async (req, reply) => {
    reply.status(201);
    return devices.create(
      req.user.sub,
      profileParams.parse(req.params).profileId,
      profileDeviceCreateSchema.parse(req.body),
    );
  });

  app.get(`${base}/compatibility`, async (req) => {
    const { country } = z.object({ country: countryCodeSchema.optional() }).parse(req.query);
    return devices.compatibility(req.user.sub, profileParams.parse(req.params).profileId, country);
  });

  app.patch(`${base}/:id`, async (req) => {
    const { profileId, id } = deviceParams.parse(req.params);
    return devices.update(req.user.sub, profileId, id, parsePatch(profileDeviceSchema, req.body));
  });

  app.delete(`${base}/:id`, async (req, reply) => {
    const { profileId, id } = deviceParams.parse(req.params);
    await devices.delete(req.user.sub, profileId, id);
    reply.status(204);
  });
}
