import type { BagItemInput } from './schemas/bags.js';

export interface MissingItem {
  label: string;
  missing: number;
  /** Consommable du stock lié à l'article : permet de compléter le sac depuis le stock. */
  supplyItemId?: string;
}

export interface ReadyCheckResult {
  ready: boolean;
  missing: MissingItem[];
  /** Part des articles complets, entre 0 et 1. */
  completion: number;
}

type BagItem = Pick<BagItemInput, 'label' | 'requiredQuantity' | 'packedQuantity'> & {
  supplyItemId?: string | null;
};

/** Ready Check : le sac contient-il tout ce que l'utilisateur a prévu ? */
export function readyCheck(items: readonly BagItem[]): ReadyCheckResult {
  const missing = items
    .filter((i) => i.packedQuantity < i.requiredQuantity)
    .map((i) => ({
      label: i.label,
      missing: i.requiredQuantity - i.packedQuantity,
      ...(i.supplyItemId && { supplyItemId: i.supplyItemId }),
    }));
  const completion = items.length === 0 ? 1 : (items.length - missing.length) / items.length;
  return { ready: missing.length === 0, missing, completion };
}

/** Bag Reset : vide le sac en conservant sa composition prévue. */
export function resetBag<T extends BagItem>(items: readonly T[]): T[] {
  return items.map((i) => ({ ...i, packedQuantity: 0 }));
}

export interface RefillMove {
  itemIndex: number;
  supplyItemId: string;
  quantity: number;
}

/**
 * Compléter un sac depuis le stock : pour chaque article lié à un consommable, prend ce qui
 * manque dans la limite du stock disponible (partagé entre articles du même consommable).
 */
export function refillFromStock(
  items: readonly BagItem[],
  stock: ReadonlyMap<string, number>,
): RefillMove[] {
  const available = new Map(stock);
  const moves: RefillMove[] = [];
  items.forEach((item, itemIndex) => {
    const missing = item.requiredQuantity - item.packedQuantity;
    if (missing <= 0 || !item.supplyItemId) return;
    const quantity = Math.min(missing, available.get(item.supplyItemId) ?? 0);
    if (quantity <= 0) return;
    available.set(item.supplyItemId, (available.get(item.supplyItemId) ?? 0) - quantity);
    moves.push({ itemIndex, supplyItemId: item.supplyItemId, quantity });
  });
  return moves;
}
