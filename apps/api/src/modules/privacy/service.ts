import {
  CONSENTS,
  CONSENT_PURPOSES,
  CONSENT_VERSIONS,
  MEDICAL_DISCLAIMER,
  type ConsentPurpose,
  type ConsentUpdateInput,
} from '@diabrain/core';
import type { Prisma, PrismaClient } from '@prisma/client';
import { conflict } from '../../lib/errors.js';
import type { AuditService } from '../../services/audit.js';
import { displayName } from '../../services/identity.js';

type Tx = Prisma.TransactionClient;

/** Auteur d'une entrée du journal d'accès, tel que présenté au titulaire. */
export type AccessActor =
  | { type: 'self' }
  | { type: 'member'; id: string; name: string }
  | { type: 'emergency-link' }
  | { type: 'system' }
  | { type: 'deleted-account' };

/**
 * Protection des données : consentements (journal append-only, état courant, renouvellement
 * à chaque nouvelle version des conditions) et transparence sur les accès (journal d'audit
 * présenté au titulaire).
 */
export class PrivacyService {
  constructor(
    private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  /** Consentements initiaux, enregistrés dans la transaction d'inscription. */
  static async recordInitial(tx: Tx, userId: string, input: { productNews: boolean }) {
    await tx.consentRecord.createMany({
      data: [
        {
          userId,
          purpose: 'health-data',
          granted: true,
          version: CONSENT_VERSIONS['health-data'],
        },
        {
          userId,
          purpose: 'product-news',
          granted: input.productNews,
          version: CONSENT_VERSIONS['product-news'],
        },
      ],
    });
  }

  /**
   * Effacement : traces dérivées des bénéficiaires supprimés que la cascade de la base
   * n'atteint pas (pas de clé étrangère) et qui peuvent contenir des données : événements
   * métier en attente (contenu), notifications reçues par les proches (titre). Restent le
   * journal d'audit (traçabilité HDS, sans contenu) et le journal de synchronisation
   * (identifiants seuls, il signale la suppression aux appareils ; purgé par rétention).
   */
  static async purgeProfiles(tx: Tx, profileIds: string[]) {
    if (profileIds.length === 0) return;
    await tx.outboxEvent.deleteMany({ where: { profileId: { in: profileIds } } });
    await tx.notification.deleteMany({ where: { profileId: { in: profileIds } } });
  }

  /** État de chaque finalité et historique complet des accords et retraits. */
  async consents(userId: string) {
    const records = await this.db.consentRecord.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: { purpose: true, granted: true, version: true, createdAt: true },
    });
    return {
      disclaimer: MEDICAL_DISCLAIMER,
      consents: CONSENT_PURPOSES.map((purpose) => {
        const last = records.find((r) => r.purpose === purpose);
        const currentVersion = CONSENT_VERSIONS[purpose];
        const granted = last?.granted ?? false;
        return {
          purpose,
          ...CONSENTS[purpose],
          currentVersion,
          granted,
          version: last?.version ?? null,
          /** Faux si le consentement a été donné pour une version antérieure du texte. */
          upToDate: granted && last?.version === currentVersion,
          updatedAt: last?.createdAt ?? null,
        };
      }),
      history: records.map((r) => ({
        purpose: r.purpose,
        granted: r.granted,
        version: r.version,
        at: r.createdAt,
      })),
    };
  }

  /**
   * Accord ou retrait, aussi simple l'un que l'autre (RGPD, art. 7.3). Un accord porte sur la
   * version en vigueur du texte. Pour les données de santé, l'état est recopié sur le compte
   * (`termsAcceptedAt`), contrôlé à chaque requête : le retrait suspend immédiatement le
   * service, les partages et le lien d'urgence ; rien n'est effacé.
   */
  async update(userId: string, purpose: ConsentPurpose, input: ConsentUpdateInput) {
    const currentVersion = CONSENT_VERSIONS[purpose];
    if (input.granted && input.version !== currentVersion) {
      throw conflict(
        'CONSENT_VERSION_OUTDATED',
        'Le texte présenté n’est plus celui en vigueur : affichez la dernière version.',
      );
    }
    const last = await this.db.consentRecord.findFirst({
      where: { userId, purpose },
      orderBy: { createdAt: 'desc' },
    });
    const unchanged =
      last && last.granted === input.granted && (!input.granted || last.version === currentVersion);
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      // Journal : une entrée par changement réel (une demande répétée n'en ajoute pas).
      if (!unchanged) {
        await tx.consentRecord.create({
          data: { userId, purpose, granted: input.granted, version: currentVersion },
        });
      }
      // Copie contrôlée à chaque requête : toujours réalignée sur la demande.
      if (purpose === 'health-data') {
        await tx.user.updateMany({
          where: input.granted
            ? {
                id: userId,
                OR: [{ termsAcceptedAt: null }, { termsVersion: { not: currentVersion } }],
              }
            : { id: userId, termsAcceptedAt: { not: null } },
          data: input.granted
            ? { termsAcceptedAt: now, termsVersion: currentVersion }
            : { termsAcceptedAt: null },
        });
      }
    });
    if (!unchanged) {
      await this.audit.record({
        actorId: userId,
        action: input.granted ? 'consent-grant' : 'consent-withdraw',
        entity: 'Consent',
        entityId: purpose,
      });
    }
    return this.consents(userId);
  }

  /**
   * Journal d'accès (droit d'accès, transparence) : qui a consulté ou modifié les données des
   * bénéficiaires du compte (proches, lien d'urgence, traitements automatiques), et les
   * événements de sécurité du compte. Jamais de contenu, seulement qui, quoi, quand.
   */
  async accessLog(userId: string, opts: { before?: Date; limit: number }) {
    const profiles = await this.db.profile.findMany({
      where: { ownerId: userId },
      select: { id: true, firstName: true },
    });
    const logs = await this.db.auditLog.findMany({
      where: {
        ...(opts.before && { createdAt: { lt: opts.before } }),
        OR: [
          // Accès d'autrui aux bénéficiaires du compte (NOT ne retient pas les auteurs null).
          {
            profileId: { in: profiles.map((p) => p.id) },
            OR: [{ actorId: null }, { actorId: { not: userId } }],
          },
          // Événements du compte lui-même : connexions, mot de passe, consentements, export.
          { actorId: userId, profileId: null },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: opts.limit,
    });
    const entries = await this.present(userId, logs, profiles);
    return {
      entries,
      nextBefore: logs.length === opts.limit ? logs[logs.length - 1]!.createdAt : null,
    };
  }

  private async present(
    userId: string,
    logs: Array<{
      createdAt: Date;
      actorId: string | null;
      profileId: string | null;
      action: string;
      entity: string;
      entityId: string | null;
    }>,
    profiles: Array<{ id: string; firstName: string }>,
  ) {
    const otherIds = [
      ...new Set(logs.map((l) => l.actorId).filter((a): a is string => !!a && a !== userId)),
    ];
    const actors = await this.db.user.findMany({
      where: { id: { in: otherIds } },
      select: { id: true, email: true, firstName: true },
    });
    const actorsById = new Map(actors.map((a) => [a.id, a]));
    const profilesById = new Map(profiles.map((p) => [p.id, p]));

    const actorOf = (l: (typeof logs)[number]): AccessActor => {
      if (l.actorId === userId) return { type: 'self' };
      if (!l.actorId)
        return l.action === 'read-public' ? { type: 'emergency-link' } : { type: 'system' };
      const actor = actorsById.get(l.actorId);
      return actor
        ? { type: 'member', id: actor.id, name: displayName(actor) }
        : { type: 'deleted-account' };
    };

    return logs.map((l) => ({
      at: l.createdAt,
      action: l.action,
      entity: l.entity,
      entityId: l.entityId,
      profile: l.profileId ? (profilesById.get(l.profileId) ?? null) : null,
      actor: actorOf(l),
    }));
  }
}
