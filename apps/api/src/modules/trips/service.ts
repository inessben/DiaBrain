import { TRIP_DATES_MESSAGE, tripDays, type TripInput } from '@diabrain/core';
import type { PrismaClient, Trip } from '@prisma/client';
import { badRequest, notFound } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { TimelineWriter } from '../../services/timeline.js';

const present = (trip: Trip) => ({ ...trip, days: tripDays(trip.startDate, trip.endDate) });

/** DiaTravel. */
export class TripService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly timeline: TimelineWriter,
  ) {}

  async list(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'dia-travel', 'read');
    const trips = await this.db.trip.findMany({
      where: { profileId },
      orderBy: { startDate: 'desc' },
    });
    return trips.map(present);
  }

  async create(userId: string, profileId: string, input: TripInput) {
    await this.access.profile(userId, profileId, 'dia-travel', 'write');
    const trip = await this.db.trip.create({ data: { ...input, profileId } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'Trip',
      entityId: trip.id,
    });
    await this.timeline.add(profileId, 'dia-travel', `Voyage prévu : ${trip.destination}`, {
      tripId: trip.id,
    });
    return present(trip);
  }

  async update(userId: string, profileId: string, id: string, input: Partial<TripInput>) {
    await this.access.profile(userId, profileId, 'dia-travel', 'write');
    const current = await this.find(profileId, id);
    // Règle croisée revérifiée sur l'état fusionné (mise à jour partielle).
    if ((input.endDate ?? current.endDate) < (input.startDate ?? current.startDate)) {
      throw badRequest('INVALID_DATES', TRIP_DATES_MESSAGE);
    }
    const trip = await this.db.trip.update({ where: { id }, data: input });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'Trip',
      entityId: id,
    });
    return present(trip);
  }

  async delete(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'dia-travel', 'write');
    await this.find(profileId, id);
    await this.db.trip.delete({ where: { id } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'Trip',
      entityId: id,
    });
  }

  private async find(profileId: string, id: string) {
    const trip = await this.db.trip.findFirst({ where: { id, profileId } });
    if (!trip) throw notFound();
    return trip;
  }
}
