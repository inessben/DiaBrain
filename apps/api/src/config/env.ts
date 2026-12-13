import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

/** Valeurs d'exemple de .env.example : refusées hors développement. */
const PLACEHOLDER = /change-me/i;

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    /** Nom logique de l'environnement déployé (journaux, supervision). */
    APP_ENV: z.enum(['local', 'test', 'staging', 'production']).default('local'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

    API_HOST: z.string().default('0.0.0.0'),
    API_PORT: z.coerce.number().int().positive().default(4000),
    /** Origines autorisées, séparées par des virgules. */
    API_CORS_ORIGIN: z
      .string()
      .default('http://localhost:3000')
      .transform((v) =>
        v
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),
    /** Derrière un reverse proxy / load balancer (X-Forwarded-For). */
    TRUST_PROXY: bool.default(false),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),

    DATABASE_URL: z.string().url(),

    JWT_ACCESS_SECRET: z.string().min(32),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(15 * 60),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),

    S3_ENDPOINT: z.string().url().optional(),
    S3_REGION: z.string().default('eu-west-3'),
    S3_BUCKET: z.string().default('diavault'),
    S3_ACCESS_KEY: z.string().optional(),
    S3_SECRET_KEY: z.string().optional(),
    /** MinIO exige le style « path » ; AWS et la plupart des hébergeurs HDS acceptent les deux. */
    S3_FORCE_PATH_STYLE: bool.default(true),
    /** Chiffrement côté serveur demandé à chaque envoi (obligatoire en production). */
    S3_SSE: z.enum(['none', 'AES256', 'aws:kms']).default('none'),
    S3_URL_TTL_SECONDS: z.coerce.number().int().positive().max(3600).default(300),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });

    if (PLACEHOLDER.test(env.JWT_ACCESS_SECRET)) issue('JWT_ACCESS_SECRET', 'secret d’exemple');
    if (env.JWT_ACCESS_SECRET.length < 64) issue('JWT_ACCESS_SECRET', '64 caractères minimum');
    if (env.API_CORS_ORIGIN.some((o) => o === '*' || o.startsWith('http://')))
      issue('API_CORS_ORIGIN', 'origines HTTPS explicites uniquement');
    if (env.S3_SSE === 'none') issue('S3_SSE', 'chiffrement au repos obligatoire');
    if (!env.S3_ACCESS_KEY || !env.S3_SECRET_KEY || PLACEHOLDER.test(env.S3_SECRET_KEY))
      issue('S3_SECRET_KEY', 'identifiants de stockage manquants ou d’exemple');
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    // Affiche le nom des variables fautives, jamais leur valeur.
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Configuration invalide :\n${details}`);
  }
  return parsed.data;
}
