import {
  TRIP_DATES_MESSAGE,
  readyCheck,
  travelPlan,
  tripDays,
  type DocumentKind,
  type SupplyCategory,
  type TravelPlan,
  type TripInput,
} from '@diabrain/core';
import type { PrismaClient, Trip } from '@prisma/client';
import { lockRow, type Db } from '../../lib/db.js';
import { fromDb } from '../../lib/enums.js';
import { badRequest, notFound } from '../../lib/errors.js';
import type { AccessService, ProfileScope } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';

export const presentTrip = (trip: Trip) => ({
  ...trip,
  days: tripDays(trip.startDate, trip.endDate),
});

/**
 * Plan DiaTravel d'un voyage. Chaque source n'est lue que si elle est accessible à
 * l'utilisateur (un proche qui ne voit pas les stocks n'en voit pas les quantités).
 */
export async function computeTravelPlan(
  db: PrismaClient,
  scope: Pick<ProfileScope, 'profileId' | 'readable'>,
  trip: Trip,
): Promise<TravelPlan> {
  const can = (f: ProfileScope['readable'][number]) => scope.readable.includes(f);
  const profileId = scope.profileId;
  const [supplies, documents, card, bag] = await Promise.all([
    can('stocks') ? db.supplyItem.findMany({ where: { profileId }, orderBy: { name: 'asc' } }) : [],
    can('dia-vault')
      ? db.vaultDocument.findMany({
          where: {
            profileId,
            uploadedAt: { not: null },
            processingStatus: { not: 'REJECTED' },
            kind: { in: ['TRAVEL_CERTIFICATE', 'PRESCRIPTION'] },
          },
          select: { id: true, kind: true, expiresAt: true },
        })
      : [],
    can('emergency-card')
      ? db.emergencyCard.findUnique({ where: { profileId }, select: { id: true } })
      : null,
    trip.bagId && can('smart-bags')
      ? db.bag.findFirst({ where: { id: trip.bagId, profileId }, include: { items: true } })
      : null,
  ]);
  return travelPlan({
    startDate: trip.startDate,
    endDate: trip.endDate,
    spareUnits: trip.spareUnits,
    timezoneChange: trip.timezoneChange,
    supplies: supplies.map((s) => ({ ...s, category: fromDb<SupplyCategory>(s.category) })),
    documents: documents.map((d) => ({ ...d, kind: fromDb<DocumentKind>(d.kind) })),
    hasEmergencyCard: Boolean(card),
    bag: bag ? { id: bag.id, ready: readyCheck(bag.items).ready } : null,
  });
}

/** DiaTravel : voyages, plan de préparation et sac de voyage. */
export class TripService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
  ) {}

  async list(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'dia-travel', 'read');
    const trips = await this.db.trip.findMany({
      where: { profileId },
      orderBy: { startDate: 'desc' },
    });
    return trips.map(presentTrip);
  }

  async create(userId: string, profileId: string, input: TripInput) {
    await this.access.profile(userId, profileId, 'dia-travel', 'write');
    await this.assertBag(profileId, input.bagId);
    const trip = await this.db.trip.create({ data: { ...input, profileId } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'Trip',
      entityId: trip.id,
    });
    await this.events.publish({ type: 'trip.created', profileId, actorId: userId, trip });
    return presentTrip(trip);
  }

  async update(userId: string, profileId: string, id: string, input: Partial<TripInput>) {
    await this.access.profile(userId, profileId, 'dia-travel', 'write');
    const current = await this.find(profileId, id);
    // Règle croisée revérifiée sur l'état fusionné (mise à jour partielle).
    if ((input.endDate ?? current.endDate) < (input.startDate ?? current.startDate)) {
      throw badRequest('INVALID_DATES', TRIP_DATES_MESSAGE);
    }
    await this.assertBag(profileId, input.bagId);
    const trip = await this.db.trip.update({ where: { id }, data: input });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'Trip',
      entityId: id,
    });
    await this.events.publish({ type: 'trip.updated', profileId, actorId: userId, trip });
    return presentTrip(trip);
  }

  async delete(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'dia-travel', 'write');
    const trip = await this.find(profileId, id);
    await this.db.trip.delete({ where: { id } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'Trip',
      entityId: id,
    });
    await this.events.publish({
      type: 'trip.deleted',
      profileId,
      actorId: userId,
      tripId: id,
      destination: trip.destination,
    });
  }

  /** Plan : consommables à emporter, documents à jour, carte d'urgence, sac de voyage. */
  async plan(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'dia-travel', 'read');
    const scope = await this.access.scope(userId, profileId);
    const trip = await this.find(profileId, id);
    return { trip: presentTrip(trip), plan: await computeTravelPlan(this.db, scope, trip) };
  }

  /**
   * Préparer : crée (ou met à jour) le sac de voyage avec les quantités du plan, le relie au
   * voyage, puis programme le Ready Check de la veille et, s'il manque des unités, un rappel
   * de réapprovisionnement. Les articles ajoutés à la main dans le sac sont conservés.
   */
  async prepare(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'dia-travel', 'write');
    await this.access.profile(userId, profileId, 'smart-bags', 'write');
    const scope = await this.access.scope(userId, profileId);
    let trip = await this.find(profileId, id);
    const plan = await computeTravelPlan(this.db, scope, trip);

    trip = await this.db.$transaction(async (tx) => {
      await lockRow(tx, 'Trip', id);
      let { bagId } = await this.find(profileId, id, tx);
      if (!bagId) {
        const bag = await tx.bag.create({
          data: {
            profileId,
            name: `Voyage : ${trip.destination}`.slice(0, 200),
            activity: 'TRAVEL',
          },
        });
        bagId = bag.id;
      }
      const existing = await tx.bagItem.findMany({ where: { bagId } });
      for (const line of plan.lines) {
        const item = existing.find((i) => i.supplyItemId === line.supplyItemId);
        if (item) {
          await tx.bagItem.update({
            where: { id: item.id },
            data: { requiredQuantity: line.needed },
          });
        } else {
          await tx.bagItem.create({
            data: {
              bagId,
              label: line.name,
              requiredQuantity: line.needed,
              supplyItemId: line.supplyItemId,
            },
          });
        }
      }
      return tx.trip.update({ where: { id }, data: { bagId } });
    });

    const shortfall = plan.lines.filter((l) => l.shortfall > 0).map((l) => l.name);
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'Trip',
      entityId: id,
    });
    await this.events.publish({
      type: 'trip.prepared',
      profileId,
      actorId: userId,
      trip,
      shortfall,
    });
    return { trip: presentTrip(trip), plan: await computeTravelPlan(this.db, scope, trip) };
  }

  private async find(profileId: string, id: string, db: Db = this.db) {
    const trip = await db.trip.findFirst({ where: { id, profileId } });
    if (!trip) throw notFound();
    return trip;
  }

  private async assertBag(profileId: string, bagId: string | null | undefined) {
    if (bagId && !(await this.db.bag.count({ where: { id: bagId, profileId } }))) {
      throw notFound('Sac inconnu pour ce profil.');
    }
  }
}
