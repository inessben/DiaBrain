import { z } from 'zod';
import { nonEmptyText } from './common.js';

export const BAG_ACTIVITIES = [
  'daily',
  'sport',
  'school',
  'work',
  'night-out',
  'travel',
  'other',
] as const;
export type BagActivity = (typeof BAG_ACTIVITIES)[number];

export const bagItemSchema = z.object({
  label: nonEmptyText,
  requiredQuantity: z.number().int().min(1).default(1),
  packedQuantity: z.number().int().min(0).default(0),
  supplyItemId: z.string().optional(),
});
export type BagItemInput = z.infer<typeof bagItemSchema>;

export const bagSchema = z.object({
  name: nonEmptyText,
  activity: z.enum(BAG_ACTIVITIES),
  items: z.array(bagItemSchema).default([]),
});
export type BagInput = z.infer<typeof bagSchema>;

/** Bag Reset : remettre au stock ce qui reste dans le sac (sinon on considère que c'est utilisé). */
export const bagResetSchema = z.object({
  returnToStock: z.boolean().default(false),
});
export type BagResetInput = z.infer<typeof bagResetSchema>;
