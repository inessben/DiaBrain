import type { z } from 'zod';

/**
 * Valide un corps PATCH : seuls les champs envoyés sont retournés.
 * Zod 4 applique les valeurs par défaut même dans un schéma `.partial()` ;
 * sans ce filtre, une mise à jour partielle écraserait des champs non envoyés.
 */
export function parsePatch<S extends z.ZodObject>(schema: S, body: unknown): Partial<z.infer<S>> {
  const parsed = schema.partial().parse(body ?? {}) as Record<string, unknown>;
  const sent = new Set(Object.keys((body ?? {}) as object));
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => sent.has(k))) as Partial<
    z.infer<S>
  >;
}
