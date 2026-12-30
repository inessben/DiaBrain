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

    /** Adresse du client web : base des liens envoyés par e-mail. */
    APP_URL: z.string().url().default('http://localhost:3000'),
    /**
     * Envoi des e-mails transactionnels. `log` : journalise le message, sans l'envoyer ;
     * `memory` : boîte d'envoi en mémoire, pour les tests ; `brevo` : seul choix en production.
     */
    MAIL_TRANSPORT: z.enum(['log', 'memory', 'brevo']).default('log'),
    /** Clé d'API Brevo (fournisseur européen d'e-mails transactionnels), si MAIL_TRANSPORT=brevo. */
    BREVO_API_KEY: z.string().min(16).optional(),
    MAIL_FROM: z.string().default('DiaBrain <no-reply@diabrain.local>'),
    EMAIL_VERIFICATION_TTL_HOURS: z.coerce.number().int().positive().default(48),
    PASSWORD_RESET_TTL_MINUTES: z.coerce
      .number()
      .int()
      .positive()
      .max(24 * 60)
      .default(30),

    /** Durée de l'essai gratuit DiaBrain+ (un par compte). */
    PLUS_TRIAL_DAYS: z.coerce.number().int().min(0).max(90).default(14),
    /** Délai de grâce après un échec de paiement, pendant lequel DiaBrain+ est maintenu. */
    BILLING_GRACE_DAYS: z.coerce.number().int().min(0).max(30).default(7),
    /**
     * Secret partagé avec les adaptateurs de paiement (signature HMAC des notifications).
     * Absent : la réception des notifications d'abonnement est désactivée.
     */
    BILLING_WEBHOOK_SECRET: z.string().min(32).optional(),

    /**
     * Trousseau de chiffrement applicatif (SecretBox) : « kid:clé,… », clés de 32 octets en
     * base64url, la première chiffre. Obligatoire en production.
     */
    DATA_ENCRYPTION_KEYS: z.string().optional(),

    /** Antivirus des fichiers DiaVault (clamd, protocole INSTREAM). Obligatoire en production. */
    CLAMAV_HOST: z.string().optional(),
    CLAMAV_PORT: z.coerce.number().int().positive().default(3310),

    /** Notifications push : jeton d'accès Expo (facultatif) et clés VAPID (Web Push). */
    EXPO_ACCESS_TOKEN: z.string().optional(),
    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    VAPID_SUBJECT: z.string().default('mailto:support@diabrain.local'),

    /** Tâches de fond dans le processus de l'API (développement) plutôt qu'un worker séparé. */
    WORKER_IN_API: bool.default(false),
    /** Rattrapage des rappels manqués (redémarrage, panne) : fenêtre en minutes. */
    REMINDER_CATCHUP_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .default(60),
    /** Envois DiaVault jamais finalisés : supprimés après ce délai. */
    UPLOAD_ABANDON_HOURS: z.coerce.number().int().min(1).default(24),
    /** Historique de synchronisation conservé ; un appareil plus ancien repart d'un instantané. */
    SYNC_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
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
    // `log` et `memory` n'envoient rien : vérification d'adresse et mot de passe oublié seraient muets.
    if (env.MAIL_TRANSPORT !== 'brevo') issue('MAIL_TRANSPORT', 'envoi réel obligatoire (brevo)');
    if (/\.local\b/.test(env.MAIL_FROM)) issue('MAIL_FROM', 'adresse d’expédition d’exemple');
    if (!env.APP_URL.startsWith('https://')) issue('APP_URL', 'HTTPS obligatoire');
    if (env.BILLING_WEBHOOK_SECRET && PLACEHOLDER.test(env.BILLING_WEBHOOK_SECRET))
      issue('BILLING_WEBHOOK_SECRET', 'secret d’exemple');
    if (!env.DATA_ENCRYPTION_KEYS || PLACEHOLDER.test(env.DATA_ENCRYPTION_KEYS))
      issue('DATA_ENCRYPTION_KEYS', 'trousseau de chiffrement obligatoire');
    if (!env.CLAMAV_HOST) issue('CLAMAV_HOST', 'antivirus des fichiers obligatoire');
  })
  .superRefine((env, ctx) => {
    if (env.MAIL_TRANSPORT === 'brevo' && !env.BREVO_API_KEY)
      ctx.addIssue({ code: 'custom', path: ['BREVO_API_KEY'], message: 'requis pour brevo' });
    if (Boolean(env.VAPID_PUBLIC_KEY) !== Boolean(env.VAPID_PRIVATE_KEY))
      ctx.addIssue({
        code: 'custom',
        path: ['VAPID_PRIVATE_KEY'],
        message: 'clés VAPID publique et privée ensemble',
      });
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
