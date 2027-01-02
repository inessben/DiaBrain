import { describe, expect, it } from 'vitest';
import { emptyTables, type ProfileScope, type Reminder } from './entities.js';
import { createMemoryLock } from './platform.js';
import { MAX_LOCAL_REMINDERS, planLocalReminders } from './reminders.js';
import { actionsFor, agenda } from './selectors.js';
import { applyMutation, derive, isRepeatable, toRequest } from './mutations.js';
import { DiaBrain, type State } from './engine.js';

const now = new Date('2027-01-10T10:00:00.000Z');
const reminder = (over: Partial<Reminder>): Reminder => ({
  id: 'r1',
  profileId: 'p',
  title: 'Capteur',
  kind: 'routine',
  rrule: null,
  firstAt: '2027-01-11T08:00:00.000Z',
  active: true,
  notes: null,
  automatic: false,
  nextAt: null,
  updatedAt: '2027-01-01T00:00:00.000Z',
  ...over,
});

describe('rappels programmés sur le téléphone', () => {
  it('programme deux semaines d’occurrences, sans les rappels coupés', () => {
    const { items, coverage } = planLocalReminders(
      [reminder({ rrule: 'FREQ=DAILY' }), reminder({ id: 'r2', active: false })],
      now,
    );
    expect(items).toHaveLength(14);
    expect(Object.keys(coverage.reminders)).toEqual(['r1']);
  });

  it('liste tronquée : la couverture s’arrête avant la première occurrence laissée au push', () => {
    const many = [1, 2, 3, 4].map((h) =>
      reminder({ id: `r${h}`, rrule: 'FREQ=DAILY', firstAt: `2027-01-11T0${h}:00:00.000Z` }),
    );
    const { items, coverage } = planLocalReminders(many, now);
    expect(items).toHaveLength(MAX_LOCAL_REMINDERS);
    const until = new Date(coverage.until).getTime();
    expect(items.every((i) => i.at.getTime() <= until)).toBe(true);
    // 51e occurrence : 13e jour, 3e rappel.
    expect(until).toBe(Date.parse('2027-01-23T03:00:00.000Z') - 1);
  });

  it('garde l’heure du fuseau du profil après le changement d’heure', () => {
    const scope = [{ profileId: 'p', timeZone: 'Europe/Paris' }] as unknown as ProfileScope[];
    const daily = reminder({ rrule: 'FREQ=DAILY', firstAt: '2027-01-11T07:00:00.000Z' });
    const before = new Date('2027-03-27T12:00:00.000Z');
    // 8 h à Paris : 7 h UTC en hiver, 6 h UTC dès le 28 mars.
    const at = '2027-03-28T06:00:00.000Z';
    expect(planLocalReminders([daily], before, scope).items[0]!.at.toISOString()).toBe(at);
    const tables = { ...emptyTables(), reminder: { r1: daily } };
    expect(agenda({ tables, scope }, 'p', before)[0]!.at.toISOString()).toBe(at);
    expect(derive(tables, before, scope).reminder.r1!.nextAt).toBe(at);
  });

  it('ne déclare pas à l’API un rappel qu’elle ne connaît pas encore', () => {
    const { items, coverage } = planLocalReminders([reminder({ id: 'local-1' })], now);
    expect(items).toHaveLength(1);
    expect(coverage.reminders).toEqual({});
  });
});

describe('copie locale', () => {
  it('recalcule péremption et agenda à la date du jour, sans réseau', () => {
    const t = emptyTables();
    applyMutation(
      t,
      {
        type: 'supply.create',
        profileId: 'p',
        tempId: 's',
        input: {
          name: 'Capteurs',
          category: 'sensor',
          quantity: 1,
          lowStockThreshold: 1,
          expiresAt: '2027-01-09T00:00:00.000Z',
        },
      },
      now.toISOString(),
    );
    t.reminder.r1 = reminder({ firstAt: '2027-01-09T08:00:00.000Z' });
    const tables = derive(t, now);
    expect(tables.supply.s).toMatchObject({ level: 'low', expiry: 'expired' });
    expect(agenda({ tables, scope: [] }, 'p', now)).toMatchObject([{ overdue: true }]);
    const state = {
      tables,
      scope: [{ profileId: 'p', readable: ['stocks', 'reminders'] }],
    } as unknown as State;
    const actions = actionsFor(state, 'p', now).map((a) => a.id);
    expect(actions).toContain('stock-expired:s');
    expect(actions).toContain('reminder:r1');
    expect(actions).not.toContain('emergency-card');
  });

  it('vider un sac rend son contenu au stock, et ne modifie pas la copie d’origine', () => {
    const base = emptyTables();
    base.supply.s = { id: 's', profileId: 'p', quantity: 1 } as never;
    base.bag.b = {
      id: 'b',
      profileId: 'p',
      items: [{ id: 'i', label: 'x', requiredQuantity: 2, packedQuantity: 2, supplyItemId: 's' }],
    } as never;
    const view = { ...base };
    applyMutation(view, { type: 'bag.reset', profileId: 'p', id: 'b', returnToStock: true }, '');
    expect(view.supply.s!.quantity).toBe(3);
    expect(view.bag.b!.items[0]!.packedQuantity).toBe(0);
    expect((base.supply.s as { quantity: number } | undefined)?.quantity).toBe(1);
  });

  it('une écriture déjà envoyée par un autre onglet reste en attente, sans annoncer de panne', async () => {
    const data = new Map<string, string>();
    let secret: string | null = null;
    const client = new DiaBrain({
      apiUrl: '',
      store: {
        get: async (k) => data.get(k) ?? null,
        entries: async (p) => [...data].filter(([k]) => k.startsWith(p)).sort(),
        write: async (changes) => {
          for (const [k, v] of changes)
            if (v === null) data.delete(k);
            else data.set(k, v);
        },
      },
      secrets: { get: async () => secret, set: async (v) => void (secret = v) },
      lock: createMemoryLock(),
      uuid: () => crypto.randomUUID(),
      fetch: async () =>
        new Response(JSON.stringify({ error: { code: 'REQUEST_IN_PROGRESS', message: 'x' } }), {
          status: 409,
        }),
    });
    await client.api.setSession({ accessToken: 'a', refreshToken: 'r', expiresIn: 900 } as never);
    await client.load();
    await client.mutate({ type: 'notification.read', id: 'n' });
    await client.sync();
    const state = client.getState();
    expect(state.pending).toHaveLength(1);
    expect(state.failed).toHaveLength(0);
    expect(state.problem).toBeNull();
  });

  it('distingue ce qui peut être rejoué sans risque', () => {
    const at = { profileId: 'p', id: 'x' };
    expect(isRepeatable({ type: 'supply.move', ...at, input: { delta: 1, reason: 'use' } })).toBe(
      false,
    );
    expect(isRepeatable({ type: 'bag.pack', ...at, itemId: 'i', packedQuantity: 1 })).toBe(true);
    expect(toRequest({ type: 'bag.pack', ...at, itemId: 'i', packedQuantity: 1 })).toMatchObject({
      method: 'PATCH',
      path: '/v1/profiles/p/bags/x/items/i',
    });
  });
});

it('verrou : un seul passage à la fois, même après une erreur', async () => {
  const lock = createMemoryLock();
  const log: string[] = [];
  const task = (name: string, fails = false) =>
    lock('x', async () => {
      log.push(`${name}+`);
      await Promise.resolve();
      log.push(`${name}-`);
      if (fails) throw new Error('raté');
    });
  await Promise.allSettled([task('a', true), task('b')]);
  expect(log).toEqual(['a+', 'a-', 'b+', 'b-']);
});
