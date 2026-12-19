import {
  FEATURE_IDS,
  atLeast,
  effectivePlan,
  hasHealthConsent,
  hasFeature,
  memberLevel,
  ownerLevel,
  permissionMap,
  type AccessLevel,
  type BeneficiaryKind,
  type CircleRole,
  type FeatureId,
  type PermissionMap,
  type Plan,
} from '@diabrain/core';
import type { Plan as DbPlan, PrismaClient } from '@prisma/client';
import { fromDb } from '../lib/enums.js';
import { forbidden, notFound, planRequired } from '../lib/errors.js';
import type { AuditService } from './audit.js';

/**
 * read   : consulter
 * write  : créer / modifier / supprimer les données d'une fonctionnalité
 * manage : gérer le bénéficiaire sur cette fonctionnalité (informations du profil, liens de
 *          la carte d'urgence) : titulaire, ou proche tuteur (guardian) en écriture
 * owner  : réservé au compte titulaire (supprimer, transférer, gérer les partages)
 */
export type AccessMode = 'read' | 'write' | 'manage' | 'owner';

export interface ProfileAccess {
  profileId: string;
  ownerId: string;
  /** Offre effective du titulaire : c'est elle qui ouvre les fonctionnalités du profil. */
  plan: Plan;
  kind: BeneficiaryKind;
  isOwner: boolean;
  role: 'owner' | CircleRole;
  /** Niveau obtenu sur la fonctionnalité demandée. */
  level: AccessLevel;
}

/** Vue d'ensemble des droits d'un utilisateur sur un profil (Mon Brain, Mode parent). */
export interface ProfileScope extends Omit<ProfileAccess, 'level'> {
  firstName: string;
  isManagedChild: boolean;
  permissions: PermissionMap;
  /** Fonctionnalités consultables. */
  readable: FeatureId[];
  /** Fonctionnalités modifiables. */
  writable: FeatureId[];
  canWrite: boolean;
  /** Fin d'un partage temporaire. */
  expiresAt: Date | null;
}

/** Offre effective d'un compte (`User.plan` borné par `planExpiresAt`). */
export function planOf(user: { plan: DbPlan; planExpiresAt: Date | null }, now = new Date()) {
  return effectivePlan({ plan: fromDb<Plan>(user.plan), planExpiresAt: user.planExpiresAt }, now);
}

const MODE_LEVEL: Record<Exclude<AccessMode, 'owner'>, AccessLevel> = {
  read: 'read',
  write: 'write',
  manage: 'manage',
};

/**
 * Point de contrôle unique de l'accès aux données d'un bénéficiaire.
 * Toute route qui touche un profil passe par `profile()` avant la moindre requête métier.
 *
 * Règles (détail dans `core/permissions.ts`) :
 * - le titulaire lit toujours tout ; il écrit selon son offre (une baisse d'offre ne cache
 *   aucune donnée, elle la met en lecture seule) ;
 * - un proche n'a accès qu'à un partage accepté, non révoqué, non échu, sur une fonctionnalité
 *   partagée, au niveau accordé, et tant que le titulaire a DiaBrain+ ;
 * - le partage est suspendu tant que le titulaire n'a pas de consentement en vigueur aux
 *   données de santé (le titulaire lui-même est arrêté avant, par `authenticate`) ;
 * - 404 plutôt que 403 quand l'utilisateur n'a aucun droit : on ne révèle pas qu'un profil existe.
 */
export class AccessService {
  constructor(
    private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  private load(userId: string, profileId: string) {
    const now = new Date();
    return this.db.profile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        ownerId: true,
        kind: true,
        firstName: true,
        isManagedChild: true,
        owner: {
          select: { plan: true, planExpiresAt: true, termsAcceptedAt: true, termsVersion: true },
        },
        circle: {
          where: {
            userId,
            acceptedAt: { not: null },
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          select: { role: true, sharedFeatures: true, writeFeatures: true, expiresAt: true },
        },
      },
    });
  }

  async profile(
    userId: string,
    profileId: string,
    feature: FeatureId,
    mode: AccessMode,
  ): Promise<ProfileAccess> {
    const profile = await this.load(userId, profileId);
    if (!profile) throw notFound();
    const plan = planOf(profile.owner);
    const kind = fromDb<BeneficiaryKind>(profile.kind);
    const base = { profileId, ownerId: profile.ownerId, plan, kind };

    if (profile.ownerId === userId) {
      if (mode === 'owner') return { ...base, isOwner: true, role: 'owner', level: 'manage' };
      const level = ownerLevel(plan, feature, kind);
      if (!atLeast(level, MODE_LEVEL[mode])) {
        throw planRequired(
          hasFeature(plan, feature)
            ? 'Gérer un autre bénéficiaire que vous fait partie du Mode parent (DiaBrain+). ' +
                'Ses données restent consultables.'
            : 'Cette fonctionnalité fait partie de DiaBrain+. Vos données restent consultables.',
        );
      }
      return { ...base, isOwner: true, role: 'owner', level };
    }

    const member = profile.circle[0];
    // Titulaire sans consentement en vigueur : ses partages sont suspendus.
    if (!member || mode === 'owner' || !hasHealthConsent(profile.owner)) throw notFound();
    const role = fromDb<CircleRole>(member.role);
    const level = memberLevel(plan, feature, { ...member, role });
    if (level === 'none') throw notFound();
    if (mode === 'write' && !atLeast(level, 'write')) {
      throw forbidden('READ_ONLY', 'Ce partage est en lecture seule.');
    }
    if (mode === 'manage' && level !== 'manage') {
      throw forbidden('GUARDIAN_REQUIRED', 'Réservé au titulaire ou à un tuteur.');
    }

    await this.audit.record({
      actorId: userId,
      profileId,
      action: mode === 'read' ? 'read-shared' : 'write-shared',
      entity: feature,
    });
    return { ...base, isOwner: false, role, level };
  }

  /**
   * Droits d'un utilisateur sur l'ensemble d'un profil, en une requête.
   * Sert aux vues transverses : chaque section n'est remplie que si elle est lisible.
   */
  async scope(userId: string, profileId: string): Promise<ProfileScope> {
    const profile = await this.load(userId, profileId);
    if (!profile) throw notFound();
    const plan = planOf(profile.owner);
    const kind = fromDb<BeneficiaryKind>(profile.kind);
    const base = {
      profileId,
      ownerId: profile.ownerId,
      plan,
      kind,
      firstName: profile.firstName,
      isManagedChild: profile.isManagedChild,
    };
    const summarize = (permissions: PermissionMap) => {
      const readable = FEATURE_IDS.filter((f) => atLeast(permissions[f], 'read'));
      const writable = FEATURE_IDS.filter((f) => atLeast(permissions[f], 'write'));
      return { permissions, readable, writable, canWrite: writable.length > 0 };
    };

    if (profile.ownerId === userId) {
      return {
        ...base,
        isOwner: true,
        role: 'owner',
        expiresAt: null,
        ...summarize(permissionMap((f) => ownerLevel(plan, f, kind))),
      };
    }
    const member = profile.circle[0];
    if (!member || !hasHealthConsent(profile.owner)) throw notFound();
    const role = fromDb<CircleRole>(member.role);
    const view = summarize(permissionMap((f) => memberLevel(plan, f, { ...member, role })));
    if (view.readable.length === 0) throw notFound();
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'read-shared',
      entity: 'my-brain',
    });
    return { ...base, isOwner: false, role, expiresAt: member.expiresAt, ...view };
  }
}
