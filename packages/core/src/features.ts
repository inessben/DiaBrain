import type { Plan } from './plans.js';

export const FEATURE_IDS = [
  'my-brain',
  'brain-scan',
  'dia-vault',
  'smart-bags',
  'ready-check',
  'stocks',
  'reminders',
  'dia-travel',
  'timeline',
  'dia-circle',
  'parent-mode',
  'emergency-card',
  'equipment-catalog',
] as const;

export type FeatureId = (typeof FEATURE_IDS)[number];

export interface Feature {
  id: FeatureId;
  name: string;
  summary: string;
  /** Offre minimale donnant accès à la fonctionnalité. */
  minPlan: Plan;
  /** Chemin de la page dans les clients web et mobile. */
  path: string;
}

export const FEATURES: readonly Feature[] = [
  {
    id: 'my-brain',
    name: 'Mon Brain',
    summary: 'Espace personnel et informations utilisateur.',
    minPlan: 'free',
    path: '/mon-brain',
  },
  {
    id: 'brain-scan',
    name: 'Brain Scan',
    summary: 'Analyse et structuration de documents.',
    minPlan: 'plus',
    path: '/brain-scan',
  },
  {
    id: 'dia-vault',
    name: 'DiaVault',
    summary: 'Stockage sécurisé des documents.',
    minPlan: 'free',
    path: '/diavault',
  },
  {
    id: 'smart-bags',
    name: 'Smart Bags',
    summary: 'Gestion des sacs selon les activités.',
    minPlan: 'free',
    path: '/smart-bags',
  },
  {
    id: 'ready-check',
    name: 'Ready Check & Bag Reset',
    summary: 'Préparation et réorganisation des sacs.',
    minPlan: 'free',
    path: '/smart-bags/ready-check',
  },
  {
    id: 'stocks',
    name: 'Gestion des stocks',
    summary: 'Consommables, quantités et expirations.',
    minPlan: 'free',
    path: '/stocks',
  },
  {
    id: 'reminders',
    name: 'Rappels',
    summary: 'Routines et notifications personnalisées.',
    minPlan: 'free',
    path: '/rappels',
  },
  {
    id: 'dia-travel',
    name: 'DiaTravel',
    summary: 'Organisation des déplacements.',
    minPlan: 'plus',
    path: '/diatravel',
  },
  {
    id: 'timeline',
    name: 'Timeline',
    summary: 'Historique personnel.',
    minPlan: 'free',
    path: '/timeline',
  },
  {
    id: 'dia-circle',
    name: 'DiaCircle',
    summary: 'Partage avec les proches.',
    minPlan: 'plus',
    path: '/diacircle',
  },
  {
    id: 'parent-mode',
    name: 'Mode parent',
    summary: "Accompagnement d'un enfant.",
    minPlan: 'plus',
    path: '/mode-parent',
  },
  {
    id: 'emergency-card',
    name: "Carte d'urgence",
    summary: 'Informations essentielles accessibles rapidement.',
    minPlan: 'free',
    path: '/urgence',
  },
  {
    id: 'equipment-catalog',
    name: 'Catalogue matériel',
    summary: 'Équipements DT1 et compatibilités vérifiées.',
    minPlan: 'free',
    path: '/catalogue',
  },
];

export function getFeature(id: FeatureId): Feature {
  const feature = FEATURES.find((f) => f.id === id);
  if (!feature) throw new Error(`Fonctionnalité inconnue : ${id}`);
  return feature;
}
