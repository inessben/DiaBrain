import type { PrismaClient } from '@prisma/client';
import type { preHandlerAsyncHookHandler } from 'fastify';
import type { Env } from './config/env.js';
import type { Services } from './services/container.js';

declare module 'fastify' {
  interface FastifyInstance {
    env: Env;
    db: PrismaClient;
    services: Services;
    /**
     * À placer en preHandler de toute route qui exige un utilisateur connecté : vérifie aussi
     * que son consentement aux données de santé est en vigueur.
     */
    authenticate: preHandlerAsyncHookHandler;
    /** Identité seule : gestion du compte, accessible même sans consentement en vigueur. */
    authenticateAccount: preHandlerAsyncHookHandler;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    /** sub : compte ; sid : famille de sessions (appareil), absente des anciens jetons. */
    payload: { sub: string; sid: string };
    user: { sub: string; sid?: string };
  }
}
