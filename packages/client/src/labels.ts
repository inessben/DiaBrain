import type {
  BagActivity,
  DocumentKind,
  ExpiryStatus,
  StockLevel,
  SupplyCategory,
} from '@diabrain/core';
import type { ReminderKind } from './entities.js';

/** Libellés communs au web et au mobile. */
export const SUPPLY_LABELS: Record<SupplyCategory, string> = {
  sensor: 'Capteur',
  'pump-consumable': 'Consommable de pompe',
  'pen-needle': 'Aiguille pour stylo',
  'test-strip': 'Bandelette',
  lancet: 'Lancette',
  'hypo-kit': 'Kit resucrage',
  insulin: 'Insuline',
  other: 'Autre',
};

export const ACTIVITY_LABELS: Record<BagActivity, string> = {
  daily: 'Quotidien',
  sport: 'Sport',
  school: 'École',
  work: 'Travail',
  'night-out': 'Soirée',
  travel: 'Voyage',
  other: 'Autre',
};

export const REMINDER_LABELS: Record<ReminderKind, string> = {
  routine: 'Routine',
  restock: 'Réapprovisionnement',
  expiry: 'Péremption',
  appointment: 'Rendez-vous',
  bag: 'Sac',
  custom: 'Personnel',
};

export const DOCUMENT_LABELS: Record<DocumentKind, string> = {
  prescription: 'Ordonnance',
  'lab-result': "Résultat d'analyse",
  'medical-report': 'Compte rendu',
  'travel-certificate': 'Certificat de voyage',
  insurance: 'Assurance',
  'school-plan': 'PAI',
  other: 'Autre',
};

export const LEVEL_LABELS: Record<StockLevel, string> = {
  ok: 'Stock suffisant',
  low: 'Stock bas',
  empty: 'Épuisé',
};

export const EXPIRY_LABELS: Record<ExpiryStatus, string> = {
  ok: 'Valide',
  'expiring-soon': 'Expire bientôt',
  expired: 'Expiré',
  unknown: 'Sans date',
};

/** Récurrences proposées à la saisie ; l'API en accepte davantage. */
export const REPEAT_OPTIONS = [
  { value: '', label: 'Une seule fois' },
  { value: 'FREQ=DAILY', label: 'Tous les jours' },
  { value: 'FREQ=WEEKLY', label: 'Toutes les semaines' },
  { value: 'FREQ=MONTHLY', label: 'Tous les mois' },
] as const;

export const repeatLabel = (rrule: string | null) =>
  REPEAT_OPTIONS.find((o) => o.value === (rrule ?? ''))?.label ?? 'Récurrence personnalisée';

/** Date sans heure (péremption, voyage) : stockée à minuit UTC, donc affichée en UTC. */
export const formatDay = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));

/** Date et heure dans le fuseau de l'appareil. */
export const formatMoment = (date: Date | string) =>
  new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(date));
