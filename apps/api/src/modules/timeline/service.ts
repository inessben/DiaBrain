import type { PrismaClient } from '@prisma/client';
import type { AccessService } from '../../services/access.js';

/** Timeline : lecture paginée (les écritures passent par TimelineWriter). */
export class TimelineService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
  ) {}

  async list(
    userId: string,
    profileId: string,
    { before, limit }: { before?: Date; limit: number },
  ) {
    await this.access.profile(userId, profileId, 'timeline', 'read');
    const events = await this.db.timelineEvent.findMany({
      where: { profileId, ...(before && { occurredAt: { lt: before } }) },
      orderBy: { occurredAt: 'desc' },
      take: limit,
    });
    const last = events.at(-1);
    return { events, nextBefore: events.length === limit && last ? last.occurredAt : null };
  }
}
