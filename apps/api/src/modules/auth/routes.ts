import { loginSchema, refreshSchema, registerSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';

export async function authRoutes(app: FastifyInstance) {
  const { auth } = app.services;
  // Limite renforcée contre le bourrage d'identifiants et l'énumération.
  const config = { rateLimit: { max: app.env.AUTH_RATE_LIMIT_MAX, timeWindow: '1 minute' } };

  app.post('/auth/register', { config }, async (req, reply) => {
    reply.status(201);
    return auth.register(registerSchema.parse(req.body));
  });

  app.post('/auth/login', { config }, async (req) => auth.login(loginSchema.parse(req.body)));

  app.post('/auth/refresh', { config }, async (req) =>
    auth.refresh(refreshSchema.parse(req.body).refreshToken),
  );

  app.post('/auth/logout', async (req, reply) => {
    await auth.logout(refreshSchema.parse(req.body).refreshToken);
    reply.status(204);
  });

  app.post('/auth/logout-all', { preHandler: app.authenticate }, async (req, reply) => {
    await auth.logoutAll(req.user.sub);
    reply.status(204);
  });
}
