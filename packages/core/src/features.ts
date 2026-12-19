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

/** Regroupement des modules dans les clients, du plus fréquent au plus ponctuel. */
export const FEATURE_GROUPS = ['daily', 'outings', 'documents', 'family', 'emergency'] as const;
export type FeatureGroup = (typeof FEATURE_GROUPS)[number];

export const FEATURE_GROUP_LABELS: Record<FeatureGroup, string> = {
  daily: 'Au quotidien',
  outings: 'Sorties et voyages',
  documents: 'Documents et matériel',
  family: 'Entourage',
  emergency: 'Urgence',
};

export interface Feature {
  id: FeatureId;
  name: string;
  summary: string;
  /** Offre minimale donnant accès à la fonctionnalité. */
  minPlan: Plan;
  /** Chemin de la page dans les clients web et mobile. */
  path: string;
  group: FeatureGroup;
  /** Ce que fait le module, tel qu'implémenté dans l'API. */
  details: readonly string[];
  /** Modules avec lesquels il échange des données. */
  related: readonly FeatureId[];
}

export const FEATURES: readonly Feature[] = [
  {
    id: 'my-brain',
    name: 'Mon espace',
    summary: "Tout ce qui demande votre attention aujourd'hui, au même endroit.",
    minPlan: 'free',
    path: '/mon-espace',
    group: 'daily',
    details: [
      'Rassemble stocks, sacs, rappels, voyage et documents de chaque profil.',
      'Classe les actions à faire en premier.',
      "Affiche l'agenda avec les rappels à venir.",
    ],
    related: ['stocks', 'smart-bags', 'reminders', 'dia-vault'],
  },
  {
    id: 'brain-scan',
    name: 'Analyse de documents',
    summary: "Transforme une ordonnance en stock à jour et en rappel de renouvellement.",
    minPlan: 'plus',
    path: '/analyse-documents',
    group: 'documents',
    details: [
      'Lit le texte d’une ordonnance rangée dans le coffre-fort.',
      'Propose les consommables à créer ou à réapprovisionner : vous validez chaque ligne.',
      'Crée le rappel de renouvellement et l’inscrit dans l’historique.',
      "N'extrait jamais de posologie.",
    ],
    related: ['dia-vault', 'stocks', 'reminders'],
  },
  {
    id: 'dia-vault',
    name: 'Coffre-fort',
    summary: 'Ordonnances, certificats et PAI rangés et toujours à portée.',
    minPlan: 'free',
    path: '/coffre-fort',
    group: 'documents',
    details: [
      'Range les documents par type, avec leurs dates de validité.',
      "Analyse chaque fichier avec un antivirus avant qu'il soit consultable.",
      'Fournit ordonnance et certificat au moment de préparer un voyage.',
    ],
    related: ['brain-scan', 'dia-travel', 'parent-mode'],
  },
  {
    id: 'smart-bags',
    name: 'Sacs',
    summary: 'Un sac par activité, avec la liste de ce qu’il doit contenir.',
    minPlan: 'free',
    path: '/sacs',
    group: 'outings',
    details: [
      'Un sac par activité : sport, école, travail, voyage.',
      'Chaque sac a sa liste de matériel et les quantités attendues.',
    ],
    related: ['ready-check', 'stocks', 'dia-travel'],
  },
  {
    id: 'ready-check',
    name: 'Vérification des sacs',
    summary: 'Avant de partir, ce qui manque. Au retour, ce qui retourne au stock.',
    minPlan: 'free',
    path: '/sacs/verification',
    group: 'outings',
    details: [
      'Liste ce qui manque dans le sac et ce qui est disponible à la maison.',
      'Complète le sac depuis le stock, qui diminue d’autant.',
      'Au retour, range ce qui reste dans le stock.',
    ],
    related: ['smart-bags', 'stocks', 'reminders'],
  },
  {
    id: 'stocks',
    name: 'Stocks',
    summary: 'Consommables, quantités et dates de péremption.',
    minPlan: 'free',
    path: '/stocks',
    group: 'outings',
    details: [
      'Suit les quantités et les dates de péremption de chaque consommable.',
      "Trace chaque mouvement, qu'il vienne d'un sac, d'un document ou d'une saisie.",
      'Crée un rappel de réapprovisionnement quand le stock passe sous votre seuil.',
    ],
    related: ['ready-check', 'brain-scan', 'reminders'],
  },
  {
    id: 'reminders',
    name: 'Rappels',
    summary: 'Vos routines, et les rappels que les autres modules créent pour vous.',
    minPlan: 'free',
    path: '/rappels',
    group: 'daily',
    details: [
      'Routines récurrentes et rappels ponctuels.',
      'Rappels automatiques : stock bas, renouvellement d’ordonnance, préparation d’un voyage.',
      "Les rappels automatiques ne sont jamais limités par l'offre.",
    ],
    related: ['stocks', 'brain-scan', 'dia-travel'],
  },
  {
    id: 'dia-travel',
    name: 'Voyages',
    summary: 'Ce qu’il faut emporter, calculé pour la durée du séjour.',
    minPlan: 'plus',
    path: '/voyages',
    group: 'outings',
    details: [
      "Calcule les unités à emporter selon la durée d'usage que vous indiquez.",
      "Vérifie l'ordonnance, le certificat, la carte d'urgence et le sac.",
      'Crée le sac de voyage, un rappel de réapprovisionnement 7 jours avant et une vérification la veille.',
    ],
    related: ['smart-bags', 'dia-vault', 'emergency-card'],
  },
  {
    id: 'timeline',
    name: 'Historique',
    summary: 'Ce qui s’est passé, quand, et qui l’a fait.',
    minPlan: 'free',
    path: '/historique',
    group: 'daily',
    details: [
      'Retrace stocks, sacs, documents et partages au fil du temps.',
      'Indique quel proche a fait une action quand vous partagez votre espace.',
    ],
    related: ['stocks', 'smart-bags', 'dia-circle'],
  },
  {
    id: 'dia-circle',
    name: 'Proches',
    summary: 'Partagez ce que vous choisissez avec les personnes qui vous aident.',
    minPlan: 'plus',
    path: '/proches',
    group: 'family',
    details: [
      'Partage module par module, en lecture seule ou en modification.',
      'Chaque partage se retire à tout moment.',
      "Les actions d'un proche sont signées dans l'historique.",
    ],
    related: ['timeline', 'parent-mode'],
  },
  {
    id: 'parent-mode',
    name: 'Mode parent',
    summary: 'Le suivi de chaque enfant, cartable et PAI compris.',
    minPlan: 'plus',
    path: '/mode-parent',
    group: 'family',
    details: [
      "Une vue d'ensemble pour chaque enfant suivi.",
      "Cartable, PAI et carte d'urgence réunis.",
      'Un PAI expiré remonte en action urgente.',
    ],
    related: ['ready-check', 'dia-vault', 'emergency-card'],
  },
  {
    id: 'emergency-card',
    name: "Carte d'urgence",
    summary: 'Les informations à montrer aux secours, accessibles sans compte.',
    minPlan: 'free',
    path: '/urgence',
    group: 'emergency',
    details: [
      'Rassemble les informations essentielles à montrer aux secours.',
      'Partage par lien ou QR code, sans compte, et révocable.',
      'Chaque consultation du lien est datée.',
      'Reste consultable hors connexion sur le web.',
    ],
    related: ['parent-mode', 'dia-travel'],
  },
  {
    id: 'equipment-catalog',
    name: 'Catalogue matériel',
    summary: 'Dispositifs DT1 et compatibilités, chaque information sourcée.',
    minPlan: 'free',
    path: '/catalogue',
    group: 'documents',
    details: [
      'Caractéristiques, versions et compatibilités des dispositifs DT1.',
      'Disponibilité par pays, chaque fait relié à sa source.',
      'Ajout de votre propre matériel.',
    ],
    related: ['stocks', 'emergency-card'],
  },
];

export function getFeature(id: FeatureId): Feature {
  const feature = FEATURES.find((f) => f.id === id);
  if (!feature) throw new Error(`Fonctionnalité inconnue : ${id}`);
  return feature;
}

export function findFeatureByPath(path: string): Feature | undefined {
  return FEATURES.find((f) => f.path === path);
}
