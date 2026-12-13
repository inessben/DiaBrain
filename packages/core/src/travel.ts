/**
 * DiaTravel : estimation logistique du nombre d'unités de consommables à emporter.
 * L'utilisateur fournit lui-même la durée d'usage d'une unité (ex. un capteur dure
 * 10 jours) : DiaBrain compte des objets, il ne calcule jamais de dose.
 */
export interface PackingNeedInput {
  tripDays: number;
  /** Nombre de jours couverts par une unité (ex. 10 pour un capteur). */
  daysPerUnit: number;
  /** Unités de réserve en plus, choisies par l'utilisateur. */
  spareUnits?: number;
}

export function tripDays(start: Date, end: Date): number {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const startDay = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const endDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  return Math.max(1, Math.round((endDay - startDay) / DAY_MS) + 1);
}

export function unitsToPack({ tripDays, daysPerUnit, spareUnits = 0 }: PackingNeedInput): number {
  if (tripDays <= 0 || daysPerUnit <= 0) throw new Error('Durées invalides.');
  return Math.ceil(tripDays / daysPerUnit) + Math.max(0, spareUnits);
}
