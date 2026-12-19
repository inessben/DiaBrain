import type { FeatureId } from '@diabrain/core';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { DomainEvent, EventContext } from './events.js';

interface TimelineEntry {
  feature: FeatureId;
  title: string;
  payload?: Prisma.InputJsonValue;
}

const REASON_LABELS = {
  use: 'Utilisation',
  restock: 'Réapprovisionnement',
  scan: 'Réapprovisionnement (analyse de document)',
} as const;

/** Traduit un événement métier en entrée de Timeline (null : rien à historiser). */
export function toTimelineEntry(e: DomainEvent): TimelineEntry | null {
  switch (e.type) {
    case 'profile.created':
      return {
        feature: e.isManagedChild ? 'parent-mode' : 'my-brain',
        title: `Profil créé : ${e.firstName}`,
      };
    case 'profile.transferred':
      return {
        feature: 'my-brain',
        title: 'Profil transféré vers un autre compte',
        payload: { keepAccess: e.keepAccess },
      };
    case 'supply.created':
      return {
        feature: 'stocks',
        title: `Ajout au stock : ${e.supply.name}`,
        payload: { supplyItemId: e.supply.id },
      };
    case 'supply.deleted':
      return {
        feature: 'stocks',
        title: `Retiré du stock : ${e.name}`,
        payload: { supplyItemId: e.supplyItemId },
      };
    case 'stock.moved': {
      if (e.reason !== 'use' && e.reason !== 'restock' && e.reason !== 'scan') return null;
      const sign = e.delta > 0 ? '+' : '';
      return {
        feature: 'stocks',
        title: `${REASON_LABELS[e.reason]} : ${e.supply.name} (${sign}${e.delta})`,
        payload: { supplyItemId: e.supply.id, delta: e.delta, reason: e.reason },
      };
    }
    case 'bag.checked':
      return {
        feature: 'ready-check',
        title: `Sac vérifié : ${e.bag.name}`,
        payload: { bagId: e.bag.id, ready: e.ready },
      };
    case 'bag.reset':
      return {
        feature: 'ready-check',
        title: `Sac rangé : ${e.bag.name}`,
        payload: { bagId: e.bag.id, returnedToStock: e.returnedToStock },
      };
    case 'bag.refilled':
      return {
        feature: 'smart-bags',
        title: `Sac complété depuis le stock : ${e.bag.name}`,
        payload: { bagId: e.bag.id, units: e.units },
      };
    case 'trip.created':
      return {
        feature: 'dia-travel',
        title: `Voyage prévu : ${e.trip.destination}`,
        payload: { tripId: e.trip.id },
      };
    case 'trip.prepared':
      return {
        feature: 'dia-travel',
        title: `Voyage préparé : ${e.trip.destination}`,
        payload: { tripId: e.trip.id, bagId: e.trip.bagId, shortfall: e.shortfall },
      };
    case 'trip.deleted':
      return {
        feature: 'dia-travel',
        title: `Voyage annulé : ${e.destination}`,
        payload: { tripId: e.tripId },
      };
    case 'document.uploaded':
      return {
        feature: 'dia-vault',
        title: `Document ajouté : ${e.document.title}`,
        payload: { documentId: e.document.id },
      };
    case 'document.deleted':
      return {
        feature: 'dia-vault',
        title: `Document supprimé : ${e.title}`,
        payload: { documentId: e.documentId },
      };
    case 'scan.completed':
      return {
        feature: 'brain-scan',
        title: `Document analysé : ${e.title}`,
        payload: { documentId: e.documentId, suggestions: e.suggestions },
      };
    case 'scan.applied':
      return {
        feature: 'brain-scan',
        title: `Analyse appliquée : ${e.title}`,
        payload: { documentId: e.documentId, created: e.created, restocked: e.restocked },
      };
    case 'device.added':
      return {
        feature: 'equipment-catalog',
        title: `${e.custom ? 'Équipement personnalisé ajouté' : 'Matériel ajouté'} : ${e.label}`,
        payload: { deviceId: e.deviceId },
      };
    case 'device.removed':
      return {
        feature: 'equipment-catalog',
        title: `Matériel retiré : ${e.label}`,
        payload: { deviceId: e.deviceId },
      };
    case 'document.rejected':
      return {
        feature: 'dia-vault',
        title: `Document refusé : ${e.title}`,
        payload: { documentId: e.documentId, reason: e.reason },
      };
    case 'emergency-card.updated':
      return { feature: 'emergency-card', title: "Carte d'urgence mise à jour" };
    case 'emergency-share.created':
      return { feature: 'emergency-card', title: `Lien d'urgence créé : ${e.label}` };
    case 'emergency-share.revoked':
      return { feature: 'emergency-card', title: `Lien d'urgence révoqué : ${e.label}` };
    case 'circle.invited':
      return { feature: 'dia-circle', title: 'Proche invité', payload: { memberId: e.memberId } };
    case 'circle.accepted':
      return {
        feature: 'dia-circle',
        title: 'Invitation de proche acceptée',
        payload: { memberId: e.memberId },
      };
    case 'circle.revoked':
    case 'circle.left':
      return { feature: 'dia-circle', title: 'Partage arrêté', payload: { memberId: e.memberId } };
    case 'circle.updated':
      return { feature: 'dia-circle', title: 'Partage modifié', payload: { memberId: e.memberId } };
    default:
      return null;
  }
}

/** Projection des événements métier dans la Timeline (historique personnel). */
export class TimelineProjector {
  constructor(private readonly db: PrismaClient) {}

  /** Idempotent : une entrée par événement (`sourceEventId`), même s'il est rejoué. */
  readonly handle = async (event: DomainEvent, ctx: EventContext) => {
    const entry = toTimelineEntry(event);
    if (!entry) return;
    await this.db.timelineEvent.createMany({
      data: [
        {
          profileId: event.profileId,
          actorId: event.actorId,
          occurredAt: ctx.occurredAt,
          sourceEventId: ctx.eventId,
          ...entry,
        },
      ],
      skipDuplicates: true,
    });
  };
}
