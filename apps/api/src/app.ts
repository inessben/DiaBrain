import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { PrismaClient } from '@prisma/client';
import Fastify from 'fastify';
import type { Env } from './config/env.js';
import { createS3Storage } from './lib/storage/s3.js';
import type { ObjectStorage } from './lib/storage/types.js';
import { accountRoutes } from './modules/account/routes.js';
import { authRoutes } from './modules/auth/routes.js';
import { bagRoutes } from './modules/bags/routes.js';
import { brainRoutes } from './modules/brain/routes.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import { circleRoutes } from './modules/circle/routes.js';
import { deviceRoutes } from './modules/devices/routes.js';
import { emergencyRoutes } from './modules/emergency/routes.js';
import { profileRoutes } from './modules/profiles/routes.js';
import { reminderRoutes } from './modules/reminders/routes.js';
import { scanRoutes } from './modules/scan/routes.js';
import { supplyRoutes } from './modules/supplies/routes.js';
import { timelineRoutes } from './modules/timeline/routes.js';
import { tripRoutes } from './modules/trips/routes.js';
import { vaultRoutes } from './modules/vault/routes.js';
import { authPlugin } from './plugins/auth.js';
import { errorPlugin } from './plugins/errors.js';
import { metaRoutes } from './routes/meta.js';
import { createServices } from './services/container.js';

/** Dépendances remplaçables (tests, outils). */
export interface AppDeps {
  db?: PrismaClient;
  storage?: ObjectStorage;
}

export async function buildApp(env: Env, deps: AppDeps = {}) {
  const app = Fastify({
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 1024 * 1024, // Les fichiers passent par le stockage objet, jamais par l'API.
    logger:
      env.NODE_ENV === 'test'
        ? false
        : {
            level: env.LOG_LEVEL,
            base: { env: env.APP_ENV },
            // Ne jamais journaliser de données de santé, d'identification ni de secrets.
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'res.headers["set-cookie"]',
              ],
              censor: '[masqué]',
            },
          },
  });

  const db = deps.db ?? new PrismaClient();
  const storage = deps.storage ?? createS3Storage(env);
  app.decorate('env', env);
  app.decorate('db', db);
  if (!deps.db) app.addHook('onClose', () => db.$disconnect());

  await app.register(errorPlugin);
  await app.register(helmet);
  await app.register(cors, {
    origin: env.API_CORS_ORIGIN,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  });
  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: '1 minute',
    // Tests : limites désactivées pour ne pas rendre les suites dépendantes de l'ordre.
    enableDraftSpec: true,
    allowList: env.NODE_ENV === 'test' ? () => true : undefined,
  });
  await app.register(authPlugin);

  app.decorate(
    'services',
    createServices({ db, env, storage, signAccessToken: (sub) => app.jwt.sign({ sub }) }),
  );

  await app.register(metaRoutes);
  await app.register(
    async (v1) => {
      await v1.register(authRoutes);
      await v1.register(accountRoutes);
      await v1.register(profileRoutes);
      await v1.register(brainRoutes);
      await v1.register(emergencyRoutes);
      await v1.register(supplyRoutes);
      await v1.register(bagRoutes);
      await v1.register(reminderRoutes);
      await v1.register(tripRoutes);
      await v1.register(vaultRoutes);
      await v1.register(scanRoutes);
      await v1.register(timelineRoutes);
      await v1.register(circleRoutes);
      await v1.register(catalogRoutes);
      await v1.register(deviceRoutes);
    },
    { prefix: '/v1' },
  );

  return app;
}
