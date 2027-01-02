import {
  PUSH_TEXT,
  retryDelayMs,
  type NotificationCategory,
  type PushPlatform,
} from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { fromDb } from '../lib/enums.js';
import { silentLogger, type Logger } from '../lib/logger.js';
import type { PushGateway } from '../lib/push.js';
import type { SecretBox } from '../lib/secret-box.js';
import { PUSH_TOKEN_CONTEXT } from '../modules/notifications/service.js';

export interface DispatchOptions {
  maxAttempts?: number;
  /** Au-delà, une notification n'est plus envoyée (un rappel d'hier n'a plus d'intérêt). */
  maxAgeMs?: number;
  /** Échecs définitifs consécutifs avant de désactiver un appareil. */
  maxDeviceFailures?: number;
}

/**
 * Envoi des notifications push (worker). Chaque envoi (notification × appareil) est
 * réservé par un seul worker, relancé avec un délai croissant en cas d'échec temporaire,
 * et abandonné (DEAD) s'il est définitif, trop ancien ou trop souvent en échec. Un jeton
 * refusé par le fournisseur désactive l'appareil.
 */
export class NotificationDispatcher {
  constructor(
    private readonly db: PrismaClient,
    private readonly gateway: PushGateway,
    private readonly box: SecretBox,
    private readonly log: Logger = silentLogger,
    private readonly options: DispatchOptions = {},
  ) {}

  async deliverDue(limit = 100): Promise<{ sent: number; failed: number; dropped: number }> {
    // Horloge de l'application, comme les échéances qu'elle écrit (celle de la base peut dériver).
    const now = new Date();
    const claimed = await this.db.$queryRaw<{ id: string }[]>`
      UPDATE "NotificationDelivery" SET "nextAttemptAt" = ${new Date(now.getTime() + 2 * 60_000)}
      WHERE id IN (
        SELECT id FROM "NotificationDelivery"
        WHERE status IN ('PENDING', 'FAILED') AND "nextAttemptAt" <= ${now}
        ORDER BY "nextAttemptAt" LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
    const result = { sent: 0, failed: 0, dropped: 0 };
    if (claimed.length === 0) return result;
    const deliveries = await this.db.notificationDelivery.findMany({
      where: { id: { in: claimed.map((c) => c.id) } },
      include: {
        notification: {
          select: { id: true, category: true, kind: true, profileId: true, createdAt: true },
        },
        device: true,
      },
    });
    const maxAge = this.options.maxAgeMs ?? 24 * 3600_000;
    for (const d of deliveries) {
      const drop = async (reason: string) => {
        await this.db.notificationDelivery.update({
          where: { id: d.id },
          data: { status: 'DEAD', lastError: reason },
        });
        result.dropped++;
      };
      if (d.device.disabledAt) {
        await drop('device-disabled');
        continue;
      }
      if (Date.now() - d.notification.createdAt.getTime() > maxAge) {
        await drop('expired');
        continue;
      }
      const category = d.notification.category as NotificationCategory;
      const text = PUSH_TEXT[category] ?? PUSH_TEXT.account;
      let outcome;
      try {
        outcome = await this.gateway.send(
          fromDb<PushPlatform>(d.device.platform),
          this.box.open(d.device.tokenSealed, PUSH_TOKEN_CONTEXT),
          {
            ...text,
            // Identifiants seulement : le client lit le détail sur l'API.
            data: {
              notificationId: d.notification.id,
              kind: d.notification.kind,
              ...(d.notification.profileId && { profileId: d.notification.profileId }),
            },
          },
        );
      } catch (err) {
        outcome = { ok: false as const, permanent: false, error: String(err) };
      }

      if (outcome.ok) {
        await this.db.$transaction([
          this.db.notificationDelivery.update({
            where: { id: d.id },
            data: {
              status: 'SENT',
              sentAt: new Date(),
              attempts: { increment: 1 },
              lastError: null,
            },
          }),
          this.db.pushDevice.update({ where: { id: d.device.id }, data: { failureCount: 0 } }),
        ]);
        result.sent++;
        continue;
      }

      const attempts = d.attempts + 1;
      const dead = outcome.permanent || attempts >= (this.options.maxAttempts ?? 6);
      await this.db.notificationDelivery.update({
        where: { id: d.id },
        data: {
          status: dead ? 'DEAD' : 'FAILED',
          attempts,
          lastError: outcome.error.slice(0, 300),
          nextAttemptAt: new Date(Date.now() + retryDelayMs(attempts, { baseMs: 15_000 })),
        },
      });
      if (outcome.permanent) {
        const failures = d.device.failureCount + 1;
        await this.db.pushDevice.update({
          where: { id: d.device.id },
          data: {
            failureCount: failures,
            // Jeton refusé (appareil désinscrit) : on n'insiste pas.
            ...(failures >= (this.options.maxDeviceFailures ?? 1) && { disabledAt: new Date() }),
          },
        });
      }
      this.log.warn(
        { deliveryId: d.id, platform: d.device.platform, error: outcome.error, dead },
        'envoi push en échec',
      );
      result.failed++;
    }
    return result;
  }
}
