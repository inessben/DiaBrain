import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { buildApp } from '../app.js';
import { loadEnv } from '../config/env.js';
import type { FileScanner } from '../lib/antivirus.js';
import { createDb } from '../lib/db.js';
import { MemoryMailer, tokenFromMail } from '../lib/mail.js';
import { MemoryPushGateway } from '../lib/push.js';
import { createMemoryStorage } from '../lib/storage/memory.js';

export const TEST_WEBHOOK_SECRET = 'test-webhook-secret-test-webhook-secret';

export const hasTestDb = Boolean(process.env.TEST_DATABASE_URL);

export function testEnv(overrides: Record<string, string> = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    APP_ENV: 'test',
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ?? 'postgresql://unused:unused@localhost:5432/unused',
    JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-test-secret',
    MAIL_TRANSPORT: 'memory',
    BILLING_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
    ...overrides,
  });
}

/** Antivirus de test : refuse les fichiers contenant la signature de test EICAR. */
export const testScanner: FileScanner = {
  name: 'test',
  scan: async (content) =>
    content.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')
      ? { clean: false, signature: 'Eicar-Test-Signature' }
      : { clean: true },
};

export async function createTestApp() {
  const env = testEnv();
  const db = createDb(env.DATABASE_URL);
  const storage = createMemoryStorage();
  const mailer = new MemoryMailer();
  const push = new MemoryPushGateway();
  const app = await buildApp(env, { db, storage, mailer, push, scanner: testScanner });
  return {
    app,
    /** Routes exposées : « MÉTHODE /chemin ». */
    routes: listRoutes(app.printRoutes({ commonPrefix: false })),
    db,
    storage,
    mailer,
    push,
    async close() {
      await app.close();
      await db.$disconnect();
    },
  };
}

/** Reconstitue les chemins complets à partir de l'arbre imprimé par Fastify. */
function listRoutes(tree: string): string[] {
  const parents: string[] = [];
  return tree.split('\n').flatMap((line) => {
    const m = /^((?:[│ ] {3})*)[├└]── (\S*)(?: \((.+)\))?$/.exec(line);
    if (!m) return [];
    const depth = m[1]!.length / 4;
    const path = (parents[depth - 1] ?? '') + m[2]!;
    parents[depth] = path;
    return (m[3] ?? '').split(', ').flatMap((method) => (method ? [`${method} ${path}`] : []));
  });
}

type App = Awaited<ReturnType<typeof createTestApp>>['app'];

/**
 * Crée un compte (adresse unique) et retourne de quoi appeler l'API en son nom.
 * L'adresse est confirmée par le lien reçu (boîte d'envoi de test), sauf `verified: false`.
 */
export async function signUp(
  app: App,
  opts: { plan?: 'FREE' | 'PLUS'; db?: PrismaClient; verified?: boolean } = {},
) {
  const email = `user-${randomUUID()}@test.local`;
  const password = 'correct-horse-battery-staple';
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    payload: { email, password, acceptTerms: true, oldEnough: true },
  });
  if (res.statusCode !== 201) throw new Error(`inscription : ${res.statusCode} ${res.body}`);
  const tokens = res.json() as { accessToken: string; refreshToken: string };
  if (opts.verified !== false) {
    const token = tokenFromMail((app.services.mailer as MemoryMailer).last(email, 'verify-email'));
    const verify = await app.inject({
      method: 'POST',
      url: '/v1/auth/verify-email',
      payload: { token },
    });
    if (verify.statusCode !== 204) throw new Error(`vérification : ${verify.body}`);
  }
  if (opts.plan && opts.db)
    await opts.db.user.update({ where: { email }, data: { plan: opts.plan } });
  const headers = { authorization: `Bearer ${tokens.accessToken}` };
  return {
    email,
    password,
    tokens,
    headers,
    call: (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
      app.inject({ method, url, headers, ...(payload && { payload }) }),
  };
}
