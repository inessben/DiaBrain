import { z } from 'zod';

/**
 * Valide un corps PATCH : seuls les champs envoyés sont retournés.
 * Zod 4 applique les valeurs par défaut même dans un schéma `.partial()` ;
 * sans ce filtre, une mise à jour partielle écraserait des champs non envoyés.
 * `null` efface un champ facultatif (date de péremption, récurrence, notes…).
 */
export function parsePatch<S extends z.ZodObject>(schema: S, body: unknown): Partial<z.infer<S>> {
  const sent = new Map(Object.entries((body ?? {}) as object));
  const cleared = [...sent.keys()].filter(
    (k) => sent.get(k) === null && schema.shape[k] instanceof z.ZodOptional,
  );
  for (const k of cleared) sent.delete(k);
  const parsed = schema.partial().parse(Object.fromEntries(sent)) as Record<string, unknown>;
  return Object.fromEntries([
    ...Object.entries(parsed).filter(([k]) => sent.has(k)),
    ...cleared.map((k) => [k, null]),
  ]) as Partial<z.infer<S>>;
}
