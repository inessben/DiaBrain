import {
  PLAN_LIMITS,
  QUOTA_LABELS,
  QUOTA_SCOPE,
  jsonLimit,
  quotaStatus,
  withinQuota,
  type Plan,
  type QuotaKey,
} from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { lockKey, type Db, type Tx } from '../lib/db.js';
import { quotaExceeded } from '../lib/errors.js';

const MB = 1024 * 1024;

/** Mois UTC courant (« 2026-12 ») : période des compteurs mensuels. */
export const monthOf = (d = new Date()) => d.toISOString().slice(0, 7);

export interface QuotaContext {
  /** Compte titulaire (quotas de compte). */
  ownerId: string;
  /** Bénéficiaire (quotas par bénéficiaire). */
  profileId?: string;
}

const MESSAGES: Record<QuotaKey, (limit: number) => string> = {
  maxProfiles: (n) => `Votre offre permet ${n} bénéficiaire${n > 1 ? 's' : ''}.`,
  maxBags: (n) => `Votre offre permet ${n} sacs par bénéficiaire.`,
  vaultStorageMb: () => 'Espace du coffre-fort insuffisant pour votre offre.',
  maxActiveReminders: (n) => `Votre offre permet ${n} rappels actifs par bénéficiaire.`,
  maxCircleMembers: (n) =>
    n === 0
      ? 'Le partage avec des proches fait partie de DiaBrain+.'
      : `Votre offre permet ${n} proches par bénéficiaire.`,
  maxScansPerMonth: (n) =>
    n === 0
      ? "L'analyse de documents fait partie de DiaBrain+."
      : `Votre offre permet ${n} analyses de documents par mois.`,
};

/**
 * Quotas de l'offre, en un seul endroit : mesure de l'usage, contrôle avant création,
 * et vue d'ensemble pour le compte (`GET /v1/me/usage`).
 *
 * Après un passage à l'offre gratuite, rien n'est supprimé : l'usage peut dépasser la
 * limite (`exceeded`), seules les nouvelles créations sont refusées.
 */
export class QuotaService {
  constructor(private readonly db: PrismaClient) {}

  /** Usage actuel. Espace DiaVault : en octets. */
  async used(key: QuotaKey, ctx: QuotaContext, db: Db = this.db): Promise<number> {
    const profileId = this.requireProfile(key, ctx);
    switch (key) {
      case 'maxProfiles':
        return db.profile.count({ where: { ownerId: ctx.ownerId } });
      case 'vaultStorageMb': {
        // Envois en attente inclus : un envoi non finalisé réserve sa place.
        const sum = await db.vaultDocument.aggregate({
          // Un fichier refusé est supprimé du stockage : il ne compte plus.
          where: { profile: { ownerId: ctx.ownerId }, processingStatus: { not: 'REJECTED' } },
          _sum: { sizeBytes: true },
        });
        return sum._sum.sizeBytes ?? 0;
      }
      case 'maxScansPerMonth': {
        const counter = await db.usageCounter.findUnique({
          where: {
            userId_metric_period: { userId: ctx.ownerId, metric: 'scans', period: monthOf() },
          },
        });
        return counter?.count ?? 0;
      }
      case 'maxBags':
        return db.bag.count({ where: { profileId } });
      case 'maxActiveReminders':
        // Seuls les rappels manuels comptent : les rappels automatiques ne coûtent rien.
        return db.reminder.count({ where: { profileId, active: true, sourceType: null } });
      case 'maxCircleMembers':
        return db.circleMember.count({
          where: {
            profileId,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
        });
    }
  }

  /** Refuse (402 QUOTA_EXCEEDED) si ajouter `amount` dépasse la limite. */
  check(plan: Plan, key: QuotaKey, used: number, amount = 1): void {
    const limit = this.limit(plan, key);
    if (withinQuota(limit, used, amount)) return;
    const n = PLAN_LIMITS[plan][key];
    throw quotaExceeded(MESSAGES[key](n), {
      quota: key,
      plan,
      limit: jsonLimit(n),
      used: key === 'vaultStorageMb' ? Math.ceil(used / MB) : used,
      upgradeAvailable: Number(PLAN_LIMITS.plus[key]) > Number(PLAN_LIMITS[plan][key]),
    });
  }

  /**
   * Contrôle puis création dans une même transaction, une demande à la fois par compte ou par
   * bénéficiaire : plusieurs créations simultanées ne dépassent pas la limite.
   */
  async reserve<T>(
    plan: Plan,
    key: QuotaKey,
    ctx: QuotaContext,
    create: (tx: Tx) => Promise<T>,
    amount = 1,
  ): Promise<T> {
    return this.db.$transaction(async (tx) => {
      // Sans limite, rien à protéger : ni attente ni comptage.
      if (Number.isFinite(PLAN_LIMITS[plan][key])) {
        await this.lock(tx, key, ctx);
        this.check(plan, key, await this.used(key, ctx, tx), amount);
      }
      return create(tx);
    });
  }

  /** Une seule demande à la fois sur ce quota, jusqu'à la fin de la transaction. */
  async lock(tx: Tx, key: QuotaKey, ctx: QuotaContext): Promise<void> {
    const scope = QUOTA_SCOPE[key] === 'account' ? ctx.ownerId : this.requireProfile(key, ctx);
    await lockKey(tx, `${key}:${scope}`);
  }

  /** Compteur mensuel : contrôle et consommation en une seule écriture conditionnelle. */
  async consume(plan: Plan, ownerId: string, key: 'maxScansPerMonth'): Promise<void> {
    const limit = PLAN_LIMITS[plan][key];
    const where = { userId: ownerId, metric: 'scans', period: monthOf() };
    if (!Number.isFinite(limit)) {
      await this.db.usageCounter.upsert({
        where: { userId_metric_period: where },
        create: { ...where, count: 1 },
        update: { count: { increment: 1 } },
      });
      return;
    }
    await this.db.usageCounter.upsert({
      where: { userId_metric_period: where },
      create: { ...where, count: 0 },
      update: {},
    });
    // Incrément conditionnel : deux analyses simultanées ne dépassent pas la limite.
    const { count } = await this.db.usageCounter.updateMany({
      where: { ...where, count: { lt: limit } },
      data: { count: { increment: 1 } },
    });
    if (count === 0) this.check(plan, key, limit);
  }

  /** Vue d'ensemble des quotas du compte, par bénéficiaire quand le quota l'est. */
  async overview(plan: Plan, ownerId: string) {
    const profiles = await this.db.profile.findMany({
      where: { ownerId },
      select: { id: true, firstName: true },
      orderBy: { createdAt: 'asc' },
    });
    const keys = Object.keys(QUOTA_LABELS) as QuotaKey[];
    return Promise.all(
      keys.map(async (key) => {
        const limit = PLAN_LIMITS[plan][key];
        const head = { key, label: QUOTA_LABELS[key], scope: QUOTA_SCOPE[key] };
        if (QUOTA_SCOPE[key] === 'account') {
          const raw = await this.used(key, { ownerId });
          const used = key === 'vaultStorageMb' ? Math.ceil(raw / MB) : raw;
          return { ...head, ...quotaStatus(limit, used) };
        }
        return {
          ...head,
          limit: jsonLimit(limit),
          profiles: await Promise.all(
            profiles.map(async (p) => ({
              profileId: p.id,
              firstName: p.firstName,
              ...quotaStatus(limit, await this.used(key, { ownerId, profileId: p.id })),
            })),
          ),
        };
      }),
    );
  }

  private limit(plan: Plan, key: QuotaKey) {
    const n = PLAN_LIMITS[plan][key];
    return key === 'vaultStorageMb' ? n * MB : n;
  }

  private requireProfile(key: QuotaKey, ctx: QuotaContext) {
    if (QUOTA_SCOPE[key] === 'profile' && !ctx.profileId) {
      throw new Error(`Quota ${key} : bénéficiaire requis.`);
    }
    return ctx.profileId;
  }
}
