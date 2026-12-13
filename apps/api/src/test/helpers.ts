import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../app.js';
import { loadEnv } from '../config/env.js';
import { createMemoryStorage } from '../lib/storage/memory.js';

export const hasTestDb = Boolean(process.env.TEST_DATABASE_URL);

export function testEnv(overrides: Record<string, string> = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    APP_ENV: 'test',
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ?? 'postgresql://unused:unused@localhost:5432/unused',
    JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-test-secret',
    ...overrides,
  });
}

export async function createTestApp() {
  const env = testEnv();
  const db = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
  const storage = createMemoryStorage();
  const app = await buildApp(env, { db, storage });
  return {
    app,
    db,
    storage,
    async close() {
      await app.close();
      await db.$disconnect();
    },
  };
}

type App = Awaited<ReturnType<typeof createTestApp>>['app'];

/** Crée un compte (adresse unique) et retourne de quoi appeler l'API en son nom. */
export async function signUp(app: App, opts: { plan?: 'FREE' | 'PLUS'; db?: PrismaClient } = {}) {
  const email = `user-${randomUUID()}@test.local`;
  const password = 'correct-horse-battery-staple';
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    payload: { email, password },
  });
  if (res.statusCode !== 201) throw new Error(`inscription : ${res.statusCode} ${res.body}`);
  const tokens = res.json() as { accessToken: string; refreshToken: string };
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
