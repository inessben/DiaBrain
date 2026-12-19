/**
 * Fiabilité des échanges : règles partagées par l'API (worker) et les clients (file
 * d'attente hors ligne), pour que tous relancent de la même façon.
 */

/**
 * Délai avant la tentative n° `attempt` (1 = première relance) : exponentiel, plafonné,
 * avec une part aléatoire (« jitter ») pour ne pas relancer tous en même temps.
 */
export function retryDelayMs(
  attempt: number,
  { baseMs = 30_000, maxMs = 6 * 60 * 60 * 1000, random = Math.random } = {},
): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp / 2 + (random() * exp) / 2);
}

/** Codes HTTP qu'un client peut relancer sans risque (avec la même Idempotency-Key). */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/** En-tête des écritures rejouables (UUID conseillé, 8 à 128 caractères). */
export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_\-:.]{8,128}$/;
