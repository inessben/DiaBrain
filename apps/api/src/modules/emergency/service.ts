import { MEDICAL_DISCLAIMER, hasHealthConsent, type EmergencyShareInput } from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { notFound } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';

/** Nombre maximal de liens actifs par profil (téléphone, école, club, grands-parents…). */
export const MAX_EMERGENCY_SHARES = 10;

/**
 * Carte d'urgence accessible sans compte, par un lien secret (QR code).
 *
 * - le jeton (256 bits) n'est affiché qu'à la création ; seule son empreinte est stockée ;
 * - le lien est révocable, chaque consultation est auditée et datée ;
 * - la réponse ne contient que ce que l'utilisateur a choisi d'inscrire sur sa carte.
 */
export class EmergencyService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
  ) {}

  async listShares(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'emergency-card', 'manage');
    return this.db.emergencyShare.findMany({
      where: { profileId, revokedAt: null },
      select: { id: true, label: true, createdAt: true, lastAccessAt: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async createShare(userId: string, profileId: string, input: EmergencyShareInput) {
    await this.access.profile(userId, profileId, 'emergency-card', 'manage');
    if (!(await this.db.emergencyCard.count({ where: { profileId } }))) {
      throw notFound("Créez d'abord la carte d'urgence.");
    }
    const active = await this.db.emergencyShare.count({ where: { profileId, revokedAt: null } });
    if (active >= MAX_EMERGENCY_SHARES) {
      const oldest = await this.db.emergencyShare.findFirst({
        where: { profileId, revokedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      // Au-delà de la limite, le plus ancien lien est révoqué plutôt que de bloquer l'urgence.
      if (oldest) await this.revokeShare(userId, profileId, oldest.id);
    }
    const token = randomToken(32);
    const share = await this.db.emergencyShare.create({
      data: { profileId, label: input.label, tokenHash: sha256(token) },
      select: { id: true, label: true, createdAt: true },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'EmergencyShare',
      entityId: share.id,
    });
    await this.events.publish({
      type: 'emergency-share.created',
      profileId,
      actorId: userId,
      label: share.label,
    });
    return { ...share, token, path: `/v1/emergency/${token}` };
  }

  async revokeShare(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'emergency-card', 'manage');
    const share = await this.db.emergencyShare.findFirst({
      where: { id, profileId, revokedAt: null },
    });
    if (!share) throw notFound();
    await this.db.emergencyShare.update({ where: { id }, data: { revokedAt: new Date() } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'EmergencyShare',
      entityId: id,
    });
    await this.events.publish({
      type: 'emergency-share.revoked',
      profileId,
      actorId: userId,
      label: share.label,
    });
  }

  /** Consultation publique : réponse identique (404) pour un jeton inconnu ou révoqué. */
  async publicCard(token: string) {
    const share = await this.db.emergencyShare.findUnique({
      where: { tokenHash: sha256(token) },
      select: {
        id: true,
        profileId: true,
        revokedAt: true,
        profile: {
          select: {
            emergencyCard: { include: { contacts: true } },
            owner: { select: { termsAcceptedAt: true, termsVersion: true } },
          },
        },
      },
    });
    const card = share?.profile.emergencyCard;
    // Consentement du titulaire retiré : le lien est suspendu (la copie hors ligne demeure).
    if (!share || share.revokedAt || !card || !hasHealthConsent(share.profile.owner)) {
      throw notFound();
    }
    await this.db.emergencyShare.update({
      where: { id: share.id },
      data: { lastAccessAt: new Date() },
    });
    await this.audit.record({
      actorId: null,
      profileId: share.profileId,
      action: 'read-public',
      entity: 'EmergencyShare',
      entityId: share.id,
    });
    return {
      displayName: card.displayName,
      condition: card.condition,
      allergies: card.allergies,
      equipment: card.equipment,
      instructions: card.instructions,
      contacts: card.contacts.map(({ name, relationship, phone }) => ({
        name,
        relationship,
        phone,
      })),
      updatedAt: card.updatedAt,
      disclaimer: MEDICAL_DISCLAIMER,
    };
  }
}
