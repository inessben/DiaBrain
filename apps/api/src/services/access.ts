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
import type { Plan as DbPlan, Prisma, PrismaClient } from '@prisma/client';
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
  /** Fuseau du titulaire : celui des rappels du profil, pour tous ceux qui les voient. */
  timeZone: string;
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

/** Ce qu'il faut savoir du titulaire pour dire si ses partages sont actifs. */
export const SHARING_OWNER = {
  email: true,
  firstName: true,
  plan: true,
  planExpiresAt: true,
  termsAcceptedAt: true,
  termsVersion: true,
} satisfies Prisma.UserSelect;

/**
 * Partages suspendus (conservés, sans effet) tant que le titulaire n'a pas DiaBrain+ ou n'a
 * pas de consentement en vigueur : même règle que `AccessService`, pour l'affichage.
 */
export function sharingActive(
  owner: {
    plan: DbPlan;
    planExpiresAt: Date | null;
    termsAcceptedAt: Date | null;
    termsVersion: string | null;
  },
  now = new Date(),
): boolean {
  return hasFeature(planOf(owner, now), 'dia-circle') && hasHealthConsent(owner);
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
    return this.db.profile.findUnique({
      where: { id: profileId },
      select: accessSelect(userId, new Date()),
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
    const timeZone = profile.owner.timezone;
    const base = { profileId, ownerId: profile.ownerId, plan, kind, timeZone };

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
    const scope = toScope(userId, profile);
    if (!scope) throw notFound();
    if (!scope.isOwner) await this.recordRead(userId, [profileId]);
    return scope;
  }

  /**
   * Droits sur tous les profils lisibles, en une requête : les siens d'abord, puis ceux
   * partagés avec lui. Une erreur de base remonte : un profil ne manque ici que si
   * l'utilisateur n'y a réellement plus accès (les appareils effacent alors leur copie).
   */
  async scopes(userId: string, now = new Date()): Promise<ProfileScope[]> {
    const profiles = await this.db.profile.findMany({
      where: {
        OR: [{ ownerId: userId }, { circle: { some: { userId, ...activeShare(now) } } }],
      },
      select: accessSelect(userId, now),
      orderBy: { createdAt: 'asc' },
    });
    const scopes = profiles.flatMap((p) => toScope(userId, p, now) ?? []);
    return [...scopes.filter((s) => s.isOwner), ...scopes.filter((s) => !s.isOwner)];
  }

  /** Trace la consultation de profils partagés (vues transverses, synchronisation). */
  async recordRead(userId: string, profileIds: readonly string[]): Promise<void> {
    await Promise.all(
      profileIds.map((profileId) =>
        this.audit.record({
          actorId: userId,
          profileId,
          action: 'read-shared',
          entity: 'my-brain',
        }),
      ),
    );
  }
}

/** Partage accepté, non révoqué, non échu. */
export const activeShare = (now: Date) => ({
  acceptedAt: { not: null },
  revokedAt: null,
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

const accessSelect = (userId: string, now: Date) =>
  ({
    id: true,
    ownerId: true,
    kind: true,
    firstName: true,
    isManagedChild: true,
    owner: {
      select: {
        plan: true,
        planExpiresAt: true,
        termsAcceptedAt: true,
        termsVersion: true,
        timezone: true,
      },
    },
    circle: {
      where: { userId, ...activeShare(now) },
      select: { role: true, sharedFeatures: true, writeFeatures: true, expiresAt: true },
    },
  }) satisfies Prisma.ProfileSelect;

type AccessRow = Prisma.ProfileGetPayload<{ select: ReturnType<typeof accessSelect> }>;

/** Droits d'un utilisateur sur un profil ; null s'il n'en a aucun. */
function toScope(userId: string, profile: AccessRow, now = new Date()): ProfileScope | null {
  const plan = planOf(profile.owner, now);
  const kind = fromDb<BeneficiaryKind>(profile.kind);
  const isOwner = profile.ownerId === userId;
  const member = profile.circle[0];
  if (!isOwner && (!member || !hasHealthConsent(profile.owner))) return null;
  const role = isOwner ? 'owner' : fromDb<CircleRole>(member!.role);
  const permissions = permissionMap((f) =>
    role === 'owner' ? ownerLevel(plan, f, kind) : memberLevel(plan, f, { ...member!, role }),
  );
  const readable = FEATURE_IDS.filter((f) => atLeast(permissions[f], 'read'));
  const writable = FEATURE_IDS.filter((f) => atLeast(permissions[f], 'write'));
  if (readable.length === 0) return null;
  return {
    profileId: profile.id,
    ownerId: profile.ownerId,
    plan,
    kind,
    timeZone: profile.owner.timezone,
    firstName: profile.firstName,
    isManagedChild: profile.isManagedChild,
    isOwner,
    role,
    expiresAt: isOwner ? null : member!.expiresAt,
    permissions,
    readable,
    writable,
    canWrite: writable.length > 0,
  };
}
