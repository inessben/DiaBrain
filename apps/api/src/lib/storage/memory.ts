import type { ObjectStorage } from './types.js';

/** Stockage en mémoire pour les tests : `put` simule l'envoi du client. */
export function createMemoryStorage() {
  const files = new Map<string, number>();
  const storage: ObjectStorage & {
    put(key: string, size: number): void;
    files: Map<string, number>;
  } = {
    files,
    put: (key, size) => void files.set(key, size),
    presignUpload: async (key, { contentType }) => ({
      url: `memory://upload/${key}`,
      headers: { 'Content-Type': contentType },
      expiresIn: 300,
    }),
    presignDownload: async (key) => ({ url: `memory://download/${key}`, expiresIn: 300 }),
    size: async (key) => files.get(key) ?? null,
    delete: async (keys) => keys.forEach((k) => files.delete(k)),
  };
  return storage;
}
