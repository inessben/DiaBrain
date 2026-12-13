/**
 * Les clients et `@diabrain/core` utilisent des identifiants en kebab-case (`pump-consumable`),
 * Prisma des énumérations en MAJUSCULES (`PUMP_CONSUMABLE`). Conversion aux frontières de l'API.
 */
export function toDb<T extends string>(value: string): T {
  return value.toUpperCase().replace(/-/g, '_') as T;
}

export function fromDb<T extends string = string>(value: string): T {
  return value.toLowerCase().replace(/_/g, '-') as T;
}

/** Convertit les champs énumérés d'un enregistrement Prisma vers le format de l'API. */
export function mapEnums<T extends object>(record: T, keys: readonly (keyof T)[]): T {
  const out: Record<keyof T, unknown> = { ...record };
  for (const key of keys) {
    const v = out[key];
    if (typeof v === 'string') out[key] = fromDb(v);
  }
  return out as T;
}
