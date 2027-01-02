import { z } from 'zod';
import { NOTIFICATION_CATEGORIES } from '../notifications.js';
import type { FeatureId } from '../features.js';
import { dateSchema } from './common.js';

/**
 * Synchronisation des appareils : entités synchronisées et fonctionnalité qui en règle
 * l'accès. Un appareil ne reçoit que ce que l'utilisateur peut lire.
 */
export const SYNC_ENTITIES = {
  profile: 'my-brain',
  supply: 'stocks',
  bag: 'smart-bags',
  reminder: 'reminders',
  trip: 'dia-travel',
  document: 'dia-vault',
  device: 'equipment-catalog',
  'emergency-card': 'emergency-card',
} as const satisfies Record<string, FeatureId>;
export type SyncEntity = keyof typeof SYNC_ENTITIES;

/**
 * Curseur opaque rendu par l'API ; absent : première synchronisation (instantané).
 * Un curseur illisible ou trop ancien donne 410 SYNC_RESET (le client repart à zéro).
 */
export const syncQuerySchema = z.object({
  cursor: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});
export type SyncQuery = z.infer<typeof syncQuerySchema>;

export const pushDeviceSchema = z.discriminatedUnion('platform', [
  z.object({
    platform: z.literal('expo'),
    /** ExponentPushToken[…] */
    token: z.string().regex(/^Expo(nent)?PushToken\[[\w-]+\]$/),
    label: z.string().trim().max(100).optional(),
  }),
  z.object({
    platform: z.literal('web'),
    /** PushSubscription.toJSON() du navigateur. */
    subscription: z.object({
      endpoint: z.string().url().startsWith('https://').max(2000),
      keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    }),
    label: z.string().trim().max(100).optional(),
  }),
]);
export type PushDeviceInput = z.infer<typeof pushDeviceSchema>;

/**
 * Rappels programmés sur le téléphone : version (`updatedAt`) de chacun, jusqu'à `until`.
 * L'API n'envoie pas de push à cet appareil pour une occurrence qu'il fait déjà sonner ; un
 * rappel modifié ailleurs change de version et repasse donc par le push.
 */
export const localRemindersSchema = z.object({
  until: dateSchema,
  reminders: z
    .record(z.string().max(64), z.string().max(40))
    .refine((r) => Object.keys(r).length <= 1000, 'Trop de rappels.'),
});
export type LocalRemindersInput = z.infer<typeof localRemindersSchema>;

export const notificationPreferencesSchema = z.object({
  muted: z.array(z.enum(NOTIFICATION_CATEGORIES)).max(NOTIFICATION_CATEGORIES.length),
});
export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesSchema>;

export const notificationListSchema = z.object({
  unread: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  before: dateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
