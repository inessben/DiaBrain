import { nextOccurrences } from '@diabrain/core';
import { timeZoneOf, type ProfileScope, type Reminder } from './entities.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** iOS garde 64 notifications programmées par application : marge pour les autres usages. */
export const MAX_LOCAL_REMINDERS = 50;
export const LOCAL_REMINDER_DAYS = 14;

export interface LocalReminder {
  /** Stable pour une même occurrence : reprogrammer ne crée pas de doublon. */
  id: string;
  reminderId: string;
  profileId: string;
  title: string;
  at: Date;
}

/** Ce que l'appareil fait sonner lui-même ; l'API n'y envoie pas de push pour ces rappels. */
export interface LocalReminderCoverage {
  until: string;
  /** Version (`updatedAt`) de chaque rappel programmé : modifié ailleurs, il repasse en push. */
  reminders: Record<string, string>;
}

/** Rappels à programmer sur le téléphone, pour qu'ils sonnent même sans réseau. */
export function planLocalReminders(
  reminders: readonly Reminder[],
  now: Date,
  scope: readonly ProfileScope[] = [],
): { items: LocalReminder[]; coverage: LocalReminderCoverage } {
  const horizon = new Date(now.getTime() + LOCAL_REMINDER_DAYS * DAY_MS);
  const active = reminders.filter((r) => r.active);
  const all = active
    .flatMap((r) =>
      nextOccurrences(new Date(r.firstAt), r.rrule, {
        from: new Date(now.getTime() + 1),
        to: horizon,
        limit: MAX_LOCAL_REMINDERS + 1,
        timeZone: timeZoneOf(scope, r.profileId),
      }).map((at) => ({
        id: `reminder:${r.id}:${at.toISOString()}`,
        reminderId: r.id,
        profileId: r.profileId,
        title: r.title,
        at,
      })),
    )
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  // Liste tronquée : la couverture s'arrête juste avant la première occurrence laissée de côté.
  const leftOut = all[MAX_LOCAL_REMINDERS];
  const until = leftOut ? new Date(leftOut.at.getTime() - 1) : horizon;
  return {
    items: all.slice(0, MAX_LOCAL_REMINDERS),
    coverage: {
      until: until.toISOString(),
      reminders: Object.fromEntries(
        active.filter((r) => !r.id.startsWith('local-')).map((r) => [r.id, r.updatedAt]),
      ),
    },
  };
}
