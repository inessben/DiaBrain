/**
 * Rappels : sous-ensemble de RRULE (RFC 5545) suffisant pour des routines d'organisation.
 * FREQ=DAILY|WEEKLY|MONTHLY|YEARLY ; INTERVAL ; COUNT ; UNTIL ; BYDAY (hebdomadaire).
 * L'heure de `firstAt` est conservée dans le fuseau donné (UTC par défaut) : « 8 h » reste 8 h
 * après un changement d'heure.
 */
export type RecurrenceFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export interface Recurrence {
  freq: RecurrenceFrequency;
  interval: number;
  count?: number;
  until?: Date;
  /** UNTIL sans « Z » : heure du fuseau du rappel, et non instant UTC. */
  untilIsLocal?: boolean;
  /** Jours de la semaine (0 = lundi … 6 = dimanche), pour FREQ=WEEKLY. */
  byDay?: number[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
const FREQUENCIES: readonly RecurrenceFrequency[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];

function parseUntil(value: string): Date {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(value);
  if (!m) throw new Error(`UNTIL invalide : ${value}`);
  const [, y, mo, d, h = '23', mi = '59', s = '59'] = m;
  return new Date(Date.UTC(+y!, +mo! - 1, +d!, +h, +mi, +s));
}

/** Analyse une RRULE (avec ou sans préfixe « RRULE: »). Lève une erreur si elle est invalide. */
export function parseRRule(rule: string): Recurrence {
  const parts = rule
    .trim()
    .replace(/^RRULE:/i, '')
    .split(';')
    .filter(Boolean);
  const fields = new Map<string, string>();
  for (const part of parts) {
    const [key, value] = part.split('=');
    if (!key || !value || fields.has(key.toUpperCase()))
      throw new Error(`RRULE invalide : ${rule}`);
    fields.set(key.toUpperCase(), value.toUpperCase());
  }
  const freq = fields.get('FREQ') as RecurrenceFrequency | undefined;
  if (!freq || !FREQUENCIES.includes(freq)) throw new Error('FREQ manquant ou non pris en charge.');

  const known = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY']);
  for (const key of fields.keys()) {
    if (!known.has(key)) throw new Error(`Paramètre RRULE non pris en charge : ${key}`);
  }

  const interval = Number(fields.get('INTERVAL') ?? '1');
  if (!Number.isInteger(interval) || interval < 1 || interval > 366) {
    throw new Error('INTERVAL invalide.');
  }
  const recurrence: Recurrence = { freq, interval };

  const count = fields.get('COUNT');
  if (count !== undefined) {
    const n = Number(count);
    if (!Number.isInteger(n) || n < 1 || n > 10_000) throw new Error('COUNT invalide.');
    recurrence.count = n;
  }
  const until = fields.get('UNTIL');
  if (until !== undefined) {
    recurrence.until = parseUntil(until);
    if (!until.endsWith('Z')) recurrence.untilIsLocal = true;
  }
  if (recurrence.count && recurrence.until) throw new Error('COUNT et UNTIL sont exclusifs.');

  const byDay = fields.get('BYDAY');
  if (byDay !== undefined) {
    if (freq !== 'WEEKLY') throw new Error('BYDAY n’est pris en charge qu’en FREQ=WEEKLY.');
    const days = byDay.split(',').map((d) => WEEKDAYS.indexOf(d as (typeof WEEKDAYS)[number]));
    if (days.some((d) => d < 0)) throw new Error('BYDAY invalide.');
    recurrence.byDay = [...new Set(days)].sort((a, b) => a - b);
  }
  return recurrence;
}

export function isValidRRule(rule: string): boolean {
  try {
    parseRRule(rule);
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Les fuseaux ne changent de décalage que sur un quart d'heure : un calcul par tranche suffit. */
const QUARTER_MS = 15 * 60 * 1000;
const MAX_OFFSETS = 100_000;
const offsets = new Map<string, number>();

/** Décalage du fuseau à cet instant (ms) : heure locale = UTC + décalage. */
function offsetAt(ms: number, timeZone: string): number {
  const start = Math.floor(ms / QUARTER_MS) * QUARTER_MS;
  const key = `${timeZone}:${start}`;
  let offset = offsets.get(key);
  if (offset === undefined) {
    // Intl est lent, et le worker relit tous les rappels chaque minute.
    if (offsets.size >= MAX_OFFSETS) offsets.clear();
    offset = readOffset(start, timeZone);
    offsets.set(key, offset);
  }
  return offset;
}

function readOffset(ms: number, timeZone: string): number {
  const p: Record<string, number> = {};
  for (const { type, value } of formatterOf(timeZone).formatToParts(ms)) p[type] = Number(value);
  // Certains moteurs écrivent minuit « 24 ».
  const local = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
  return local - ms;
}

/**
 * Passage entre instants et heure locale (portée par les champs UTC d'une `Date`). Règles de la
 * RFC 5545 : une heure qui n'existe pas (passage à l'heure d'été) est décalée d'autant, une heure
 * qui existe deux fois désigne la première.
 */
function zone(timeZone: string | undefined) {
  if (!timeZone || timeZone === 'UTC') {
    return { toLocal: (d: Date) => d, toInstant: (d: Date) => d };
  }
  return {
    toLocal: (d: Date) => new Date(d.getTime() + offsetAt(d.getTime(), timeZone)),
    toInstant: (local: Date) => {
      const ms = local.getTime();
      const before = offsetAt(ms - DAY_MS, timeZone);
      const after = offsetAt(ms + DAY_MS, timeZone);
      if (before === after || offsetAt(ms - before, timeZone) === before) {
        return new Date(ms - before);
      }
      return new Date(offsetAt(ms - after, timeZone) === after ? ms - after : ms - before);
    },
  };
}

/** Lundi = 0 … dimanche = 6. */
const weekday = (d: Date) => (d.getUTCDay() + 6) % 7;

function addMonths(base: Date, months: number): Date | null {
  const y = base.getUTCFullYear();
  const m = base.getUTCMonth() + months;
  const d = new Date(base);
  d.setUTCFullYear(y, m, base.getUTCDate());
  // RFC 5545 : une date inexistante (31 février…) est ignorée, pas reportée.
  return d.getUTCDate() === base.getUTCDate() ? d : null;
}

/** Génère les occurrences dans l'ordre, à partir de firstAt (incluse). */
function* occurrences(firstAt: Date, r: Recurrence): Generator<Date> {
  if (r.freq === 'WEEKLY' && r.byDay?.length) {
    const time =
      firstAt.getTime() -
      Date.UTC(firstAt.getUTCFullYear(), firstAt.getUTCMonth(), firstAt.getUTCDate());
    const weekStart =
      Date.UTC(firstAt.getUTCFullYear(), firstAt.getUTCMonth(), firstAt.getUTCDate()) -
      weekday(firstAt) * DAY_MS;
    for (let week = 0; ; week += r.interval) {
      for (const day of r.byDay) {
        const at = new Date(weekStart + (week * 7 + day) * DAY_MS + time);
        if (at >= firstAt) yield at;
      }
    }
  }
  for (let i = 0; ; i++) {
    const step = i * r.interval;
    if (r.freq === 'DAILY') yield new Date(firstAt.getTime() + step * DAY_MS);
    else if (r.freq === 'WEEKLY') yield new Date(firstAt.getTime() + step * 7 * DAY_MS);
    else {
      const at = addMonths(firstAt, r.freq === 'MONTHLY' ? step : step * 12);
      if (at) yield at;
    }
  }
}

export interface OccurrenceWindow {
  /** Première date (incluse) à retourner. */
  from: Date;
  /** Dernière date (incluse) à retourner. */
  to?: Date;
  /** Nombre maximal d'occurrences retournées. */
  limit?: number;
  /** Fuseau IANA dans lequel l'heure du rappel est conservée. */
  timeZone?: string;
}

const MAX_ITERATIONS = 100_000;

/**
 * Occurrences d'un rappel dans une fenêtre. Sans RRULE, le rappel est ponctuel.
 * Pour les fréquences à pas fixe, on saute directement au voisinage de `from`.
 */
export function nextOccurrences(
  firstAt: Date,
  rrule: string | null | undefined,
  { from, to, limit = 10, timeZone }: OccurrenceWindow,
): Date[] {
  const inWindow = (d: Date) => d >= from && (!to || d <= to);
  if (!rrule) return inWindow(firstAt) && limit > 0 ? [firstAt] : [];

  const r = parseRRule(rrule);
  const { toLocal, toInstant } = zone(timeZone);
  // Tout le calendrier se calcule en heure locale ; seules les dates retenues sont converties.
  const first = toLocal(firstAt);
  const localFrom = toLocal(from);
  const until = r.until && r.untilIsLocal ? toInstant(r.until) : r.until;
  const out: Date[] = [];
  let index = 0;
  let start = first;

  // Saut direct pour DAILY / WEEKLY sans BYDAY (évite d'itérer sur des années d'occurrences).
  const fixedStep =
    r.freq === 'DAILY' ? DAY_MS : r.freq === 'WEEKLY' && !r.byDay?.length ? 7 * DAY_MS : 0;
  if (fixedStep && localFrom > first) {
    const stepMs = fixedStep * r.interval;
    const skip = Math.max(0, Math.floor((localFrom.getTime() - first.getTime()) / stepMs) - 1);
    index = skip;
    start = new Date(first.getTime() + skip * stepMs);
  }

  // Même saut pour les jours de semaine choisis, sauf avec COUNT (il faut alors tout compter) :
  // on garde le jour et l'heure de départ, donc le même calendrier, quelques semaines avant.
  if (r.freq === 'WEEKLY' && r.byDay?.length && r.count === undefined && localFrom > first) {
    const stepMs = 7 * DAY_MS * r.interval;
    const skip = Math.max(0, Math.floor((localFrom.getTime() - first.getTime()) / stepMs) - 1);
    start = new Date(first.getTime() + skip * stepMs);
  }

  const gen = occurrences(start, r);
  for (let i = 0; i < MAX_ITERATIONS && out.length < limit; i++) {
    const local = gen.next().value as Date;
    if (r.count !== undefined && index >= r.count) break;
    index++;
    // Un jour de marge couvre tout changement d'heure : inutile de convertir plus tôt.
    if (local.getTime() < localFrom.getTime() - DAY_MS) continue;
    const at = local.getTime() === first.getTime() ? firstAt : toInstant(local);
    if (until && at > until) break;
    if (to && at > to) break;
    if (at >= from) out.push(at);
  }
  return out;
}

/** Prochaine occurrence à partir de `from`, ou null si le rappel est terminé. */
export function nextOccurrence(
  firstAt: Date,
  rrule: string | null | undefined,
  from: Date = new Date(),
  timeZone?: string,
): Date | null {
  return nextOccurrences(firstAt, rrule, { from, limit: 1, timeZone })[0] ?? null;
}
