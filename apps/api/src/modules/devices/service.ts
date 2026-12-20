import {
  PROFILE_DEVICE_RULE,
  assessCompatibility,
  availabilityIn,
  type AvailabilityStatus,
  type ProfileDeviceInput,
} from '@diabrain/core';
import type { DeviceKind, PrismaClient, ProfileDevice } from '@prisma/client';
import { fromDb, mapEnums, toDb } from '../../lib/enums.js';
import { badRequest, notFound } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';
import { VISIBLE, presentItem, toFact } from '../catalog/service.js';

export const presentDevice = (d: ProfileDevice) => mapEnums(d, ['kind']);
const label = (d: Pick<ProfileDevice, 'brand' | 'model'>) =>
  d.model.toLowerCase().startsWith(d.brand.toLowerCase()) ? d.model : `${d.brand} ${d.model}`;

/**
 * Mon matériel : appareils d'un profil, issus du catalogue ou personnalisés.
 * La vérification des compatibilités ne s'appuie que sur des faits sourcés du catalogue ;
 * un équipement personnalisé n'est jamais déclaré compatible ni incompatible.
 */
export class DeviceService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
  ) {}

  async list(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'equipment-catalog', 'read');
    const devices = await this.db.profileDevice.findMany({
      where: { profileId },
      orderBy: [{ endedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    });
    return devices.map(presentDevice);
  }

  async create(userId: string, profileId: string, input: ProfileDeviceInput) {
    await this.access.profile(userId, profileId, 'equipment-catalog', 'write');
    let identity: { kind: DeviceKind; brand: string; model: string; custom: boolean };
    if (input.catalogItemId) {
      const item = await this.db.catalogItem.findFirst({
        where: { id: input.catalogItemId, ...VISIBLE },
      });
      if (!item) throw notFound('Appareil inconnu dans le catalogue.');
      identity = { kind: item.kind, brand: item.brand, model: item.model, custom: false };
    } else {
      if (!input.kind || !input.brand || !input.model) {
        throw badRequest('DEVICE_IDENTITY', PROFILE_DEVICE_RULE);
      }
      identity = {
        kind: toDb<DeviceKind>(input.kind),
        brand: input.brand,
        model: input.model,
        custom: true,
      };
    }
    this.assertPeriod(input.startedAt, input.endedAt);
    const device = await this.db.profileDevice.create({
      data: {
        profileId,
        catalogItemId: input.catalogItemId ?? null,
        ...identity,
        softwareVersion: input.softwareVersion,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        notes: input.notes,
      },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'ProfileDevice',
      entityId: device.id,
    });
    await this.events.publish({
      type: 'device.added',
      profileId,
      actorId: userId,
      deviceId: device.id,
      label: label(device),
      custom: device.custom,
    });
    return presentDevice(device);
  }

  /** Un appareil du catalogue garde son identité ; seul un équipement personnalisé la change. */
  async update(userId: string, profileId: string, id: string, input: ProfileDeviceInput) {
    await this.access.profile(userId, profileId, 'equipment-catalog', 'write');
    const current = await this.find(profileId, id);
    if (input.catalogItemId !== undefined && input.catalogItemId !== current.catalogItemId) {
      throw badRequest(
        'DEVICE_IDENTITY',
        'Ajoutez un nouvel appareil plutôt que de changer de modèle.',
      );
    }
    if (!current.custom && (input.kind || input.brand || input.model)) {
      throw badRequest(
        'DEVICE_IDENTITY',
        "L'identité d'un appareil du catalogue ne se modifie pas.",
      );
    }
    this.assertPeriod(input.startedAt ?? current.startedAt, input.endedAt ?? current.endedAt);
    const device = await this.db.profileDevice.update({
      where: { id },
      data: {
        ...(input.kind && { kind: toDb<DeviceKind>(input.kind) }),
        brand: input.brand ?? undefined,
        model: input.model ?? undefined,
        softwareVersion: input.softwareVersion,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        notes: input.notes,
      },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'ProfileDevice',
      entityId: id,
    });
    return presentDevice(device);
  }

  async delete(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'equipment-catalog', 'write');
    const device = await this.find(profileId, id);
    await this.db.profileDevice.delete({ where: { id } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'ProfileDevice',
      entityId: id,
    });
    await this.events.publish({
      type: 'device.removed',
      profileId,
      actorId: userId,
      deviceId: id,
      label: label(device),
    });
  }

  /**
   * Compatibilités du matériel en cours d'utilisation, pour le pays choisi (par défaut celui
   * du titulaire du profil). Chaque verdict renvoie à sa source.
   */
  async compatibility(
    userId: string,
    profileId: string,
    countryOverride?: string,
    now = new Date(),
  ) {
    const { ownerId } = await this.access.profile(userId, profileId, 'equipment-catalog', 'read');
    const owner = await this.db.user.findUniqueOrThrow({
      where: { id: ownerId },
      select: { country: true },
    });
    const country = countryOverride ?? owner.country ?? null;
    const devices = await this.db.profileDevice.findMany({
      where: { profileId, OR: [{ endedAt: null }, { endedAt: { gt: now } }] },
      include: {
        catalogItem: {
          include: { availability: { select: { country: true, status: true } } },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const itemIds = devices.flatMap((d) =>
      d.catalogItem && d.catalogItem.reviewStatus !== 'UNVERIFIED' ? [d.catalogItem.id] : [],
    );
    const facts = await this.db.catalogCompatibility.findMany({
      where: { itemAId: { in: itemIds }, itemBId: { in: itemIds } },
      include: {
        via: true,
        source: { select: { id: true, title: true, publisher: true, url: true } },
      },
    });
    const versions = new Map(
      devices.flatMap((d) =>
        d.catalogItemId && d.softwareVersion ? [[d.catalogItemId, d.softwareVersion] as const] : [],
      ),
    );

    const linked = (d: (typeof devices)[number]) =>
      d.catalogItem && d.catalogItem.reviewStatus !== 'UNVERIFIED' ? d.catalogItem : null;

    const pairs = [];
    for (let i = 0; i < devices.length; i++) {
      for (let j = i + 1; j < devices.length; j++) {
        const a = devices[i]!;
        const b = devices[j]!;
        if (a.kind === b.kind) continue; // deux capteurs, deux pompes : pas une question de compatibilité
        const ia = linked(a);
        const ib = linked(b);
        if (!ia || !ib) {
          pairs.push({
            devices: [a.id, b.id],
            labels: [label(a), label(b)],
            verdict: 'unknown' as const,
            reason: 'custom-or-unlisted' as const,
            evidence: [],
          });
          continue;
        }
        const pairFacts = facts.filter(
          (f) =>
            (f.itemAId === ia.id && f.itemBId === ib.id) ||
            (f.itemAId === ib.id && f.itemBId === ia.id),
        );
        const assessments = assessCompatibility(ia.id, ib.id, pairFacts.map(toFact), {
          country,
          versions,
          now,
        });
        // Une évaluation par fait, dans le même ordre que pairFacts.
        const evidence = pairFacts.map((f, k) => ({
          verdict: assessments[k]!.verdict,
          countryCoverage: assessments[k]!.country,
          countries: f.countries,
          via: f.via && presentItem(f.via),
          notes: f.notes,
          reviewStatus: fromDb(f.reviewStatus),
          source: f.source,
        }));
        pairs.push({
          devices: [a.id, b.id],
          labels: [label(a), label(b)],
          verdict: summarize(evidence.map((e) => e.verdict)),
          reason: evidence.length ? ('sourced' as const) : ('no-source' as const),
          evidence,
        });
      }
    }

    return {
      country,
      devices: devices.map((d) => ({
        id: d.id,
        label: label(d),
        kind: fromDb(d.kind),
        custom: d.custom,
        catalogItemId: d.catalogItemId,
        softwareVersion: d.softwareVersion,
        availability: linked(d)
          ? availabilityIn(
              d.catalogItem!.availability.map((x) => ({
                country: x.country,
                status: fromDb<AvailabilityStatus>(x.status),
              })),
              country,
            )
          : ('unknown' as const),
      })),
      pairs,
    };
  }

  private async find(profileId: string, id: string) {
    const device = await this.db.profileDevice.findFirst({ where: { id, profileId } });
    if (!device) throw notFound();
    return device;
  }

  private assertPeriod(start?: Date | null, end?: Date | null) {
    if (start && end && end < start) {
      throw badRequest(
        'INVALID_DATES',
        "La date de fin d'utilisation doit suivre la date de début.",
      );
    }
  }
}

/** Verdict d'une paire : une incompatibilité sourcée l'emporte, puis la meilleure preuve. */
function summarize(verdicts: string[]) {
  const order = ['incompatible', 'version-too-old', 'compatible', 'version-to-confirm', 'unknown'];
  if (verdicts.length === 0) return 'unknown';
  if (verdicts.includes('incompatible')) return 'incompatible';
  return order.find((v) => verdicts.includes(v)) ?? 'unknown';
}
