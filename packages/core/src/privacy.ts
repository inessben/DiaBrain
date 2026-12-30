import { z } from 'zod';
import { TERMS_VERSION } from './schemas/auth.js';
import { dateSchema } from './schemas/common.js';

/**
 * Protection des données (RGPD, hébergement HDS) : finalités soumises à consentement,
 * règles de validité et périmètre fonctionnel de DiaBrain.
 */

/**
 * Finalités soumises au consentement de l'utilisateur.
 * - `health-data` : traitement des données de santé (RGPD, art. 9.2.a). Obligatoire pour
 *   utiliser DiaBrain ; son retrait suspend tout traitement (y compris les partages et le lien
 *   d'urgence) sans rien effacer : l'utilisateur garde l'export et la suppression.
 * - `product-news` : e-mails d'information sur le produit. Facultatif, désactivé par défaut.
 */
export const CONSENT_PURPOSES = ['health-data', 'product-news'] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export interface ConsentDefinition {
  label: string;
  description: string;
  /** Sans ce consentement, le service ne peut pas fonctionner. */
  required: boolean;
}

export const CONSENTS: Record<ConsentPurpose, ConsentDefinition> = {
  'health-data': {
    label: 'Données de santé',
    description:
      "Enregistrer et synchroniser les informations d'organisation liées à votre diabète " +
      '(consommables, documents, rappels, carte d’urgence) et les partager avec les proches ' +
      'que vous choisissez. Hébergement certifié HDS. Retirer ce consentement suspend le ' +
      'service et les partages ; vos données restent exportables et supprimables.',
    required: true,
  },
  'product-news': {
    label: 'Nouveautés DiaBrain',
    description: 'Recevoir par e-mail des informations sur les nouvelles fonctionnalités.',
    required: false,
  },
};

/** Version du texte à accepter pour chaque finalité. */
export const CONSENT_VERSIONS: Record<ConsentPurpose, string> = {
  'health-data': TERMS_VERSION,
  'product-news': '2026-12',
};

/**
 * Consentement aux données de santé en vigueur : donné, non retiré, et pour la version
 * actuelle des conditions. Une nouvelle version des conditions exige un nouvel accord.
 */
export function hasHealthConsent(user: {
  termsAcceptedAt: Date | null;
  termsVersion: string | null;
}): boolean {
  return user.termsAcceptedAt !== null && user.termsVersion === CONSENT_VERSIONS['health-data'];
}

export const consentPurposeSchema = z.enum(CONSENT_PURPOSES);

/**
 * Accord ou retrait. Pour un accord, `version` est celle du texte présenté à l'utilisateur :
 * elle doit être la version en vigueur (le client a bien affiché le texte actuel).
 */
export const consentUpdateSchema = z
  .object({ granted: z.boolean(), version: z.string().trim().min(1).max(20).optional() })
  .refine((v) => !v.granted || v.version !== undefined, {
    message: 'La version du texte accepté est requise.',
    path: ['version'],
  });
export type ConsentUpdateInput = z.infer<typeof consentUpdateSchema>;

/** Journal d'accès : pagination par date décroissante. */
export const accessLogQuerySchema = z.object({
  before: dateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Périmètre : DiaBrain organise (objets, quantités de consommables, dates, documents,
 * partages). Aucun modèle ni schéma d'entrée ne porte de dose, de mesure glycémique ou de
 * paramètre de traitement : ce motif sert au test qui le vérifie sur tout le modèle de données.
 */
export const OUT_OF_SCOPE_FIELD =
  /(dose|dosage|posolog|bolus|basal|glyc|glucose|bloodsugar|hba1c|carbratio|insulinsensitivity|correctionfactor|targetbg|prescri|diagnos(?!isyear))/i;
