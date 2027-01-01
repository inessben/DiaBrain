import { createMemoryLock, type Platform } from '@diabrain/client';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';

/**
 * iOS et Android : copie des données dans SQLite (bac à sable de l'application), session dans
 * le trousseau iOS ou le Keystore Android.
 */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? `http://${devHost()}:4000`;

/** En développement, l'API tourne sur l'ordinateur qui sert le code : sur un téléphone, localhost serait le téléphone. */
function devHost(): string {
  const host = __DEV__ ? Constants.expoConfig?.hostUri?.split(':')[0] : undefined;
  return host || 'localhost';
}

const SESSION = 'diabrain.session';
let opening: Promise<SQLite.SQLiteDatabase> | undefined;

function database() {
  opening ??= (async () => {
    const db = await SQLite.openDatabaseAsync('diabrain.db');
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS data (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS device (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
    `);
    return db;
  })().catch((err: unknown) => {
    opening = undefined;
    throw err;
  });
  return opening;
}

const read = async (table: 'data' | 'device', key: string) =>
  (
    await (
      await database()
    ).getFirstAsync<{ value: string }>(`SELECT value FROM ${table} WHERE key = ?`, key)
  )?.value ?? null;

const UPSERT = (table: 'data' | 'device') =>
  `INSERT INTO ${table} (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`;

/** Réglages propres à ce téléphone : jamais synchronisés. */
export const deviceSettings = {
  get: (key: string) => read('device', key),
  set: async (key: string, value: string | null) => {
    const db = await database();
    if (value === null) await db.runAsync('DELETE FROM device WHERE key = ?', key);
    else await db.runAsync(UPSERT('device'), key, value);
  },
};

/** Dernier état connu du réseau, tenu à jour par `diabrain.ts`. */
export const network = { online: true };

export function createMobilePlatform(): Platform {
  return {
    apiUrl: API_URL,
    store: {
      get: (key) => read('data', key),
      entries: async (prefix) => {
        const rows = await (
          await database()
        ).getAllAsync<{ key: string; value: string }>(
          'SELECT key, value FROM data WHERE key >= ? AND key < ? ORDER BY key',
          prefix,
          `${prefix}\uffff`,
        );
        return rows.map((r) => [r.key, r.value]);
      },
      // Connexion réservée : une autre écriture ne peut pas se glisser dans la transaction.
      write: async (changes) => {
        await (
          await database()
        ).withExclusiveTransactionAsync(async (tx) => {
          for (const [key, value] of changes) {
            if (value === null) await tx.runAsync('DELETE FROM data WHERE key = ?', key);
            else await tx.runAsync(UPSERT('data'), key, value);
          }
        });
      },
    },
    secrets: {
      get: async () => {
        // iOS garde le trousseau après une désinstallation : une session sans la base locale
        // appartient à une ancienne installation.
        if ((await deviceSettings.get('installed')) === null) {
          await SecureStore.deleteItemAsync(SESSION);
          await deviceSettings.set('installed', '1');
          return null;
        }
        return SecureStore.getItemAsync(SESSION);
      },
      set: async (value) => {
        await deviceSettings.set('installed', '1');
        if (value === null) return SecureStore.deleteItemAsync(SESSION);
        // Lisible téléphone verrouillé (tâche de fond), jamais copié vers un autre appareil.
        return SecureStore.setItemAsync(SESSION, value, {
          keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
        });
      },
    },
    lock: createMemoryLock(),
    uuid: () => Crypto.randomUUID(),
    online: () => network.online,
  };
}
