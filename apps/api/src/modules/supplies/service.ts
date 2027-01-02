import {
  expiryStatus,
  stockLevel,
  type StockMovementInput,
  type SupplyItemInput,
} from '@diabrain/core';
import type { PrismaClient, SupplyCategory, SupplyItem } from '@prisma/client';
import { lockRow, type Db } from '../../lib/db.js';
import { mapEnums, toDb } from '../../lib/enums.js';
import { notFound } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';
import { moveStock } from '../../services/stock-ledger.js';
import { VISIBLE } from '../catalog/service.js';

/** Statuts calculés côté serveur avec les règles partagées de `@diabrain/core`. */
export function presentSupply(item: SupplyItem, now = new Date()) {
  return {
    ...mapEnums(item, ['category']),
    level: stockLevel(item.quantity, item.lowStockThreshold),
    expiry: expiryStatus(item.expiresAt, now),
  };
}

function toData(input: Partial<SupplyItemInput>) {
  const { category, quantity: _q, ...rest } = input;
  return { ...rest, ...(category && { category: toDb<SupplyCategory>(category) }) };
}

/**
 * Gestion des stocks. Toute variation de quantité passe par le registre (`moveStock`) :
 * l'historique, les rappels de réapprovisionnement et la Timeline restent cohérents, que la
 * variation vienne de cet écran, d'un sac (Smart Bags) ou d'un document (Brain Scan).
 */
export class SupplyService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
  ) {}

  async list(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'stocks', 'read');
    const items = await this.db.supplyItem.findMany({
      where: { profileId },
      orderBy: { name: 'asc' },
    });
    return items.map((i) => presentSupply(i));
  }

  async create(userId: string, profileId: string, input: SupplyItemInput) {
    await this.access.profile(userId, profileId, 'stocks', 'write');
    await this.assertCatalogItem(input.catalogItemId);
    const item = await this.db.$transaction(async (tx) => {
      const created = await tx.supplyItem.create({
        data: {
          ...toData(input),
          name: input.name,
          category: toDb<SupplyCategory>(input.category),
          profileId,
          quantity: 0,
        },
      });
      if (input.quantity === 0) return created;
      return moveStock(tx, {
        profileId,
        supplyItemId: created.id,
        delta: input.quantity,
        reason: 'adjust',
        note: 'Stock initial',
        actorId: userId,
      });
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'SupplyItem',
      entityId: item.id,
    });
    await this.events.publish({ type: 'supply.created', profileId, actorId: userId, supply: item });
    return presentSupply(item);
  }

  /** Une quantité envoyée ici est un inventaire : l'écart est historisé comme ajustement. */
  async update(userId: string, profileId: string, id: string, input: Partial<SupplyItemInput>) {
    await this.access.profile(userId, profileId, 'stocks', 'write');
    await this.assertCatalogItem(input.catalogItemId);
    const item = await this.db.$transaction(async (tx) => {
      // Écart calculé sur la quantité du moment, pas sur celle d'avant un mouvement simultané.
      await lockRow(tx, 'SupplyItem', id);
      const current = await this.find(profileId, id, tx);
      await tx.supplyItem.update({ where: { id }, data: toData(input) });
      const delta = input.quantity === undefined ? 0 : input.quantity - current.quantity;
      if (delta === 0) return tx.supplyItem.findUniqueOrThrow({ where: { id } });
      return moveStock(tx, {
        profileId,
        supplyItemId: id,
        delta,
        reason: 'adjust',
        note: 'Inventaire',
        actorId: userId,
      });
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'SupplyItem',
      entityId: id,
    });
    await this.events.publish({ type: 'supply.updated', profileId, actorId: userId, supply: item });
    return presentSupply(item);
  }

  async delete(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'stocks', 'write');
    const item = await this.find(profileId, id);
    await this.db.supplyItem.delete({ where: { id } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'SupplyItem',
      entityId: id,
    });
    await this.events.publish({
      type: 'supply.deleted',
      profileId,
      actorId: userId,
      supplyItemId: id,
      name: item.name,
    });
  }

  /** Utilisation, réapprovisionnement ou ajustement saisi par l'utilisateur. */
  async move(userId: string, profileId: string, id: string, input: StockMovementInput) {
    await this.access.profile(userId, profileId, 'stocks', 'write');
    const item = await this.db.$transaction((tx) =>
      moveStock(tx, { profileId, supplyItemId: id, actorId: userId, ...input }),
    );
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'SupplyItem',
      entityId: id,
    });
    await this.events.publish({
      type: 'stock.moved',
      profileId,
      actorId: userId,
      supply: item,
      delta: input.delta,
      reason: input.reason,
    });
    return presentSupply(item);
  }

  async movements(userId: string, profileId: string, id: string, limit: number) {
    await this.access.profile(userId, profileId, 'stocks', 'read');
    await this.find(profileId, id);
    const rows = await this.db.stockMovement.findMany({
      where: { supplyItemId: id, profileId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((r) => mapEnums(r, ['reason']));
  }

  private async find(profileId: string, id: string, db: Db = this.db) {
    const item = await db.supplyItem.findFirst({ where: { id, profileId } });
    if (!item) throw notFound();
    return item;
  }

  private async assertCatalogItem(id: string | undefined) {
    if (
      id &&
      !(await this.db.catalogItem.findFirst({ where: { id, ...VISIBLE }, select: { id: true } }))
    ) {
      throw notFound('Équipement inconnu dans le catalogue.');
    }
  }
}
