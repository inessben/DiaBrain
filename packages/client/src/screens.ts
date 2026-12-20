import type { FeatureId } from '@diabrain/core';
import type { State } from './engine.js';
import { formatMoment } from './labels.js';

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
