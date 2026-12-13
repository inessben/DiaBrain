import type { BagItemInput } from './schemas/bags.js';

export interface MissingItem {
  label: string;
  missing: number;
}

export interface ReadyCheckResult {
  ready: boolean;
  missing: MissingItem[];
  /** Part des articles complets, entre 0 et 1. */
  completion: number;
}

type BagItem = Pick<BagItemInput, 'label' | 'requiredQuantity' | 'packedQuantity'>;

/** Ready Check : le sac contient-il tout ce que l'utilisateur a prévu ? */
export function readyCheck(items: readonly BagItem[]): ReadyCheckResult {
  const missing = items
    .filter((i) => i.packedQuantity < i.requiredQuantity)
    .map((i) => ({ label: i.label, missing: i.requiredQuantity - i.packedQuantity }));
  const completion = items.length === 0 ? 1 : (items.length - missing.length) / items.length;
  return { ready: missing.length === 0, missing, completion };
}

/** Bag Reset : vide le sac en conservant sa composition prévue. */
export function resetBag<T extends BagItem>(items: readonly T[]): T[] {
  return items.map((i) => ({ ...i, packedQuantity: 0 }));
}
