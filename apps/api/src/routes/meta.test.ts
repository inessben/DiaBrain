import { FEATURE_IDS } from '@diabrain/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createMemoryStorage } from '../lib/storage/memory.js';
import { testEnv } from '../test/helpers.js';

describe('routes publiques', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp(testEnv(), { storage: createMemoryStorage() });
  });
  afterAll(() => app.close());

  it('répond au health check', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('pose les en-têtes de sécurité', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('expose toutes les fonctionnalités avec l’avertissement médical', async () => {
    const body = (await app.inject({ method: 'GET', url: '/v1/features' })).json();
    expect(body.features).toHaveLength(FEATURE_IDS.length);
    expect(body.disclaimer).toMatch(/aucun diagnostic/);
  });

  it('expose les offres gratuite et DiaBrain+', async () => {
    const body = (await app.inject({ method: 'GET', url: '/v1/plans' })).json();
    expect(body.plans.map((p: { id: string }) => p.id)).toEqual(['free', 'plus']);
    expect(body.plans[1].limits.maxBags).toBeNull();
  });

  it('refuse les routes protégées sans jeton', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });

  it('répond en JSON aux routes inconnues', async () => {
    const res = await app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
});
