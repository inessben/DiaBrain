import { RETENTION } from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import type { Env } from './config/env.js';
import type { Job } from './lib/job-runner.js';
import type { Services } from './services/container.js';

const DAY_MS = 24 * 3600_000;

/**
 * Tâches de fond de la plateforme. Toutes sont sûres en parallèle sur plusieurs instances :
 * réservation `FOR UPDATE SKIP LOCKED` ou clés de déduplication.
 */
export function createJobs(services: Services, db: PrismaClient, env: Env): Job[] {
  const jobs: Job[] = [
    // Fiabilité inter-modules : relance des abonnés en échec.
    {
      name: 'outbox',
      intervalMs: 15_000,
      run: async () => ({ retried: await services.events.retryDue() }),
    },
    // DiaVault : vérification des fichiers envoyés.
    { name: 'documents', intervalMs: 10_000, run: () => services.documents.processDue() },
    // Rappels → notifications (avec rattrapage), puis envoi push.
    {
      name: 'reminders',
      intervalMs: 60_000,
      run: async () => ({ notified: await services.reminderNotifier.tick() }),
    },
    { name: 'push', intervalMs: 10_000, run: () => services.pushDispatcher.deliverDue() },
    // Entretien : rétention et nettoyage.
    {
      name: 'maintenance',
      intervalMs: 60 * 60_000,
      run: async () => {
        const now = Date.now();
        const [
          abandoned,
          syncPurged,
          outboxPurged,
          idempotency,
          deliveries,
          notifications,
          mails,
          sessions,
          audit,
        ] = await Promise.all([
          services.documents.cleanupAbandoned(new Date(now - env.UPLOAD_ABANDON_HOURS * 3600_000)),
          services.sync.purge(new Date(now)),
          services.events.purge(new Date(now - 7 * DAY_MS)),
          db.idempotencyRecord
            .deleteMany({ where: { expiresAt: { lt: new Date(now) } } })
            .then((r) => r.count),
          db.notificationDelivery
            .deleteMany({
              where: {
                status: { in: ['SENT', 'DEAD'] },
                notification: { createdAt: { lt: new Date(now - 30 * DAY_MS) } },
              },
            })
            .then((r) => r.count),
          db.notification
            .deleteMany({ where: { readAt: { lt: new Date(now - 180 * DAY_MS) } } })
            .then((r) => r.count),
          db.mailQueue
            .deleteMany({
              where: {
                OR: [{ sentAt: { not: null } }, { deadAt: { not: null } }],
                createdAt: { lt: new Date(now - 7 * DAY_MS) },
              },
            })
            .then((r) => r.count),
          services.auth.purgeExpired(new Date(now)),
          services.audit.purge(new Date(now - RETENTION.auditDays * DAY_MS)),
        ]);
        return {
          abandoned,
          syncPurged,
          outboxPurged,
          idempotency,
          deliveries,
          notifications,
          mails,
          sessions,
          audit,
        };
      },
    },
    {
      name: 'inactive-accounts',
      intervalMs: 60 * 60_000,
      run: () => services.inactiveAccounts.run(),
    },
  ];
  if (services.mailQueue) {
    const queue = services.mailQueue;
    jobs.push({ name: 'mail', intervalMs: 30_000, run: () => queue.retryDue() });
  }
  return jobs;
}
