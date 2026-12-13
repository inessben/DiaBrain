import { SUPPLY_CATEGORIES, idSchema } from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const query = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  category: z.enum(SUPPLY_CATEGORIES).optional(),
});

/** Routes publiques : pas d'authentification, données de référence uniquement. */
export async function catalogRoutes(app: FastifyInstance) {
  const { catalog } = app.services;

  app.get('/catalog', async (req) => ({ items: await catalog.search(query.parse(req.query)) }));

  app.get('/catalog/:id', async (req) =>
    catalog.get(z.object({ id: idSchema }).parse(req.params).id),
  );
}
