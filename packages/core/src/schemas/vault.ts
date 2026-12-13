import { z } from 'zod';
import { nonEmptyText } from './common.js';

export const DOCUMENT_KINDS = [
  'prescription',
  'lab-result',
  'medical-report',
  'travel-certificate',
  'insurance',
  'school-plan',
  'other',
] as const;

export const vaultDocumentSchema = z.object({
  title: nonEmptyText,
  kind: z.enum(DOCUMENT_KINDS),
  issuedAt: z.coerce.date().optional(),
  expiresAt: z.coerce.date().optional(),
  tags: z.array(nonEmptyText).max(20).default([]),
});
export type VaultDocumentInput = z.infer<typeof vaultDocumentSchema>;

/** Formats acceptés dans DiaVault : documents et photos de documents uniquement. */
export const VAULT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/webp',
] as const;

/** Taille maximale d'un fichier DiaVault : 20 Mo. */
export const VAULT_MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Demande d'envoi : métadonnées + caractéristiques du fichier, vérifiées avant d'autoriser l'envoi. */
export const vaultUploadSchema = vaultDocumentSchema.extend({
  mimeType: z.enum(VAULT_MIME_TYPES),
  sizeBytes: z.number().int().positive().max(VAULT_MAX_FILE_BYTES),
});
export type VaultUploadInput = z.infer<typeof vaultUploadSchema>;
