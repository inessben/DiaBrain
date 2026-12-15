import { idSchema, scanApplySchema, scanRequestSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { profileParams } from '../profiles/routes.js';

const docParams = profileParams.extend({ id: idSchema });

/** Brain Scan : analyse d'un document DiaVault, relecture, puis report vers les modules. */
export async function scanRoutes(app: FastifyInstance) {
  const { scan } = app.services;
  app.addHook('preHandler', app.authenticate);
  const base = '/profiles/:profileId/vault/documents/:id/scan';

  app.post(base, async (req) => {
    const { profileId, id } = docParams.parse(req.params);
    return scan.scan(req.user.sub, profileId, id, scanRequestSchema.parse(req.body).text);
  });

  app.get(base, async (req) => {
    const { profileId, id } = docParams.parse(req.params);
    return scan.get(req.user.sub, profileId, id);
  });

  app.post(`${base}/apply`, async (req) => {
    const { profileId, id } = docParams.parse(req.params);
    return scan.apply(req.user.sub, profileId, id, scanApplySchema.parse(req.body ?? {}));
  });
}
