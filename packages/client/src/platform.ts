/**
 * Ce que chaque environnement fournit au client : stockage, verrou, réseau, identifiants.
 * Web et service worker : IndexedDB et Web Locks. iOS et Android : SQLite et trousseau.
 */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  /** Entrées dont la clé commence par `prefix`, triées par clé. */
  entries(prefix: string): Promise<[key: string, value: string][]>;
  /** Écriture atomique : tout est appliqué, ou rien. `null` supprime la clé. */
  write(changes: readonly (readonly [key: string, value: string | null])[]): Promise<void>;
}

/** Secrets de session, séparés des données (trousseau iOS, Keystore Android). */
export interface SecretStore {
  get(): Promise<string | null>;
  set(value: string | null): Promise<void>;
}

export interface Platform {
  apiUrl: string;
  store: KeyValueStore;
  secrets: SecretStore;
  /**
   * Exclusion mutuelle entre tous les contextes qui partagent le stockage (onglets, service
   * worker). Indispensable : un jeton de rafraîchissement présenté deux fois révoque la session.
   */
  lock<T>(name: string, run: () => Promise<T>): Promise<T>;
  uuid(): string;
  fetch?: typeof fetch;
  /** Faux seulement si l'appareil se sait sans réseau. */
  online?(): boolean;
  /** Prévient les autres contextes que le stockage a changé. */
  announce?(): void;
  now?(): number;
}

/** Verrou en mémoire, pour un environnement à contexte unique (mobile, tests). */
export function createMemoryLock(): Platform['lock'] {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(name: string, run: () => Promise<T>): Promise<T> => {
    const result = (tails.get(name) ?? Promise.resolve()).then(run);
    tails.set(
      name,
      result.catch(() => undefined),
    );
    return result;
  };
}
