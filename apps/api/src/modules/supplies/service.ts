import { expiryStatus, stockLevel, type SupplyItemInput } from '@diabrain/core';
import type { PrismaClient, SupplyCategory, SupplyItem } from '@prisma/client';
import { mapEnums, toDb } from '../../lib/enums.js';
import { notFound } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { TimelineWriter } from '../../services/timeline.js';

/** Statuts calculés côté serveur avec les règles partagées de `@diabrain/core`. */
function present(item: SupplyItem, now = new Date()) {
  return {
    ...mapEnums(item, ['category']),
    level: stockLevel(item.quantity, item.lowStockThreshold),
    expiry: expiryStatus(item.expiresAt, now),
  };
}

function toData(input: Partial<SupplyItemInput>) {
  const { category, ...rest } = input;
  return { ...rest, ...(category && { category: toDb<SupplyCategory>(category) }) };
}

/** Gestion des stocks. */
export class SupplyService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly timeline: TimelineWriter,
  ) {}

  async list(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'stocks', 'read');
    const items = await this.db.supplyItem.findMany({
      where: { profileId },
      orderBy: { name: 'asc' },
    });
    return items.map((i) => present(i));
  }

  async create(userId: string, profileId: string, input: SupplyItemInput) {
    await this.access.profile(userId, profileId, 'stocks', 'write');
    await this.assertCatalogItem(input.catalogItemId);
    const item = await this.db.supplyItem.create({
      data: { ...input, category: toDb<SupplyCategory>(input.category), profileId },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'SupplyItem',
      entityId: item.id,
    });
    await this.timeline.add(profileId, 'stocks', `Ajout au stock : ${item.name}`, {
      supplyItemId: item.id,
    });
    return present(item);
  }

  async update(userId: string, profileId: string, id: string, input: Partial<SupplyItemInput>) {
    await this.access.profile(userId, profileId, 'stocks', 'write');
    await this.find(profileId, id);
    await this.assertCatalogItem(input.catalogItemId);
    const item = await this.db.supplyItem.update({ where: { id }, data: toData(input) });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'SupplyItem',
      entityId: id,
    });
    return present(item);
  }

  async delete(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'stocks', 'write');
    await this.find(profileId, id);
    await this.db.supplyItem.delete({ where: { id } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'SupplyItem',
      entityId: id,
    });
  }

  private async find(profileId: string, id: string) {
    const item = await this.db.supplyItem.findFirst({ where: { id, profileId } });
    if (!item) throw notFound();
    return item;
  }

  private async assertCatalogItem(id: string | undefined) {
    if (id && !(await this.db.catalogItem.findUnique({ where: { id }, select: { id: true } }))) {
      throw notFound('Équipement inconnu dans le catalogue.');
    }
  }
}
