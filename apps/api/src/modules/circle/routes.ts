import { circleInviteSchema, circleUpdateSchema, idSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parsePatch } from '../../lib/validation.js';
import { profileParams } from '../profiles/routes.js';

const memberParams = profileParams.extend({ id: idSchema });
const idParams = z.object({ id: idSchema });

export async function circleRoutes(app: FastifyInstance) {
  const { circle } = app.services;
  app.addHook('preHandler', app.authenticate);
  const base = '/profiles/:profileId/circle';

  // Côté titulaire du profil.
  app.get(base, async (req) => {
    const { profileId } = profileParams.parse(req.params);
    return { members: await circle.list(req.user.sub, profileId) };
  });

  app.post(base, async (req, reply) => {
    const { profileId } = profileParams.parse(req.params);
    reply.status(201);
    return circle.invite(req.user.sub, profileId, circleInviteSchema.parse(req.body));
  });

  // Journal des consultations et modifications faites par les proches.
  app.get(`${base}/activity`, async (req) => {
    const { profileId } = profileParams.parse(req.params);
    return { activity: await circle.activity(req.user.sub, profileId) };
  });

  app.patch(`${base}/:id`, async (req) => {
    const { profileId, id } = memberParams.parse(req.params);
    return circle.update(req.user.sub, profileId, id, parsePatch(circleUpdateSchema, req.body));
  });

  app.delete(`${base}/:id`, async (req, reply) => {
    const { profileId, id } = memberParams.parse(req.params);
    await circle.revoke(req.user.sub, profileId, id);
    reply.status(204);
  });

  // Vue d'ensemble : ce que je partage et ce qui m'est partagé.
  app.get('/sharing', async (req) => circle.overview(req.user.sub));

  // Côté proche invité.
  app.get('/circle/invitations', async (req) => ({
    invitations: await circle.invitations(req.user.sub),
  }));

  app.post('/circle/invitations/:id/accept', async (req) =>
    circle.accept(req.user.sub, idParams.parse(req.params).id),
  );

  app.delete('/circle/memberships/:id', async (req, reply) => {
    await circle.leave(req.user.sub, idParams.parse(req.params).id);
    reply.status(204);
  });
}
