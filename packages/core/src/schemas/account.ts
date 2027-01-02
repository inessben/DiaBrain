import { z } from 'zod';
import { LOCALES, emailSchema, timezoneSchema } from './auth.js';

const name = z.string().trim().min(1).max(100);

/** Profil personnel du titulaire du compte (pas de donnée de santé). */
export const accountProfileSchema = z.object({
  firstName: name.nullable(),
  lastName: name.nullable(),
  locale: z.enum(LOCALES),
  timezone: timezoneSchema,
});
export type AccountProfileInput = z.infer<typeof accountProfileSchema>;

/**
 * Relations entre comptes : un lien de confiance établi une fois, accepté par les deux
 * comptes, sur lequel s'appuient ensuite les partages DiaCircle et les transferts.
 */
export const RELATION_KINDS = ['co-parent', 'partner', 'family', 'caregiver', 'other'] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

export const RELATION_KIND_LABELS: Record<RelationKind, string> = {
  'co-parent': 'Co-parent',
  partner: 'Conjoint',
  family: 'Famille',
  caregiver: 'Aidant',
  other: 'Autre',
};

export const RELATION_STATUSES = ['pending', 'active', 'declined', 'ended'] as const;
export type RelationStatus = (typeof RELATION_STATUSES)[number];

export const relationInviteSchema = z.object({
  email: emailSchema,
  kind: z.enum(RELATION_KINDS),
});
export type RelationInviteInput = z.infer<typeof relationInviteSchema>;

export const relationUpdateSchema = z.object({ kind: z.enum(RELATION_KINDS) });

/**
 * Transfert d'un bénéficiaire vers un autre compte : un enfant devenu majeur prend la main
 * sur son propre profil, ou un co-parent reprend la gestion. Le destinataire accepte.
 */
export const profileTransferSchema = z.object({
  email: emailSchema,
  /** Le titulaire actuel garde un accès tuteur (DiaCircle) après le transfert. */
  keepAccess: z.boolean().default(true),
});
export type ProfileTransferInput = z.infer<typeof profileTransferSchema>;
