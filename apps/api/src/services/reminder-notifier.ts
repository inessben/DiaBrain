import { nextOccurrences } from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import type { NotificationService } from '../modules/notifications/service.js';
import { profileRecipients } from './notification-policy.js';

/**
 * Notifications des rappels (worker, chaque minute).
 *
 * Sans état : à chaque passage, les occurrences de la fenêtre [maintenant − rattrapage,
 * maintenant] sont notifiées ; la clé de déduplication (rappel, occurrence, destinataire)
 * garantit un seul envoi même si les fenêtres se recouvrent, si plusieurs workers tournent
 * ou si le worker redémarre après une panne (les rappels manqués sont rattrapés).
 *
 * Les récurrences sont calculées en UTC (comme l'agenda) : le fuseau du profil reste à
 * prendre en compte dans `core/recurrence`.
 */
export class ReminderNotifier {
  constructor(
    private readonly db: PrismaClient,
    private readonly notifications: NotificationService,
    private readonly catchUpMs: number,
  ) {}

  async tick(now = new Date()): Promise<number> {
    const from = new Date(now.getTime() - this.catchUpMs);
    const reminders = await this.db.reminder.findMany({
      where: {
        active: true,
        firstAt: { lte: now },
        OR: [{ rrule: { not: null } }, { firstAt: { gte: from } }],
      },
      select: {
        id: true,
        profileId: true,
        title: true,
        kind: true,
        firstAt: true,
        rrule: true,
        updatedAt: true,
      },
    });
    const recipients = new Map<string, Promise<string[]>>();
    let created = 0;
    for (const r of reminders) {
      const occurrences = nextOccurrences(r.firstAt, r.rrule, { from, to: now, limit: 5 });
      if (occurrences.length === 0) continue;
      if (!recipients.has(r.profileId)) {
        recipients.set(r.profileId, profileRecipients(this.db, r.profileId, 'reminders', now));
      }
      for (const userId of await recipients.get(r.profileId)!) {
        for (const at of occurrences) {
          const ok = await this.notifications.notify({
            userId,
            profileId: r.profileId,
            category: 'reminders',
            kind: 'reminder',
            title: r.title,
            data: { reminderId: r.id, at: at.toISOString() },
            dedupeKey: `reminder:${r.id}:${at.toISOString()}:${userId}`,
            occurrence: { reminderId: r.id, version: r.updatedAt.toISOString(), at },
          });
          if (ok) created++;
        }
      }
    }
    return created;
  }
}
