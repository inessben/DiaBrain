import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  BILLING_PERIOD_LABELS,
  PLAN_LABELS,
  entitlementFrom,
  featuresForPlan,
  jsonLimits,
  type BillingEvent,
  type BillingPeriod,
  type SubscriptionProvider,
  type SubscriptionStatus,
} from '@diabrain/core';
import type {
  BillingPeriod as DbPeriod,
  Subscription,
  SubscriptionProvider as DbProvider,
  SubscriptionStatus as DbStatus,
  PrismaClient,
} from '@prisma/client';
import type { Env } from '../../config/env.js';
import { lockRow, type Tx } from '../../lib/db.js';
import { fromDb, toDb } from '../../lib/enums.js';
import { AppError, conflict, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import { planOf } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { QuotaService } from '../../services/quota.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Écart toléré entre l'horodatage signé d'une notification et l'heure du serveur. */
const SIGNATURE_TOLERANCE_S = 300;
const LIVE: DbStatus[] = ['TRIALING', 'ACTIVE', 'PAST_DUE'];

const present = (s: Subscription) => ({
  id: s.id,
  provider: fromDb<SubscriptionProvider>(s.provider),
  status: fromDb<SubscriptionStatus>(s.status),
  period: fromDb<BillingPeriod>(s.period),
  periodLabel: BILLING_PERIOD_LABELS[fromDb<BillingPeriod>(s.period)],
  startedAt: s.startedAt,
  currentPeriodEnd: s.currentPeriodEnd,
  cancelAtPeriodEnd: s.cancelAtPeriodEnd,
  canceledAt: s.canceledAt,
  /** Résiliation et changement de formule : dans l'application du fournisseur. */
  managedBy: s.provider === 'DIABRAIN' ? 'diabrain' : fromDb<SubscriptionProvider>(s.provider),
});

/**
 * Abonnement DiaBrain+ et offre du compte.
 *
 * `User.plan` / `User.planExpiresAt` sont un cache recalculé ici à chaque changement
 * d'abonnement (`entitlementFrom`). Les droits s'arrêtent d'eux-mêmes à `planExpiresAt`,
 * même si aucune notification n'arrive (fin d'essai, fournisseur injoignable).
 *
 * Passage à l'offre gratuite : aucune donnée n'est supprimée ni cachée. Les fonctionnalités
 * DiaBrain+ passent en lecture seule, les partages DiaCircle sont suspendus, les quotas
 * dépassés empêchent seulement de nouvelles créations. Tout reprend à la réactivation.
 */
export class SubscriptionService {
  constructor(
    private readonly db: PrismaClient,
    private readonly env: Env,
    private readonly audit: AuditService,
    private readonly quotas: QuotaService,
  ) {}

  /** Offre, abonnement en cours, essai, fonctionnalités et limites. */
  async summary(userId: string, now = new Date()) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: {
        plan: true,
        planExpiresAt: true,
        trialUsedAt: true,
        emailVerifiedAt: true,
        subscriptions: { orderBy: { currentPeriodEnd: 'desc' } },
      },
    });
    if (!user) throw notFound();
    const plan = planOf(user, now);
    const current =
      user.subscriptions.find((s) => LIVE.includes(s.status) || s.currentPeriodEnd > now) ??
      user.subscriptions[0];
    return {
      plan,
      planLabel: PLAN_LABELS[plan],
      plusUntil: plan === 'plus' ? user.planExpiresAt : null,
      subscription: current ? present(current) : null,
      trial: {
        days: this.env.PLUS_TRIAL_DAYS,
        usedAt: user.trialUsedAt,
        available: !user.trialUsedAt && plan === 'free' && this.env.PLUS_TRIAL_DAYS > 0,
        requiresVerifiedEmail: !user.emailVerifiedAt,
      },
      features: featuresForPlan(plan),
      limits: jsonLimits(plan),
    };
  }

  async usage(userId: string) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: { plan: true, planExpiresAt: true },
    });
    if (!user) throw notFound();
    const plan = planOf(user);
    return { plan, quotas: await this.quotas.overview(plan, userId) };
  }

  /** Essai gratuit de DiaBrain+ : une fois par compte, adresse e-mail vérifiée. */
  async startTrial(userId: string, now = new Date()) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.emailVerifiedAt) {
      throw forbidden('EMAIL_NOT_VERIFIED', "Confirmez d'abord votre adresse e-mail.");
    }
    if (planOf(user, now) === 'plus') throw conflict('ALREADY_PLUS', 'DiaBrain+ est déjà actif.');
    if (this.env.PLUS_TRIAL_DAYS === 0) throw notFound();
    await this.transaction(userId, async (tx) => {
      // Écriture conditionnelle : deux demandes simultanées n'ouvrent qu'un essai.
      const { count } = await tx.user.updateMany({
        where: { id: userId, trialUsedAt: null },
        data: { trialUsedAt: now },
      });
      if (count === 0) throw conflict('TRIAL_USED', "L'essai gratuit a déjà été utilisé.");
      await tx.subscription.create({
        data: {
          userId,
          provider: 'DIABRAIN',
          externalId: `trial-${userId}`,
          status: 'TRIALING',
          period: 'TRIAL',
          startedAt: now,
          currentPeriodEnd: new Date(now.getTime() + this.env.PLUS_TRIAL_DAYS * DAY_MS),
          lastEventAt: now,
        },
      });
      await this.refresh(tx, userId, now);
    });
    await this.record(userId, 'trial-started');
    return this.summary(userId, now);
  }

  /**
   * DiaBrain+ offert (partenariat, association de patients, geste commercial) jusqu'à une date.
   * Réservé aux outils internes (seed, administration) : aucune route publique.
   */
  async offer(userId: string, until: Date, reference: string) {
    await this.transaction(userId, async (tx) => {
      await tx.subscription.upsert({
        where: { provider_externalId: { provider: 'DIABRAIN', externalId: `offer-${reference}` } },
        create: {
          userId,
          provider: 'DIABRAIN',
          externalId: `offer-${reference}`,
          status: 'ACTIVE',
          period: 'OFFERED',
          currentPeriodEnd: until,
        },
        update: { status: 'ACTIVE', currentPeriodEnd: until, cancelAtPeriodEnd: false },
      });
      await this.refresh(tx, userId);
    });
  }

  /**
   * Résiliation à la fin de la période : DiaBrain+ reste actif jusque-là.
   * Un abonnement payé sur l'App Store, Google Play ou Stripe se résilie chez le fournisseur.
   */
  async cancel(userId: string, now = new Date()) {
    const live = await this.liveSubscriptions(userId, now);
    const external = live.find((s) => s.provider !== 'DIABRAIN');
    if (external) {
      throw new AppError(
        409,
        'MANAGED_BY_PROVIDER',
        'Cet abonnement se gère depuis la boutique où il a été souscrit.',
        { provider: fromDb(external.provider) },
      );
    }
    const own = live.filter((s) => !s.cancelAtPeriodEnd);
    if (own.length === 0) throw notFound('Aucun abonnement à résilier.');
    await this.transaction(userId, async (tx) => {
      await tx.subscription.updateMany({
        where: { id: { in: own.map((s) => s.id) } },
        data: { cancelAtPeriodEnd: true, canceledAt: now, status: 'CANCELED' },
      });
      await this.refresh(tx, userId, now);
    });
    await this.record(userId, 'canceled');
    return this.summary(userId, now);
  }

  /** Annule une résiliation tant que la période n'est pas terminée. */
  async resume(userId: string, now = new Date()) {
    const pending = await this.db.subscription.findMany({
      where: {
        userId,
        provider: 'DIABRAIN',
        cancelAtPeriodEnd: true,
        currentPeriodEnd: { gt: now },
      },
    });
    if (pending.length === 0) throw notFound('Aucune résiliation à annuler.');
    await this.transaction(userId, async (tx) => {
      for (const s of pending) {
        await tx.subscription.update({
          where: { id: s.id },
          data: {
            cancelAtPeriodEnd: false,
            canceledAt: null,
            status: s.period === 'TRIAL' ? 'TRIALING' : 'ACTIVE',
          },
        });
      }
      await this.refresh(tx, userId, now);
    });
    await this.record(userId, 'resumed');
    return this.summary(userId, now);
  }

  /** Vérifie la signature HMAC-SHA256 d'une notification (`t=<horodatage>,v1=<hex>`). */
  verifySignature(rawBody: string, header: string | undefined, now = Date.now()) {
    const secret = this.env.BILLING_WEBHOOK_SECRET;
    if (!secret) throw notFound();
    const parts = Object.fromEntries(
      (header ?? '').split(',').map((p) => p.trim().split('=') as [string, string]),
    );
    const t = Number(parts.t);
    if (!parts.v1 || !Number.isInteger(t) || Math.abs(now / 1000 - t) > SIGNATURE_TOLERANCE_S) {
      throw unauthorized('Signature invalide.');
    }
    const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
    const given = Buffer.from(parts.v1, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw unauthorized('Signature invalide.');
    }
  }

  /**
   * Applique une notification de fournisseur. Idempotent (identifiant d'événement) et
   * insensible à l'ordre d'arrivée (un état plus ancien que le dernier appliqué est ignoré).
   * L'événement n'est marqué reçu que si ses effets sont enregistrés : après une panne, le
   * renvoi par le fournisseur l'applique, au lieu d'être pris pour un doublon.
   */
  async applyEvent(event: BillingEvent) {
    const provider = toDb<DbProvider>(event.provider);
    const s = event.subscription;
    const result = await this.transaction(s.userId, async (tx) => {
      const { count } = await tx.billingEvent.createMany({
        data: { provider, eventId: event.id },
        skipDuplicates: true,
      });
      if (count === 0) return { applied: false, reason: 'duplicate' as const };
      const user = await tx.user.findUnique({ where: { id: s.userId }, select: { id: true } });
      if (!user) return { applied: false, reason: 'unknown-user' as const };

      const existing = await tx.subscription.findUnique({
        where: { provider_externalId: { provider, externalId: s.externalId } },
      });
      if (existing && existing.userId !== s.userId) {
        return { applied: false, reason: 'user-mismatch' as const };
      }
      if (existing && existing.lastEventAt > event.occurredAt) {
        return { applied: false, reason: 'stale' as const };
      }
      const data = {
        status: toDb<DbStatus>(s.status),
        period: toDb<DbPeriod>(s.period),
        currentPeriodEnd: s.currentPeriodEnd,
        cancelAtPeriodEnd: s.cancelAtPeriodEnd,
        canceledAt:
          s.status === 'canceled' || s.cancelAtPeriodEnd
            ? (existing?.canceledAt ?? event.occurredAt)
            : null,
        lastEventAt: event.occurredAt,
      };
      await tx.subscription.upsert({
        where: { provider_externalId: { provider, externalId: s.externalId } },
        create: {
          ...data,
          userId: s.userId,
          provider,
          externalId: s.externalId,
          startedAt: event.occurredAt,
        },
        update: data,
      });
      await this.refresh(tx, s.userId);
      return { applied: true as const };
    });
    if (result.applied) await this.record(s.userId, `provider:${s.status}`);
    return result;
  }

  /** Un changement d'abonnement à la fois par compte : l'offre est recalculée sur un état stable. */
  private transaction<T>(userId: string, run: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.$transaction(async (tx) => {
      await lockRow(tx, 'User', userId);
      return run(tx);
    });
  }

  /** Recalcule l'offre du compte à partir de ses abonnements. */
  async refresh(tx: Tx, userId: string, now = new Date()) {
    const subs = await tx.subscription.findMany({ where: { userId } });
    // Sans aucun abonnement, l'offre posée à la main (comptes historiques) est conservée.
    if (subs.length === 0) return;
    const entitlement = entitlementFrom(
      subs.map((s) => ({
        status: fromDb<SubscriptionStatus>(s.status),
        currentPeriodEnd: s.currentPeriodEnd,
      })),
      now,
      this.env.BILLING_GRACE_DAYS,
    );
    await tx.user.update({
      where: { id: userId },
      data: {
        plan: entitlement.plan === 'plus' ? 'PLUS' : 'FREE',
        planExpiresAt: entitlement.expiresAt,
      },
    });
  }

  private liveSubscriptions(userId: string, now: Date) {
    return this.db.subscription.findMany({
      where: {
        userId,
        OR: [
          { status: { in: LIVE }, currentPeriodEnd: { gt: now } },
          // Paiement en retard : l'abonnement vit encore pendant le délai de grâce.
          {
            status: 'PAST_DUE',
            currentPeriodEnd: {
              gt: new Date(now.getTime() - this.env.BILLING_GRACE_DAYS * DAY_MS),
            },
          },
        ],
      },
    });
  }

  private record(userId: string, what: string) {
    return this.audit.record({
      actorId: userId,
      action: 'subscription',
      entity: 'Subscription',
      entityId: what,
    });
  }
}
