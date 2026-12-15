import { featuresForPlan, hasFeature, type FeatureId, type Plan } from '@diabrain/core';
import type { CircleRole, PrismaClient } from '@prisma/client';
import { fromDb } from '../lib/enums.js';
import { forbidden, notFound, planRequired } from '../lib/errors.js';
import type { AuditService } from './audit.js';

/**
 * read  : consulter
 * write : créer / modifier / supprimer les données d'une fonctionnalité
 * owner : actions réservées au titulaire du compte (profil, partages, carte d'urgence…)
 */
export type AccessMode = 'read' | 'write' | 'owner';

export interface ProfileAccess {
  profileId: string;
  ownerId: string;
  /** Offre du titulaire : c'est elle qui ouvre les fonctionnalités du profil. */
  plan: Plan;
  isOwner: boolean;
  role: 'owner' | 'viewer' | 'helper' | 'guardian';
}

/** Vue d'ensemble des droits d'un utilisateur sur un profil (Mon Brain, Mode parent). */
export interface ProfileScope extends ProfileAccess {
  firstName: string;
  isManagedChild: boolean;
  /** Fonctionnalités consultables : toutes celles de l'offre pour le titulaire, le partage sinon. */
  readable: FeatureId[];
  canWrite: boolean;
}

const WRITE_ROLES: readonly CircleRole[] = ['HELPER', 'GUARDIAN'];

/**
 * Point de contrôle unique de l'accès aux données d'un profil.
 * Toute route qui touche un profil passe par `profile()` avant la moindre requête métier.
 */
export class AccessService {
  constructor(
    private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async profile(
    userId: string,
    profileId: string,
    feature: FeatureId,
    mode: AccessMode,
  ): Promise<ProfileAccess> {
    const profile = await this.db.profile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        ownerId: true,
        owner: { select: { plan: true } },
        circle: {
          where: { userId, acceptedAt: { not: null }, revokedAt: null },
          select: { role: true, sharedFeatures: true },
        },
      },
    });
    // 404 et non 403 : un tiers ne doit pas pouvoir deviner qu'un profil existe.
    if (!profile) throw notFound();
    const plan = fromDb<Plan>(profile.owner.plan);

    if (profile.ownerId === userId) {
      this.requirePlan(plan, feature);
      return { profileId, ownerId: profile.ownerId, plan, isOwner: true, role: 'owner' };
    }

    const member = profile.circle[0];
    if (!member || mode === 'owner' || !member.sharedFeatures.includes(feature)) throw notFound();
    // Le partage lui-même est une fonctionnalité DiaBrain+ du titulaire.
    if (!hasFeature(plan, 'dia-circle')) throw notFound();
    if (mode === 'write' && !WRITE_ROLES.includes(member.role)) {
      throw forbidden('READ_ONLY', 'Ce partage est en lecture seule.');
    }
    this.requirePlan(plan, feature);

    await this.audit.record({
      actorId: userId,
      profileId,
      action: mode === 'read' ? 'read-shared' : 'write-shared',
      entity: feature,
    });
    return {
      profileId,
      ownerId: profile.ownerId,
      plan,
      isOwner: false,
      role: fromDb<ProfileAccess['role']>(member.role),
    };
  }

  private requirePlan(plan: Plan, feature: FeatureId) {
    if (!hasFeature(plan, feature)) {
      throw planRequired('Cette fonctionnalité fait partie de DiaBrain+.');
    }
  }

  /**
   * Droits d'un utilisateur sur l'ensemble d'un profil, en une requête.
   * Sert aux vues transverses : chaque section n'est remplie que si elle est lisible.
   */
  async scope(userId: string, profileId: string): Promise<ProfileScope> {
    const profile = await this.db.profile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        ownerId: true,
        firstName: true,
        isManagedChild: true,
        owner: { select: { plan: true } },
        circle: {
          where: { userId, acceptedAt: { not: null }, revokedAt: null },
          select: { role: true, sharedFeatures: true },
        },
      },
    });
    if (!profile) throw notFound();
    const plan = fromDb<Plan>(profile.owner.plan);
    const base = {
      profileId,
      ownerId: profile.ownerId,
      plan,
      firstName: profile.firstName,
      isManagedChild: profile.isManagedChild,
    };
    if (profile.ownerId === userId) {
      return {
        ...base,
        isOwner: true,
        role: 'owner',
        readable: featuresForPlan(plan),
        canWrite: true,
      };
    }
    const member = profile.circle[0];
    if (!member || !hasFeature(plan, 'dia-circle')) throw notFound();
    const readable = member.sharedFeatures.filter((f): f is FeatureId =>
      (featuresForPlan(plan) as string[]).includes(f),
    );
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'read-shared',
      entity: 'my-brain',
    });
    return {
      ...base,
      isOwner: false,
      role: fromDb<ProfileAccess['role']>(member.role),
      readable,
      canWrite: WRITE_ROLES.includes(member.role),
    };
  }
}
