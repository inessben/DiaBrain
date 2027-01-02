import { z } from 'zod';
import { isValidRRule } from '../recurrence.js';
import { dateSchema, nonEmptyText, optionalNote } from './common.js';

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
  rrule: z
    .string()
    .max(500)
    .refine(isValidRRule, 'Récurrence non prise en charge (FREQ, INTERVAL, COUNT, UNTIL, BYDAY).')
    .optional(),
  firstAt: dateSchema,
  active: z.boolean().default(true),
  notes: optionalNote,
});
export type ReminderInput = z.infer<typeof reminderSchema>;

export const upcomingRemindersQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
