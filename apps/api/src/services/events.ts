import type { Bag, SupplyItem, Trip, VaultDocument } from '@prisma/client';

/**
 * Événements métier : la colonne vertébrale des parcours inter-modules.
 *
 * Un module publie ce qui s'est passé ; d'autres réagissent sans que les modules se
 * connaissent (Timeline, rappels automatiques, et demain notifications ou synchronisation).
 * Les gestionnaires s'exécutent dans l'ordre d'abonnement, après l'écriture principale :
 * une erreur d'un gestionnaire remonte à l'appelant (pas d'état silencieusement incohérent).
 */
interface Base {
  profileId: string;
  /** Utilisateur à l'origine de l'action (titulaire ou proche) ; null : action automatique. */
  actorId: string | null;
}

export type DomainEvent = Base &
  (
    | { type: 'profile.created'; firstName: string; isManagedChild: boolean }
    | { type: 'supply.created' | 'supply.updated'; supply: SupplyItem }
    | { type: 'supply.deleted'; supplyItemId: string; name: string }
    | {
        type: 'stock.moved';
        supply: SupplyItem;
        delta: number;
        reason: 'use' | 'restock' | 'adjust' | 'pack' | 'unpack' | 'scan';
      }
    | { type: 'bag.checked'; bag: Pick<Bag, 'id' | 'name'>; ready: boolean }
    | { type: 'bag.reset'; bag: Pick<Bag, 'id' | 'name'>; returnedToStock: number }
    | { type: 'bag.refilled'; bag: Pick<Bag, 'id' | 'name'>; units: number }
    | { type: 'trip.created' | 'trip.updated'; trip: Trip }
    | { type: 'trip.prepared'; trip: Trip; shortfall: string[] }
    | { type: 'trip.deleted'; tripId: string; destination: string }
    | { type: 'document.uploaded' | 'document.updated'; document: VaultDocument }
    | { type: 'document.deleted'; documentId: string; title: string }
    | { type: 'scan.completed'; documentId: string; title: string; suggestions: number }
    | {
        type: 'scan.applied';
        documentId: string;
        title: string;
        created: number;
        restocked: number;
      }
    | { type: 'device.added'; deviceId: string; label: string; custom: boolean }
    | { type: 'device.removed'; deviceId: string; label: string }
    | { type: 'emergency-card.updated' }
    | { type: 'emergency-share.created' | 'emergency-share.revoked'; label: string }
    | { type: 'circle.invited' | 'circle.revoked'; memberId: string; role: string }
    | { type: 'circle.accepted' | 'circle.left'; memberId: string }
  );

export type DomainEventType = DomainEvent['type'];
export type EventOf<T extends DomainEventType> = Extract<DomainEvent, { type: T }>;
export type EventHandler = (event: DomainEvent) => Promise<void> | void;

export class EventBus {
  private readonly handlers: EventHandler[] = [];

  subscribe(handler: EventHandler): void {
    this.handlers.push(handler);
  }

  async publish(...events: DomainEvent[]): Promise<void> {
    for (const event of events) {
      for (const handler of this.handlers) await handler(event);
    }
  }
}
