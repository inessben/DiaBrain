import { describe, expect, it } from 'vitest';
import {
  FEATURE_IDS,
  PLAN_LIMITS,
  circleInviteSchema,
  effectivePlan,
  entitlementFrom,
  memberLevel,
  normalizeShare,
  ownerLevel,
  planComparison,
  quotaStatus,
  registerSchema,
  validateShare,
  withinQuota,
} from './index.js';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-18T12:00:00Z');
const inDays = (n: number) => new Date(now.getTime() + n * DAY);

describe('offres et quotas', () => {
  it('DiaBrain+ est au moins aussi généreux que l’offre gratuite sur chaque limite', () => {
    for (const key of Object.keys(PLAN_LIMITS.free) as (keyof typeof PLAN_LIMITS.free)[]) {
      expect(PLAN_LIMITS.plus[key]).toBeGreaterThanOrEqual(PLAN_LIMITS.free[key]);
    }
  });

  it('calcule l’état d’un quota, y compris dépassé après une baisse d’offre', () => {
    expect(quotaStatus(2, 1)).toEqual({
      used: 1,
      limit: 2,
      remaining: 1,
      reached: false,
      exceeded: false,
    });
    expect(quotaStatus(2, 3)).toMatchObject({ remaining: 0, reached: true, exceeded: true });
    expect(quotaStatus(Number.POSITIVE_INFINITY, 40)).toMatchObject({
      limit: null,
      remaining: null,
      reached: false,
    });
    expect(withinQuota(100, 90, 10)).toBe(true);
    expect(withinQuota(100, 90, 11)).toBe(false);
  });

  it('borne DiaBrain+ par sa date de fin', () => {
    expect(effectivePlan({ plan: 'plus', planExpiresAt: null }, now)).toBe('plus');
    expect(effectivePlan({ plan: 'plus', planExpiresAt: inDays(1) }, now)).toBe('plus');
    expect(effectivePlan({ plan: 'plus', planExpiresAt: inDays(-1) }, now)).toBe('free');
    expect(effectivePlan({ plan: 'free', planExpiresAt: inDays(10) }, now)).toBe('free');
  });

  it('fournit un comparatif sans Infinity (JSON)', () => {
    const c = planComparison();
    expect(c.features).toHaveLength(FEATURE_IDS.length);
    expect(c.quotas.find((q) => q.key === 'maxBags')?.plans).toEqual({ free: 2, plus: null });
    expect(JSON.stringify(c)).not.toContain('Infinity');
  });
});

describe('abonnements', () => {
  it('ouvre DiaBrain+ jusqu’à la plus lointaine échéance des abonnements', () => {
    const e = entitlementFrom(
      [
        { status: 'active', currentPeriodEnd: inDays(10) },
        { status: 'trialing', currentPeriodEnd: inDays(3) },
      ],
      now,
    );
    expect(e).toEqual({ plan: 'plus', expiresAt: inDays(10) });
  });

  it('résilié : DiaBrain+ jusqu’à la fin de la période ; expiré : rien', () => {
    expect(entitlementFrom([{ status: 'canceled', currentPeriodEnd: inDays(5) }], now).plan).toBe(
      'plus',
    );
    expect(entitlementFrom([{ status: 'canceled', currentPeriodEnd: inDays(-1) }], now).plan).toBe(
      'free',
    );
    expect(entitlementFrom([{ status: 'expired', currentPeriodEnd: inDays(30) }], now)).toEqual({
      plan: 'free',
      expiresAt: null,
    });
  });

  it('échec de paiement : délai de grâce après la fin de période', () => {
    const sub = { status: 'past-due' as const, currentPeriodEnd: inDays(-3) };
    expect(entitlementFrom([sub], now, 7)).toEqual({ plan: 'plus', expiresAt: inDays(4) });
    expect(entitlementFrom([sub], now, 2).plan).toBe('free');
  });
});

describe('permissions', () => {
  const share = { role: 'helper' as const, sharedFeatures: ['stocks'], writeFeatures: ['stocks'] };

  it('le titulaire lit toujours tout ; il écrit selon son offre', () => {
    expect(ownerLevel('free', 'dia-travel', 'self')).toBe('read');
    expect(ownerLevel('plus', 'dia-travel', 'self')).toBe('manage');
    expect(ownerLevel('free', 'stocks', 'self')).toBe('manage');
  });

  it('un enfant sans Mode parent : lecture seule, sauf la carte d’urgence', () => {
    expect(ownerLevel('free', 'stocks', 'child')).toBe('read');
    expect(ownerLevel('free', 'emergency-card', 'child')).toBe('manage');
    expect(ownerLevel('plus', 'stocks', 'relative')).toBe('manage');
  });

  it('un proche : partage, rôle et offre du titulaire', () => {
    expect(memberLevel('plus', 'stocks', share)).toBe('write');
    expect(memberLevel('plus', 'stocks', { ...share, role: 'guardian' })).toBe('manage');
    expect(memberLevel('plus', 'stocks', { ...share, role: 'viewer' })).toBe('read');
    expect(memberLevel('plus', 'stocks', { ...share, writeFeatures: [] })).toBe('read');
    expect(memberLevel('plus', 'smart-bags', share)).toBe('none');
    // Titulaire repassé en offre gratuite : partages suspendus.
    expect(memberLevel('free', 'stocks', share)).toBe('none');
  });

  it('normalise un partage : dépendances en lecture, écriture par défaut selon le rôle', () => {
    expect(normalizeShare({ role: 'helper', sharedFeatures: ['ready-check'] })).toEqual({
      sharedFeatures: ['smart-bags', 'ready-check'],
      writeFeatures: ['ready-check'],
    });
    expect(normalizeShare({ role: 'viewer', sharedFeatures: ['stocks'] }).writeFeatures).toEqual(
      [],
    );
    expect(
      normalizeShare({ role: 'helper', sharedFeatures: ['stocks', 'reminders'], writeFeatures: [] })
        .writeFeatures,
    ).toEqual([]);
  });

  it('refuse un partage incohérent', () => {
    expect(
      validateShare({ role: 'viewer', sharedFeatures: ['stocks'], writeFeatures: ['stocks'] }),
    ).toBe('VIEWER_CANNOT_WRITE');
    expect(
      validateShare({ role: 'helper', sharedFeatures: ['stocks'], writeFeatures: ['reminders'] }),
    ).toBe('WRITE_NOT_SHARED');
    const parsed = circleInviteSchema.safeParse({
      email: 'a@b.fr',
      role: 'viewer',
      sharedFeatures: ['stocks'],
      writeFeatures: ['stocks'],
    });
    expect(parsed.success).toBe(false);
    // DiaCircle lui-même ne se délègue pas.
    expect(
      circleInviteSchema.safeParse({
        email: 'a@b.fr',
        role: 'helper',
        sharedFeatures: ['dia-circle'],
      }).success,
    ).toBe(false);
    // Un e-mail ou une relation, pas les deux.
    expect(
      circleInviteSchema.safeParse({
        email: 'a@b.fr',
        relationId: 'r1',
        role: 'helper',
        sharedFeatures: ['stocks'],
      }).success,
    ).toBe(false);
  });
});

describe('inscription', () => {
  it('exige le consentement explicite et un fuseau horaire valide', () => {
    const base = { email: 'a@b.fr', password: 'correct-horse-battery', oldEnough: true };
    expect(registerSchema.safeParse(base).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, acceptTerms: true }).success).toBe(true);
    expect(
      registerSchema.safeParse({ ...base, acceptTerms: true, timezone: 'Pas/UnFuseau' }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({ ...base, acceptTerms: true, oldEnough: undefined }).success,
    ).toBe(false);
  });
});
