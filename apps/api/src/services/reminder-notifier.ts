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
 * Les récurrences suivent le fuseau du titulaire du profil, comme l'agenda et le téléphone : la
 * même occurrence a la même date partout, y compris pour un proche dans un autre pays.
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
        profile: { select: { owner: { select: { timezone: true } } } },
      },
    });
    const due = reminders.flatMap((r) => {
      const occurrences = nextOccurrences(r.firstAt, r.rrule, {
        from,
        to: now,
        limit: 5,
        timeZone: r.profile.owner.timezone,
      });
      return occurrences.length > 0 ? [{ r, occurrences }] : [];
    });
    if (due.length === 0) return 0;

    // Les fenêtres se recouvrent pendant tout le rattrapage : ce qui est déjà envoyé est écarté
    // en une lecture, au lieu d'être retenté à chaque passage. La clé unique reste la garantie.
    const sent = new Set(
      (
        await this.db.notification.findMany({
          where: {
            profileId: { in: [...new Set(due.map(({ r }) => r.profileId))] },
            kind: 'reminder',
            createdAt: { gte: from },
          },
          select: { dedupeKey: true },
        })
      ).map((n) => n.dedupeKey),
    );

    const recipients = new Map<string, Promise<string[]>>();
    let created = 0;
    for (const { r, occurrences } of due) {
      if (!recipients.has(r.profileId)) {
        recipients.set(r.profileId, profileRecipients(this.db, r.profileId, 'reminders', now));
      }
      for (const userId of await recipients.get(r.profileId)!) {
        for (const at of occurrences) {
          const dedupeKey = `reminder:${r.id}:${at.toISOString()}:${userId}`;
          if (sent.has(dedupeKey)) continue;
          const ok = await this.notifications.notify({
            userId,
            profileId: r.profileId,
            category: 'reminders',
            kind: 'reminder',
            title: r.title,
            data: { reminderId: r.id, at: at.toISOString() },
            dedupeKey,
            occurrence: { reminderId: r.id, version: r.updatedAt.toISOString(), at },
          });
          if (ok) created++;
        }
      }
    }
    return created;
  }
}
