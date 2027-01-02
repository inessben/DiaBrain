import { z } from 'zod';

/** Au-delà, une quantité est une faute de frappe (et finirait par dépasser la base). */
export const MAX_QUANTITY = 1_000_000;

/**
 * Date saisie ou reçue : texte ISO, horodatage ou Date, entre 1900 et 2199.
 * `z.coerce.date()` seul accepte `null`, `true` ou 0 et en fait le 1er janvier 1970 : une date
 * de péremption absente deviendrait un produit périmé.
 */
export const dateSchema = z
  .union([z.string().min(1), z.number(), z.date()], { error: 'Date invalide.' })
  .pipe(z.coerce.date({ error: 'Date invalide.' }))
  .refine((d) => d.getUTCFullYear() >= 1900 && d.getUTCFullYear() < 2200, 'Date invalide.');

export const idSchema = z.string().min(1);
export const nonEmptyText = z.string().trim().min(1).max(200);
export const optionalNote = z.string().trim().max(2000).optional();
