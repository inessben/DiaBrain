import {
  SPEC_KEYS,
  assessCompatibility,
  availabilityIn,
  type AvailabilityStatus,
  type CompatibilityFact,
  type DeviceKind as CoreKind,
  type SpecKey,
  type SupplyCategory as CoreCategory,
} from '@diabrain/core';
import type {
  CatalogCompatibility,
  CatalogItem,
  CatalogSource,
  DeviceKind,
  Prisma,
  PrismaClient,
  SupplyCategory,
} from '@prisma/client';
import { fromDb, toDb } from '../../lib/enums.js';
import { notFound } from '../../lib/errors.js';

/** Seuls les appareils sourcés sont exposés ; UNVERIFIED reste interne. */
export const VISIBLE: Prisma.CatalogItemWhereInput = { reviewStatus: { not: 'UNVERIFIED' } };

const sourceSelect = {
  select: { id: true, title: true, publisher: true, url: true, kind: true, accessedAt: true },
} satisfies Prisma.CatalogSourceDefaultArgs;

type SourceView = Pick<CatalogSource, 'id' | 'title' | 'publisher' | 'url' | 'kind' | 'accessedAt'>;
const presentSource = (s: SourceView) => ({ ...s, kind: fromDb(s.kind) });

export function presentItem(item: CatalogItem) {
  return {
    id: item.id,
    kind: fromDb<CoreKind>(item.kind),
    brand: item.brand,
    model: item.model,
    manufacturer: item.manufacturer,
    category: fromDb<CoreCategory>(item.category),
    description: item.description,
    reviewStatus: fromDb(item.reviewStatus),
    discontinuedAt: item.discontinuedAt,
  };
}

export function toFact(c: CatalogCompatibility): CompatibilityFact {
  return {
    aId: c.itemAId,
    bId: c.itemBId,
    viaId: c.viaId,
    status: fromDb<'compatible' | 'incompatible'>(c.status),
    countries: c.countries,
    regionalVariations: c.regionalVariations,
    minVersionA: c.minVersionA,
    minVersionB: c.minVersionB,
    validFrom: c.validFrom,
    validUntil: c.validUntil,
  };
}

export interface CatalogQuery {
  q?: string;
  kind?: CoreKind;
  category?: CoreCategory;
  /** Pays de référence : la disponibilité y est indiquée pour chaque appareil. */
  country?: string;
  /** Avec un pays : uniquement les appareils dont la disponibilité y est sourcée. */
  available?: boolean;
}

/**
 * Catalogue matériel : données de référence publiques. Chaque fait est retourné avec sa
 * source ; l'absence de donnée est explicite (`unknown`), jamais comblée.
 */
export class CatalogService {
  constructor(private readonly db: PrismaClient) {}

  async search({ q, kind, category, country, available }: CatalogQuery) {
    const items = await this.db.catalogItem.findMany({
      where: {
        ...VISIBLE,
        ...(kind && { kind: toDb<DeviceKind>(kind) }),
        ...(category && { category: toDb<SupplyCategory>(category) }),
        ...(q && {
          OR: [
            { brand: { contains: q, mode: 'insensitive' } },
            { model: { contains: q, mode: 'insensitive' } },
            { manufacturer: { contains: q, mode: 'insensitive' } },
          ],
        }),
        ...(country && available && { availability: { some: { country, status: 'AVAILABLE' } } }),
      },
      include: {
        // Sans pays, aucune ligne ne correspond : la disponibilité n'est pas demandée.
        availability: { where: { country: country ?? '' }, include: { source: sourceSelect } },
      },
      orderBy: [{ brand: 'asc' }, { model: 'asc' }],
      take: 200,
    });
    return items.map((item) => {
      const fact = item.availability[0];
      return {
        ...presentItem(item),
        ...(country && {
          availability: fact
            ? {
                country,
                status: fromDb<AvailabilityStatus>(fact.status),
                notes: fact.notes,
                source: presentSource(fact.source),
              }
            : { country, status: 'unknown' as const },
        }),
      };
    });
  }

  async get(id: string, country?: string, now = new Date()) {
    const item = await this.db.catalogItem.findFirst({
      where: { id, ...VISIBLE },
      include: {
        source: sourceSelect,
        specs: { include: { source: sourceSelect }, orderBy: { key: 'asc' } },
        versions: {
          include: { source: sourceSelect },
          orderBy: [{ type: 'asc' }, { version: 'asc' }],
        },
        availability: { include: { source: sourceSelect }, orderBy: { country: 'asc' } },
      },
    });
    if (!item) throw notFound();

    const compat = await this.db.catalogCompatibility.findMany({
      where: {
        OR: [{ itemAId: id }, { itemBId: id }],
        itemA: VISIBLE,
        itemB: VISIBLE,
      },
      include: { itemA: true, itemB: true, via: true, source: sourceSelect },
    });

    return {
      ...presentItem(item),
      source: item.source && presentSource(item.source),
      specs: item.specs.map((s) => ({
        key: s.key,
        label: SPEC_KEYS[s.key as SpecKey]?.label ?? s.key,
        value: s.value,
        unit: SPEC_KEYS[s.key as SpecKey]?.unit ?? null,
        source: presentSource(s.source),
      })),
      versions: item.versions.map((v) => ({
        type: fromDb(v.type),
        version: v.version,
        releasedAt: v.releasedAt,
        notes: v.notes,
        source: presentSource(v.source),
      })),
      availability: {
        country: country ?? null,
        status: availabilityIn(
          item.availability.map((a) => ({
            country: a.country,
            status: fromDb<AvailabilityStatus>(a.status),
          })),
          country,
        ),
        byCountry: item.availability.map((a) => ({
          country: a.country,
          status: fromDb<AvailabilityStatus>(a.status),
          notes: a.notes,
          source: presentSource(a.source),
        })),
      },
      compatibilities: compat.map((c) => {
        const other = c.itemAId === id ? c.itemB : c.itemA;
        const [assessment] = assessCompatibility(id, other.id, [toFact(c)], { country, now });
        return {
          item: presentItem(other),
          via: c.via && presentItem(c.via),
          status: fromDb(c.status),
          countries: c.countries,
          regionalVariations: c.regionalVariations,
          minVersion: {
            [c.itemAId]: c.minVersionA,
            [c.itemBId]: c.minVersionB,
          },
          validFrom: c.validFrom,
          validUntil: c.validUntil,
          notes: c.notes,
          reviewStatus: fromDb(c.reviewStatus),
          source: presentSource(c.source),
          /** Lecture pour le pays demandé (sans version connue : à confirmer). */
          verdict: assessment!.verdict,
          countryCoverage: assessment!.country,
        };
      }),
    };
  }
}
