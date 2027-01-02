import {
  FEATURE_IDS,
  SHAREABLE_FEATURES,
  atLeast,
  hasFeature,
  memberLevel,
  ownerLevel,
  permissionMap,
  type BeneficiaryKind,
  type CircleRole,
  type ProfileTransferInput,
} from '@diabrain/core';
import type { BeneficiaryKind as DbKind, PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env.js';
import { fromDb, toDb } from '../../lib/enums.js';
import { badRequest, conflict, notFound, planRequired } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mail.js';
import { SHARING_OWNER, planOf, sharingActive, type AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';
import { displayName, verifiedUser } from '../../services/identity.js';
import type { QuotaService } from '../../services/quota.js';

const TRANSFER_TTL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Bénéficiaires : toutes les personnes dont le compte organise le quotidien, qu'il en soit
 * titulaire ou qu'elles lui soient partagées, avec les droits effectifs sur chacune.
 * Transfert : un bénéficiaire change de compte titulaire (enfant devenu majeur, co-parent).
 */
export class BeneficiaryService {
  constructor(
    private readonly db: PrismaClient,
    private readonly env: Env,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
    private readonly quotas: QuotaService,
    private readonly mailer: Mailer,
  ) {}

  async list(userId: string) {
    const now = new Date();
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { plan: true, planExpiresAt: true },
    });
    const plan = planOf(user, now);
    const [owned, shared] = await Promise.all([
      this.db.profile.findMany({
        where: { ownerId: userId },
        select: { id: true, firstName: true, lastName: true, kind: true, birthDate: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.db.circleMember.findMany({
        where: {
          userId,
          acceptedAt: { not: null },
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        include: {
          profile: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              kind: true,
              birthDate: true,
              owner: { select: SHARING_OWNER },
            },
          },
        },
      }),
    ]);
    const summarize = (
      level: (f: (typeof FEATURE_IDS)[number]) => ReturnType<typeof ownerLevel>,
    ) => {
      const permissions = permissionMap(level);
      return {
        permissions,
        canWrite: FEATURE_IDS.some((f) => atLeast(permissions[f], 'write')),
      };
    };
    return {
      beneficiaries: [
        ...owned.map((p) => {
          const kind = fromDb<BeneficiaryKind>(p.kind);
          return {
            id: p.id,
            firstName: p.firstName,
            lastName: p.lastName,
            birthDate: p.birthDate,
            kind,
            role: 'owner' as const,
            owner: null,
            expiresAt: null,
            suspended: false,
            ...summarize((f) => ownerLevel(plan, f, kind)),
          };
        }),
        ...shared.map((m) => {
          const active = sharingActive(m.profile.owner, now);
          const ownerPlan = planOf(m.profile.owner, now);
          const role = fromDb<CircleRole>(m.role);
          return {
            id: m.profile.id,
            firstName: m.profile.firstName,
            lastName: m.profile.lastName,
            birthDate: m.profile.birthDate,
            kind: fromDb<BeneficiaryKind>(m.profile.kind),
            role,
            owner: displayName(m.profile.owner),
            expiresAt: m.expiresAt,
            suspended: !active,
            ...summarize((f) => (active ? memberLevel(ownerPlan, f, { ...m, role }) : 'none')),
          };
        }),
      ],
    };
  }

  /** Droits effectifs de l'utilisateur sur un bénéficiaire, fonctionnalité par fonctionnalité. */
  async permissions(userId: string, profileId: string) {
    const scope = await this.access.scope(userId, profileId);
    return {
      profileId,
      kind: scope.kind,
      role: scope.role,
      isOwner: scope.isOwner,
      plan: scope.plan,
      expiresAt: scope.expiresAt,
      permissions: scope.permissions,
      readable: scope.readable,
      writable: scope.writable,
    };
  }

  // --- Transferts -----------------------------------------------------------------------

  async requestTransfer(userId: string, profileId: string, input: ProfileTransferInput) {
    await this.access.profile(userId, profileId, 'my-brain', 'owner');
    const from = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, firstName: true },
    });
    if (from.email === input.email) {
      throw badRequest('SELF_TRANSFER', 'Ce bénéficiaire est déjà sur votre compte.');
    }
    const now = new Date();
    // Une seule demande en cours par bénéficiaire : la nouvelle remplace l'ancienne.
    await this.db.profileTransfer.updateMany({
      where: { profileId, status: 'PENDING' },
      data: { status: 'CANCELED', respondedAt: now },
    });
    const transfer = await this.db.profileTransfer.create({
      data: {
        profileId,
        fromUserId: userId,
        toEmail: input.email,
        keepAccess: input.keepAccess,
        expiresAt: new Date(now.getTime() + TRANSFER_TTL_DAYS * DAY_MS),
      },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'ProfileTransfer',
      entityId: transfer.id,
    });
    await this.mailer.send({
      to: input.email,
      template: 'profile-transfer',
      subject: 'Un profil DiaBrain vous est confié',
      text:
        `${displayName(from)} souhaite vous confier la gestion d'un profil sur DiaBrain. ` +
        `Connectez-vous avec cette adresse pour répondre (avant ${TRANSFER_TTL_DAYS} jours) : ` +
        `${this.env.APP_URL}/beneficiaires`,
    });
    return this.presentTransfer(transfer.id, userId);
  }

  /** Transferts en attente : reçus (à accepter) et envoyés (à annuler). */
  async transfers(userId: string) {
    const { email } = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const rows = await this.db.profileTransfer.findMany({
      where: {
        status: 'PENDING',
        expiresAt: { gt: new Date() },
        OR: [{ fromUserId: userId }, { toEmail: email }],
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    return Promise.all(rows.map((r) => this.presentTransfer(r.id, userId)));
  }

  /**
   * Acceptation par le destinataire (adresse vérifiée). Le bénéficiaire change de titulaire,
   * avec toutes ses données ; l'ancien titulaire garde, s'il l'a choisi, un accès tuteur.
   * `kind` : ce que le bénéficiaire devient pour le nouveau compte (soi-même, enfant, proche).
   */
  async acceptTransfer(userId: string, id: string, kind?: BeneficiaryKind) {
    const user = await verifiedUser(this.db, userId);
    const now = new Date();
    const transfer = await this.db.profileTransfer.findFirst({
      where: { id, toEmail: user.email, status: 'PENDING', expiresAt: { gt: now } },
      include: {
        profile: { select: { kind: true, ownerId: true } },
        fromUser: { select: { email: true } },
      },
    });
    if (!transfer || transfer.profile.ownerId !== transfer.fromUserId) {
      throw notFound('Transfert introuvable.');
    }
    const current = fromDb<BeneficiaryKind>(transfer.profile.kind);
    const next: BeneficiaryKind = kind ?? (current === 'self' ? 'relative' : current);

    const recipient = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { plan: true, planExpiresAt: true },
    });
    const plan = planOf(recipient, now);
    if (next !== 'self' && !hasFeature(plan, 'parent-mode')) {
      throw planRequired(
        'Gérer un autre bénéficiaire que vous fait partie du Mode parent (DiaBrain+).',
      );
    }

    const profileId = transfer.profileId;
    const allFeatures = [...SHAREABLE_FEATURES];
    await this.db.$transaction(async (tx) => {
      await this.quotas.lock(tx, 'maxProfiles', { ownerId: userId });
      if (
        next === 'self' &&
        (await tx.profile.count({ where: { ownerId: userId, kind: 'SELF' } }))
      ) {
        throw conflict('SELF_EXISTS', 'Votre compte a déjà son propre profil.');
      }
      this.quotas.check(
        plan,
        'maxProfiles',
        await this.quotas.used('maxProfiles', { ownerId: userId }, tx),
      );
      // Acceptation conditionnelle : une seule acceptation, même en concurrence.
      const { count } = await tx.profileTransfer.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'ACCEPTED', toUserId: userId, respondedAt: now },
      });
      if (count === 0) throw notFound('Transfert introuvable.');
      await tx.profile.update({
        where: { id: profileId },
        data: { ownerId: userId, kind: toDb<DbKind>(next), isManagedChild: next === 'child' },
      });
      // Le nouveau titulaire n'a plus besoin de son éventuel partage sur ce profil.
      await tx.circleMember.updateMany({
        where: { profileId, OR: [{ userId }, { invitedEmail: user.email }], revokedAt: null },
        data: { revokedAt: now },
      });
      if (transfer.keepAccess) {
        const data = {
          userId: transfer.fromUserId,
          role: 'GUARDIAN' as const,
          sharedFeatures: allFeatures,
          writeFeatures: allFeatures,
          acceptedAt: now,
          revokedAt: null,
          expiresAt: null,
        };
        await tx.circleMember.upsert({
          where: { profileId_invitedEmail: { profileId, invitedEmail: transfer.fromUser.email } },
          create: { ...data, profileId, invitedEmail: transfer.fromUser.email },
          update: data,
        });
      }
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'transfer',
      entity: 'Profile',
      entityId: profileId,
    });
    await this.events.publish({
      type: 'profile.transferred',
      profileId,
      actorId: userId,
      fromUserId: transfer.fromUserId,
      toUserId: userId,
      keepAccess: transfer.keepAccess,
    });
    return this.db.profile
      .findUniqueOrThrow({ where: { id: profileId } })
      .then((p) => ({ ...p, kind: fromDb<BeneficiaryKind>(p.kind) }));
  }

  async declineTransfer(userId: string, id: string) {
    const { email } = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const { count } = await this.db.profileTransfer.updateMany({
      where: { id, toEmail: email, status: 'PENDING' },
      data: { status: 'DECLINED', respondedAt: new Date() },
    });
    if (count === 0) throw notFound('Transfert introuvable.');
  }

  async cancelTransfer(userId: string, id: string) {
    const { count } = await this.db.profileTransfer.updateMany({
      where: { id, fromUserId: userId, status: 'PENDING' },
      data: { status: 'CANCELED', respondedAt: new Date() },
    });
    if (count === 0) throw notFound('Transfert introuvable.');
  }

  private async presentTransfer(id: string, userId: string) {
    const t = await this.db.profileTransfer.findUniqueOrThrow({
      where: { id },
      include: {
        profile: { select: { firstName: true } },
        fromUser: { select: { email: true, firstName: true } },
      },
    });
    return {
      id: t.id,
      profileId: t.profileId,
      profileFirstName: t.profile.firstName,
      direction: t.fromUserId === userId ? ('sent' as const) : ('received' as const),
      from: displayName(t.fromUser),
      toEmail: t.toEmail,
      keepAccess: t.keepAccess,
      status: fromDb(t.status),
      expiresAt: t.expiresAt,
      createdAt: t.createdAt,
    };
  }
}
