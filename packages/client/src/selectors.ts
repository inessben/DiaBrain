import {
  brainActions,
  emergencyCardGaps,
  expiryStatus,
  firstOngoingEndDate,
  nextOccurrences,
  travelPlan,
  type BrainAction,
  type FeatureId,
  type TravelPlan,
} from '@diabrain/core';
import type { State } from './engine.js';
import {
  timeZoneOf,
  type EntityTypes,
  type ReminderKind,
  type Tables,
  type Trip,
} from './entities.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const asDate = (iso: string | null) => (iso ? new Date(iso) : null);

type Listed = 'supply' | 'bag' | 'reminder' | 'trip' | 'document';
const SORT_KEY: Record<Listed, string> = {
  supply: 'name',
  bag: 'name',
  reminder: 'firstAt',
  trip: 'startDate',
  document: 'title',
};

/** Entités d'un profil, dans l'ordre d'affichage. */
export function listOf<E extends Listed>(
  tables: Tables,
  entity: E,
  profileId: string,
): EntityTypes[E][] {
  const key = (e: EntityTypes[E]) =>
    String((e as unknown as Record<string, unknown>)[SORT_KEY[entity]]);
  return (Object.values(tables[entity]) as EntityTypes[E][])
    .filter((e) => e.profileId === profileId)
    .sort((a, b) => key(a).localeCompare(key(b), 'fr'));
}

export interface AgendaItem {
  reminderId: string;
  title: string;
  kind: ReminderKind;
  automatic: boolean;
  at: Date;
  overdue: boolean;
}

/** Même agenda que l'API : ponctuels en retard encore actifs, puis occurrences à venir. */
export function agenda(
  { tables, scope }: Pick<State, 'tables' | 'scope'>,
  profileId: string,
  now: Date,
  { days = 7, limit = 30 } = {},
): AgendaItem[] {
  const to = new Date(now.getTime() + days * DAY_MS);
  const timeZone = timeZoneOf(scope, profileId);
  return listOf(tables, 'reminder', profileId)
    .filter((r) => r.active)
    .flatMap((r) => {
      const first = new Date(r.firstAt);
      const item = (at: Date, overdue: boolean): AgendaItem => ({
        reminderId: r.id,
        title: r.title,
        kind: r.kind,
        automatic: r.automatic,
        at,
        overdue,
      });
      if (!r.rrule && first < now) return [item(first, true)];
      return nextOccurrences(first, r.rrule, { from: now, to, limit, timeZone }).map((at) =>
        item(at, false),
      );
    })
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.at.getTime() - b.at.getTime())
    .slice(0, limit);
}

/** Préparation d'un voyage, calculée sur l'appareil à partir de la copie locale. */
export function planTrip(tables: Tables, trip: Trip): TravelPlan {
  const bag = trip.bagId ? tables.bag[trip.bagId] : undefined;
  return travelPlan({
    startDate: new Date(trip.startDate),
    endDate: new Date(trip.endDate),
    spareUnits: trip.spareUnits,
    timezoneChange: trip.timezoneChange,
    supplies: listOf(tables, 'supply', trip.profileId).map((s) => ({
      ...s,
      expiresAt: asDate(s.expiresAt),
    })),
    documents: listOf(tables, 'document', trip.profileId)
      .filter((d) => d.processing.status !== 'rejected')
      .map((d) => ({ id: d.id, kind: d.kind, expiresAt: asDate(d.expiresAt) })),
    hasEmergencyCard: Boolean(tables['emergency-card'][trip.profileId]),
    bag: bag ? { id: bag.id, ready: bag.readiness.ready } : null,
  });
}

/** « À faire maintenant » d'un profil, disponible hors connexion. */
export function actionsFor(state: State, profileId: string, now: Date): BrainAction[] {
  const { tables, scope } = state;
  const readable = scope.find((s) => s.profileId === profileId)?.readable ?? [];
  const can = (f: FeatureId) => readable.includes(f);
  const trip = listOf(tables, 'trip', profileId).find(
    (t) => new Date(t.endDate) >= firstOngoingEndDate(now),
  );
  const card = tables['emergency-card'][profileId] ?? null;
  return brainActions({
    now,
    isManagedChild: tables.profile[profileId]?.kind === 'child',
    ...(can('stocks') && { supplies: listOf(tables, 'supply', profileId) }),
    ...(can('smart-bags') && {
      bags: listOf(tables, 'bag', profileId).map((b) => ({
        id: b.id,
        name: b.name,
        activity: b.activity,
        ready: b.readiness.ready,
        lastCheckAt: asDate(b.lastCheckAt),
      })),
    }),
    ...(can('dia-vault') && {
      documents: listOf(tables, 'document', profileId).map((d) => ({
        id: d.id,
        title: d.title,
        kind: d.kind,
        expiry: expiryStatus(asDate(d.expiresAt), now),
      })),
    }),
    ...(can('emergency-card') && { emergencyCard: { gaps: emergencyCardGaps(card) } }),
    nextTrip: trip
      ? {
          id: trip.id,
          destination: trip.destination,
          startDate: new Date(trip.startDate),
          plan: planTrip(tables, trip),
        }
      : null,
    dueReminders: agenda(state, profileId, now)
      .filter((a) => a.overdue)
      .map((a) => ({ id: a.reminderId, title: a.title, at: a.at })),
  });
}
