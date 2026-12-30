import {
  PLAN_LABELS,
  countryName,
  MEDICAL_DISCLAIMER,
  featuresForPlan,
  hasHealthConsent,
  jsonLimits,
  regionOf,
  type AccountProfileInput,
  type BeneficiaryKind,
} from '@diabrain/core';
import type { Prisma, PrismaClient } from '@prisma/client';
import { verifyPassword } from '../../lib/crypto.js';
import { fromDb } from '../../lib/enums.js';
import { notFound, unauthorized } from '../../lib/errors.js';
import type { ObjectStorage } from '../../lib/storage/types.js';
import { planOf } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import { PrivacyService } from '../privacy/service.js';

/** Format de l'export : à incrémenter à tout changement incompatible de sa structure. */
const EXPORT_FORMAT_VERSION = 2;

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
    private readonly privacy: PrivacyService,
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
      /** Faux : consentement aux données de santé retiré ou à renouveler (CONSENT_REQUIRED). */
      healthConsent: hasHealthConsent(user),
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

  /**
   * RGPD — droits d'accès et à la portabilité : toutes les données du compte et de ses
   * bénéficiaires, en JSON lisible par une machine. Exclus : secrets (empreintes de mot de
   * passe et de jetons, jetons push chiffrés, clés de stockage). Les fichiers DiaVault se
   * téléchargent un à un (`download` de chaque document). Chaque export est audité.
   */
  async export(userId: string) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: {
        ...ACCOUNT_SELECT,
        trialUsedAt: true,
        notificationMuted: true,
        subscriptions: true,
        usage: true,
        relationsSent: true,
        relationsReceived: true,
        circleShares: true,
        consents: { orderBy: { createdAt: 'asc' } },
        sessions: {
          where: { revokedAt: null },
          select: { deviceName: true, userAgent: true, createdAt: true, expiresAt: true },
        },
        pushDevices: {
          select: {
            platform: true,
            label: true,
            createdAt: true,
            lastSeenAt: true,
            disabledAt: true,
          },
        },
        notifications: { omit: { userId: true }, orderBy: { createdAt: 'asc' } },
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
    const { entries: accessLog } = await this.privacy.accessLog(userId, { limit: 100_000 });
    await this.audit.record({
      actorId: userId,
      action: 'export',
      entity: 'User',
      entityId: userId,
    });
    return {
      format: { name: 'diabrain-export', version: EXPORT_FORMAT_VERSION },
      exportedAt: new Date(),
      disclaimer: MEDICAL_DISCLAIMER,
      user: {
        ...user,
        profiles: user.profiles.map((p) => ({
          ...p,
          documents: p.documents.map((d) => ({
            ...d,
            download: `/v1/profiles/${p.id}/vault/documents/${d.id}/download`,
          })),
        })),
      },
      accessLog,
    };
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
    await this.erase(userId, user.email);
  }

  /**
   * Effacement, sans contrôle d'identité : à l'appelant de l'avoir fait. `only` : condition
   * vérifiée une dernière fois à la suppression, qui échoue si le compte n'y répond plus.
   */
  async erase(userId: string, email: string, only: Prisma.UserWhereInput = {}): Promise<void> {
    const profiles = await this.db.profile.findMany({
      where: { ownerId: userId },
      select: { id: true, documents: { select: { storageKey: true } } },
    });
    // Fichiers d'abord : en cas d'échec, rien n'est supprimé et l'utilisateur peut réessayer,
    // plutôt qu'un compte effacé laissant des fichiers que plus rien ne référence.
    await this.storage.delete(profiles.flatMap((p) => p.documents.map((d) => d.storageKey)));
    await this.db.$transaction(async (tx) => {
      // Partages et invitations adressés à cet e-mail : sans objet une fois le compte supprimé.
      await tx.circleMember.updateMany({
        where: { invitedEmail: email, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await PrivacyService.purgeProfiles(
        tx,
        profiles.map((p) => p.id),
      );
      // Réponses mémorisées des requêtes rejouables : elles peuvent contenir des données.
      await tx.idempotencyRecord.deleteMany({ where: { userId } });
      // Cascade : bénéficiaires et leurs données, sessions, consentements, notifications…
      await tx.user.delete({ where: { AND: only, id: userId } });
    });
    await this.audit.record({ actorId: null, action: 'delete', entity: 'User', entityId: userId });
  }
}
