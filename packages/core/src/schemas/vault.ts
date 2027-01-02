import { z } from 'zod';
import { dateSchema, nonEmptyText } from './common.js';

export const DOCUMENT_KINDS = [
  'prescription',
  'lab-result',
  'medical-report',
  'travel-certificate',
  'insurance',
  'school-plan',
  'other',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const vaultDocumentSchema = z.object({
  title: nonEmptyText,
  kind: z.enum(DOCUMENT_KINDS),
  issuedAt: dateSchema.optional(),
  expiresAt: dateSchema.optional(),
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

/**
 * Brain Scan : texte du document, reconnu sur l'appareil (OCR natif iOS/Android ou web).
 * Le texte n'est pas conservé : seule la proposition structurée est enregistrée.
 */
export const scanRequestSchema = z.object({
  text: z.string().min(1).max(50_000),
});
export type ScanRequestInput = z.infer<typeof scanRequestSchema>;

/** Validation par l'utilisateur des propositions Brain Scan qu'il retient. */
export const scanApplySchema = z.object({
  /** Reporte type, date d'émission et date d'expiration sur le document. */
  updateDocument: z.boolean().default(true),
  supplies: z
    .array(
      z.object({
        /** Index de la proposition dans scanResult.supplies. */
        index: z.number().int().min(0),
        quantity: z.number().int().min(1).max(10_000),
        /** Consommable existant à réapprovisionner ; absent : création d'un consommable. */
        supplyItemId: z.string().min(1).optional(),
        name: nonEmptyText.optional(),
      }),
    )
    .max(50)
    .default([]),
});
export type ScanApplyInput = z.infer<typeof scanApplySchema>;
