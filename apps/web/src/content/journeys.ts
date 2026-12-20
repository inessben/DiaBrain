import type { FeatureId } from '@diabrain/core';

export interface JourneyStep {
  feature: FeatureId;
  text: string;
}

export interface Journey {
  id: string;
  title: string;
  steps: JourneyStep[];
}

/** Parcours décrits dans docs/architecture.md (« Parcours utilisateurs »), tels que l'API les enchaîne. */
export const JOURNEYS: Journey[] = [
  {
    id: 'ordonnance',
    title: 'Une ordonnance devient un stock à jour.',
    steps: [
      { feature: 'dia-vault', text: "Vous rangez l'ordonnance dans le coffre-fort." },
      {
        feature: 'brain-scan',
        text: "L'analyse propose les consommables : vous validez chaque ligne.",
      },
      { feature: 'stocks', text: 'Le stock est créé ou réapprovisionné.' },
      { feature: 'reminders', text: 'Un rappel de renouvellement est programmé.' },
    ],
  },
  {
    id: 'sortie',
    title: 'Préparer une sortie sans rien oublier.',
    steps: [
      { feature: 'ready-check', text: 'La vérification liste ce qui manque dans le sac.' },
      { feature: 'stocks', text: 'Le sac se complète depuis le stock, qui diminue d’autant.' },
      {
        feature: 'reminders',
        text: 'Si le stock devient bas, un rappel de réapprovisionnement est créé.',
      },
      { feature: 'smart-bags', text: 'Au retour, ce qui reste retourne au stock.' },
    ],
  },
  {
    id: 'voyage',
    title: 'Partir en voyage avec ce qu’il faut.',
    steps: [
      {
        feature: 'dia-travel',
        text: "Les unités à emporter sont calculées selon la durée d'usage que vous indiquez.",
      },
      { feature: 'dia-vault', text: "L'ordonnance et le certificat sont vérifiés." },
      { feature: 'smart-bags', text: 'Un sac de voyage est créé et relié au séjour.' },
      {
        feature: 'reminders',
        text: 'Réapprovisionnement 7 jours avant, vérification du sac la veille.',
      },
    ],
  },
  {
    id: 'enfant',
    title: 'Accompagner un enfant.',
    steps: [
      { feature: 'parent-mode', text: "Chaque enfant suivi a sa vue d'ensemble." },
      { feature: 'ready-check', text: 'Le cartable se vérifie comme un sac.' },
      { feature: 'dia-vault', text: 'Un PAI expiré remonte en action urgente.' },
      {
        feature: 'dia-circle',
        text: "L'autre parent peut suivre et agir, selon ce que vous partagez.",
      },
    ],
  },
];
