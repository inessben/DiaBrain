import { idSchema, relationInviteSchema, relationUpdateSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const idParams = z.object({ id: idSchema });

/** Relations entre comptes (co-parent, conjoint, famille, aidant). */
export async function relationRoutes(app: FastifyInstance) {
  const { relations } = app.services;
  app.addHook('preHandler', app.authenticate);

  app.get('/relations', async (req) => ({ relations: await relations.list(req.user.sub) }));

  app.post('/relations', async (req, reply) => {
    reply.status(201);
    return relations.invite(req.user.sub, relationInviteSchema.parse(req.body));
  });

  app.post('/relations/:id/accept', async (req) =>
    relations.accept(req.user.sub, idParams.parse(req.params).id),
  );

  app.post('/relations/:id/decline', async (req, reply) => {
    await relations.decline(req.user.sub, idParams.parse(req.params).id);
    reply.status(204);
  });

  app.patch('/relations/:id', async (req) =>
    relations.update(
      req.user.sub,
      idParams.parse(req.params).id,
      relationUpdateSchema.parse(req.body).kind,
    ),
  );

  app.delete('/relations/:id', async (req, reply) => {
    await relations.end(req.user.sub, idParams.parse(req.params).id);
    reply.status(204);
  });
}
