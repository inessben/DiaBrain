/**
 * Mon Brain : synthèse « à faire maintenant » construite à partir de tous les modules.
 * Règle pure : l'API fournit l'état, les clients affichent les actions dans cet ordre.
 */
import type { FeatureId } from './features.js';
import type { ExpiryStatus, StockLevel } from './stock.js';
import type { TravelPlan } from './travel.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Fenêtre de préparation d'un voyage affichée dans Mon Brain. */
export const TRIP_PREPARATION_DAYS = 14;
/** Un sac non vérifié depuis ce délai est signalé. */
export const BAG_CHECK_STALE_DAYS = 7;

export type BrainPriority = 'urgent' | 'soon' | 'info';

export interface BrainAction {
  id: string;
  priority: BrainPriority;
  feature: FeatureId;
  title: string;
  /** Objet concerné, pour que le client ouvre le bon écran. */
  refId?: string;
}

export interface EmergencyCardState {
  displayName: string;
  contacts: unknown[];
  equipment: string[];
}

/** Ce qui manque à une carte d'urgence pour être utile à un tiers. */
export function emergencyCardGaps(card: EmergencyCardState | null): string[] {
  if (!card) return ['card'];
  const gaps: string[] = [];
  if (card.contacts.length === 0) gaps.push('contacts');
  if (card.equipment.length === 0) gaps.push('equipment');
  return gaps;
}

export interface BrainInput {
  now: Date;
  isManagedChild: boolean;
  supplies?: readonly { id: string; name: string; level: StockLevel; expiry: ExpiryStatus }[];
  bags?: readonly {
    id: string;
    name: string;
    activity: string;
    ready: boolean;
    lastCheckAt: Date | null;
  }[];
  documents?: readonly { id: string; title: string; kind: string; expiry: ExpiryStatus }[];
  emergencyCard?: { gaps: string[] };
  nextTrip?: { id: string; destination: string; startDate: Date; plan: TravelPlan | null } | null;
  dueReminders?: readonly { id: string; title: string; at: Date }[];
}

const RANK: Record<BrainPriority, number> = { urgent: 0, soon: 1, info: 2 };

/** Actions prioritaires pour un profil. Les sections absentes (non partagées) sont ignorées. */
export function brainActions(input: BrainInput): BrainAction[] {
  const actions: BrainAction[] = [];
  const push = (a: BrainAction) => actions.push(a);

  for (const s of input.supplies ?? []) {
    if (s.level === 'empty')
      push({
        id: `stock-empty:${s.id}`,
        priority: 'urgent',
        feature: 'stocks',
        title: `Stock épuisé : ${s.name}`,
        refId: s.id,
      });
    else if (s.level === 'low')
      push({
        id: `stock-low:${s.id}`,
        priority: 'soon',
        feature: 'stocks',
        title: `Stock bas : ${s.name}`,
        refId: s.id,
      });
    if (s.expiry === 'expired')
      push({
        id: `stock-expired:${s.id}`,
        priority: 'urgent',
        feature: 'stocks',
        title: `Périmé : ${s.name}`,
        refId: s.id,
      });
    else if (s.expiry === 'expiring-soon')
      push({
        id: `stock-expiring:${s.id}`,
        priority: 'soon',
        feature: 'stocks',
        title: `Bientôt périmé : ${s.name}`,
        refId: s.id,
      });
  }

  for (const b of input.bags ?? []) {
    const stale =
      !b.lastCheckAt ||
      input.now.getTime() - b.lastCheckAt.getTime() > BAG_CHECK_STALE_DAYS * DAY_MS;
    if (!b.ready)
      push({
        id: `bag-incomplete:${b.id}`,
        priority: 'soon',
        feature: 'ready-check',
        title: `Sac incomplet : ${b.name}`,
        refId: b.id,
      });
    else if (stale)
      push({
        id: `bag-check:${b.id}`,
        priority: 'info',
        feature: 'ready-check',
        title: `Faire un Ready Check : ${b.name}`,
        refId: b.id,
      });
  }

  for (const d of input.documents ?? []) {
    // Mode parent : un PAI expiré bloque l'accueil à l'école, il est donc urgent.
    const schoolPlan = d.kind === 'school-plan' && input.isManagedChild;
    if (d.expiry === 'expired')
      push({
        id: `doc-expired:${d.id}`,
        priority: schoolPlan ? 'urgent' : 'soon',
        feature: 'dia-vault',
        title: `Document expiré : ${d.title}`,
        refId: d.id,
      });
    else if (d.expiry === 'expiring-soon')
      push({
        id: `doc-expiring:${d.id}`,
        priority: schoolPlan ? 'soon' : 'info',
        feature: 'dia-vault',
        title: `À renouveler : ${d.title}`,
        refId: d.id,
      });
  }

  if (input.emergencyCard?.gaps.includes('card'))
    push({
      id: 'emergency-card',
      priority: 'soon',
      feature: 'emergency-card',
      title: "Créer la carte d'urgence",
    });
  else if (input.emergencyCard?.gaps.length)
    push({
      id: 'emergency-card',
      priority: 'info',
      feature: 'emergency-card',
      title: "Compléter la carte d'urgence",
    });

  const trip = input.nextTrip;
  if (trip && trip.startDate.getTime() - input.now.getTime() <= TRIP_PREPARATION_DAYS * DAY_MS) {
    if (!trip.plan || !trip.plan.ready) {
      push({
        id: `trip:${trip.id}`,
        priority: trip.startDate.getTime() - input.now.getTime() <= 2 * DAY_MS ? 'urgent' : 'soon',
        feature: 'dia-travel',
        title: `Préparer le voyage : ${trip.destination}`,
        refId: trip.id,
      });
    }
  }

  for (const r of input.dueReminders ?? []) {
    if (r.at <= input.now)
      push({
        id: `reminder:${r.id}`,
        priority: 'soon',
        feature: 'reminders',
        title: r.title,
        refId: r.id,
      });
  }

  return actions.sort((a, b) => RANK[a.priority] - RANK[b.priority]);
}
