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

  /**
   * Convergent : l'objet est relu en base plutôt que pris dans l'événement, si bien qu'un
   * événement rejoué en retard (relance du worker) ne réinstalle pas un état périmé.
   */
  readonly handle = async (e: DomainEvent) => {
    switch (e.type) {
      case 'supply.created':
      case 'supply.updated':
      case 'stock.moved': {
        const supply = await this.db.supplyItem.findUnique({ where: { id: e.supply.id } });
        if (!supply) return this.removeSource(e.profileId, 'supply', e.supply.id);
        const specs = supplyReminders(supply);
        await this.sync(e.profileId, 'supply', supply.id, 'restock', specs.restock);
        await this.sync(e.profileId, 'supply', supply.id, 'expiry', specs.expiry);
        return;
      }
      case 'supply.deleted':
        return this.removeSource(e.profileId, 'supply', e.supplyItemId);
      case 'document.uploaded':
      case 'document.updated': {
        const doc = await this.db.vaultDocument.findUnique({ where: { id: e.document.id } });
        if (!doc || doc.processingStatus === 'REJECTED') {
          return this.removeSource(e.profileId, 'document', e.document.id);
        }
        if (!doc.uploadedAt) return;
        return this.sync(e.profileId, 'document', doc.id, 'expiry', documentReminder(doc));
      }
      case 'document.deleted':
      case 'document.rejected':
        return this.removeSource(e.profileId, 'document', e.documentId);
      case 'trip.created':
      case 'trip.updated': {
        const trip = await this.db.trip.findUnique({ where: { id: e.trip.id } });
        if (!trip) return this.removeSource(e.profileId, 'trip', e.trip.id);
        const specs = tripReminders(trip);
        await this.sync(e.profileId, 'trip', trip.id, 'bag', specs.bag);
        // Le réapprovisionnement n'est décidé que par la préparation (plan calculé).
        if (!specs.restock) await this.sync(e.profileId, 'trip', trip.id, 'restock', null);
        return;
      }
      case 'trip.prepared': {
        const trip = await this.db.trip.findUnique({ where: { id: e.trip.id } });
        if (!trip) return this.removeSource(e.profileId, 'trip', e.trip.id);
        const specs = tripReminders({ ...trip, shortfall: e.shortfall });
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
