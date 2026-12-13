import { z } from 'zod';
import { nonEmptyText, optionalNote } from './common.js';

export const SUPPLY_CATEGORIES = [
  'sensor',
  'pump-consumable',
  'pen-needle',
  'test-strip',
  'lancet',
  'hypo-kit',
  'insulin',
  'other',
] as const;
export type SupplyCategory = (typeof SUPPLY_CATEGORIES)[number];

export const supplyItemSchema = z.object({
  name: nonEmptyText,
  category: z.enum(SUPPLY_CATEGORIES),
  quantity: z.number().int().min(0),
  /** Seuil sous lequel l'utilisateur veut être alerté (fixé par lui). */
  lowStockThreshold: z.number().int().min(0).default(0),
  expiresAt: z.coerce.date().optional(),
  catalogItemId: z.string().optional(),
  notes: optionalNote,
});
export type SupplyItemInput = z.infer<typeof supplyItemSchema>;
