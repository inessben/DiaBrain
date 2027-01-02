import { describe, expect, it } from 'vitest';
import {
  analyzeDocumentText,
  brainActions,
  documentReminder,
  emergencyCardGaps,
  isValidRRule,
  nextOccurrence,
  nextOccurrences,
  readyCheck,
  refillFromStock,
  reminderSchema,
  supplyReminders,
  travelPlan,
  tripReminders,
} from './index.js';

const iso = (d: Date[]) => d.map((x) => x.toISOString());

describe('récurrence des rappels (RRULE)', () => {
  const first = new Date('2027-01-01T08:00:00Z'); // vendredi

  it('valide le sous-ensemble pris en charge', () => {
    expect(isValidRRule('FREQ=DAILY;INTERVAL=10')).toBe(true);
    expect(isValidRRule('RRULE:FREQ=WEEKLY;BYDAY=MO,WE')).toBe(true);
    expect(isValidRRule('FREQ=HOURLY')).toBe(false);
    expect(isValidRRule('FREQ=DAILY;BYSETPOS=1')).toBe(false);
    expect(isValidRRule('FREQ=DAILY;COUNT=2;UNTIL=20270101')).toBe(false);
    expect(
      reminderSchema.safeParse({ title: 'x', kind: 'routine', firstAt: first, rrule: 'n’importe' })
        .success,
    ).toBe(false);
  });

  it('calcule les occurrences quotidiennes, avec saut direct', () => {
    expect(
      iso(
        nextOccurrences(first, 'FREQ=DAILY;INTERVAL=10', {
          from: new Date('2027-03-01'),
          limit: 2,
        }),
      ),
    ).toEqual(['2027-03-02T08:00:00.000Z', '2027-03-12T08:00:00.000Z']);
  });

  it('gère BYDAY, COUNT et UNTIL', () => {
    expect(
      iso(nextOccurrences(first, 'FREQ=WEEKLY;BYDAY=MO,FR;COUNT=3', { from: first, limit: 10 })),
    ).toEqual(['2027-01-01T08:00:00.000Z', '2027-01-04T08:00:00.000Z', '2027-01-08T08:00:00.000Z']);
    expect(nextOccurrence(first, 'FREQ=DAILY;UNTIL=20270103', new Date('2027-01-05'))).toBeNull();
  });

  it('ignore les dates mensuelles inexistantes (31)', () => {
    const jan31 = new Date('2027-01-31T09:00:00Z');
    expect(iso(nextOccurrences(jan31, 'FREQ=MONTHLY', { from: jan31, limit: 3 }))).toEqual([
      '2027-01-31T09:00:00.000Z',
      '2027-03-31T09:00:00.000Z',
      '2027-05-31T09:00:00.000Z',
    ]);
  });

  it('traite un rappel sans récurrence comme ponctuel', () => {
    expect(nextOccurrence(first, undefined, new Date('2026-12-01'))).toEqual(first);
    expect(nextOccurrence(first, undefined, new Date('2027-02-01'))).toBeNull();
  });
});

describe('récurrence et changement d’heure', () => {
  const paris = { timeZone: 'Europe/Paris' };

  it('garde l’heure locale en été comme en hiver', () => {
    const first = new Date('2027-03-26T07:00:00Z'); // vendredi 8 h à Paris
    expect(iso(nextOccurrences(first, 'FREQ=DAILY', { from: first, limit: 4, ...paris }))).toEqual([
      '2027-03-26T07:00:00.000Z',
      '2027-03-27T07:00:00.000Z',
      '2027-03-28T06:00:00.000Z',
      '2027-03-29T06:00:00.000Z',
    ]);
    for (const rule of ['FREQ=DAILY', 'FREQ=WEEKLY', 'FREQ=WEEKLY;BYDAY=MO,FR', 'FREQ=MONTHLY']) {
      const winter = nextOccurrence(first, rule, new Date('2030-12-01'), 'Europe/Paris')!;
      const summer = nextOccurrence(first, rule, new Date('2030-07-01'), 'Europe/Paris')!;
      expect([winter.getUTCHours(), summer.getUTCHours()]).toEqual([7, 6]);
    }
  });

  it('décale une heure inexistante, et ne répète pas une heure double', () => {
    const spring = new Date('2027-03-27T01:30:00Z'); // 2 h 30 à Paris
    expect(
      iso(nextOccurrences(spring, 'FREQ=DAILY', { from: spring, limit: 3, ...paris })),
    ).toEqual(['2027-03-27T01:30:00.000Z', '2027-03-28T01:30:00.000Z', '2027-03-29T00:30:00.000Z']);
    const autumn = new Date('2027-10-30T00:30:00Z'); // 2 h 30 à Paris
    expect(
      iso(nextOccurrences(autumn, 'FREQ=DAILY', { from: autumn, limit: 3, ...paris })),
    ).toEqual(['2027-10-30T00:30:00.000Z', '2027-10-31T00:30:00.000Z', '2027-11-01T01:30:00.000Z']);
    // Premier rappel posé sur la seconde 2 h 30 : sa date exacte est respectée.
    const second = new Date('2027-10-31T01:30:00Z');
    expect(nextOccurrence(second, 'FREQ=DAILY', second, 'Europe/Paris')).toEqual(second);
  });

  it('prend le jour de la semaine et la fin dans le fuseau du rappel', () => {
    const first = new Date('2027-01-05T01:00:00Z'); // lundi 4, 20 h à Montréal
    const montreal = { from: first, limit: 9, timeZone: 'America/Montreal' };
    expect(iso(nextOccurrences(first, 'FREQ=WEEKLY;BYDAY=MO;COUNT=2', montreal))).toEqual([
      '2027-01-05T01:00:00.000Z',
      '2027-01-12T01:00:00.000Z',
    ]);
    // Dernier jour inclus : le 6 à 20 h, déjà le 7 en UTC.
    expect(nextOccurrences(first, 'FREQ=DAILY;UNTIL=20270106', montreal)).toHaveLength(3);
  });
});

describe('récurrences anciennes', () => {
  it('jours choisis : mêmes dates qu’en comptant depuis le départ, sans tout parcourir', () => {
    const first = new Date('1990-01-03T08:30:00Z'); // mercredi
    for (const rule of ['FREQ=WEEKLY;BYDAY=MO,WE,FR', 'FREQ=WEEKLY;INTERVAL=3;BYDAY=SU,TU']) {
      for (const day of [0, 1, 5, 12, 20]) {
        const from = new Date(Date.UTC(2026, 11, 1 + day, 9));
        const window = { from, limit: 6 };
        // COUNT interdit le saut : c'est le calcul complet, qui sert de référence.
        expect(nextOccurrences(first, rule, window)).toEqual(
          nextOccurrences(first, `${rule};COUNT=10000`, window),
        );
      }
    }
  });
});

describe('Brain Scan', () => {
  const text = `ORDONNANCE
Fait le 12/01/2027
Capteurs Exemple Capteur X (fictif) : 3 boîtes
Aiguilles 4 mm x 2
Insuline rapide 10 UI matin et soir, 5 stylos
Bandelettes : 100 unités
Valable jusqu'au 12/04/2027`;

  const result = analyzeDocumentText(text, {
    catalog: [{ id: 'cat-1', brand: 'Exemple', model: 'Capteur X (fictif)', category: 'sensor' }],
    supplies: [{ id: 'sup-1', name: 'Bandelettes', category: 'test-strip' }],
  });

  it('reconnaît le type et les dates', () => {
    expect(result.detectedKind).toBe('prescription');
    expect(result.issuedAt).toBe('2027-01-12T00:00:00.000Z');
    expect(result.expiresAt).toBe('2027-04-12T00:00:00.000Z');
  });

  it('propose des consommables, relie catalogue et stock', () => {
    expect(result.supplies).toEqual([
      expect.objectContaining({ category: 'sensor', quantity: 3, catalogItemId: 'cat-1' }),
      expect.objectContaining({ category: 'pen-needle', quantity: 2 }),
      expect.objectContaining({ category: 'insulin', quantity: 5 }),
      expect.objectContaining({
        category: 'test-strip',
        quantity: 100,
        matchedSupplyItemId: 'sup-1',
      }),
    ]);
  });

  it('n’extrait jamais une dose', () => {
    const dose = analyzeDocumentText('Insuline lente 24 UI le soir');
    expect(dose.supplies[0]).not.toHaveProperty('quantity');
    expect(dose.supplies[0]?.label).toBe('Insuline lente');
    expect(JSON.stringify(result)).not.toMatch(/\bUI\b/);
    expect(dose.notes.join(' ')).toMatch(/doses ne sont jamais extraites/);
  });

  it('reconnaît un PAI', () => {
    expect(analyzeDocumentText("Projet d'accueil individualisé – école").detectedKind).toBe(
      'school-plan',
    );
  });
});

describe('Smart Bags × stocks', () => {
  it('complète un sac depuis le stock, dans la limite du disponible', () => {
    const items = [
      { label: 'Capteur', requiredQuantity: 2, packedQuantity: 0, supplyItemId: 's1' },
      { label: 'Capteur (réserve)', requiredQuantity: 2, packedQuantity: 0, supplyItemId: 's1' },
      { label: 'Sucres', requiredQuantity: 3, packedQuantity: 3 },
    ];
    expect(refillFromStock(items, new Map([['s1', 3]]))).toEqual([
      { itemIndex: 0, supplyItemId: 's1', quantity: 2 },
      { itemIndex: 1, supplyItemId: 's1', quantity: 1 },
    ]);
    expect(readyCheck(items).missing[0]).toEqual({
      label: 'Capteur',
      missing: 2,
      supplyItemId: 's1',
    });
  });
});

describe('rappels automatiques', () => {
  const now = new Date('2027-01-01T00:00:00Z');

  it('suit le niveau de stock et la péremption', () => {
    const ok = supplyReminders(
      { id: 's', name: 'Capteurs', quantity: 5, lowStockThreshold: 2, expiresAt: null },
      now,
    );
    expect(ok).toEqual({ restock: null, expiry: null });
    const low = supplyReminders(
      {
        id: 's',
        name: 'Capteurs',
        quantity: 1,
        lowStockThreshold: 2,
        expiresAt: new Date('2027-03-01T00:00:00Z'),
      },
      now,
    );
    expect(low.restock).toMatchObject({ kind: 'restock', title: 'Réapprovisionner : Capteurs' });
    expect(low.expiry?.firstAt.toISOString()).toBe('2027-01-30T00:00:00.000Z');
  });

  it('ramène une échéance passée à maintenant', () => {
    expect(
      documentReminder({ id: 'd', title: 'PAI', expiresAt: new Date('2027-01-10') }, now)?.firstAt,
    ).toEqual(now);
  });

  it('prévoit le Ready Check la veille du départ, et rien pour un voyage passé', () => {
    const r = tripReminders(
      {
        id: 't',
        destination: 'Rome',
        startDate: new Date('2027-02-10T00:00:00Z'),
        shortfall: ['Capteurs'],
      },
      now,
    );
    expect(r.bag?.firstAt.toISOString()).toBe('2027-02-09T00:00:00.000Z');
    expect(r.restock?.firstAt.toISOString()).toBe('2027-02-03T00:00:00.000Z');
    expect(
      tripReminders({ id: 't', destination: 'Rome', startDate: new Date('2026-01-01') }, now),
    ).toEqual({ bag: null, restock: null });
  });
});

describe('DiaTravel : plan de préparation', () => {
  const plan = travelPlan({
    startDate: new Date('2027-07-01'),
    endDate: new Date('2027-07-14'),
    spareUnits: 1,
    timezoneChange: true,
    supplies: [
      { id: 's1', name: 'Capteurs', category: 'sensor', quantity: 2, daysPerUnit: 10 },
      { id: 's2', name: 'Sucres', category: 'hypo-kit', quantity: 10 },
    ],
    documents: [{ id: 'd1', kind: 'prescription', expiresAt: new Date('2027-07-05') }],
    hasEmergencyCard: true,
    bag: null,
  });

  it('compte les unités et le manque', () => {
    expect(plan.lines).toEqual([expect.objectContaining({ needed: 3, inStock: 2, shortfall: 1 })]);
    expect(plan.unplanned).toEqual([{ supplyItemId: 's2', name: 'Sucres' }]);
  });

  it('vérifie documents, carte et sac', () => {
    const status = Object.fromEntries(plan.checks.map((c) => [c.id, c.status]));
    expect(status).toEqual({
      'emergency-card': 'ok',
      'travel-certificate': 'missing',
      prescription: 'expires-during-trip',
      'travel-bag': 'missing',
    });
    expect(plan.ready).toBe(false);
    expect(plan.notes[0]).toMatch(/fuseau horaire/);
  });
});

describe('Mon Brain', () => {
  const now = new Date('2027-01-01T00:00:00Z');

  it('détecte une carte d’urgence incomplète', () => {
    expect(emergencyCardGaps(null)).toEqual(['card']);
    expect(emergencyCardGaps({ displayName: 'A', contacts: [], equipment: ['Pompe'] })).toEqual([
      'contacts',
    ]);
  });

  it('priorise les actions de tous les modules', () => {
    const actions = brainActions({
      now,
      isManagedChild: true,
      supplies: [{ id: 's', name: 'Capteurs', level: 'empty', expiry: 'ok' }],
      bags: [{ id: 'b', name: 'École', activity: 'school', ready: true, lastCheckAt: null }],
      documents: [{ id: 'd', title: 'PAI', kind: 'school-plan', expiry: 'expired' }],
      emergencyCard: { gaps: ['contacts'] },
      nextTrip: { id: 't', destination: 'Rome', startDate: new Date('2027-01-02'), plan: null },
    });
    expect(actions.map((a) => [a.priority, a.id])).toEqual([
      ['urgent', 'stock-empty:s'],
      ['urgent', 'doc-expired:d'],
      ['urgent', 'trip:t'],
      ['info', 'bag-check:b'],
      ['info', 'emergency-card'],
    ]);
  });
});
