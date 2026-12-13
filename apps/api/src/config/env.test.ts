import { describe, expect, it } from 'vitest';
import { loadEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
};

describe('configuration', () => {
  it('applique les valeurs par défaut en développement', () => {
    const env = loadEnv(base);
    expect(env.NODE_ENV).toBe('development');
    expect(env.API_CORS_ORIGIN).toEqual(['http://localhost:3000']);
  });

  it('exige les variables indispensables sans révéler de valeur', () => {
    expect(() => loadEnv({ JWT_ACCESS_SECRET: 'court' })).toThrow(
      /DATABASE_URL[\s\S]*JWT_ACCESS_SECRET/,
    );
  });

  it('refuse une configuration de production non sécurisée', () => {
    const run = () =>
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'change-me-change-me-change-me-change-me',
        API_CORS_ORIGIN: '*',
      });
    expect(run).toThrow(/JWT_ACCESS_SECRET/);
    expect(run).toThrow(/API_CORS_ORIGIN/);
    expect(run).toThrow(/S3_SSE/);
  });

  it('accepte une configuration de production complète', () => {
    const env = loadEnv({
      ...base,
      NODE_ENV: 'production',
      APP_ENV: 'production',
      JWT_ACCESS_SECRET: 'k'.repeat(64),
      API_CORS_ORIGIN: 'https://app.diabrain.fr',
      S3_SSE: 'aws:kms',
      S3_ACCESS_KEY: 'key',
      S3_SECRET_KEY: 'secret',
    });
    expect(env.APP_ENV).toBe('production');
  });
});
