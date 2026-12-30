import type { ConsentPurpose } from '@diabrain/core';
import { formatMoment } from './labels.js';

/** Finalité telle que renvoyée par `GET /v1/me/consents`. */
export interface ConsentState {
  purpose: ConsentPurpose;
  label: string;
  description: string;
  required: boolean;
  currentVersion: string;
  granted: boolean;
  /** Faux si l'accord porte sur une version antérieure du texte. */
  upToDate: boolean;
  updatedAt: string | null;
}

export function consentStatus(c: ConsentState): string {
  if (c.granted && !c.upToDate) return 'Le texte a changé : votre accord est à renouveler.';
  if (!c.updatedAt) return 'Accord non donné.';
  return `${c.granted ? 'Accord donné' : 'Aucun accord en cours'}, ${formatMoment(c.updatedAt)}.`;
}

export const WITHDRAW_EFFECT =
  'DiaBrain se met en pause : plus de synchronisation, de rappels ni de partage, et votre lien ' +
  "d'urgence ne s'ouvre plus. Rien n'est effacé. Téléchargez avant les documents du coffre-fort " +
  'dont vous avez besoin : ils ne seront plus accessibles sans votre accord.';

export const EXPORT_CONTENT =
  'Un fichier JSON avec les données de votre compte et de tous vos profils. Il contient des ' +
  'données de santé : gardez-le dans un endroit sûr. Les documents du coffre-fort y sont listés ' +
  'et se téléchargent un par un depuis le coffre-fort.';

export const DELETE_EFFECT =
  'Votre compte, tous les profils que vous avez créés, leurs documents et leurs partages sont ' +
  "effacés définitivement. Vos proches n'y ont plus accès. Cette action ne peut pas être annulée.";

export const STORE_SUBSCRIPTION_NOTE =
  "Un abonnement pris sur l'App Store ou Google Play continue tant que vous ne le résiliez pas " +
  'dans la boutique.';

export const exportFileName = (date: Date) =>
  `diabrain-export-${date.toISOString().slice(0, 10)}.json`;

/** Session terminée : ce qui reste sur l'appareil (voir `DiaBrain.expire`). */
export const LOCAL_COPY_NOTE =
  "Votre session est terminée. La carte d'urgence et les modifications non envoyées sont encore " +
  'sur cet appareil. Les supprimer est définitif.';
