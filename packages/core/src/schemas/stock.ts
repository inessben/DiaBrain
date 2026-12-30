import { z } from 'zod';
import { MAX_QUANTITY, dateSchema, nonEmptyText, optionalNote } from './common.js';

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
  quantity: z.number().int().min(0).max(MAX_QUANTITY),
  /** Seuil sous lequel l'utilisateur veut être alerté (fixé par lui). */
  lowStockThreshold: z.number().int().min(0).max(MAX_QUANTITY).default(0),
  expiresAt: dateSchema.optional(),
  catalogItemId: z.string().optional(),
  /**
   * Durée d'usage d'une unité, en jours, saisie par l'utilisateur (ex. 10 pour un capteur).
   * Sert uniquement à compter les unités à emporter en voyage (DiaTravel).
   */
  daysPerUnit: z.number().int().min(1).max(365).optional(),
  notes: optionalNote,
});
export type SupplyItemInput = z.infer<typeof supplyItemSchema>;

/** Origine d'un mouvement de stock (historique). */
export const STOCK_MOVEMENT_REASONS = [
  'use',
  'restock',
  'adjust',
  'pack',
  'unpack',
  'scan',
] as const;
export type StockMovementReason = (typeof STOCK_MOVEMENT_REASONS)[number];

/** Mouvement saisi par l'utilisateur ; pack, unpack et scan sont produits par DiaBrain. */
export const stockMovementSchema = z.object({
  delta: z
    .number()
    .int()
    .min(-10_000)
    .max(10_000)
    .refine((n) => n !== 0, 'Le mouvement ne peut pas être nul.'),
  reason: z.enum(['use', 'restock', 'adjust']),
  note: z.string().trim().max(200).optional(),
});
export type StockMovementInput = z.infer<typeof stockMovementSchema>;
