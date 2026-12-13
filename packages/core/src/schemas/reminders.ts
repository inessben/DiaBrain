import { z } from 'zod';
import { nonEmptyText, optionalNote } from './common.js';

export const REMINDER_KINDS = [
  'routine',
  'restock',
  'expiry',
  'appointment',
  'bag',
  'custom',
] as const;

export const reminderSchema = z.object({
  title: nonEmptyText,
  kind: z.enum(REMINDER_KINDS),
  /** Récurrence au format RRULE (RFC 5545), absente pour un rappel ponctuel. */
  rrule: z.string().max(500).optional(),
  firstAt: z.coerce.date(),
  active: z.boolean().default(true),
  notes: optionalNote,
});
export type ReminderInput = z.infer<typeof reminderSchema>;
