import { MAX_QUANTITY, type StockMovementReason as CoreReason } from '@diabrain/core';
import type { Prisma, StockMovementReason, SupplyItem } from '@prisma/client';
import { toDb } from '../lib/enums.js';
import { conflict, notFound } from '../lib/errors.js';

export interface StockMove {
  profileId: string;
  supplyItemId: string;
  delta: number;
  reason: CoreReason;
  actorId: string | null;
  note?: string;
}

/**
 * Registre des stocks : seul chemin qui modifie une quantité (stocks, Smart Bags, Brain Scan).
 * Chaque variation est atomique (jamais de stock négatif, même en concurrence) et historisée.
 * À appeler dans une transaction ; les événements sont publiés par l'appelant après validation.
 */
export async function moveStock(
  tx: Prisma.TransactionClient,
  move: StockMove,
): Promise<SupplyItem> {
  const { count } = await tx.supplyItem.updateMany({
    where: {
      id: move.supplyItemId,
      profileId: move.profileId,
      quantity: move.delta < 0 ? { gte: -move.delta } : { lte: MAX_QUANTITY - move.delta },
    },
    data: { quantity: { increment: move.delta } },
  });
  if (count === 0) {
    const exists = await tx.supplyItem.count({
      where: { id: move.supplyItemId, profileId: move.profileId },
    });
    if (!exists) throw notFound();
    if (move.delta > 0) {
      throw conflict('STOCK_LIMIT', 'La quantité en stock dépasserait le maximum possible.');
    }
    throw conflict('INSUFFICIENT_STOCK', 'Quantité en stock insuffisante.');
  }
  const supply = await tx.supplyItem.findUniqueOrThrow({ where: { id: move.supplyItemId } });
  await tx.stockMovement.create({
    data: {
      profileId: move.profileId,
      supplyItemId: move.supplyItemId,
      delta: move.delta,
      quantityAfter: supply.quantity,
      reason: toDb<StockMovementReason>(move.reason),
      note: move.note,
      actorId: move.actorId,
    },
  });
  return supply;
}
