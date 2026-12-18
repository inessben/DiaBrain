import { regionChoiceSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

export async function accountRoutes(app: FastifyInstance) {
  const { account } = app.services;
  app.addHook('preHandler', app.authenticate);

  app.get('/me', async (req) => account.me(req.user.sub));

  app.get('/me/export', async (req, reply) => {
    reply.header('Content-Disposition', 'attachment; filename="diabrain-export.json"');
    return account.export(req.user.sub);
  });

  app.put('/me/region', async (req) =>
    account.setRegion(req.user.sub, regionChoiceSchema.parse(req.body).country),
  );

  app.delete('/me', async (req, reply) => {
    const { password } = z.object({ password: z.string().min(1).max(128) }).parse(req.body);
    await account.delete(req.user.sub, password);
    reply.status(204);
  });
}
