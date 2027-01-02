import { catalogDatasetSchema, validateCatalogDataset, type CatalogDataset } from '@diabrain/core';
import type {
  AvailabilityStatus,
  CompatibilityStatus,
  DeviceKind,
  Prisma,
  PrismaClient,
  ReviewStatus,
  SourceKind,
  SupplyCategory,
  VersionType,
} from '@prisma/client';
import { toDb } from '../lib/enums.js';

export class CatalogDatasetError extends Error {
  constructor(readonly problems: string[]) {
    super(`Jeu de données du catalogue invalide :\n- ${problems.join('\n- ')}`);
    this.name = 'CatalogDatasetError';
  }
}

/** Valide un jeu de données brut (schéma + références). Lève CatalogDatasetError. */
export function parseCatalogDataset(raw: unknown): CatalogDataset {
  const parsed = catalogDatasetSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CatalogDatasetError(
      parsed.error.issues.map((i) => `${i.path.join('.')} : ${i.message}`),
    );
  }
  const problems = validateCatalogDataset(parsed.data);
  if (problems.length) throw new CatalogDatasetError(problems);
  return parsed.data;
}

export interface CatalogImportReport {
  sources: number;
  items: number;
  compatibilities: number;
  /** Appareils importés précédemment mais absents du jeu de données : masqués. */
  hidden: string[];
}

/**
 * Importe le catalogue (idempotent, en une transaction). Le fichier versionné est la seule
 * source de vérité : les faits absents du fichier sont retirés, et un appareil retiré est
 * masqué (UNVERIFIED) plutôt que supprimé, pour ne pas casser les stocks et le matériel
 * des utilisateurs qui y sont liés.
 */
export async function importCatalog(db: PrismaClient, raw: unknown): Promise<CatalogImportReport> {
  const data = parseCatalogDataset(raw);
  const itemIds = data.items.map((i) => i.id);
  const sourceIds = data.sources.map((s) => s.id);

  return db.$transaction(
    async (tx) => {
      for (const s of data.sources) {
        const fields = {
          title: s.title,
          publisher: s.publisher,
          url: s.url,
          kind: toDb<SourceKind>(s.kind),
          publishedAt: s.publishedAt ?? null,
          accessedAt: s.accessedAt,
        };
        await tx.catalogSource.upsert({
          where: { id: s.id },
          create: { id: s.id, ...fields },
          update: fields,
        });
      }

      // Les appareils retirés du fichier sont masqués, avec leurs faits.
      const removed = await tx.catalogItem.findMany({
        where: { sourceId: { not: null }, id: { notIn: itemIds } },
        select: { id: true },
      });
      const hidden = removed.map((r) => r.id);
      if (hidden.length) {
        await tx.catalogItem.updateMany({
          where: { id: { in: hidden } },
          data: { reviewStatus: 'UNVERIFIED', sourceId: null },
        });
      }
      await tx.catalogCompatibility.deleteMany({});
      await tx.catalogSpec.deleteMany({ where: { itemId: { in: [...itemIds, ...hidden] } } });
      await tx.catalogVersion.deleteMany({ where: { itemId: { in: [...itemIds, ...hidden] } } });
      await tx.catalogAvailability.deleteMany({
        where: { itemId: { in: [...itemIds, ...hidden] } },
      });

      for (const item of data.items) {
        const fields = {
          kind: toDb<DeviceKind>(item.kind),
          brand: item.brand,
          model: item.model,
          manufacturer: item.manufacturer ?? null,
          category: toDb<SupplyCategory>(item.supplyCategory),
          description: item.description ?? null,
          reviewStatus: toDb<ReviewStatus>(item.reviewStatus),
          sourceId: item.source,
          discontinuedAt: item.discontinuedAt ?? null,
        };
        await tx.catalogItem.upsert({
          where: { id: item.id },
          create: { id: item.id, ...fields },
          update: fields,
        });
        await tx.catalogSpec.createMany({
          data: item.specs.map((s) => ({
            itemId: item.id,
            key: s.key,
            value: s.value as Prisma.InputJsonValue,
            sourceId: s.source,
          })),
        });
        await tx.catalogVersion.createMany({
          data: item.versions.map((v) => ({
            itemId: item.id,
            type: toDb<VersionType>(v.type),
            version: v.version,
            releasedAt: v.releasedAt ?? null,
            notes: v.notes ?? null,
            sourceId: v.source,
          })),
        });
        await tx.catalogAvailability.createMany({
          data: item.availability.map((a) => ({
            itemId: item.id,
            country: a.country,
            status: toDb<AvailabilityStatus>(a.status),
            notes: a.notes ?? null,
            sourceId: a.source,
          })),
        });
      }

      await tx.catalogCompatibility.createMany({
        data: data.compatibilities.map((c) => ({
          itemAId: c.a,
          itemBId: c.b,
          viaId: c.via ?? null,
          status: toDb<CompatibilityStatus>(c.status),
          countries: c.countries,
          regionalVariations: c.regionalVariations,
          minVersionA: c.minVersionA ?? null,
          minVersionB: c.minVersionB ?? null,
          validFrom: c.validFrom ?? null,
          validUntil: c.validUntil ?? null,
          notes: c.notes ?? null,
          reviewStatus: toDb<ReviewStatus>(c.reviewStatus),
          sourceId: c.source,
        })),
      });

      // Sources qui ne sont plus citées par aucun fait.
      await tx.catalogSource.deleteMany({ where: { id: { notIn: sourceIds } } });

      return {
        sources: data.sources.length,
        items: data.items.length,
        compatibilities: data.compatibilities.length,
        hidden,
      };
    },
    { timeout: 60_000 },
  );
}
