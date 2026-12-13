import type { PrismaClient } from '@prisma/client';
import type { preHandlerAsyncHookHandler } from 'fastify';
import type { Env } from './config/env.js';
import type { Services } from './services/container.js';

declare module 'fastify' {
  interface FastifyInstance {
    env: Env;
    db: PrismaClient;
    services: Services;
    /** À placer en preHandler de toute route qui exige un utilisateur connecté. */
    authenticate: preHandlerAsyncHookHandler;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string };
    user: { sub: string };
  }
}
