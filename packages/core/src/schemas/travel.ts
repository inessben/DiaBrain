import { z } from 'zod';
import { nonEmptyText, optionalNote } from './common.js';

/** Champs d'un voyage, sans règle croisée : base des mises à jour partielles. */
export const tripFieldsSchema = z.object({
  destination: nonEmptyText,
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  timezoneChange: z.boolean().default(false),
  notes: optionalNote,
});

export const TRIP_DATES_MESSAGE = 'La date de retour doit suivre la date de départ.';

export const tripSchema = tripFieldsSchema.refine((t) => t.endDate >= t.startDate, {
  message: TRIP_DATES_MESSAGE,
  path: ['endDate'],
});
export type TripInput = z.infer<typeof tripSchema>;
