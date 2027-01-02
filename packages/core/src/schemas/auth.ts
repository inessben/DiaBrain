import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);

/** 12 caractères minimum : longueur plutôt que règles de composition (recommandation ANSSI/NIST). */
export const passwordSchema = z.string().min(12).max(128);

/** Version des conditions d'utilisation et de la politique de confidentialité en vigueur. */
export const TERMS_VERSION = '2026-12';

/** Langues de l'interface. */
export const LOCALES = ['fr', 'en', 'es', 'de', 'it', 'pt', 'ar'] as const;
export type Locale = (typeof LOCALES)[number];

/** Fuseau IANA (« Europe/Paris ») : validé par le moteur Intl. */
export const timezoneSchema = z
  .string()
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Fuseau horaire inconnu.');

/** Nom de l'appareil, choisi ou proposé par le client (« iPhone de Léa »). */
const deviceNameSchema = z.string().trim().min(1).max(80).optional();

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  firstName: z.string().trim().min(1).max(100).optional(),
  locale: z.enum(LOCALES).optional(),
  timezone: timezoneSchema.optional(),
  /**
   * Consentement explicite au traitement de données de santé (RGPD, article 9) et acceptation
   * des conditions d'utilisation. Sans lui, aucun compte n'est créé.
   */
  acceptTerms: z.literal(true),
  /** Déclare avoir l'âge minimum (`MIN_ACCOUNT_AGE`) ; la date de naissance n'est pas demandée. */
  oldEnough: z.literal(true),
  /** E-mails d'information sur le produit : facultatif, désactivé sans accord explicite. */
  productNews: z.boolean().optional(),
  deviceName: deviceNameSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
  deviceName: deviceNameSchema,
});
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(32).max(256),
});
export type RefreshInput = z.infer<typeof refreshSchema>;

/** Jeton à usage unique reçu par e-mail (vérification d'adresse, réinitialisation). */
export const emailTokenSchema = z.object({ token: z.string().min(32).max(256) });

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z.object({
  token: z.string().min(32).max(256),
  password: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

/** Réponse commune à l'inscription, la connexion et le rafraîchissement. */
export interface AuthTokens {
  accessToken: string;
  /** Durée de validité du jeton d'accès, en secondes. */
  expiresIn: number;
  refreshToken: string;
}
