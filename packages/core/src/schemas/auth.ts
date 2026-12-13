import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);

/** 12 caractères minimum : longueur plutôt que règles de composition (recommandation ANSSI/NIST). */
export const passwordSchema = z.string().min(12).max(128);

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(32).max(256),
});
export type RefreshInput = z.infer<typeof refreshSchema>;

/** Réponse commune à l'inscription, la connexion et le rafraîchissement. */
export interface AuthTokens {
  accessToken: string;
  /** Durée de validité du jeton d'accès, en secondes. */
  expiresIn: number;
  refreshToken: string;
}
