import type { FeatureId } from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import type { AccessService } from '../../services/access.js';

/**
 * Timeline : lecture paginée de l'historique alimenté par les événements des modules.
 * Un proche ne voit que les événements des fonctionnalités qui lui sont partagées.
 */
export class TimelineService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
  ) {}

  async list(
    userId: string,
    profileId: string,
    { before, limit, feature }: { before?: Date; limit: number; feature?: FeatureId },
  ) {
    await this.access.profile(userId, profileId, 'timeline', 'read');
    const scope = await this.access.scope(userId, profileId);
    const visible = scope.isOwner ? undefined : scope.readable;
    if (feature && visible && !visible.includes(feature)) return { events: [], nextBefore: null };
    const events = await this.db.timelineEvent.findMany({
      where: {
        profileId,
        ...(before && { occurredAt: { lt: before } }),
        ...(feature ? { feature } : visible && { feature: { in: visible } }),
      },
      orderBy: { occurredAt: 'desc' },
      take: limit,
    });
    const last = events.at(-1);
    return { events, nextBefore: events.length === limit && last ? last.occurredAt : null };
  }
}
