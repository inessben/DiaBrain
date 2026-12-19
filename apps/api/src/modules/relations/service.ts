import type { RelationInviteInput, RelationKind, RelationStatus } from '@diabrain/core';
import type { AccountRelation, PrismaClient, RelationKind as DbRelationKind } from '@prisma/client';
import type { Env } from '../../config/env.js';
import { fromDb, toDb } from '../../lib/enums.js';
import { badRequest, conflict, notFound, quotaExceeded } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mail.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';
import { displayName, verifiedUser } from '../../services/identity.js';

/** Garde-fou contre l'envoi massif d'invitations (relations en attente ou actives). */
export const MAX_RELATIONS = 50;

type Party = { id: string; email: string; firstName: string | null };
type RelationWithParties = AccountRelation & { requester: Party; addressee: Party | null };

const parties = {
  requester: { select: { id: true, email: true, firstName: true } },
  addressee: { select: { id: true, email: true, firstName: true } },
} as const;

/**
 * Relations entre comptes : co-parents, conjoints, famille, aidants.
 *
 * Une relation est un lien de confiance accepté par les deux comptes. Elle ne donne accès à
 * aucune donnée par elle-même : elle permet de partager un bénéficiaire sans ressaisir
 * d'adresse, avec acceptation immédiate (DiaCircle), et de transférer un bénéficiaire.
 * Y mettre fin, d'un côté comme de l'autre, révoque tous les partages entre les deux comptes.
 */
export class RelationService {
  constructor(
    private readonly db: PrismaClient,
    private readonly env: Env,
    private readonly audit: AuditService,
    private readonly events: EventBus,
    private readonly mailer: Mailer,
  ) {}

  async list(userId: string) {
    const { email } = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const rows = await this.db.accountRelation.findMany({
      where: {
        status: { in: ['PENDING', 'ACTIVE'] },
        OR: [{ requesterId: userId }, { addresseeId: userId }, { addresseeEmail: email }],
      },
      include: parties,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => this.present(r, userId));
  }

  async invite(userId: string, input: RelationInviteInput) {
    const me = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, firstName: true },
    });
    if (me.email === input.email) {
      throw badRequest('SELF_RELATION', 'Vous ne pouvez pas vous lier à vous-même.');
    }
    const other = await this.db.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });
    // Une relation existe déjà dans un sens ou dans l'autre.
    const existing = await this.db.accountRelation.findFirst({
      where: {
        status: { in: ['PENDING', 'ACTIVE'] },
        OR: [
          { requesterId: userId, addresseeEmail: input.email },
          ...(other ? [{ requesterId: other.id, addresseeEmail: me.email }] : []),
        ],
      },
    });
    if (existing) {
      throw conflict(
        'RELATION_EXISTS',
        existing.requesterId === userId
          ? 'Une relation existe déjà avec ce compte.'
          : 'Ce compte vous a déjà proposé une relation : acceptez-la.',
      );
    }
    const count = await this.db.accountRelation.count({
      where: { requesterId: userId, status: { in: ['PENDING', 'ACTIVE'] } },
    });
    if (count >= MAX_RELATIONS) {
      throw quotaExceeded(`${MAX_RELATIONS} relations au maximum.`, {
        quota: 'relations',
        limit: MAX_RELATIONS,
        used: count,
        upgradeAvailable: false,
      });
    }
    // Une relation refusée ou terminée peut être proposée de nouveau.
    const relation = await this.db.accountRelation.upsert({
      where: { requesterId_addresseeEmail: { requesterId: userId, addresseeEmail: input.email } },
      create: {
        requesterId: userId,
        addresseeEmail: input.email,
        kind: toDb<DbRelationKind>(input.kind),
      },
      update: {
        kind: toDb<DbRelationKind>(input.kind),
        status: 'PENDING',
        addresseeId: null,
        respondedAt: null,
        endedAt: null,
        createdAt: new Date(),
      },
      include: parties,
    });
    await this.audit.record({
      actorId: userId,
      action: 'create',
      entity: 'AccountRelation',
      entityId: relation.id,
    });
    await this.mailer.send({
      to: input.email,
      template: 'relation-invitation',
      subject: 'Invitation à vous lier sur DiaBrain',
      text:
        `${displayName(me)} vous propose de lier vos comptes DiaBrain. ` +
        `Connectez-vous pour répondre : ${this.env.APP_URL}/relations`,
    });
    return this.present(relation, userId);
  }

  async accept(userId: string, id: string) {
    const user = await verifiedUser(this.db, userId);
    const { count } = await this.db.accountRelation.updateMany({
      where: { id, addresseeEmail: user.email, status: 'PENDING' },
      data: { status: 'ACTIVE', addresseeId: userId, respondedAt: new Date() },
    });
    if (count === 0) throw notFound('Invitation introuvable.');
    await this.audit.record({
      actorId: userId,
      action: 'update',
      entity: 'AccountRelation',
      entityId: id,
    });
    return this.get(userId, id);
  }

  async decline(userId: string, id: string) {
    const { email } = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const { count } = await this.db.accountRelation.updateMany({
      where: { id, addresseeEmail: email, status: 'PENDING' },
      data: { status: 'DECLINED', respondedAt: new Date() },
    });
    if (count === 0) throw notFound('Invitation introuvable.');
  }

  /** Les deux comptes peuvent requalifier une relation active (co-parent, famille…). */
  async update(userId: string, id: string, kind: RelationKind) {
    const relation = await this.findActive(userId, id);
    await this.db.accountRelation.update({
      where: { id: relation.id },
      data: { kind: toDb<DbRelationKind>(kind) },
    });
    return this.get(userId, id);
  }

  /**
   * Fin de la relation (ou retrait d'une proposition en attente), par l'un ou l'autre compte.
   * Tous les partages DiaCircle entre les deux comptes, dans les deux sens, sont révoqués,
   * ainsi que les transferts en attente.
   */
  async end(userId: string, id: string) {
    const relation = await this.db.accountRelation.findFirst({
      where: {
        id,
        status: { in: ['PENDING', 'ACTIVE'] },
        OR: [{ requesterId: userId }, { addresseeId: userId }],
      },
      include: parties,
    });
    if (!relation) throw notFound();
    const now = new Date();
    await this.db.accountRelation.update({
      where: { id },
      data: { status: 'ENDED', endedAt: now },
    });
    if (relation.addressee) {
      const a = relation.requester;
      const b = relation.addressee;
      const between = [
        { ownerId: a.id, other: b },
        { ownerId: b.id, other: a },
      ];
      const shares = await this.db.circleMember.findMany({
        where: {
          revokedAt: null,
          OR: between.map(({ ownerId, other }) => ({
            profile: { ownerId },
            OR: [{ userId: other.id }, { invitedEmail: other.email }],
          })),
        },
        select: { id: true, profileId: true, role: true },
      });
      await this.db.circleMember.updateMany({
        where: { id: { in: shares.map((s) => s.id) } },
        data: { revokedAt: now },
      });
      await this.db.profileTransfer.updateMany({
        where: {
          status: 'PENDING',
          OR: between.map(({ ownerId, other }) => ({ fromUserId: ownerId, toEmail: other.email })),
        },
        data: { status: 'CANCELED', respondedAt: now },
      });
      await this.events.publish(
        ...shares.map((s) => ({
          type: 'circle.revoked' as const,
          profileId: s.profileId,
          actorId: userId,
          memberId: s.id,
          role: fromDb(s.role),
        })),
      );
    }
    await this.audit.record({
      actorId: userId,
      action: 'delete',
      entity: 'AccountRelation',
      entityId: id,
    });
  }

  /** Relation active entre deux comptes, si elle existe. */
  async between(userA: string, userB: string) {
    return this.db.accountRelation.findFirst({
      where: {
        status: 'ACTIVE',
        OR: [
          { requesterId: userA, addresseeId: userB },
          { requesterId: userB, addresseeId: userA },
        ],
      },
    });
  }

  /** Relation active de l'utilisateur, avec le compte de l'autre partie. */
  async counterpart(userId: string, id: string) {
    const relation = await this.findActive(userId, id);
    const other = relation.requesterId === userId ? relation.addressee : relation.requester;
    if (!other) throw notFound();
    return { relation, other };
  }

  private async get(userId: string, id: string) {
    const relation = await this.db.accountRelation.findUniqueOrThrow({
      where: { id },
      include: parties,
    });
    return this.present(relation, userId);
  }

  private async findActive(userId: string, id: string) {
    const relation = await this.db.accountRelation.findFirst({
      where: { id, status: 'ACTIVE', OR: [{ requesterId: userId }, { addresseeId: userId }] },
      include: parties,
    });
    if (!relation) throw notFound();
    return relation;
  }

  private present(r: RelationWithParties, userId: string) {
    const sent = r.requesterId === userId;
    const other = sent
      ? r.addressee
        ? { email: r.addressee.email, firstName: r.addressee.firstName }
        : { email: r.addresseeEmail, firstName: null }
      : { email: r.requester.email, firstName: r.requester.firstName };
    return {
      id: r.id,
      kind: fromDb<RelationKind>(r.kind),
      status: fromDb<RelationStatus>(r.status),
      direction: sent ? ('sent' as const) : ('received' as const),
      other,
      createdAt: r.createdAt,
      respondedAt: r.respondedAt,
    };
  }
}
