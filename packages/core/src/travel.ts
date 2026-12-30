/**
 * DiaTravel : estimation logistique du nombre d'unités de consommables à emporter.
 * L'utilisateur fournit lui-même la durée d'usage d'une unité (ex. un capteur dure
 * 10 jours) : DiaBrain compte des objets, il ne calcule jamais de dose.
 */
import type { SupplyCategory } from './schemas/stock.js';
import type { DocumentKind } from './schemas/vault.js';

export interface PackingNeedInput {
  tripDays: number;
  /** Nombre de jours couverts par une unité (ex. 10 pour un capteur). */
  daysPerUnit: number;
  /** Unités de réserve en plus, choisies par l'utilisateur. */
  spareUnits?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function tripDays(start: Date, end: Date): number {
  const startDay = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const endDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  return Math.max(1, Math.round((endDay - startDay) / DAY_MS) + 1);
}

/** Un voyage compte jusqu'à son dernier jour inclus (`endDate` est la date, à minuit UTC). */
export const firstOngoingEndDate = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

export function unitsToPack({ tripDays, daysPerUnit, spareUnits = 0 }: PackingNeedInput): number {
  if (tripDays <= 0 || daysPerUnit <= 0) throw new Error('Durées invalides.');
  return Math.ceil(tripDays / daysPerUnit) + Math.max(0, spareUnits);
}

export interface TravelSupply {
  id: string;
  name: string;
  category: SupplyCategory;
  quantity: number;
  /** Renseigné par l'utilisateur ; sans cette valeur, le consommable n'est pas planifié. */
  daysPerUnit?: number | null;
  expiresAt?: Date | null;
}

export interface TravelPlanLine {
  supplyItemId: string;
  name: string;
  category: SupplyCategory;
  needed: number;
  inStock: number;
  shortfall: number;
  /** Une partie du stock sera périmée avant la fin du voyage. */
  expiresDuringTrip: boolean;
}

export type TravelCheckStatus = 'ok' | 'missing' | 'expired' | 'expires-during-trip';

export interface TravelCheck {
  id: 'emergency-card' | 'travel-certificate' | 'prescription' | 'travel-bag';
  label: string;
  status: TravelCheckStatus;
  /** Document DiaVault ou sac concerné. */
  refId?: string;
}

export interface TravelPlan {
  days: number;
  spareUnits: number;
  lines: TravelPlanLine[];
  /** Consommables sans durée d'usage renseignée : à vérifier à la main. */
  unplanned: { supplyItemId: string; name: string }[];
  checks: TravelCheck[];
  notes: string[];
  ready: boolean;
}

export interface TravelPlanInput {
  startDate: Date;
  endDate: Date;
  spareUnits: number;
  timezoneChange: boolean;
  supplies: readonly TravelSupply[];
  documents: readonly { id: string; kind: DocumentKind; expiresAt?: Date | null }[];
  hasEmergencyCard: boolean;
  bag?: { id: string; ready: boolean } | null;
}

function documentCheck(
  id: 'travel-certificate' | 'prescription',
  label: string,
  docs: TravelPlanInput['documents'],
  start: Date,
  end: Date,
): TravelCheck {
  const candidates = docs.filter((d) => d.kind === id);
  if (candidates.length === 0) return { id, label, status: 'missing' };
  // Le document le plus durable fait foi ; sans date d'expiration, il est considéré valide.
  const best = [...candidates].sort(
    (a, b) => (b.expiresAt?.getTime() ?? Infinity) - (a.expiresAt?.getTime() ?? Infinity),
  )[0]!;
  const status: TravelCheckStatus = !best.expiresAt
    ? 'ok'
    : best.expiresAt < start
      ? 'expired'
      : best.expiresAt < end
        ? 'expires-during-trip'
        : 'ok';
  return { id, label, status, refId: best.id };
}

/** Plan de préparation d'un voyage : consommables à emporter, documents, sac, carte d'urgence. */
export function travelPlan(input: TravelPlanInput): TravelPlan {
  const days = tripDays(input.startDate, input.endDate);
  const lines: TravelPlanLine[] = [];
  const unplanned: TravelPlan['unplanned'] = [];

  for (const s of input.supplies) {
    if (!s.daysPerUnit || s.daysPerUnit <= 0) {
      unplanned.push({ supplyItemId: s.id, name: s.name });
      continue;
    }
    const needed = unitsToPack({
      tripDays: days,
      daysPerUnit: s.daysPerUnit,
      spareUnits: input.spareUnits,
    });
    lines.push({
      supplyItemId: s.id,
      name: s.name,
      category: s.category,
      needed,
      inStock: s.quantity,
      shortfall: Math.max(0, needed - s.quantity),
      expiresDuringTrip: Boolean(s.expiresAt && s.expiresAt < input.endDate),
    });
  }

  const checks: TravelCheck[] = [
    {
      id: 'emergency-card',
      label: "Carte d'urgence à jour",
      status: input.hasEmergencyCard ? 'ok' : 'missing',
    },
    documentCheck(
      'travel-certificate',
      'Certificat de transport du matériel',
      input.documents,
      input.startDate,
      input.endDate,
    ),
    documentCheck('prescription', 'Ordonnance', input.documents, input.startDate, input.endDate),
    input.bag
      ? {
          id: 'travel-bag',
          label: 'Sac de voyage prêt',
          status: input.bag.ready ? 'ok' : 'missing',
          refId: input.bag.id,
        }
      : { id: 'travel-bag', label: 'Sac de voyage prêt', status: 'missing' },
  ];

  const notes: string[] = [];
  if (input.timezoneChange) {
    notes.push(
      'Changement de fuseau horaire : vérifiez les heures de vos rappels et organisez ' +
        'vos horaires avec votre équipe soignante.',
    );
  }
  if (unplanned.length > 0) {
    notes.push(
      'Renseignez la durée d’usage d’un consommable (« jours par unité ») pour qu’il soit planifié.',
    );
  }

  const ready =
    lines.every((l) => l.shortfall === 0 && !l.expiresDuringTrip) &&
    checks.every((c) => c.status === 'ok');
  return { days, spareUnits: input.spareUnits, lines, unplanned, checks, notes, ready };
}
