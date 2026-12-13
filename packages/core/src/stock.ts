export type ExpiryStatus = 'ok' | 'expiring-soon' | 'expired' | 'unknown';
export type StockLevel = 'ok' | 'low' | 'empty';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Statut de péremption d'un consommable à une date donnée. */
export function expiryStatus(
  expiresAt: Date | undefined | null,
  now: Date = new Date(),
  warningDays = 30,
): ExpiryStatus {
  if (!expiresAt) return 'unknown';
  const diff = expiresAt.getTime() - now.getTime();
  if (diff < 0) return 'expired';
  if (diff <= warningDays * DAY_MS) return 'expiring-soon';
  return 'ok';
}

/** Niveau de stock par rapport au seuil choisi par l'utilisateur. */
export function stockLevel(quantity: number, lowStockThreshold: number): StockLevel {
  if (quantity <= 0) return 'empty';
  if (quantity <= lowStockThreshold) return 'low';
  return 'ok';
}
