import { Prisma, PrismaClient } from '@prisma/client';

export type Tx = Prisma.TransactionClient;
/** Client ou transaction : pour les lectures utilisables dans les deux cas. */
export type Db = PrismaClient | Tx;

/**
 * Connexion à la base, commune à l'API et au worker.
 *
 * Délais de transaction : ceux de Prisma (2 s pour démarrer, 5 s pour finir) font échouer des
 * écritures valides dès que le disque ou l'ouverture des connexions ralentit. Les clients
 * attendent 20 s : on échoue avant, et l'erreur devient un 503 à réessayer.
 */
export function createDb(datasourceUrl?: string): PrismaClient {
  return new PrismaClient({
    ...(datasourceUrl && { datasourceUrl }),
    transactionOptions: { maxWait: 8_000, timeout: 10_000 },
  });
}

/**
 * Réserve un objet jusqu'à la fin de la transaction : deux demandes simultanées (double appui,
 * deux appareils) passent l'une après l'autre. À appeler avant de lire l'état à modifier.
 */
export async function lockRow(
  tx: Tx,
  table: 'Bag' | 'SupplyItem' | 'Trip' | 'User' | 'VaultDocument',
  id: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM ${Prisma.raw(`"${table}"`)} WHERE id = ${id} FOR NO KEY UPDATE`;
}

/** Même principe quand l'objet n'existe pas encore (quota, création unique). */
export async function lockKey(tx: Tx, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/** Base saturée, injoignable ou conflit passager : la même demande peut réussir plus tard. */
const TRANSIENT_CODES = new Set([
  'P1001', // serveur injoignable
  'P1002', // connexion trop longue
  'P1008', // opération trop longue
  'P1017', // connexion fermée par le serveur
  'P2024', // plus de connexion libre
  'P2028', // transaction non démarrée ou trop longue
  'P2034', // interblocage
]);

export function isTransientDbError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientInitializationError) return true;
  return err instanceof Prisma.PrismaClientKnownRequestError && TRANSIENT_CODES.has(err.code);
}

/** Texte que PostgreSQL ne peut pas stocker (caractère NUL). */
export function isInvalidTextError(err: unknown): boolean {
  return (
    (err instanceof Prisma.PrismaClientUnknownRequestError ||
      err instanceof Prisma.PrismaClientKnownRequestError) &&
    /22021|22P05|invalid byte sequence|\\u0000/.test(err.message)
  );
}
