import { PLAN_LIMITS, type CircleInviteInput } from '@diabrain/core';
import type { CircleMember, CircleRole, PrismaClient } from '@prisma/client';
import { mapEnums, toDb } from '../../lib/enums.js';
import { badRequest, notFound, planRequired } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';

const present = (m: CircleMember) => mapEnums(m, ['role']);

/**
 * DiaCircle : partage explicite, par fonctionnalité, révocable.
 * Le titulaire invite par e-mail ; l'invité accepte depuis son propre compte (même e-mail).
 */
export class CircleService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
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
      select: { email: true },
    });
    if (owner.email === input.email)
      throw badRequest('SELF_INVITE', 'Vous ne pouvez pas vous inviter vous-même.');

    const max = PLAN_LIMITS[plan].maxCircleMembers;
    const active = await this.db.circleMember.count({
      where: { profileId, revokedAt: null, NOT: { invitedEmail: input.email } },
    });
    if (active >= max) throw planRequired(`Votre offre permet ${max} proches au maximum.`);

    const data = { role: toDb<CircleRole>(input.role), sharedFeatures: input.sharedFeatures };
    // Une nouvelle invitation après révocation repart de zéro (nouvelle acceptation requise).
    const member = await this.db.circleMember.upsert({
      where: { profileId_invitedEmail: { profileId, invitedEmail: input.email } },
      create: { ...data, profileId, invitedEmail: input.email },
      update: { ...data, revokedAt: null, acceptedAt: null, userId: null },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'CircleMember',
      entityId: member.id,
    });
    await this.events.publish({
      type: 'circle.invited',
      profileId,
      actorId: userId,
      memberId: member.id,
      role: input.role,
    });
    return present(member);
  }

  async update(
    userId: string,
    profileId: string,
    id: string,
    input: Partial<Omit<CircleInviteInput, 'email'>>,
  ) {
    await this.access.profile(userId, profileId, 'dia-circle', 'owner');
    await this.find(profileId, id);
    const member = await this.db.circleMember.update({
      where: { id },
      data: {
        ...(input.role && { role: toDb<CircleRole>(input.role) }),
        ...(input.sharedFeatures && { sharedFeatures: input.sharedFeatures }),
      },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'CircleMember',
      entityId: id,
    });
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
      role: present(current).role,
    });
  }

  /** Invitations reçues (en attente) par l'utilisateur connecté. */
  async invitations(userId: string) {
    const { email } = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const invites = await this.db.circleMember.findMany({
      where: { invitedEmail: email, acceptedAt: null, revokedAt: null },
      include: { profile: { select: { firstName: true } } },
    });
    return invites.map((i) => ({
      id: i.id,
      profileId: i.profileId,
      profileFirstName: i.profile.firstName,
      role: present(i).role,
      sharedFeatures: i.sharedFeatures,
      createdAt: i.createdAt,
    }));
  }

  async accept(userId: string, id: string) {
    const { email } = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const { count } = await this.db.circleMember.updateMany({
      where: { id, invitedEmail: email, acceptedAt: null, revokedAt: null },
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

  private async find(profileId: string, id: string) {
    const member = await this.db.circleMember.findFirst({
      where: { id, profileId, revokedAt: null },
    });
    if (!member) throw notFound();
    return member;
  }
}
