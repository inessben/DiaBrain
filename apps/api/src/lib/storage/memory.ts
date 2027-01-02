import type { ObjectStorage } from './types.js';

/**
 * Stockage en mémoire pour les tests : `put` simule l'envoi du client, avec un contenu réel
 * ou, à défaut, une taille (contenu factice : un PDF minimal complété de zéros).
 */
export function createMemoryStorage() {
  const files = new Map<string, Buffer>();
  const fakePdf = (size: number) => {
    const buf = Buffer.alloc(size);
    Buffer.from('%PDF-1.7\n').copy(buf);
    return buf;
  };
  const storage: ObjectStorage & {
    put(key: string, content: number | Buffer): void;
    files: Map<string, Buffer>;
  } = {
    files,
    put: (key, content) =>
      void files.set(key, typeof content === 'number' ? fakePdf(content) : content),
    presignUpload: async (key, { contentType }) => ({
      url: `memory://upload/${key}`,
      headers: { 'Content-Type': contentType },
      expiresIn: 300,
    }),
    presignDownload: async (key) => ({ url: `memory://download/${key}`, expiresIn: 300 }),
    size: async (key) => files.get(key)?.length ?? null,
    read: async (key, maxBytes) => {
      const file = files.get(key);
      if (file && file.length > maxBytes) throw new Error('Fichier trop volumineux.');
      return file ?? null;
    },
    delete: async (keys) => keys.forEach((k) => files.delete(k)),
  };
  return storage;
}
