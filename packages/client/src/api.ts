import { IDEMPOTENCY_HEADER, type AuthTokens } from '@diabrain/core';
import type { Platform } from './platform.js';

/** Réponse d'erreur de l'API : `message` est en français et peut être affiché. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Pas de réponse : hors ligne, serveur injoignable ou délai dépassé. */
export class NetworkError extends Error {
  constructor() {
    super('Connexion impossible. Vérifiez votre réseau, puis réessayez.');
    this.name = 'NetworkError';
  }
}

/** Plus de session valable : l'utilisateur doit se reconnecter. */
export class SessionExpiredError extends Error {
  constructor() {
    super('Votre session a expiré. Reconnectez-vous.');
    this.name = 'SessionExpiredError';
  }
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  /** Échéance du jeton d'accès (ms). */
  expiresAt: number;
}

export interface RequestOptions {
  body?: unknown;
  idempotencyKey?: string;
  /** Faux pour les routes publiques (connexion, lien d'urgence). */
  auth?: boolean;
}

const FIELD_LABELS: Record<string, string> = {
  email: 'adresse e-mail',
  password: 'mot de passe',
  newPassword: 'nouveau mot de passe',
  firstName: 'prénom',
  name: 'nom',
  title: 'titre',
  quantity: 'quantité',
  lowStockThreshold: 'seuil d’alerte',
  daysPerUnit: 'jours d’usage',
  expiresAt: 'date de péremption',
  firstAt: 'date et heure',
  startDate: 'date de départ',
  endDate: 'date de retour',
  destination: 'destination',
  displayName: 'nom affiché',
  instructions: 'consignes',
  contacts: 'contacts',
  allergies: 'allergies',
  equipment: 'matériel porté',
  sizeBytes: 'fichier (20 Mo au maximum)',
  mimeType: 'fichier (PDF ou photo)',
};

/** « Données invalides » n'aide personne : on nomme les champs à corriger. */
function invalidFields(issues: { path: string }[] = []): string {
  const names = issues.map((i) => FIELD_LABELS[i.path.split('.')[0]!]).filter(Boolean);
  return names.length > 0
    ? `À vérifier, puis à renvoyer : ${[...new Set(names)].join(', ')}.`
    : 'Une information manque ou n’a pas la bonne forme. Vérifiez la saisie, puis réessayez.';
}

const TIMEOUT_MS = 20_000;
/** Marge avant l'échéance : le jeton reste valable pendant le trajet de la requête. */
const REFRESH_MARGIN_MS = 30_000;

export class Api {
  constructor(private readonly platform: Platform) {}

  private now() {
    return this.platform.now?.() ?? Date.now();
  }

  async session(): Promise<Session | null> {
    const raw = await this.platform.secrets.get();
    return raw ? (JSON.parse(raw) as Session) : null;
  }

  async setSession(tokens: AuthTokens | null): Promise<void> {
    await this.platform.secrets.set(
      tokens &&
        JSON.stringify({
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          expiresAt: this.now() + tokens.expiresIn * 1000,
        } satisfies Session),
    );
  }

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    if (options.auth === false) return this.send<T>(method, path, options);
    const token = await this.accessToken();
    try {
      return await this.send<T>(method, path, options, token);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) throw err;
      // Jeton refusé avant son échéance (horloge décalée, secret changé) : un seul nouvel essai.
      return this.send<T>(method, path, options, await this.accessToken(token));
    }
  }

  /** Jeton d'accès valable ; `rejected` est un jeton que l'API vient de refuser. */
  private async accessToken(rejected?: string): Promise<string> {
    const usable = (s: Session) =>
      s.accessToken !== rejected && s.expiresAt - REFRESH_MARGIN_MS > this.now();
    const current = await this.session();
    if (!current) throw new SessionExpiredError();
    if (usable(current)) return current.accessToken;
    return this.platform.lock('diabrain-session', async () => {
      // Un autre onglet a pu rafraîchir pendant l'attente du verrou.
      const latest = await this.session();
      if (!latest) throw new SessionExpiredError();
      if (usable(latest)) return latest.accessToken;
      try {
        const tokens = await this.send<AuthTokens>('POST', '/v1/auth/refresh', {
          body: { refreshToken: latest.refreshToken },
        });
        await this.setSession(tokens);
        return tokens.accessToken;
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 401)) throw err;
        await this.setSession(null);
        throw new SessionExpiredError();
      }
    });
  }

  private async send<T>(
    method: string,
    path: string,
    { body, idempotencyKey }: RequestOptions,
    token?: string,
  ): Promise<T> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    let status: number;
    let text: string;
    try {
      const response = await (this.platform.fetch ?? fetch)(`${this.platform.apiUrl}${path}`, {
        method,
        signal: abort.signal,
        cache: 'no-store',
        headers: {
          ...(body !== undefined && { 'content-type': 'application/json' }),
          ...(token && { authorization: `Bearer ${token}` }),
          ...(idempotencyKey && { [IDEMPOTENCY_HEADER]: idempotencyKey }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      status = response.status;
      text = await response.text();
    } catch {
      throw new NetworkError();
    } finally {
      clearTimeout(timer);
    }
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      // Portail wifi ou serveur mandataire qui répond à la place de l'API.
      throw new NetworkError();
    }
    if (status >= 200 && status < 300) return json as T;
    const error = (json as { error?: Partial<ApiError> } | undefined)?.error;
    throw new ApiError(
      status,
      error?.code ?? 'UNKNOWN',
      error?.code === 'VALIDATION_ERROR'
        ? invalidFields(error.issues)
        : (error?.message ??
            'DiaBrain ne répond pas correctement. Réessayez dans quelques minutes.'),
      error?.issues,
    );
  }
}
