import { idSchema, vaultDocumentSchema, vaultUploadSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { parsePatch } from '../../lib/validation.js';
import { profileParams } from '../profiles/routes.js';

const docParams = profileParams.extend({ id: idSchema });

export async function vaultRoutes(app: FastifyInstance) {
  const { vault } = app.services;
  app.addHook('preHandler', app.authenticate);
  const base = '/profiles/:profileId/vault/documents';

  app.get(base, async (req) => {
    const { profileId } = profileParams.parse(req.params);
    return { documents: await vault.list(req.user.sub, profileId) };
  });

  app.post(base, async (req, reply) => {
    const { profileId } = profileParams.parse(req.params);
    reply.status(201);
    return vault.createUpload(req.user.sub, profileId, vaultUploadSchema.parse(req.body));
  });

  app.post(`${base}/:id/complete`, async (req) => {
    const { profileId, id } = docParams.parse(req.params);
    return vault.complete(req.user.sub, profileId, id);
  });

  app.get(`${base}/:id/download`, async (req) => {
    const { profileId, id } = docParams.parse(req.params);
    return vault.download(req.user.sub, profileId, id);
  });

  app.patch(`${base}/:id`, async (req) => {
    const { profileId, id } = docParams.parse(req.params);
    return vault.update(req.user.sub, profileId, id, parsePatch(vaultDocumentSchema, req.body));
  });

  app.delete(`${base}/:id`, async (req, reply) => {
    const { profileId, id } = docParams.parse(req.params);
    await vault.delete(req.user.sub, profileId, id);
    reply.status(204);
  });
}
