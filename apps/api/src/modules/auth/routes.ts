import {
  changePasswordSchema,
  emailTokenSchema,
  forgotPasswordSchema,
  idSchema,
  loginSchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
} from '@diabrain/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

const client = (req: FastifyRequest) => ({ userAgent: req.headers['user-agent'] });

export async function authRoutes(app: FastifyInstance) {
  const { auth } = app.services;
  // Limite renforcée contre le bourrage d'identifiants et l'énumération.
  const config = { rateLimit: { max: app.env.AUTH_RATE_LIMIT_MAX, timeWindow: '1 minute' } };
  // Sécurité du compte : accessible même sans consentement en vigueur.
  const authenticated = { preHandler: app.authenticateAccount };

  app.post('/auth/register', { config }, async (req, reply) => {
    reply.status(201);
    return auth.register(registerSchema.parse(req.body), client(req));
  });

  app.post('/auth/login', { config }, async (req) =>
    auth.login(loginSchema.parse(req.body), client(req)),
  );

  app.post('/auth/refresh', { config }, async (req) =>
    auth.refresh(refreshSchema.parse(req.body).refreshToken),
  );

  app.post('/auth/logout', async (req, reply) => {
    await auth.logout(refreshSchema.parse(req.body).refreshToken);
    reply.status(204);
  });

  app.post('/auth/logout-all', authenticated, async (req, reply) => {
    await auth.logoutAll(req.user.sub);
    reply.status(204);
  });

  // Appareils connectés.
  app.get('/auth/sessions', authenticated, async (req) => ({
    sessions: await auth.sessions(req.user.sub, req.user.sid),
  }));

  app.delete('/auth/sessions/:id', authenticated, async (req, reply) => {
    await auth.revokeSession(req.user.sub, z.object({ id: idSchema }).parse(req.params).id);
    reply.status(204);
  });

  // Vérification de l'adresse e-mail.
  app.post('/auth/verify-email/request', { ...authenticated, config }, async (req, reply) => {
    const { alreadyVerified } = await auth.requestVerification(req.user.sub);
    reply.status(alreadyVerified ? 200 : 202);
    return { alreadyVerified };
  });

  app.post('/auth/verify-email', { config }, async (req, reply) => {
    await auth.verifyEmail(emailTokenSchema.parse(req.body).token);
    reply.status(204);
  });

  // Mot de passe.
  app.post('/auth/password/forgot', { config }, async (req, reply) => {
    await auth.forgotPassword(forgotPasswordSchema.parse(req.body).email);
    reply.status(202);
  });

  app.post('/auth/password/reset', { config }, async (req, reply) => {
    const { token, password } = resetPasswordSchema.parse(req.body);
    await auth.resetPassword(token, password);
    reply.status(204);
  });

  app.post('/auth/password/change', { ...authenticated, config }, async (req) => {
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    return auth.changePassword(
      req.user.sub,
      currentPassword,
      newPassword,
      client(req),
      req.user.sid,
    );
  });
}
