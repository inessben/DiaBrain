import {
  emergencyCardSchema,
  hasFeature,
  type BeneficiaryKind,
  type EmergencyCardInput,
  type ProfileInput,
} from '@diabrain/core';
import type { BeneficiaryKind as DbKind, Prisma, PrismaClient, Profile } from '@prisma/client';
import type { Tx } from '../../lib/db.js';
import { fromDb, toDb } from '../../lib/enums.js';
import { conflict, notFound, planRequired } from '../../lib/errors.js';
import type { ObjectStorage } from '../../lib/storage/types.js';
import { planOf, type AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import { PrivacyService } from '../privacy/service.js';
import type { EventBus } from '../../services/events.js';
import type { QuotaService } from '../../services/quota.js';

export const presentProfile = (p: Profile) => ({ ...p, kind: fromDb<BeneficiaryKind>(p.kind) });

/** `kind` fait foi ; `isManagedChild` (ancien champ) en est déduit, ou le déduit s'il est seul. */
function resolveKind(input: Partial<ProfileInput>): BeneficiaryKind | undefined {
  if (input.kind) return input.kind;
  if (input.isManagedChild !== undefined) return input.isManagedChild ? 'child' : 'self';
  return undefined;
}

const PARENT_MODE_REQUIRED =
  'Gérer un autre bénéficiaire que vous fait partie du Mode parent (DiaBrain+).';

/** Bénéficiaires (Mon Brain, Mode parent) et Carte d'urgence. */
export class ProfileService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly storage: ObjectStorage,
    private readonly events: EventBus,
    private readonly quotas: QuotaService,
  ) {}

  async list(userId: string) {
    const profiles = await this.db.profile.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'asc' },
    });
    return profiles.map(presentProfile);
  }

  /**
   * Règles : un seul bénéficiaire « soi-même » par compte ; un enfant ou un proche aidé
   * relève du Mode parent (DiaBrain+) ; le nombre de bénéficiaires suit l'offre.
   */
  async create(userId: string, input: ProfileInput) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: { plan: true, planExpiresAt: true },
    });
    if (!user) throw notFound();
    const plan = planOf(user);
    const kind = resolveKind(input) ?? 'self';
    if (kind !== 'self' && !hasFeature(plan, 'parent-mode')) {
      throw planRequired(PARENT_MODE_REQUIRED);
    }
    const { kind: _kind, isManagedChild: _child, ...fields } = input;
    const profile = await this.db.$transaction(async (tx) => {
      await this.quotas.lock(tx, 'maxProfiles', { ownerId: userId });
      if (kind === 'self') await this.assertNoSelf(userId, tx);
      this.quotas.check(
        plan,
        'maxProfiles',
        await this.quotas.used('maxProfiles', { ownerId: userId }, tx),
      );
      return tx.profile.create({
        data: {
          ...fields,
          ownerId: userId,
          kind: toDb<DbKind>(kind),
          isManagedChild: kind === 'child',
        },
      });
    });
    await this.audit.record({
      actorId: userId,
      profileId: profile.id,
      action: 'create',
      entity: 'Profile',
      entityId: profile.id,
    });
    await this.events.publish({
      type: 'profile.created',
      profileId: profile.id,
      actorId: userId,
      firstName: profile.firstName,
      isManagedChild: profile.isManagedChild,
    });
    return presentProfile(profile);
  }

  async get(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'my-brain', 'read');
    return presentProfile(await this.db.profile.findUniqueOrThrow({ where: { id: profileId } }));
  }

  /** Titulaire, ou tuteur (guardian) à qui Mon Brain est partagé en écriture. */
  async update(userId: string, profileId: string, input: Partial<ProfileInput>) {
    const access = await this.access.profile(userId, profileId, 'my-brain', 'manage');
    const { kind: _kind, isManagedChild: _child, ...fields } = input;
    const data: Prisma.ProfileUpdateInput = { ...fields };
    const kind = resolveKind(input);
    if (kind && kind !== access.kind) {
      // Requalifier un bénéficiaire (soi-même, enfant, proche) reste l'affaire du titulaire.
      if (!access.isOwner) await this.access.profile(userId, profileId, 'my-brain', 'owner');
      if (kind !== 'self' && !hasFeature(access.plan, 'parent-mode')) {
        throw planRequired(PARENT_MODE_REQUIRED);
      }
      data.kind = toDb<DbKind>(kind);
      data.isManagedChild = kind === 'child';
    }
    const profile = await this.db.$transaction(async (tx) => {
      if (data.kind === 'SELF') {
        await this.quotas.lock(tx, 'maxProfiles', { ownerId: access.ownerId });
        await this.assertNoSelf(access.ownerId, tx);
      }
      return tx.profile.update({ where: { id: profileId }, data });
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'Profile',
      entityId: profileId,
    });
    return presentProfile(profile);
  }

  async delete(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'my-brain', 'owner');
    const docs = await this.db.vaultDocument.findMany({
      where: { profileId },
      select: { storageKey: true },
    });
    // Fichiers d'abord (voir AccountService.delete), puis le profil et ses traces dérivées.
    await this.storage.delete(docs.map((d) => d.storageKey));
    await this.db.$transaction(async (tx) => {
      await PrivacyService.purgeProfiles(tx, [profileId]);
      await tx.profile.delete({ where: { id: profileId } });
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'Profile',
      entityId: profileId,
    });
  }

  private async assertNoSelf(ownerId: string, tx: Tx) {
    if (await tx.profile.count({ where: { ownerId, kind: 'SELF' } })) {
      throw conflict('SELF_EXISTS', 'Votre compte a déjà son propre profil.');
    }
  }

  async getEmergencyCard(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'emergency-card', 'read');
    const card = await this.db.emergencyCard.findUnique({
      where: { profileId },
      include: { contacts: true },
    });
    if (!card) throw notFound("Aucune carte d'urgence pour ce profil.");
    return card;
  }

  /** Remplace entièrement la carte (et ses contacts) : document court, toujours édité d'un bloc. */
  async putEmergencyCard(userId: string, profileId: string, input: EmergencyCardInput) {
    await this.access.profile(userId, profileId, 'emergency-card', 'write');
    const { contacts, ...card } = emergencyCardSchema.parse(input);
    const saved = await this.db.$transaction(async (tx) => {
      const c = await tx.emergencyCard.upsert({
        where: { profileId },
        create: { ...card, profileId },
        update: card,
      });
      await tx.emergencyContact.deleteMany({ where: { cardId: c.id } });
      await tx.emergencyContact.createMany({
        data: contacts.map((ct) => ({ ...ct, cardId: c.id })),
      });
      return tx.emergencyCard.findUniqueOrThrow({
        where: { id: c.id },
        include: { contacts: true },
      });
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'EmergencyCard',
      entityId: saved.id,
    });
    await this.events.publish({ type: 'emergency-card.updated', profileId, actorId: userId });
    return saved;
  }
}
