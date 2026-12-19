import { BENEFICIARY_KINDS, idSchema, profileTransferSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { profileParams } from '../profiles/routes.js';

const idParams = z.object({ id: idSchema });
const acceptSchema = z.object({ kind: z.enum(BENEFICIARY_KINDS).optional() });

/** Bénéficiaires (titulaire ou partagés), droits effectifs et transferts entre comptes. */
export async function beneficiaryRoutes(app: FastifyInstance) {
  const { beneficiaries } = app.services;
  app.addHook('preHandler', app.authenticate);

  app.get('/beneficiaries', async (req) => beneficiaries.list(req.user.sub));

  app.get('/profiles/:profileId/permissions', async (req) =>
    beneficiaries.permissions(req.user.sub, profileParams.parse(req.params).profileId),
  );

  app.post('/profiles/:profileId/transfer', async (req, reply) => {
    reply.status(201);
    return beneficiaries.requestTransfer(
      req.user.sub,
      profileParams.parse(req.params).profileId,
      profileTransferSchema.parse(req.body),
    );
  });

  app.get('/transfers', async (req) => ({
    transfers: await beneficiaries.transfers(req.user.sub),
  }));

  app.post('/transfers/:id/accept', async (req) =>
    beneficiaries.acceptTransfer(
      req.user.sub,
      idParams.parse(req.params).id,
      acceptSchema.parse(req.body ?? {}).kind,
    ),
  );

  app.post('/transfers/:id/decline', async (req, reply) => {
    await beneficiaries.declineTransfer(req.user.sub, idParams.parse(req.params).id);
    reply.status(204);
  });

  app.delete('/transfers/:id', async (req, reply) => {
    await beneficiaries.cancelTransfer(req.user.sub, idParams.parse(req.params).id);
    reply.status(204);
  });
}
