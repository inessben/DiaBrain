import { hasHealthConsent } from '@diabrain/core';
import jwt from '@fastify/jwt';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { consentRequired, unauthorized } from '../lib/errors.js';

export const JWT_ISSUER = 'diabrain-api';

/**
 * Jetons d'accès JWT courts (HS256), vérifiés à chaque requête authentifiée.
 *
 * - `authenticateAccount` : identité seule. Réservé à la gestion du compte (sessions, mot de
 *   passe, consentements, export, suppression, abonnement), qui doit rester possible sans
 *   consentement aux données de santé.
 * - `authenticate` : en plus, le compte existe toujours et son consentement aux données de
 *   santé est en vigueur (403 CONSENT_REQUIRED sinon). Lu en base à chaque requête : un
 *   retrait prend effet immédiatement, pas à l'expiration du jeton.
 */
export const authPlugin = fp(async (app: FastifyInstance) => {
  await app.register(jwt, {
    secret: app.env.JWT_ACCESS_SECRET,
    sign: { algorithm: 'HS256', iss: JWT_ISSUER, expiresIn: app.env.ACCESS_TOKEN_TTL_SECONDS },
    verify: { algorithms: ['HS256'], allowedIss: JWT_ISSUER },
  });

  const verify = async (req: FastifyRequest) => {
    try {
      await req.jwtVerify();
    } catch {
      throw unauthorized();
    }
  };

  app.decorate('authenticateAccount', verify);

  app.decorate('authenticate', async (req: FastifyRequest) => {
    await verify(req);
    const user = await app.db.user.findUnique({
      where: { id: req.user.sub },
      select: { termsAcceptedAt: true, termsVersion: true },
    });
    if (!user) throw unauthorized();
    if (!hasHealthConsent(user)) throw consentRequired();
  });
});
