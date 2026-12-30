import { z } from 'zod';
import { MAX_QUANTITY, nonEmptyText } from './common.js';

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
  requiredQuantity: z.number().int().min(1).max(MAX_QUANTITY).default(1),
  packedQuantity: z.number().int().min(0).max(MAX_QUANTITY).default(0),
  supplyItemId: z.string().optional(),
});
export type BagItemInput = z.infer<typeof bagItemSchema>;

export const bagSchema = z.object({
  name: nonEmptyText,
  activity: z.enum(BAG_ACTIVITIES),
  items: z.array(bagItemSchema).max(200).default([]),
});
export type BagInput = z.infer<typeof bagSchema>;

/** Bag Reset : remettre au stock ce qui reste dans le sac (sinon on considère que c'est utilisé). */
export const bagResetSchema = z.object({
  returnToStock: z.boolean().default(false),
});
export type BagResetInput = z.infer<typeof bagResetSchema>;
