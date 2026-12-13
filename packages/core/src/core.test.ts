import { describe, expect, it } from 'vitest';
import {
  FEATURES,
  FEATURE_IDS,
  expiryStatus,
  hasFeature,
  readyCheck,
  resetBag,
  stockLevel,
  tripDays,
  tripSchema,
  unitsToPack,
} from './index.js';

describe('catalogue des fonctionnalités', () => {
  it('décrit chaque fonctionnalité du README une seule fois', () => {
    expect(FEATURES.map((f) => f.id).sort()).toEqual([...FEATURE_IDS].sort());
  });

  it('réserve les fonctionnalités DiaBrain+ à l’abonnement', () => {
    expect(hasFeature('free', 'stocks')).toBe(true);
    expect(hasFeature('free', 'dia-circle')).toBe(false);
    expect(hasFeature('plus', 'dia-circle')).toBe(true);
  });
});

describe('stocks', () => {
  const now = new Date('2026-12-13T00:00:00Z');

  it('classe les dates de péremption', () => {
    expect(expiryStatus(undefined, now)).toBe('unknown');
    expect(expiryStatus(new Date('2026-12-01'), now)).toBe('expired');
    expect(expiryStatus(new Date('2026-12-20'), now)).toBe('expiring-soon');
    expect(expiryStatus(new Date('2027-06-01'), now)).toBe('ok');
  });

  it('compare la quantité au seuil choisi', () => {
    expect(stockLevel(0, 2)).toBe('empty');
    expect(stockLevel(2, 2)).toBe('low');
    expect(stockLevel(5, 2)).toBe('ok');
  });
});

describe('Ready Check & Bag Reset', () => {
  const items = [
    { label: 'Capteur de rechange', requiredQuantity: 1, packedQuantity: 1 },
    { label: 'Sucres rapides', requiredQuantity: 3, packedQuantity: 1 },
  ];

  it('liste ce qui manque', () => {
    expect(readyCheck(items)).toEqual({
      ready: false,
      missing: [{ label: 'Sucres rapides', missing: 2 }],
      completion: 0.5,
    });
  });

  it('remet le sac à zéro sans perdre sa composition', () => {
    const reset = resetBag(items);
    expect(reset.every((i) => i.packedQuantity === 0)).toBe(true);
    expect(reset.map((i) => i.requiredQuantity)).toEqual([1, 3]);
  });
});

describe('DiaTravel', () => {
  it('compte les jours de voyage, bornes incluses', () => {
    expect(tripDays(new Date('2027-07-01'), new Date('2027-07-14'))).toBe(14);
  });

  it('compte des unités de consommables, réserve comprise', () => {
    expect(unitsToPack({ tripDays: 14, daysPerUnit: 10, spareUnits: 1 })).toBe(3);
  });

  it('refuse un retour avant le départ', () => {
    const result = tripSchema.safeParse({
      destination: 'Lisbonne',
      startDate: '2027-07-10',
      endDate: '2027-07-01',
    });
    expect(result.success).toBe(false);
  });
});
