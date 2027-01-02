import { dateSchema, type FeatureId } from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { badRequest } from '../../lib/errors.js';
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
    {
      before,
      cursor,
      limit,
      feature,
    }: { before?: Date; cursor?: string; limit: number; feature?: FeatureId },
  ) {
    await this.access.profile(userId, profileId, 'timeline', 'read');
    const scope = await this.access.scope(userId, profileId);
    const visible = scope.isOwner ? undefined : scope.readable;
    if (feature && visible && !visible.includes(feature))
      return { events: [], nextBefore: null, next: null };
    const events = await this.db.timelineEvent.findMany({
      where: {
        profileId,
        ...(before && { occurredAt: { lt: before } }),
        ...(cursor && { AND: [afterCursor(cursor)] }),
        ...(feature ? { feature } : visible && { feature: { in: visible } }),
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    const last = events.at(-1);
    const more = events.length === limit && last;
    return {
      events,
      /** Ancienne pagination : saute les événements qui partagent la date du dernier. */
      nextBefore: more ? last.occurredAt : null,
      next: more ? `${last.occurredAt.toISOString()}_${last.id}` : null,
    };
  }
}

/** Curseur « date_identifiant » : plusieurs événements peuvent avoir la même date. */
function afterCursor(cursor: string) {
  const [date = '', id = ''] = cursor.split('_');
  const occurredAt = dateSchema.safeParse(date);
  if (!occurredAt.success || !id) throw badRequest('INVALID_CURSOR', 'Page inconnue.');
  return {
    OR: [{ occurredAt: { lt: occurredAt.data } }, { occurredAt: occurredAt.data, id: { lt: id } }],
  };
}
