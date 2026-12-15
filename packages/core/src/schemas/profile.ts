import { z } from 'zod';
import { nonEmptyText, optionalNote } from './common.js';

/** Mon Brain : informations personnelles (aucune donnée thérapeutique calculée). */
export const profileSchema = z.object({
  firstName: nonEmptyText,
  lastName: nonEmptyText.optional(),
  birthDate: z.coerce.date().optional(),
  diagnosisYear: z.number().int().min(1900).max(2100).optional(),
  /** Profil géré par un parent pour un enfant (Mode parent). */
  isManagedChild: z.boolean().default(false),
  notes: optionalNote,
});
export type ProfileInput = z.infer<typeof profileSchema>;

export const emergencyContactSchema = z.object({
  name: nonEmptyText,
  relationship: nonEmptyText.optional(),
  phone: z.string().trim().min(4).max(30),
});

/** Carte d'urgence : informations saisies par l'utilisateur, affichées telles quelles. */
export const emergencyCardSchema = z.object({
  displayName: nonEmptyText,
  condition: z.literal('Diabète de type 1').default('Diabète de type 1'),
  allergies: z.array(nonEmptyText).default([]),
  equipment: z.array(nonEmptyText).default([]),
  contacts: z.array(emergencyContactSchema).max(5).default([]),
  instructions: optionalNote,
});
export type EmergencyCardInput = z.infer<typeof emergencyCardSchema>;

/**
 * Lien d'accès rapide à la carte d'urgence (QR code sur l'écran verrouillé, carnet scolaire…).
 * Révocable ; le jeton n'est affiché qu'une fois.
 */
export const emergencyShareSchema = z.object({
  label: nonEmptyText,
});
export type EmergencyShareInput = z.infer<typeof emergencyShareSchema>;
