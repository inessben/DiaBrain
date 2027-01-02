import type { FeatureId } from '@diabrain/core';
import type { State } from './engine.js';
import { formatMoment } from './labels.js';
import { listOf } from './selectors.js';

/** Modules qui ont leur écran : les autres n'ont encore que leur page de présentation. */
export const SCREEN_IDS = [
  'my-brain',
  'stocks',
  'smart-bags',
  'ready-check',
  'reminders',
  'dia-travel',
  'dia-vault',
  'emergency-card',
] as const satisfies readonly FeatureId[];
export type ScreenId = (typeof SCREEN_IDS)[number];

export const hasScreen = (id: FeatureId): id is ScreenId =>
  (SCREEN_IDS as readonly FeatureId[]).includes(id);

export const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** Une phrase qui dit où en sont les données de l'appareil. */
export function syncMessage(state: State): string {
  const { pending, problem, syncing, syncedAt, status } = state;
  const waiting = plural(pending.length, 'modification en attente', 'modifications en attente');
  if (status === 'expired') return 'Session expirée : seule la carte d’urgence reste affichée.';
  if (problem === 'network') {
    return pending.length
      ? `Hors connexion. ${waiting} : envoi dès le retour du réseau.`
      : 'Hors connexion. Vous voyez la dernière copie enregistrée sur cet appareil.';
  }
  if (problem === 'server') return 'Le service ne répond pas. Nouvel essai automatique.';
  if (pending.length) return waiting;
  if (syncing && !syncedAt) return 'Première synchronisation';
  return syncedAt ? `À jour, ${formatMoment(syncedAt)}` : '';
}

export interface FirstStep {
  label: string;
  done: boolean;
  /** Écran où faire l'étape ; absent quand elle est faite d'office. */
  feature?: FeatureId;
}

/** Quatre premiers pas, le premier déjà fait : on voit ce qui reste jusqu'au bout. */
export const firstSteps = (state: State, profileId: string): FirstStep[] => [
  { label: 'Créer votre profil', done: true },
  {
    label: "Remplir la carte d'urgence",
    done: Boolean(state.tables['emergency-card'][profileId]),
    feature: 'emergency-card',
  },
  {
    label: 'Ajouter un consommable au stock',
    done: listOf(state.tables, 'supply', profileId).length > 0,
    feature: 'stocks',
  },
  {
    label: 'Préparer un sac',
    done: listOf(state.tables, 'bag', profileId).length > 0,
    feature: 'smart-bags',
  },
];
