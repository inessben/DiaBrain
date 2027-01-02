import { hasHealthConsent, memberLevel, type CircleRole, type FeatureId } from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { fromDb } from '../lib/enums.js';
import type { NotificationService } from '../modules/notifications/service.js';
import { planOf } from './access.js';
import type { DomainEvent } from './events.js';

/**
 * Comptes à prévenir pour un profil : le titulaire, et les proches DiaCircle qui peuvent
 * lire la fonctionnalité concernée (partage accepté, non révoqué, non échu, titulaire en
 * DiaBrain+). Mêmes règles que `AccessService` : on ne notifie que ce qu'on peut lire.
 */
export async function profileRecipients(
  db: PrismaClient,
  profileId: string,
  feature: FeatureId,
  now = new Date(),
): Promise<string[]> {
  const profile = await db.profile.findUnique({
    where: { id: profileId },
    select: {
      ownerId: true,
      owner: {
        select: { plan: true, planExpiresAt: true, termsAcceptedAt: true, termsVersion: true },
      },
      circle: {
        where: {
          userId: { not: null },
          acceptedAt: { not: null },
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        select: { userId: true, role: true, sharedFeatures: true, writeFeatures: true },
      },
    },
  });
  // Consentement du titulaire retiré ou à renouveler : aucun traitement, aucune notification.
  if (!profile || !hasHealthConsent(profile.owner)) return [];
  const plan = planOf(profile.owner, now);
  const members = profile.circle
    .filter(
      (m) => memberLevel(plan, feature, { ...m, role: fromDb<CircleRole>(m.role) }) !== 'none',
    )
    .map((m) => m.userId!);
  return [...new Set([profile.ownerId, ...members])];
}

/**
 * Abonné aux événements métier : ce qui mérite d'être signalé à un compte qui n'a pas fait
 * l'action lui-même. Idempotent (clé de déduplication par événement et destinataire).
 */
export class NotificationPolicy {
  constructor(
    private readonly db: PrismaClient,
    private readonly notifications: NotificationService,
  ) {}

  readonly handle = async (e: DomainEvent) => {
    switch (e.type) {
      case 'document.rejected': {
        for (const userId of await profileRecipients(this.db, e.profileId, 'dia-vault')) {
          await this.notifications.notify({
            userId,
            profileId: e.profileId,
            category: 'documents',
            kind: 'document-rejected',
            title: `Document refusé : ${e.title}`,
            body: REJECTION_TEXT[e.reason] ?? 'Le fichier a été refusé.',
            data: { documentId: e.documentId, reason: e.reason },
            dedupeKey: `document-rejected:${e.documentId}:${userId}`,
          });
        }
        return;
      }
      case 'circle.invited': {
        // L'invité est prévenu dans l'application s'il a déjà un compte (sinon : e-mail).
        const member = await this.member(e.memberId);
        if (!member) return;
        const invitee = await this.db.user.findUnique({
          where: { email: member.invitedEmail },
          select: { id: true, emailVerifiedAt: true },
        });
        if (!invitee?.emailVerifiedAt) return;
        await this.notifications.notify({
          userId: invitee.id,
          category: 'sharing',
          kind: 'circle-invitation',
          title: "Nouvelle invitation d'un proche",
          data: { memberId: e.memberId },
          dedupeKey: `circle-invited:${e.memberId}:${invitee.id}`,
        });
        return;
      }
      case 'circle.accepted':
      case 'circle.left': {
        const member = await this.member(e.memberId);
        if (!member || member.profile.ownerId === e.actorId) return;
        await this.notifications.notify({
          userId: member.profile.ownerId,
          profileId: e.profileId,
          category: 'sharing',
          kind: e.type === 'circle.accepted' ? 'circle-accepted' : 'circle-left',
          title:
            e.type === 'circle.accepted'
              ? `Partage accepté pour ${member.profile.firstName}`
              : `Un proche a quitté le partage de ${member.profile.firstName}`,
          data: { memberId: e.memberId },
          dedupeKey: `${e.type}:${e.memberId}:${member.acceptedAt?.toISOString() ?? ''}`,
        });
        return;
      }
      default:
        return;
    }
  };

  private member(id: string) {
    return this.db.circleMember.findUnique({
      where: { id },
      select: {
        invitedEmail: true,
        acceptedAt: true,
        profile: { select: { ownerId: true, firstName: true } },
      },
    });
  }
}

const REJECTION_TEXT: Record<string, string> = {
  'unknown-type': "Le format du fichier n'est pas reconnu (PDF, JPEG, PNG, HEIC ou WebP).",
  'type-mismatch': 'Le contenu du fichier ne correspond pas à son type.',
  'active-content': 'Le PDF contient des éléments actifs (scripts, pièces jointes).',
  malware: "L'antivirus a détecté une menace : le fichier a été supprimé.",
  'size-mismatch': "Le fichier reçu n'est pas complet.",
  missing: "Le fichier n'a pas été reçu.",
};
