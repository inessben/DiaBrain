import { z } from 'zod';
import { dateSchema, nonEmptyText, optionalNote } from './common.js';

/** Champs d'un voyage, sans règle croisée : base des mises à jour partielles. */
export const tripFieldsSchema = z.object({
  destination: nonEmptyText,
  startDate: dateSchema,
  endDate: dateSchema,
  timezoneChange: z.boolean().default(false),
  /** Unités de réserve ajoutées à chaque consommable planifié, choisies par l'utilisateur. */
  spareUnits: z.number().int().min(0).max(50).default(0),
  /** Sac Smart Bags utilisé pour ce voyage (créé par « préparer » s'il est absent). */
  bagId: z.string().min(1).nullable().optional(),
  notes: optionalNote,
});

export const TRIP_DATES_MESSAGE = 'La date de retour doit suivre la date de départ.';

export const tripSchema = tripFieldsSchema.refine((t) => t.endDate >= t.startDate, {
  message: TRIP_DATES_MESSAGE,
  path: ['endDate'],
});
export type TripInput = z.infer<typeof tripSchema>;
