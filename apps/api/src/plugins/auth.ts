import jwt from '@fastify/jwt';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { unauthorized } from '../lib/errors.js';

export const JWT_ISSUER = 'diabrain-api';

/** Jetons d'accès JWT courts (HS256), vérifiés à chaque requête authentifiée. */
export const authPlugin = fp(async (app: FastifyInstance) => {
  await app.register(jwt, {
    secret: app.env.JWT_ACCESS_SECRET,
    sign: { algorithm: 'HS256', iss: JWT_ISSUER, expiresIn: app.env.ACCESS_TOKEN_TTL_SECONDS },
    verify: { algorithms: ['HS256'], allowedIss: JWT_ISSUER },
  });

  app.decorate('authenticate', async (req: FastifyRequest) => {
    try {
      await req.jwtVerify();
    } catch {
      throw unauthorized();
    }
  });
});
