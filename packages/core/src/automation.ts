/**
 * Interconnexion des modules : rappels créés automatiquement par DiaBrain à partir des
 * données des autres modules (stocks, DiaVault, DiaTravel). Règles pures, partagées entre
 * l'API (qui les applique) et les clients (qui peuvent les expliquer).
 *
 * Ces rappels portent uniquement sur de la logistique : réapprovisionner, renouveler un
 * document, vérifier un sac. L'utilisateur peut les désactiver ou les supprimer.
 */
import { stockLevel } from './stock.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Délai d'anticipation des péremptions (consommables et documents), en jours. */
export const EXPIRY_LEAD_DAYS = 30;
/** Ready Check rappelé la veille du départ. */
export const DEPARTURE_CHECK_LEAD_DAYS = 1;
/** Réapprovisionnement avant un voyage : une semaine avant le départ. */
export const TRIP_RESTOCK_LEAD_DAYS = 7;

export const AUTO_REMINDER_SOURCES = ['supply', 'document', 'trip'] as const;
export type AutoReminderSource = (typeof AUTO_REMINDER_SOURCES)[number];

export type AutoReminderKind = 'restock' | 'expiry' | 'bag';

export interface AutoReminderSpec {
  sourceType: AutoReminderSource;
  sourceId: string;
  kind: AutoReminderKind;
  title: string;
  firstAt: Date;
}

/** Une date passée est ramenée à maintenant : le rappel devient immédiatement dû. */
const notBefore = (date: Date, now: Date) => (date < now ? now : date);

export interface SupplyState {
  id: string;
  name: string;
  quantity: number;
  lowStockThreshold: number;
  expiresAt?: Date | null;
}

/** Rappels attendus pour un consommable, par type. `null` : aucun rappel ne doit exister. */
export function supplyReminders(
  s: SupplyState,
  now: Date = new Date(),
): Record<'restock' | 'expiry', AutoReminderSpec | null> {
  const base = { sourceType: 'supply' as const, sourceId: s.id };
  const level = stockLevel(s.quantity, s.lowStockThreshold);
  return {
    restock:
      level === 'ok'
        ? null
        : {
            ...base,
            kind: 'restock',
            title: level === 'empty' ? `Stock épuisé : ${s.name}` : `Réapprovisionner : ${s.name}`,
            firstAt: now,
          },
    // Un consommable épuisé n'a plus de péremption à surveiller.
    expiry:
      s.expiresAt && s.quantity > 0
        ? {
            ...base,
            kind: 'expiry',
            title: `Péremption proche : ${s.name}`,
            firstAt: notBefore(new Date(s.expiresAt.getTime() - EXPIRY_LEAD_DAYS * DAY_MS), now),
          }
        : null,
  };
}

export function documentReminder(
  d: { id: string; title: string; expiresAt?: Date | null },
  now: Date = new Date(),
): AutoReminderSpec | null {
  if (!d.expiresAt) return null;
  return {
    sourceType: 'document',
    sourceId: d.id,
    kind: 'expiry',
    title: `Renouveler : ${d.title}`,
    firstAt: notBefore(new Date(d.expiresAt.getTime() - EXPIRY_LEAD_DAYS * DAY_MS), now),
  };
}

/** Rappels d'un voyage : Ready Check la veille ; réapprovisionnement si le plan a un manque. */
export function tripReminders(
  t: { id: string; destination: string; startDate: Date; shortfall?: readonly string[] },
  now: Date = new Date(),
): Record<'bag' | 'restock', AutoReminderSpec | null> {
  const base = { sourceType: 'trip' as const, sourceId: t.id };
  if (t.startDate < now) return { bag: null, restock: null };
  return {
    bag: {
      ...base,
      kind: 'bag',
      title: `Vérifier le sac avant ${t.destination}`,
      firstAt: notBefore(new Date(t.startDate.getTime() - DEPARTURE_CHECK_LEAD_DAYS * DAY_MS), now),
    },
    restock: t.shortfall?.length
      ? {
          ...base,
          kind: 'restock',
          title: `Avant ${t.destination}, compléter : ${t.shortfall.join(', ')}`.slice(0, 200),
          firstAt: notBefore(
            new Date(t.startDate.getTime() - TRIP_RESTOCK_LEAD_DAYS * DAY_MS),
            now,
          ),
        }
      : null,
  };
}
