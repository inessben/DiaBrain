import {
  documentReminder,
  supplyReminders,
  tripReminders,
  type AutoReminderKind,
  type AutoReminderSource,
  type AutoReminderSpec,
} from '@diabrain/core';
import type { PrismaClient, ReminderKind } from '@prisma/client';
import { toDb } from '../lib/enums.js';
import type { DomainEvent } from './events.js';

/**
 * Rappels automatiques : les stocks, DiaVault et DiaTravel alimentent les Rappels.
 *
 * Un rappel automatique est identifié par (profil, source, objet, type) : il est créé quand
 * la condition apparaît, mis à jour quand l'objet change, supprimé quand la condition
 * disparaît ou que l'objet est supprimé. S'il a été désactivé par l'utilisateur, il le reste.
 * Ces rappels ne comptent pas dans le quota de rappels de l'offre gratuite.
 */
export class AutoReminderPolicy {
  constructor(private readonly db: PrismaClient) {}

  readonly handle = async (e: DomainEvent) => {
    switch (e.type) {
      case 'supply.created':
      case 'supply.updated':
      case 'stock.moved': {
        const specs = supplyReminders(e.supply);
        await this.sync(e.profileId, 'supply', e.supply.id, 'restock', specs.restock);
        await this.sync(e.profileId, 'supply', e.supply.id, 'expiry', specs.expiry);
        return;
      }
      case 'supply.deleted':
        return this.removeSource(e.profileId, 'supply', e.supplyItemId);
      case 'document.uploaded':
      case 'document.updated':
        if (!e.document.uploadedAt) return;
        return this.sync(
          e.profileId,
          'document',
          e.document.id,
          'expiry',
          documentReminder(e.document),
        );
      case 'document.deleted':
        return this.removeSource(e.profileId, 'document', e.documentId);
      case 'trip.created':
      case 'trip.updated': {
        const specs = tripReminders(e.trip);
        await this.sync(e.profileId, 'trip', e.trip.id, 'bag', specs.bag);
        // Le réapprovisionnement n'est décidé que par la préparation (plan calculé).
        if (!specs.restock) await this.sync(e.profileId, 'trip', e.trip.id, 'restock', null);
        return;
      }
      case 'trip.prepared': {
        const specs = tripReminders({ ...e.trip, shortfall: e.shortfall });
        await this.sync(e.profileId, 'trip', e.trip.id, 'bag', specs.bag);
        await this.sync(e.profileId, 'trip', e.trip.id, 'restock', specs.restock);
        return;
      }
      case 'trip.deleted':
        return this.removeSource(e.profileId, 'trip', e.tripId);
      default:
        return;
    }
  };

  private async sync(
    profileId: string,
    sourceType: AutoReminderSource,
    sourceId: string,
    kind: AutoReminderKind,
    spec: AutoReminderSpec | null,
  ) {
    const dbKind = toDb<ReminderKind>(kind);
    if (!spec) {
      await this.db.reminder.deleteMany({
        where: { profileId, sourceType, sourceId, kind: dbKind },
      });
      return;
    }
    await this.db.reminder.upsert({
      where: {
        profileId_sourceType_sourceId_kind: { profileId, sourceType, sourceId, kind: dbKind },
      },
      create: {
        profileId,
        sourceType,
        sourceId,
        kind: dbKind,
        title: spec.title,
        firstAt: spec.firstAt,
      },
      // Un réapprovisionnement déjà dû le reste : on ne repousse pas son échéance.
      update:
        kind === 'restock' ? { title: spec.title } : { title: spec.title, firstAt: spec.firstAt },
    });
  }

  private async removeSource(profileId: string, sourceType: AutoReminderSource, sourceId: string) {
    await this.db.reminder.deleteMany({ where: { profileId, sourceType, sourceId } });
  }
}
