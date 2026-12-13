import type { FeatureId } from '@diabrain/core';
import type { Prisma, PrismaClient } from '@prisma/client';

/** Alimente la Timeline depuis les autres modules (titre court, charge utile minimale). */
export class TimelineWriter {
  constructor(private readonly db: PrismaClient) {}

  async add(profileId: string, feature: FeatureId, title: string, payload?: Prisma.InputJsonValue) {
    await this.db.timelineEvent.create({
      data: { profileId, feature, title, payload, occurredAt: new Date() },
    });
  }
}
