import {
  FEATURE_IDS,
  memberLevel,
  normalizeShare,
  permissionMap,
  type CircleInviteInput,
  type CircleRole,
  type CircleUpdateInput,
} from '@diabrain/core';
import type { CircleMember, CircleRole as DbCircleRole, PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env.js';
import type { Db } from '../../lib/db.js';
import { fromDb, toDb } from '../../lib/enums.js';
import { badRequest, notFound } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mail.js';
import { SHARING_OWNER, planOf, sharingActive, type AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';
import { displayName, verifiedUser } from '../../services/identity.js';
import type { QuotaService } from '../../services/quota.js';
import type { RelationService } from '../relations/service.js';

const ACTIVITY_LIMIT = 100;

const shareStatus = (m: CircleMember, now = new Date()) =>
  m.revokedAt
    ? ('revoked' as const)
    : m.expiresAt && m.expiresAt <= now
      ? ('expired' as const)
      : m.acceptedAt
        ? ('active' as const)
        : ('pending' as const);

const present = (m: CircleMember) => ({
  id: m.id,
  profileId: m.profileId,
  invitedEmail: m.invitedEmail,
  userId: m.userId,
  role: fromDb<CircleRole>(m.role),
  sharedFeatures: m.sharedFeatures,
  writeFeatures: m.writeFeatures,
  expiresAt: m.expiresAt,
  relationId: m.relationId,
  status: shareStatus(m),
  acceptedAt: m.acceptedAt,
  createdAt: m.createdAt,
  updatedAt: m.updatedAt,
});

const activeWhere = (now = new Date()) => ({
  revokedAt: null,
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

/**
 * DiaCircle : partage explicite, par fonctionnalité (lecture ou écriture), révocable,
 * éventuellement temporaire.
 *
 * Le titulaire invite par e-mail ; l'invité accepte depuis son propre compte, adresse vérifiée.
 * Entre deux comptes liés par une relation active, le partage est accepté d'emblée : la
 * relation a déjà été acceptée par les deux, et le proche peut quitter le partage à tout moment.
 */
export class CircleService {
  constructor(
    private readonly db: PrismaClient,
    private readonly env: Env,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
    private readonly quotas: QuotaService,
    private readonly relations: RelationService,
    private readonly mailer: Mailer,
  ) {}

  async list(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'dia-circle', 'owner');
    const members = await this.db.circleMember.findMany({
      where: { profileId, revokedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    return members.map(present);
  }

  async invite(userId: string, profileId: string, input: CircleInviteInput) {
    const { plan } = await this.access.profile(userId, profileId, 'dia-circle', 'owner');
    const owner = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, firstName: true },
    });

    // Destinataire : relation désignée, ou e-mail (éventuellement d'un compte déjà lié).
    let email: string;
    let relationId: string | null = null;
    let recipientId: string | null = null;
    if (input.relationId) {
      const { relation, other } = await this.relations.counterpart(userId, input.relationId);
      email = other.email;
      relationId = relation.id;
      recipientId = other.id;
    } else {
      email = input.email!;
      const other = await this.db.user.findUnique({ where: { email }, select: { id: true } });
      const relation = other && (await this.relations.between(userId, other.id));
      if (relation && other) {
        relationId = relation.id;
        recipientId = other.id;
      }
    }
    if (owner.email === email) {
      throw badRequest('SELF_INVITE', 'Vous ne pouvez pas vous inviter vous-même.');
    }

    const share = normalizeShare(input);
    const data = {
      role: toDb<DbCircleRole>(input.role),
      ...share,
      expiresAt: input.expiresAt ?? null,
      relationId,
      // Compte lié : accepté d'emblée. Sinon, une nouvelle invitation repart de zéro.
      userId: recipientId,
      acceptedAt: recipientId ? new Date() : null,
    };
    const member = await this.db.$transaction(async (tx) => {
      await this.quotas.lock(tx, 'maxCircleMembers', { ownerId: userId, profileId });
      // Réinviter la même adresse remplace son partage : elle ne compte pas deux fois.
      const used = await tx.circleMember.count({
        where: { profileId, ...activeWhere(), NOT: { invitedEmail: email } },
      });
      this.quotas.check(plan, 'maxCircleMembers', used);
      return tx.circleMember.upsert({
        where: { profileId_invitedEmail: { profileId, invitedEmail: email } },
        create: { ...data, profileId, invitedEmail: email },
        update: { ...data, revokedAt: null },
      });
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'CircleMember',
      entityId: member.id,
    });
    await this.events.publish({
      type: member.acceptedAt ? 'circle.accepted' : 'circle.invited',
      profileId,
      actorId: userId,
      memberId: member.id,
      role: input.role,
    });
    if (!member.acceptedAt) {
      // Aucune donnée de santé dans l'e-mail, pas même le prénom du bénéficiaire.
      await this.mailer.send({
        to: email,
        template: 'circle-invitation',
        subject: 'Invitation à rejoindre des proches sur DiaBrain',
        text:
          `${displayName(owner)} vous invite à faire partie de ses proches sur DiaBrain. ` +
          `Connectez-vous avec cette adresse pour répondre : ${this.env.APP_URL}/proches`,
      });
    }
    return present(member);
  }

  async update(userId: string, profileId: string, id: string, input: Partial<CircleUpdateInput>) {
    const { plan } = await this.access.profile(userId, profileId, 'dia-circle', 'owner');
    const current = await this.find(profileId, id);
    const role = input.role ?? fromDb<CircleRole>(current.role);
    const sharedFeatures = (input.sharedFeatures ??
      current.sharedFeatures) as CircleUpdateInput['sharedFeatures'];
    // Rôle ou fonctionnalités changés sans droits d'écriture explicites : on garde ceux en place.
    const writeFeatures =
      input.writeFeatures ??
      (role === 'viewer'
        ? []
        : (current.writeFeatures.filter((f) =>
            (sharedFeatures as string[]).includes(f),
          ) as CircleUpdateInput['sharedFeatures']));
    if (input.writeFeatures && role === 'viewer' && input.writeFeatures.length > 0) {
      throw badRequest('VIEWER_CANNOT_WRITE', 'Un proche en lecture seule ne peut rien modifier.');
    }
    if (writeFeatures.some((f) => !sharedFeatures.includes(f))) {
      throw badRequest(
        'WRITE_NOT_SHARED',
        'Une fonctionnalité modifiable doit aussi être partagée.',
      );
    }
    const now = new Date();
    const isPast = (d: Date | null) => d !== null && d <= now;
    // Prolonger un partage échu le rend de nouveau actif : il reprend une place dans le quota.
    const revived =
      isPast(current.expiresAt) && input.expiresAt !== undefined && !isPast(input.expiresAt);
    const save = (db: Db) =>
      db.circleMember.update({
        where: { id },
        data: {
          role: toDb<DbCircleRole>(role),
          ...normalizeShare({ role, sharedFeatures, writeFeatures }),
          ...(input.expiresAt !== undefined && { expiresAt: input.expiresAt }),
        },
      });
    const member = revived
      ? await this.quotas.reserve(plan, 'maxCircleMembers', { ownerId: userId, profileId }, save)
      : await save(this.db);
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'CircleMember',
      entityId: id,
    });
    await this.events.publish({ type: 'circle.updated', profileId, actorId: userId, memberId: id });
    return present(member);
  }

  async revoke(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'dia-circle', 'owner');
    const current = await this.find(profileId, id);
    await this.db.circleMember.update({ where: { id }, data: { revokedAt: new Date() } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'CircleMember',
      entityId: id,
    });
    await this.events.publish({
      type: 'circle.revoked',
      profileId,
      actorId: userId,
      memberId: id,
      role: fromDb(current.role),
    });
  }

  /**
   * Transparence pour le titulaire : qui, parmi ses proches, a consulté ou modifié quoi, quand
   * (journal d'audit, sans contenu).
   */
  async activity(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'dia-circle', 'owner');
    const logs = await this.db.auditLog.findMany({
      where: {
        profileId,
        action: { in: ['read-shared', 'write-shared'] },
        // Les téléchargements du titulaire sont tracés eux aussi ; ici, on montre les proches.
        NOT: { actorId: userId },
        entity: { in: [...FEATURE_IDS] },
      },
      orderBy: { createdAt: 'desc' },
      take: ACTIVITY_LIMIT,
    });
    const actorIds = [...new Set(logs.map((l) => l.actorId).filter((a): a is string => !!a))];
    const actors = await this.db.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, email: true, firstName: true },
    });
    const byId = new Map(actors.map((a) => [a.id, a]));
    return logs.map((l) => {
      const actor = l.actorId ? byId.get(l.actorId) : undefined;
      return {
        at: l.createdAt,
        action: l.action === 'read-shared' ? ('read' as const) : ('write' as const),
        feature: l.entity,
        actor: actor ? { id: actor.id, name: displayName(actor) } : null,
      };
    });
  }

  /** Invitations reçues (en attente) par l'utilisateur connecté. */
  async invitations(userId: string) {
    const { email } = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const invites = await this.db.circleMember.findMany({
      where: { invitedEmail: email, acceptedAt: null, ...activeWhere() },
      include: {
        profile: {
          select: { firstName: true, owner: { select: { email: true, firstName: true } } },
        },
      },
    });
    return invites.map((i) => ({
      id: i.id,
      profileId: i.profileId,
      profileFirstName: i.profile.firstName,
      from: displayName(i.profile.owner),
      role: fromDb<CircleRole>(i.role),
      sharedFeatures: i.sharedFeatures,
      writeFeatures: i.writeFeatures,
      expiresAt: i.expiresAt,
      createdAt: i.createdAt,
    }));
  }

  async accept(userId: string, id: string) {
    const { email } = await verifiedUser(this.db, userId);
    const { count } = await this.db.circleMember.updateMany({
      where: { id, invitedEmail: email, acceptedAt: null, ...activeWhere() },
      data: { userId, acceptedAt: new Date() },
    });
    if (count === 0) throw notFound('Invitation introuvable.');
    const member = await this.db.circleMember.findUniqueOrThrow({ where: { id } });
    await this.audit.record({
      actorId: userId,
      profileId: member.profileId,
      action: 'update',
      entity: 'CircleMember',
      entityId: id,
    });
    await this.events.publish({
      type: 'circle.accepted',
      profileId: member.profileId,
      actorId: userId,
      memberId: id,
    });
    return present(member);
  }

  /** Un proche peut quitter un partage (ou refuser une invitation) à tout moment. */
  async leave(userId: string, id: string) {
    const { email } = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const { count } = await this.db.circleMember.updateMany({
      where: { id, revokedAt: null, OR: [{ userId }, { invitedEmail: email }] },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw notFound();
    const member = await this.db.circleMember.findUniqueOrThrow({ where: { id } });
    await this.events.publish({
      type: 'circle.left',
      profileId: member.profileId,
      actorId: userId,
      memberId: id,
    });
  }

  /**
   * Vue d'ensemble du partage : ce que je partage (par bénéficiaire) et ce qui m'est partagé,
   * avec les droits effectifs. Un partage est « suspendu » quand le titulaire n'a plus DiaBrain+
   * ou a retiré son consentement.
   */
  async overview(userId: string) {
    const now = new Date();
    const [owned, incoming] = await Promise.all([
      this.db.profile.findMany({
        where: { ownerId: userId },
        select: {
          id: true,
          firstName: true,
          circle: { where: { revokedAt: null }, orderBy: { createdAt: 'asc' } },
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.db.circleMember.findMany({
        where: { userId, acceptedAt: { not: null }, revokedAt: null },
        include: {
          profile: {
            select: {
              id: true,
              firstName: true,
              owner: { select: SHARING_OWNER },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      outgoing: owned.map((p) => ({
        profileId: p.id,
        firstName: p.firstName,
        members: p.circle.map(present),
      })),
      incoming: incoming.map((m) => {
        const plan = planOf(m.profile.owner, now);
        const role = fromDb<CircleRole>(m.role);
        const expired = !!m.expiresAt && m.expiresAt <= now;
        const active = !expired && sharingActive(m.profile.owner, now);
        const permissions = permissionMap((f) =>
          active ? memberLevel(plan, f, { ...m, role }) : 'none',
        );
        return {
          membershipId: m.id,
          profileId: m.profile.id,
          firstName: m.profile.firstName,
          owner: displayName(m.profile.owner),
          role,
          expiresAt: m.expiresAt,
          status: expired
            ? ('expired' as const)
            : active
              ? ('active' as const)
              : ('suspended' as const),
          permissions,
        };
      }),
    };
  }

  private async find(profileId: string, id: string) {
    const member = await this.db.circleMember.findFirst({
      where: { id, profileId, revokedAt: null },
    });
    if (!member) throw notFound();
    return member;
  }
}
