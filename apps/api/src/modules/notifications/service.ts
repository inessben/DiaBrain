import {
  NOTIFICATION_CATEGORIES,
  type LocalRemindersInput,
  type NotificationCategory,
  type NotificationPreferencesInput,
  type PushDeviceInput,
} from '@diabrain/core';
import { Prisma, type PrismaClient, type PushPlatform as DbPlatform } from '@prisma/client';
import { sha256 } from '../../lib/crypto.js';
import { fromDb, toDb } from '../../lib/enums.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { isAllowedWebPushEndpoint } from '../../lib/push.js';
import type { SecretBox } from '../../lib/secret-box.js';

export const PUSH_TOKEN_CONTEXT = 'push-device';

export interface NotifyInput {
  userId: string;
  profileId?: string | null;
  category: NotificationCategory;
  /** Nature précise (reminder, document-rejected…), pour l'affichage et les liens. */
  kind: string;
  title: string;
  body?: string | null;
  data?: Record<string, string>;
  /** Une notification par clé, même si la source la redemande (relance, rattrapage). */
  dedupeKey: string;
  /** Occurrence d'un rappel : pas de push vers un téléphone qui la fait sonner lui-même. */
  occurrence?: { reminderId: string; version: string; at: Date };
}

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/**
 * Notifications : boîte de réception de l'application, appareils push et préférences.
 * La création d'une notification programme un envoi par appareil actif (sauf catégorie
 * coupée) ; le worker (`NotificationDispatcher`) les envoie et relance les échecs.
 */
export class NotificationService {
  constructor(
    private readonly db: PrismaClient,
    private readonly box: SecretBox,
  ) {}

  // --- Production des notifications (autres modules, worker) ---

  /** Idempotent par `dedupeKey`. Retourne vrai si la notification a été créée. */
  async notify(input: NotifyInput): Promise<boolean> {
    const user = await this.db.user.findUnique({
      where: { id: input.userId },
      select: {
        notificationMuted: true,
        pushDevices: {
          where: { disabledAt: null },
          select: { id: true, localReminders: true, localUntil: true },
        },
      },
    });
    if (!user) return false;
    const devices = user.pushDevices.filter((d) => !ringsLocally(d, input.occurrence));
    try {
      await this.db.notification.create({
        data: {
          userId: input.userId,
          profileId: input.profileId ?? null,
          category: input.category,
          kind: input.kind,
          title: input.title.slice(0, 200),
          body: input.body?.slice(0, 1000) ?? null,
          data: input.data ?? undefined,
          dedupeKey: input.dedupeKey,
          // Catégorie coupée : la notification reste dans la boîte, sans envoi push.
          ...(!user.notificationMuted.includes(input.category) &&
            devices.length > 0 && {
              deliveries: { create: devices.map((d) => ({ deviceId: d.id })) },
            }),
        },
      });
      return true;
    } catch (err) {
      if (isUniqueViolation(err)) return false;
      throw err;
    }
  }

  // --- Boîte de réception ---

  async list(userId: string, q: { unread?: boolean; before?: Date; limit: number }) {
    const [items, unread] = await Promise.all([
      this.db.notification.findMany({
        where: {
          userId,
          ...(q.unread && { readAt: null }),
          ...(q.before && { createdAt: { lt: q.before } }),
        },
        orderBy: { createdAt: 'desc' },
        take: q.limit,
        select: {
          id: true,
          profileId: true,
          category: true,
          kind: true,
          title: true,
          body: true,
          data: true,
          createdAt: true,
          readAt: true,
        },
      }),
      this.db.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { notifications: items, unread };
  }

  async markRead(userId: string, id: string) {
    const { count } = await this.db.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    if (count === 0 && !(await this.db.notification.findFirst({ where: { id, userId } }))) {
      throw notFound();
    }
  }

  async markAllRead(userId: string) {
    const { count } = await this.db.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: count };
  }

  // --- Préférences ---

  async preferences(userId: string) {
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { notificationMuted: true },
    });
    return {
      categories: NOTIFICATION_CATEGORIES.map((id) => ({
        id,
        muted: user.notificationMuted.includes(id),
      })),
    };
  }

  async setPreferences(userId: string, input: NotificationPreferencesInput) {
    await this.db.user.update({
      where: { id: userId },
      data: { notificationMuted: [...new Set(input.muted)] },
    });
    return this.preferences(userId);
  }

  // --- Appareils ---

  async registerDevice(userId: string, input: PushDeviceInput, sessionId?: string) {
    let token: string;
    if (input.platform === 'web') {
      if (!isAllowedWebPushEndpoint(input.subscription.endpoint)) {
        throw badRequest('PUSH_ENDPOINT', 'Service de notification du navigateur non reconnu.');
      }
      token = JSON.stringify(input.subscription);
    } else {
      token = input.token;
    }
    const platform = toDb<DbPlatform>(input.platform);
    // L'empreinte repose sur l'identité de l'appareil (jeton Expo, point d'envoi Web Push).
    const identity = input.platform === 'web' ? input.subscription.endpoint : input.token;
    const tokenHash = sha256(`${input.platform}:${identity}`);
    const tokenSealed = this.box.seal(token, PUSH_TOKEN_CONTEXT);
    // Un appareil change de compte (déconnexion, autre utilisateur) : il suit le dernier.
    const device = await this.db.pushDevice.upsert({
      where: { tokenHash },
      create: { userId, sessionId, platform, tokenHash, tokenSealed, label: input.label },
      update: {
        userId,
        sessionId: sessionId ?? null,
        tokenSealed,
        label: input.label,
        lastSeenAt: new Date(),
        // Autre compte ou réinstallation : l'appareil redira ce qu'il a programmé.
        localReminders: Prisma.DbNull,
        localUntil: null,
        disabledAt: null,
        failureCount: 0,
      },
    });
    return presentDevice(device);
  }

  async listDevices(userId: string) {
    const devices = await this.db.pushDevice.findMany({
      where: { userId },
      orderBy: { lastSeenAt: 'desc' },
    });
    return devices.map(presentDevice);
  }

  /** Remplace la liste des rappels programmés sur l'appareil. */
  async setLocalReminders(userId: string, id: string, input: LocalRemindersInput) {
    const { count } = await this.db.pushDevice.updateMany({
      where: { id, userId },
      data: { localReminders: input.reminders, localUntil: input.until, lastSeenAt: new Date() },
    });
    if (count === 0) throw notFound();
  }

  async removeDevice(userId: string, id: string) {
    const { count } = await this.db.pushDevice.deleteMany({ where: { id, userId } });
    if (count === 0) throw notFound();
  }
}

/** Vrai si l'appareil a programmé cette occurrence, dans la version actuelle du rappel. */
function ringsLocally(
  device: { localReminders: Prisma.JsonValue; localUntil: Date | null },
  occurrence: NotifyInput['occurrence'],
): boolean {
  if (!occurrence || !device.localUntil || occurrence.at > device.localUntil) return false;
  const versions = (device.localReminders ?? {}) as Record<string, string>;
  return versions[occurrence.reminderId] === occurrence.version;
}

/** Le jeton (chiffré) ne sort jamais de l'API. */
function presentDevice(d: {
  id: string;
  platform: DbPlatform;
  label: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  disabledAt: Date | null;
}) {
  return {
    id: d.id,
    platform: fromDb(d.platform),
    label: d.label,
    createdAt: d.createdAt,
    lastSeenAt: d.lastSeenAt,
    active: d.disabledAt === null,
  };
}
