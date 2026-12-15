import {
  emergencyCardSchema,
  hasFeature,
  type EmergencyCardInput,
  type ProfileInput,
} from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import type { Plan } from '@diabrain/core';
import { fromDb } from '../../lib/enums.js';
import { notFound, planRequired } from '../../lib/errors.js';
import type { ObjectStorage } from '../../lib/storage/types.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';

/** Mon Brain, Mode parent et Carte d'urgence. */
export class ProfileService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly storage: ObjectStorage,
    private readonly events: EventBus,
  ) {}

  list(userId: string) {
    return this.db.profile.findMany({ where: { ownerId: userId }, orderBy: { createdAt: 'asc' } });
  }

  async create(userId: string, input: ProfileInput) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: { plan: true, _count: { select: { profiles: true } } },
    });
    if (!user) throw notFound();
    // Offre gratuite : un seul profil, le sien. Plusieurs profils = Mode parent (DiaBrain+).
    const needsParentMode = input.isManagedChild || user._count.profiles >= 1;
    if (needsParentMode && !hasFeature(fromDb<Plan>(user.plan), 'parent-mode')) {
      throw planRequired('Gérer plusieurs profils nécessite le Mode parent (DiaBrain+).');
    }
    const profile = await this.db.profile.create({ data: { ...input, ownerId: userId } });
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
    return profile;
  }

  async get(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'my-brain', 'read');
    return this.db.profile.findUniqueOrThrow({ where: { id: profileId } });
  }

  async update(userId: string, profileId: string, input: Partial<ProfileInput>) {
    await this.access.profile(userId, profileId, 'my-brain', 'owner');
    const profile = await this.db.profile.update({ where: { id: profileId }, data: input });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'Profile',
      entityId: profileId,
    });
    return profile;
  }

  async delete(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'my-brain', 'owner');
    const docs = await this.db.vaultDocument.findMany({
      where: { profileId },
      select: { storageKey: true },
    });
    await this.db.profile.delete({ where: { id: profileId } });
    await this.storage.delete(docs.map((d) => d.storageKey));
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'Profile',
      entityId: profileId,
    });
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
