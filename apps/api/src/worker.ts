import { PrismaClient } from '@prisma/client';
import pino from 'pino';
import { loadEnv } from './config/env.js';
import { createIntegrations } from './integrations.js';
import { createJobs } from './jobs.js';
import { JobRunner } from './lib/job-runner.js';
import { createServices } from './services/container.js';

/**
 * Worker : tâches de fond (outbox, traitement des documents, notifications, entretien).
 * Processus séparé de l'API, déployable en plusieurs exemplaires.
 */
const env = loadEnv();
const log = pino({ level: env.LOG_LEVEL, base: { env: env.APP_ENV, role: 'worker' } });
const db = new PrismaClient();
const integrations = createIntegrations(env, db, log);
const services = createServices({
  db,
  env,
  integrations,
  log,
  signAccessToken: () => {
    throw new Error('Le worker ne délivre pas de session.');
  },
});
const runner = new JobRunner(createJobs(services, db, env), log);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    log.info({ signal }, 'arrêt du worker');
    await runner.stop();
    await db.$disconnect();
    process.exit(0);
  });
}

runner.start();
log.info({ jobs: createJobs(services, db, env).map((j) => j.name) }, 'worker démarré');
