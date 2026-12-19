import { randomUUID } from 'node:crypto';
import { retryDelayMs } from '@diabrain/core';
import type { Bag, Prisma, PrismaClient, SupplyItem, Trip, VaultDocument } from '@prisma/client';
import { silentLogger, type Logger } from '../lib/logger.js';

/**
 * Événements métier : la colonne vertébrale des parcours inter-modules.
 *
 * Un module publie ce qui s'est passé ; d'autres réagissent sans que les modules se
 * connaissent (Timeline, rappels automatiques, notifications ; la synchronisation des
 * appareils, elle, est captée par la base).
 *
 * Fiabilité (transactional outbox) :
 *  1. l'événement est enregistré (`OutboxEvent`) avant toute distribution, dans la même
 *     transaction que l'écriture métier quand le service en a une (`record`) ;
 *  2. il est distribué tout de suite à chaque abonné ;
 *  3. un abonné en échec n'annule pas l'écriture déjà faite et ne fait pas échouer la
 *     requête : il est relancé par le worker (`retryDue`) avec un délai croissant, jusqu'à
 *     `maxAttempts`, puis l'événement est marqué « mort » pour la supervision.
 *
 * Les abonnés doivent donc être idempotents (rejouer un événement ne change rien) et
 * convergents (ils relisent l'état courant plutôt que de faire confiance à un instantané
 * ancien), puisque l'ordre n'est garanti qu'entre événements d'une même distribution.
 */
interface Base {
  profileId: string;
  /** Utilisateur à l'origine de l'action (titulaire ou proche) ; null : action automatique. */
  actorId: string | null;
}

export type DomainEvent = Base &
  (
    | { type: 'profile.created'; firstName: string; isManagedChild: boolean }
    | { type: 'profile.transferred'; fromUserId: string; toUserId: string; keepAccess: boolean }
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
    | { type: 'document.verified'; documentId: string; title: string; duplicateOfId: string | null }
    | { type: 'document.rejected'; documentId: string; title: string; reason: string }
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
    | { type: 'circle.accepted' | 'circle.left' | 'circle.updated'; memberId: string }
  );

export type DomainEventType = DomainEvent['type'];
export type EventOf<T extends DomainEventType> = Extract<DomainEvent, { type: T }>;

export interface EventContext {
  /** Identifiant stable de l'événement (clé d'idempotence des abonnés). */
  eventId: string;
  occurredAt: Date;
  /** 0 : distribution immédiate ; 1 et plus : relance par le worker. */
  attempt: number;
}
export type EventHandler = (event: DomainEvent, ctx: EventContext) => Promise<void> | void;

type Db = PrismaClient | Prisma.TransactionClient;

export interface EventBusOptions {
  /** Bail d'une distribution en cours : le worker n'y touche pas avant son expiration. */
  leaseMs?: number;
  maxAttempts?: number;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
/** Le JSON perd les dates : on les restaure pour que les abonnés reçoivent le même objet. */
const revive = (_key: string, value: unknown) =>
  typeof value === 'string' && ISO_DATE.test(value) ? new Date(value) : value;

const errorText = (err: unknown) =>
  (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 500);

export interface RecordedEvent {
  id: string;
  event: DomainEvent;
  occurredAt: Date;
  pending: string[];
  attempts: number;
}

export class EventBus {
  private readonly handlers = new Map<string, EventHandler>();
  private readonly leaseMs: number;
  private readonly maxAttempts: number;

  constructor(
    private readonly db: PrismaClient,
    private readonly log: Logger = silentLogger,
    options: EventBusOptions = {},
  ) {
    this.leaseMs = options.leaseMs ?? 60_000;
    this.maxAttempts = options.maxAttempts ?? 10;
  }

  /** `name` est enregistré avec chaque événement : il doit rester stable. */
  subscribe(name: string, handler: EventHandler): void {
    if (this.handlers.has(name)) throw new Error(`Abonné déjà enregistré : ${name}`);
    this.handlers.set(name, handler);
  }

  /** Enregistre puis distribue. */
  async publish(...events: DomainEvent[]): Promise<void> {
    if (events.length === 0) return;
    await this.dispatch(await this.record(this.db, ...events));
  }

  /**
   * Enregistre les événements, idéalement dans la transaction de l'écriture métier : soit
   * les deux sont validés, soit aucun. Appeler `dispatch` avec le résultat après le commit
   * (sans quoi le worker s'en chargera à l'expiration du bail).
   */
  async record(db: Db, ...events: DomainEvent[]): Promise<RecordedEvent[]> {
    const now = new Date();
    const names = [...this.handlers.keys()];
    const rows = events.map((event) => ({
      id: randomUUID(),
      type: event.type,
      profileId: event.profileId,
      actorId: event.actorId,
      payload: JSON.parse(JSON.stringify(event)) as Prisma.InputJsonValue,
      pending: names,
      createdAt: now,
      nextAttemptAt: new Date(now.getTime() + this.leaseMs),
    }));
    if (rows.length) await db.outboxEvent.createMany({ data: rows });
    return rows.map((r, i) => ({
      id: r.id,
      event: events[i]!,
      occurredAt: now,
      pending: names,
      attempts: 0,
    }));
  }

  /** Distribue des événements enregistrés, dans l'ordre. Ne lève jamais d'erreur. */
  async dispatch(items: readonly RecordedEvent[]): Promise<void> {
    for (const item of items) await this.deliver(item);
  }

  /**
   * Worker : relance les événements dont un abonné a échoué (ou dont la distribution a été
   * interrompue). Plusieurs workers peuvent tourner : chaque ligne est réservée
   * (`FOR UPDATE SKIP LOCKED` + bail) par un seul d'entre eux.
   */
  async retryDue(limit = 50): Promise<number> {
    // Horloge de l'application, comme les échéances qu'elle écrit (celle de la base peut dériver).
    const now = new Date();
    const claimed = await this.db.$queryRaw<
      { id: string; payload: unknown; pending: string[]; attempts: number; createdAt: Date }[]
    >`
      UPDATE "OutboxEvent" SET "nextAttemptAt" = ${new Date(now.getTime() + this.leaseMs)}
      WHERE id IN (
        SELECT id FROM "OutboxEvent"
        WHERE "completedAt" IS NULL AND "deadAt" IS NULL AND "nextAttemptAt" <= ${now}
        ORDER BY "createdAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, payload, pending, attempts, "createdAt"`;
    claimed.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    for (const row of claimed) {
      await this.deliver({
        id: row.id,
        event: JSON.parse(JSON.stringify(row.payload), revive) as DomainEvent,
        occurredAt: row.createdAt,
        pending: row.pending,
        attempts: row.attempts,
      });
    }
    return claimed.length;
  }

  /** Supervision : événements en attente de relance et abandonnés. */
  async health() {
    const [backlog, dead] = await Promise.all([
      this.db.outboxEvent.count({ where: { completedAt: null, deadAt: null } }),
      this.db.outboxEvent.count({ where: { deadAt: { not: null } } }),
    ]);
    return { backlog, dead };
  }

  /** Les événements traités ne servent plus qu'au diagnostic : purge après quelques jours. */
  async purge(olderThan: Date): Promise<number> {
    const { count } = await this.db.outboxEvent.deleteMany({
      where: { completedAt: { lt: olderThan } },
    });
    return count;
  }

  private async deliver({ id, event, occurredAt, pending, attempts }: RecordedEvent) {
    const failed: string[] = [];
    let lastError: string | null = null;
    for (const name of pending) {
      const handler = this.handlers.get(name);
      if (!handler) continue; // Abonné retiré du code : plus rien à faire pour lui.
      try {
        await handler(event, { eventId: id, occurredAt, attempt: attempts });
      } catch (err) {
        failed.push(name);
        lastError = `${name}: ${errorText(err)}`;
        this.log.error(
          { err, eventId: id, eventType: event.type, handler: name, attempt: attempts },
          'abonné en échec, relance programmée',
        );
      }
    }
    const now = new Date();
    if (failed.length === 0) {
      await this.db.outboxEvent.update({
        where: { id },
        data: { pending: [], completedAt: now, lastError: null },
      });
      return;
    }
    const tries = attempts + 1;
    const dead = tries >= this.maxAttempts;
    if (dead) {
      this.log.error({ eventId: id, eventType: event.type, failed }, 'événement abandonné');
    }
    await this.db.outboxEvent.update({
      where: { id },
      data: {
        pending: failed,
        attempts: tries,
        lastError,
        nextAttemptAt: new Date(now.getTime() + retryDelayMs(tries)),
        ...(dead && { deadAt: now }),
      },
    });
  }
}
