import type { SupplyCategory as CoreCategory } from '@diabrain/core';
import type { CatalogItem, PrismaClient, SupplyCategory } from '@prisma/client';
import { mapEnums, toDb } from '../../lib/enums.js';
import { notFound } from '../../lib/errors.js';

const present = (item: CatalogItem) => mapEnums(item, ['category']);

/** Catalogue matériel : données de référence publiques (aucune donnée utilisateur). */
export class CatalogService {
  constructor(private readonly db: PrismaClient) {}

  async search({ q, category }: { q?: string; category?: CoreCategory }) {
    const items = await this.db.catalogItem.findMany({
      where: {
        ...(category && { category: toDb<SupplyCategory>(category) }),
        ...(q && {
          OR: [
            { brand: { contains: q, mode: 'insensitive' } },
            { model: { contains: q, mode: 'insensitive' } },
          ],
        }),
      },
      orderBy: [{ brand: 'asc' }, { model: 'asc' }],
      take: 100,
    });
    return items.map(present);
  }

  async get(id: string) {
    const item = await this.db.catalogItem.findUnique({
      where: { id },
      include: {
        compatibleWith: { include: { target: true } },
        compatibleFrom: { include: { source: true } },
      },
    });
    if (!item) throw notFound();
    const { compatibleWith, compatibleFrom, ...rest } = item;
    // Compatibilité symétrique : on présente les deux sens comme une seule liste.
    return {
      ...present(rest),
      compatibilities: [
        ...compatibleWith.map((c) => ({
          item: present(c.target),
          verifiedAt: c.verifiedAt,
          sourceRef: c.sourceRef,
        })),
        ...compatibleFrom.map((c) => ({
          item: present(c.source),
          verifiedAt: c.verifiedAt,
          sourceRef: c.sourceRef,
        })),
      ],
    };
  }
}
