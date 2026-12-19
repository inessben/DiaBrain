import {
  PLAN_LABELS,
  countryName,
  featuresForPlan,
  jsonLimits,
  regionOf,
  type AccountProfileInput,
  type BeneficiaryKind,
} from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { verifyPassword } from '../../lib/crypto.js';
import { fromDb } from '../../lib/enums.js';
import { notFound, unauthorized } from '../../lib/errors.js';
import type { ObjectStorage } from '../../lib/storage/types.js';
import { planOf } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';

const ACCOUNT_SELECT = {
  id: true,
  email: true,
  emailVerifiedAt: true,
  firstName: true,
  lastName: true,
  locale: true,
  timezone: true,
  plan: true,
  planExpiresAt: true,
  country: true,
  termsAcceptedAt: true,
  termsVersion: true,
  createdAt: true,
} as const;

export class AccountService {
  constructor(
    private readonly db: PrismaClient,
    private readonly storage: ObjectStorage,
    private readonly audit: AuditService,
  ) {}

  /** Compte connecté : profil personnel, offre, bénéficiaires et partages reçus. */
  async me(userId: string) {
    const now = new Date();
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: {
        ...ACCOUNT_SELECT,
        profiles: {
          select: { id: true, firstName: true, kind: true, isManagedChild: true },
          orderBy: { createdAt: 'asc' },
        },
        circleShares: {
          where: {
            acceptedAt: { not: null },
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          select: {
            role: true,
            sharedFeatures: true,
            writeFeatures: true,
            expiresAt: true,
            profile: { select: { id: true, firstName: true } },
          },
        },
      },
    });
    if (!user) throw notFound();
    const plan = planOf(user, now);
    return {
      id: user.id,
      email: user.email,
      emailVerified: Boolean(user.emailVerifiedAt),
      firstName: user.firstName,
      lastName: user.lastName,
      locale: user.locale,
      timezone: user.timezone,
      plan,
      planLabel: PLAN_LABELS[plan],
      plusUntil: plan === 'plus' ? user.planExpiresAt : null,
      region: this.presentRegion(user.country),
      createdAt: user.createdAt,
      features: featuresForPlan(plan),
      limits: jsonLimits(plan),
      profiles: user.profiles.map((p) => ({ ...p, kind: fromDb<BeneficiaryKind>(p.kind) })),
      sharedWithMe: user.circleShares.map((s) => ({
        ...s.profile,
        role: fromDb(s.role),
        sharedFeatures: s.sharedFeatures,
        writeFeatures: s.writeFeatures,
        expiresAt: s.expiresAt,
      })),
    };
  }

  /** Profil personnel du titulaire : nom, langue, fuseau horaire. */
  async updateProfile(userId: string, input: Partial<AccountProfileInput>) {
    await this.db.user.update({ where: { id: userId }, data: input });
    await this.audit.record({
      actorId: userId,
      action: 'update',
      entity: 'User',
      entityId: userId,
    });
    return this.me(userId);
  }

  /** RGPD — droit à la portabilité : toutes les données du compte, en JSON. */
  async export(userId: string) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: {
        ...ACCOUNT_SELECT,
        trialUsedAt: true,
        subscriptions: true,
        relationsSent: true,
        relationsReceived: true,
        circleShares: true,
        sessions: {
          where: { revokedAt: null },
          select: { deviceName: true, userAgent: true, createdAt: true, expiresAt: true },
        },
        profiles: {
          include: {
            emergencyCard: { include: { contacts: true } },
            supplies: true,
            bags: { include: { items: true } },
            reminders: true,
            trips: true,
            documents: { omit: { storageKey: true } },
            timeline: true,
            circle: true,
            stockMovements: true,
            emergencyShares: { omit: { tokenHash: true } },
            devices: true,
            transfers: true,
          },
        },
      },
    });
    if (!user) throw notFound();
    return { exportedAt: new Date(), user };
  }

  /** Choix de la région : le pays filtre le catalogue (disponibilités, compatibilités). */
  async setRegion(userId: string, country: string) {
    await this.db.user.update({ where: { id: userId }, data: { country } });
    await this.audit.record({
      actorId: userId,
      action: 'update',
      entity: 'User',
      entityId: userId,
    });
    return this.presentRegion(country);
  }

  private presentRegion(country: string | null) {
    return country
      ? { country, countryName: countryName(country), region: regionOf(country) }
      : null;
  }

  /**
   * RGPD — droit à l'effacement : compte, bénéficiaires, données et fichiers. Confirmation
   * par mot de passe. Les partages reçus disparaissent ; les bénéficiaires dont ce compte est
   * titulaire sont supprimés avec lui (à transférer avant, si un proche doit les reprendre).
   */
  async delete(userId: string, password: string): Promise<void> {
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw unauthorized('Mot de passe incorrect.');
    }
    const documents = await this.db.vaultDocument.findMany({
      where: { profile: { ownerId: userId } },
      select: { storageKey: true },
    });
    // Partages et invitations adressés à cet e-mail : sans objet une fois le compte supprimé.
    await this.db.circleMember.updateMany({
      where: { invitedEmail: user.email, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.db.user.delete({ where: { id: userId } });
    await this.storage.delete(documents.map((d) => d.storageKey));
    await this.audit.record({ actorId: null, action: 'delete', entity: 'User', entityId: userId });
  }
}
