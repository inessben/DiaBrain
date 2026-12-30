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
    expect(run).toThrow(/APP_URL/);
    expect(run).toThrow(/DATA_ENCRYPTION_KEYS/);
    expect(run).toThrow(/CLAMAV_HOST/);
    expect(run).toThrow(/MAIL_TRANSPORT/);
    expect(run).toThrow(/MAIL_FROM/);
  });

  it('exige les dépendances des intégrations choisies', () => {
    expect(() => loadEnv({ ...base, MAIL_TRANSPORT: 'brevo' })).toThrow(/BREVO_API_KEY/);
    expect(() => loadEnv({ ...base, VAPID_PUBLIC_KEY: 'abc' })).toThrow(/VAPID_PRIVATE_KEY/);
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
      APP_URL: 'https://app.diabrain.fr',
      DATA_ENCRYPTION_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64url')}`,
      CLAMAV_HOST: 'clamav.internal',
      MAIL_TRANSPORT: 'brevo',
      BREVO_API_KEY: 'k'.repeat(32),
      MAIL_FROM: 'DiaBrain <no-reply@diabrain.fr>',
    });
    expect(env.APP_ENV).toBe('production');
  });
});
