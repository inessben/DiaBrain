import { z } from 'zod';
import { BENEFICIARY_KINDS } from '../permissions.js';
import { dateSchema, nonEmptyText, optionalNote } from './common.js';

/**
 * Mon Brain : un bénéficiaire, c'est-à-dire la personne vivant avec un DT1 (soi-même, un
 * enfant, un proche aidé). Informations personnelles, aucune donnée thérapeutique calculée.
 */
export const profileSchema = z.object({
  firstName: nonEmptyText,
  lastName: nonEmptyText.optional(),
  birthDate: dateSchema.optional(),
  diagnosisYear: z.number().int().min(1900).max(2100).optional(),
  /** Absent : `child` si `isManagedChild`, sinon `self`. */
  kind: z.enum(BENEFICIARY_KINDS).optional(),
  /** Ancien indicateur du Mode parent, conservé pour les clients existants (= kind child). */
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
