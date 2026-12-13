import { PLAN_LIMITS, readyCheck, type BagInput, type BagItemInput } from '@diabrain/core';
import type { Bag, BagActivity, BagItem, Prisma, PrismaClient } from '@prisma/client';
import { mapEnums, toDb } from '../../lib/enums.js';
import { notFound, planRequired } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { TimelineWriter } from '../../services/timeline.js';

type BagWithItems = Bag & { items: BagItem[] };
const withItems = { items: { orderBy: { label: 'asc' } } } satisfies Prisma.BagInclude;

function present(bag: BagWithItems) {
  return { ...mapEnums(bag, ['activity']), readiness: readyCheck(bag.items) };
}

/** Smart Bags, Ready Check & Bag Reset. */
export class BagService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly timeline: TimelineWriter,
  ) {}

  async list(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'smart-bags', 'read');
    const bags = await this.db.bag.findMany({
      where: { profileId },
      include: withItems,
      orderBy: { name: 'asc' },
    });
    return bags.map(present);
  }

  async get(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'smart-bags', 'read');
    return present(await this.find(profileId, id));
  }

  async create(userId: string, profileId: string, input: BagInput) {
    const { plan } = await this.access.profile(userId, profileId, 'smart-bags', 'write');
    const count = await this.db.bag.count({ where: { profileId } });
    if (count >= PLAN_LIMITS[plan].maxBags) {
      throw planRequired(`L'offre gratuite est limitée à ${PLAN_LIMITS[plan].maxBags} sacs.`);
    }
    await this.assertSupplies(profileId, input.items);
    const bag = await this.db.bag.create({
      data: {
        profileId,
        name: input.name,
        activity: toDb<BagActivity>(input.activity),
        items: { create: input.items },
      },
      include: withItems,
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'Bag',
      entityId: bag.id,
    });
    return present(bag);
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
    return present(bag);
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
    return present(await this.find(profileId, bagId));
  }

  /** Ready Check : enregistre la vérification et retourne ce qui manque. */
  async check(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'ready-check', 'write');
    await this.find(profileId, id);
    const bag = await this.db.bag.update({
      where: { id },
      data: { lastCheckAt: new Date() },
      include: withItems,
    });
    const result = present(bag);
    await this.timeline.add(profileId, 'ready-check', `Ready Check : ${bag.name}`, {
      bagId: id,
      ready: result.readiness.ready,
    });
    return result;
  }

  /** Bag Reset : vide le sac en conservant sa composition. */
  async reset(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'ready-check', 'write');
    await this.find(profileId, id);
    const bag = await this.db.bag.update({
      where: { id },
      data: {
        lastResetAt: new Date(),
        items: { updateMany: { where: {}, data: { packedQuantity: 0 } } },
      },
      include: withItems,
    });
    await this.timeline.add(profileId, 'ready-check', `Bag Reset : ${bag.name}`, { bagId: id });
    return present(bag);
  }

  private async find(profileId: string, id: string): Promise<BagWithItems> {
    const bag = await this.db.bag.findFirst({ where: { id, profileId }, include: withItems });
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
