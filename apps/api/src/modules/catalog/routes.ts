import { DEVICE_KINDS, SUPPLY_CATEGORIES, countryCodeSchema, idSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const country = countryCodeSchema.optional();

const searchQuery = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  kind: z.enum(DEVICE_KINDS).optional(),
  category: z.enum(SUPPLY_CATEGORIES).optional(),
  country,
  available: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

/**
 * Routes publiques : pas d'authentification, données de référence uniquement.
 * Le client passe le pays choisi par l'utilisateur (`country`).
 */
export async function catalogRoutes(app: FastifyInstance) {
  const { catalog } = app.services;

  app.get('/catalog', async (req) => ({
    items: await catalog.search(searchQuery.parse(req.query)),
  }));

  app.get('/catalog/:id', async (req) =>
    catalog.get(
      z.object({ id: idSchema }).parse(req.params).id,
      z.object({ country }).parse(req.query).country,
    ),
  );
}
