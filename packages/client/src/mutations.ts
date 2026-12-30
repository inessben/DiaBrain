import {
  expiryStatus,
  nextOccurrence,
  readyCheck,
  stockLevel,
  tripDays,
  type BagInput,
  type EmergencyCardInput,
  type ReminderInput,
  type StockMovementInput,
  type SupplyItemInput,
  type TripInput,
} from '@diabrain/core';
import {
  timeZoneOf,
  type AppNotification,
  type Bag,
  type EntityTypes,
  type ProfileScope,
  type Reminder,
  type Supply,
  type Tables,
  type Trip,
} from './entities.js';

/** Corps JSON d'une saisie : les dates voyagent en ISO 8601. */
type Wire<T> = {
  [K in keyof T]: T[K] extends Date | undefined
    ? string | (undefined extends T[K] ? undefined : never)
    : T[K];
};

type Create<T> = { profileId: string; tempId: string; input: T };
/** `null` efface un champ facultatif. */
type Patch<T> = { [K in keyof T]?: undefined extends T[K] ? T[K] | null : T[K] };
type Update<T> = { profileId: string; id: string; input: Patch<T> };
type Target = { profileId: string; id: string };

/**
 * Écritures possibles hors connexion. Chacune sait s'afficher tout de suite (`applyMutation`)
 * et s'envoyer plus tard (`toRequest`). Ce qui dépend du serveur (fichiers, invitations,
 * compléter un sac depuis le stock, abonnement) n'est pas ici : ces actions exigent le réseau.
 */
export type Mutation =
  | ({ type: 'supply.create' } & Create<Wire<SupplyItemInput>>)
  | ({ type: 'supply.update' } & Update<Wire<SupplyItemInput>>)
  | ({ type: 'supply.delete' } & Target)
  | ({ type: 'supply.move' } & Target & { input: StockMovementInput })
  | ({ type: 'bag.create' } & Create<BagInput>)
  | ({ type: 'bag.update' } & Update<BagInput>)
  | ({ type: 'bag.delete' } & Target)
  | ({ type: 'bag.pack' } & Target & { itemId: string; packedQuantity: number })
  | ({ type: 'bag.check' } & Target)
  | ({ type: 'bag.reset' } & Target & { returnToStock: boolean })
  | ({ type: 'reminder.create' } & Create<Wire<ReminderInput>>)
  | ({ type: 'reminder.update' } & Update<Wire<ReminderInput>>)
  | ({ type: 'reminder.delete' } & Target)
  | ({ type: 'trip.create' } & Create<Wire<TripInput>>)
  | ({ type: 'trip.update' } & Update<Wire<TripInput>>)
  | ({ type: 'trip.delete' } & Target)
  | { type: 'card.put'; profileId: string; input: EmergencyCardInput }
  | { type: 'notification.read'; id: string };

export type MutationType = Mutation['type'];

type MutationEntity = 'supply' | 'bag' | 'reminder' | 'trip' | 'emergency-card';

export interface WireRequest {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** Table où ranger l'entité renvoyée (ou d'où retirer l'entité supprimée). */
  entity?: MutationEntity;
}

/** Rejouée sans protection, cette écriture pourrait compter deux fois. */
export const isRepeatable = (m: Mutation) =>
  !(m.type.endsWith('.create') || m.type === 'supply.move' || m.type === 'bag.reset');

export const tempIdOf = (m: Mutation) => ('tempId' in m ? m.tempId : undefined);

export function toRequest(m: Mutation): WireRequest {
  if (m.type === 'notification.read') {
    return { method: 'POST', path: `/v1/notifications/${m.id}/read` };
  }
  const base = `/v1/profiles/${m.profileId}`;
  if (m.type === 'card.put') {
    return {
      method: 'PUT',
      path: `${base}/emergency-card`,
      body: m.input,
      entity: 'emergency-card',
    };
  }
  const entity = m.type.split('.')[0] as 'supply' | 'bag' | 'reminder' | 'trip';
  const list = `${base}/${{ supply: 'supplies', bag: 'bags', reminder: 'reminders', trip: 'trips' }[entity]}`;
  switch (m.type) {
    case 'supply.create':
    case 'bag.create':
    case 'reminder.create':
    case 'trip.create':
      return { method: 'POST', path: list, body: m.input, entity };
    case 'supply.update':
    case 'bag.update':
    case 'reminder.update':
    case 'trip.update':
      return { method: 'PATCH', path: `${list}/${m.id}`, body: m.input, entity };
    case 'supply.delete':
    case 'bag.delete':
    case 'reminder.delete':
    case 'trip.delete':
      return { method: 'DELETE', path: `${list}/${m.id}`, entity };
    case 'supply.move':
      return { method: 'POST', path: `${list}/${m.id}/movements`, body: m.input, entity };
    case 'bag.pack':
      return {
        method: 'PATCH',
        path: `${list}/${m.id}/items/${m.itemId}`,
        body: { packedQuantity: m.packedQuantity },
        entity,
      };
    case 'bag.check':
      return { method: 'POST', path: `${list}/${m.id}/ready-check`, body: {}, entity };
    case 'bag.reset':
      return {
        method: 'POST',
        path: `${list}/${m.id}/reset`,
        body: { returnToStock: m.returnToStock },
        entity,
      };
  }
}

/** Table à modifier, copiée une fois : l'état d'origine reste intact. */
function put<E extends keyof Tables>(
  t: Tables,
  entity: E,
  id: string,
  value: EntityTypes[E] | null,
) {
  const table: Record<string, EntityTypes[E]> = { ...t[entity] };
  if (value) table[id] = value;
  else delete table[id];
  t[entity] = table as Tables[E];
}

const defined = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

const bagItems = (items: BagInput['items'], bagId: string) =>
  items.map((item, i) => ({
    id: `${bagId}:${i}`,
    label: item.label,
    requiredQuantity: item.requiredQuantity,
    packedQuantity: item.packedQuantity,
    supplyItemId: item.supplyItemId ?? null,
  }));

/** Applique une écriture en attente sur `t` (dont les tables sont remplacées, pas modifiées). */
export function applyMutation(t: Tables, m: Mutation, at: string): void {
  switch (m.type) {
    case 'supply.create':
      return put(t, 'supply', m.tempId, {
        expiresAt: null,
        daysPerUnit: null,
        notes: null,
        ...defined(m.input),
        id: m.tempId,
        profileId: m.profileId,
      } as Supply);
    case 'supply.update': {
      const s = t.supply[m.id];
      return s && put(t, 'supply', m.id, { ...s, ...defined(m.input) } as Supply);
    }
    case 'supply.move': {
      const s = t.supply[m.id];
      return (
        s && put(t, 'supply', m.id, { ...s, quantity: Math.max(0, s.quantity + m.input.delta) })
      );
    }
    case 'supply.delete':
      put(t, 'supply', m.id, null);
      for (const bag of Object.values(t.bag)) {
        if (!bag.items.some((i) => i.supplyItemId === m.id)) continue;
        const items = bag.items.map((i) =>
          i.supplyItemId === m.id ? { ...i, supplyItemId: null } : i,
        );
        put(t, 'bag', bag.id, { ...bag, items });
      }
      return;
    case 'bag.create':
      return put(t, 'bag', m.tempId, {
        id: m.tempId,
        profileId: m.profileId,
        name: m.input.name,
        activity: m.input.activity,
        lastCheckAt: null,
        lastResetAt: null,
        items: bagItems(m.input.items, m.tempId),
      } as unknown as Bag);
    case 'bag.update': {
      const b = t.bag[m.id];
      if (!b) return;
      const { items, ...rest } = m.input;
      return put(t, 'bag', m.id, {
        ...b,
        ...defined(rest),
        ...(items && { items: bagItems(items, m.id) }),
      });
    }
    case 'bag.delete':
      return put(t, 'bag', m.id, null);
    case 'bag.pack': {
      const b = t.bag[m.id];
      const items = b?.items.map((i) =>
        i.id === m.itemId ? { ...i, packedQuantity: m.packedQuantity } : i,
      );
      return b && put(t, 'bag', m.id, { ...b, items: items! });
    }
    case 'bag.check': {
      const b = t.bag[m.id];
      return b && put(t, 'bag', m.id, { ...b, lastCheckAt: at });
    }
    case 'bag.reset': {
      const b = t.bag[m.id];
      if (!b) return;
      if (m.returnToStock) {
        for (const item of b.items) {
          const s = item.supplyItemId ? t.supply[item.supplyItemId] : undefined;
          if (s) put(t, 'supply', s.id, { ...s, quantity: s.quantity + item.packedQuantity });
        }
      }
      const items = b.items.map((i) => ({ ...i, packedQuantity: 0 }));
      return put(t, 'bag', m.id, { ...b, items, lastResetAt: at });
    }
    case 'reminder.create':
      return put(t, 'reminder', m.tempId, {
        rrule: null,
        notes: null,
        ...defined(m.input),
        id: m.tempId,
        profileId: m.profileId,
        automatic: false,
        updatedAt: at,
      } as Reminder);
    case 'reminder.update': {
      const r = t.reminder[m.id];
      return r && put(t, 'reminder', m.id, { ...r, ...defined(m.input) } as Reminder);
    }
    case 'reminder.delete':
      return put(t, 'reminder', m.id, null);
    case 'trip.create':
      return put(t, 'trip', m.tempId, {
        bagId: null,
        notes: null,
        ...defined(m.input),
        id: m.tempId,
        profileId: m.profileId,
      } as Trip);
    case 'trip.update': {
      const trip = t.trip[m.id];
      return trip && put(t, 'trip', m.id, { ...trip, ...defined(m.input) } as Trip);
    }
    case 'trip.delete':
      return put(t, 'trip', m.id, null);
    case 'card.put':
      return put(t, 'emergency-card', m.profileId, {
        ...m.input,
        instructions: m.input.instructions ?? null,
        profileId: m.profileId,
        updatedAt: at,
      });
    case 'notification.read':
      return;
  }
}

/**
 * Champs calculés par l'API, refaits ici avec les mêmes règles : une copie ouverte trois
 * jours plus tard, sans réseau, doit montrer les péremptions et l'agenda d'aujourd'hui.
 */
export function derive(t: Tables, now: Date, scope: readonly ProfileScope[] = []): Tables {
  const map = <T>(table: Record<string, T>, f: (v: T) => T) =>
    Object.fromEntries(Object.entries(table).map(([id, v]) => [id, f(v)]));
  return {
    ...t,
    supply: map(t.supply, (s) => ({
      ...s,
      level: stockLevel(s.quantity, s.lowStockThreshold),
      expiry: expiryStatus(s.expiresAt ? new Date(s.expiresAt) : null, now),
    })),
    bag: map(t.bag, (b) => ({ ...b, readiness: readyCheck(b.items) })),
    reminder: map(t.reminder, (r) => ({
      ...r,
      nextAt: r.active
        ? (nextOccurrence(
            new Date(r.firstAt),
            r.rrule,
            now,
            timeZoneOf(scope, r.profileId),
          )?.toISOString() ?? null)
        : null,
    })),
    trip: map(t.trip, (x) => ({
      ...x,
      days: tripDays(new Date(x.startDate), new Date(x.endDate)),
    })),
  };
}

export function applyToNotifications(list: AppNotification[], m: Mutation, at: string) {
  return m.type === 'notification.read'
    ? list.map((n) => (n.id === m.id ? { ...n, readAt: n.readAt ?? at } : n))
    : list;
}

/** Nom d'une écriture pour l'utilisateur (modifications en attente ou refusées). */
export function describeMutation(m: Mutation, t?: Tables): string {
  const name = (entity: 'supply' | 'bag' | 'reminder' | 'trip', id: string) => {
    const e = t?.[entity][id];
    const label = e && ('name' in e ? e.name : 'title' in e ? e.title : e.destination);
    return label ? ` : ${label}` : '';
  };
  switch (m.type) {
    case 'supply.create':
      return `Ajout au stock : ${m.input.name}`;
    case 'supply.update':
      return `Modification du stock${name('supply', m.id)}`;
    case 'supply.delete':
      return `Suppression du stock${name('supply', m.id)}`;
    case 'supply.move':
      return `Mouvement de stock (${m.input.delta > 0 ? '+' : ''}${m.input.delta})${name('supply', m.id)}`;
    case 'bag.create':
      return `Nouveau sac : ${m.input.name}`;
    case 'bag.update':
      return `Modification du sac${name('bag', m.id)}`;
    case 'bag.delete':
      return `Suppression du sac${name('bag', m.id)}`;
    case 'bag.pack':
      return `Contenu du sac${name('bag', m.id)}`;
    case 'bag.check':
      return `Vérification du sac${name('bag', m.id)}`;
    case 'bag.reset':
      return `Sac vidé${name('bag', m.id)}`;
    case 'reminder.create':
      return `Nouveau rappel : ${m.input.title}`;
    case 'reminder.update':
      return `Modification du rappel${name('reminder', m.id)}`;
    case 'reminder.delete':
      return `Suppression du rappel${name('reminder', m.id)}`;
    case 'trip.create':
      return `Nouveau voyage : ${m.input.destination}`;
    case 'trip.update':
      return `Modification du voyage${name('trip', m.id)}`;
    case 'trip.delete':
      return `Suppression du voyage${name('trip', m.id)}`;
    case 'card.put':
      return `Carte d'urgence : ${m.input.displayName}`;
    case 'notification.read':
      return 'Notification lue';
  }
}
