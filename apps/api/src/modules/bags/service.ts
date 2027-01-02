import { readyCheck, refillFromStock, type BagInput, type BagItemInput } from '@diabrain/core';
import type { Bag, BagActivity, BagItem, Prisma, PrismaClient, SupplyItem } from '@prisma/client';
import { lockRow, type Db } from '../../lib/db.js';
import { mapEnums, toDb } from '../../lib/enums.js';
import { notFound } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { DomainEvent, EventBus } from '../../services/events.js';
import type { QuotaService } from '../../services/quota.js';
import { moveStock } from '../../services/stock-ledger.js';

type BagWithItems = Bag & {
  items: (BagItem & { supplyItem: Pick<SupplyItem, 'id' | 'quantity'> | null })[];
};
export const withItems = {
  items: {
    orderBy: { label: 'asc' },
    include: { supplyItem: { select: { id: true, quantity: true } } },
  },
} satisfies Prisma.BagInclude;

/**
 * Ready Check enrichi par les stocks : pour chaque manque, ce qui est disponible à la maison.
 * `canRefill` indique qu'un « compléter depuis le stock » ajouterait au moins une unité.
 */
export function presentBag(bag: BagWithItems) {
  const { items, ...rest } = bag;
  const readiness = readyCheck(items);
  const stock = new Map(
    items.flatMap((i) => (i.supplyItem ? [[i.supplyItem.id, i.supplyItem.quantity] as const] : [])),
  );
  const missing = readiness.missing.map((m) => ({
    ...m,
    inStock: m.supplyItemId ? (stock.get(m.supplyItemId) ?? 0) : null,
  }));
  return {
    ...mapEnums(rest, ['activity']),
    items: items.map(({ supplyItem: _s, ...i }) => i),
    readiness: {
      ...readiness,
      missing,
      canRefill: refillFromStock(items, stock).length > 0,
    },
  };
}

/** Smart Bags, Ready Check & Bag Reset, reliés à la gestion des stocks. */
export class BagService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
    private readonly quotas: QuotaService,
  ) {}

  async list(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'smart-bags', 'read');
    const bags = await this.db.bag.findMany({
      where: { profileId },
      include: withItems,
      orderBy: { name: 'asc' },
    });
    return bags.map(presentBag);
  }

  async get(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'smart-bags', 'read');
    return presentBag(await this.find(profileId, id));
  }

  async create(userId: string, profileId: string, input: BagInput) {
    const { plan, ownerId } = await this.access.profile(userId, profileId, 'smart-bags', 'write');
    await this.assertSupplies(profileId, input.items);
    const bag = await this.quotas.reserve(plan, 'maxBags', { ownerId, profileId }, (tx) =>
      tx.bag.create({
        data: {
          profileId,
          name: input.name,
          activity: toDb<BagActivity>(input.activity),
          items: { create: input.items },
        },
        include: withItems,
      }),
    );
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'Bag',
      entityId: bag.id,
    });
    return presentBag(bag);
  }

  /** `items`, s'il est fourni, remplace la composition du sac. */
  async update(userId: string, profileId: string, id: string, input: Partial<BagInput>) {
    await this.access.profile(userId, profileId, 'smart-bags', 'write');
    await this.find(profileId, id);
    if (input.items) await this.assertSupplies(profileId, input.items);
    const bag = await this.db.bag.update({
      where: { id },
      data: {
        name: input.name,
        activity: input.activity && toDb<BagActivity>(input.activity),
        ...(input.items && { items: { deleteMany: {}, create: input.items } }),
      },
      include: withItems,
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'Bag',
      entityId: id,
    });
    return presentBag(bag);
  }

  async delete(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'smart-bags', 'write');
    await this.find(profileId, id);
    await this.db.bag.delete({ where: { id } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'Bag',
      entityId: id,
    });
  }

  /** Coche un article : quantité réellement présente dans le sac. */
  async pack(
    userId: string,
    profileId: string,
    bagId: string,
    itemId: string,
    packedQuantity: number,
  ) {
    await this.access.profile(userId, profileId, 'ready-check', 'write');
    const bag = await this.find(profileId, bagId);
    if (!bag.items.some((i) => i.id === itemId)) throw notFound();
    await this.db.bagItem.update({ where: { id: itemId }, data: { packedQuantity } });
    return presentBag(await this.find(profileId, bagId));
  }

  /** Ready Check : enregistre la vérification et retourne ce qui manque. */
  async check(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'ready-check', 'write');
    await this.find(profileId, id);
    await this.db.bag.update({ where: { id }, data: { lastCheckAt: new Date() } });
    const result = presentBag(await this.find(profileId, id));
    await this.events.publish({
      type: 'bag.checked',
      profileId,
      actorId: userId,
      bag: result,
      ready: result.readiness.ready,
    });
    return result;
  }

  /**
   * Compléter le sac depuis le stock : les articles liés à un consommable sont remplis dans
   * la limite du stock ; le stock diminue d'autant (mouvement « pack »).
   */
  async refill(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'ready-check', 'write');
    await this.access.profile(userId, profileId, 'stocks', 'write');
    const moves = await this.db.$transaction(async (tx) => {
      await lockRow(tx, 'Bag', id);
      const bag = await tx.bag.findFirst({ where: { id, profileId }, include: withItems });
      if (!bag) throw notFound();
      const stock = new Map(
        bag.items.flatMap((i) =>
          i.supplyItem ? [[i.supplyItem.id, i.supplyItem.quantity] as const] : [],
        ),
      );
      const out: { supply: SupplyItem; delta: number }[] = [];
      for (const move of refillFromStock(bag.items, stock)) {
        const supply = await moveStock(tx, {
          profileId,
          supplyItemId: move.supplyItemId,
          delta: -move.quantity,
          reason: 'pack',
          note: bag.name,
          actorId: userId,
        });
        await tx.bagItem.update({
          where: { id: bag.items[move.itemIndex]!.id },
          data: { packedQuantity: { increment: move.quantity } },
        });
        out.push({ supply, delta: -move.quantity });
      }
      return out;
    });
    const bag = await this.find(profileId, id);
    const events: DomainEvent[] = moves.map(({ supply, delta }) => ({
      type: 'stock.moved',
      profileId,
      actorId: userId,
      supply,
      delta,
      reason: 'pack',
    }));
    if (moves.length > 0) {
      const units = moves.reduce((n, m) => n - m.delta, 0);
      events.push({ type: 'bag.refilled', profileId, actorId: userId, bag, units });
    }
    await this.events.publish(...events);
    return presentBag(bag);
  }

  /**
   * Bag Reset : vide le sac en conservant sa composition. Avec `returnToStock`, ce qui reste
   * dans le sac retourne au stock (mouvement « unpack ») ; sinon il est considéré comme utilisé.
   */
  async reset(userId: string, profileId: string, id: string, returnToStock = false) {
    await this.access.profile(userId, profileId, 'ready-check', 'write');
    if (returnToStock) await this.access.profile(userId, profileId, 'stocks', 'write');
    const supplies = await this.db.$transaction(async (tx) => {
      // Contenu lu après la réservation : un second envoi trouve le sac déjà vide.
      await lockRow(tx, 'Bag', id);
      const current = await this.find(profileId, id, tx);
      const out: { supply: SupplyItem; delta: number }[] = [];
      if (returnToStock) {
        for (const item of current.items) {
          if (!item.supplyItemId || item.packedQuantity <= 0) continue;
          const supply = await moveStock(tx, {
            profileId,
            supplyItemId: item.supplyItemId,
            delta: item.packedQuantity,
            reason: 'unpack',
            note: current.name,
            actorId: userId,
          });
          out.push({ supply, delta: item.packedQuantity });
        }
      }
      await tx.bag.update({
        where: { id },
        data: {
          lastResetAt: new Date(),
          items: { updateMany: { where: {}, data: { packedQuantity: 0 } } },
        },
      });
      return out;
    });
    const bag = await this.find(profileId, id);
    await this.events.publish(
      ...supplies.map(({ supply, delta }): DomainEvent => ({
        type: 'stock.moved',
        profileId,
        actorId: userId,
        supply,
        delta,
        reason: 'unpack',
      })),
      {
        type: 'bag.reset',
        profileId,
        actorId: userId,
        bag,
        returnedToStock: supplies.reduce((n, s) => n + s.delta, 0),
      },
    );
    return presentBag(bag);
  }

  private async find(profileId: string, id: string, db: Db = this.db): Promise<BagWithItems> {
    const bag = await db.bag.findFirst({ where: { id, profileId }, include: withItems });
    if (!bag) throw notFound();
    return bag;
  }

  /** Un article ne peut référencer que le stock du même profil. */
  private async assertSupplies(profileId: string, items: readonly BagItemInput[]) {
    const ids = [...new Set(items.flatMap((i) => (i.supplyItemId ? [i.supplyItemId] : [])))];
    if (ids.length === 0) return;
    const found = await this.db.supplyItem.count({ where: { id: { in: ids }, profileId } });
    if (found !== ids.length) throw notFound('Consommable inconnu pour ce profil.');
  }
}
