import { createMemoryLock, type Platform } from '@diabrain/client';

/**
 * Environnement web, partagé par les pages et le service worker : même base IndexedDB, mêmes
 * verrous. Aucune dépendance au DOM.
 */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

const DATA = 'data';
const DEVICE = 'device';
let opening: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('diabrain', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(DATA);
      request.result.createObjectStore(DEVICE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      opening = undefined;
      reject(request.error);
    };
  });
  return opening;
}

async function run<T>(
  table: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const tx = (await database()).transaction(table, mode);
  const request = action(tx.objectStore(table));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

/** Réglages propres à cet appareil : ils survivent à la déconnexion et ne sont pas synchronisés. */
export const deviceSettings = {
  get: async (key: string) =>
    ((await run(DEVICE, 'readonly', (s) => s.get(key))) as string) ?? null,
  set: async (key: string, value: string | null) => {
    await run(DEVICE, 'readwrite', (s) => {
      if (value === null) s.delete(key);
      else s.put(value, key);
    });
  },
};

const memoryLock = createMemoryLock();
export const CHANNEL = 'diabrain';

export function createWebPlatform(announce?: () => void): Platform {
  return {
    apiUrl: API_URL,
    store: {
      get: async (key) => ((await run(DATA, 'readonly', (s) => s.get(key))) as string) ?? null,
      entries: async (prefix) => {
        const tx = (await database()).transaction(DATA, 'readonly');
        const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
        const keys = tx.objectStore(DATA).getAllKeys(range);
        const values = tx.objectStore(DATA).getAll(range);
        return new Promise((resolve, reject) => {
          tx.oncomplete = () =>
            resolve(keys.result.map((k, i) => [String(k), values.result[i] as string]));
          tx.onerror = () => reject(tx.error);
        });
      },
      write: async (changes) => {
        await run(DATA, 'readwrite', (s) => {
          for (const [key, value] of changes) {
            if (value === null) s.delete(key);
            else s.put(value, key);
          }
        });
      },
    },
    secrets: {
      get: () => deviceSettings.get('session'),
      set: (value) => deviceSettings.set('session', value),
    },
    lock: (name, action) =>
      navigator.locks
        ? (navigator.locks.request(name, action) as ReturnType<typeof action>)
        : memoryLock(name, action),
    uuid: () => crypto.randomUUID(),
    online: () => navigator.onLine,
    announce,
  };
}
