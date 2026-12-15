import { idSchema, reminderSchema, upcomingRemindersQuerySchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { parsePatch } from '../../lib/validation.js';
import { profileParams } from '../profiles/routes.js';

const itemParams = profileParams.extend({ id: idSchema });

export async function reminderRoutes(app: FastifyInstance) {
  const { reminders } = app.services;
  app.addHook('preHandler', app.authenticate);
  const base = '/profiles/:profileId/reminders';

  app.get(base, async (req) => {
    const { profileId } = profileParams.parse(req.params);
    return { reminders: await reminders.list(req.user.sub, profileId) };
  });

  app.get(`${base}/upcoming`, async (req) => {
    const { profileId } = profileParams.parse(req.params);
    return {
      occurrences: await reminders.upcoming(
        req.user.sub,
        profileId,
        upcomingRemindersQuerySchema.parse(req.query),
      ),
    };
  });

  app.post(base, async (req, reply) => {
    const { profileId } = profileParams.parse(req.params);
    reply.status(201);
    return reminders.create(req.user.sub, profileId, reminderSchema.parse(req.body));
  });

  app.patch(`${base}/:id`, async (req) => {
    const { profileId, id } = itemParams.parse(req.params);
    return reminders.update(req.user.sub, profileId, id, parsePatch(reminderSchema, req.body));
  });

  app.delete(`${base}/:id`, async (req, reply) => {
    const { profileId, id } = itemParams.parse(req.params);
    await reminders.delete(req.user.sub, profileId, id);
    reply.status(204);
  });
}
