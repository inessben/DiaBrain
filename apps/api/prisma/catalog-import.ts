/**
 * Import du catalogue matériel : pnpm --filter @diabrain/api catalog:import [fichier.json]
 *
 * Le fichier (par défaut catalog/catalog.json) est relu en revue de code : chaque fait y cite
 * une source. L'import refuse un fichier incohérent et n'écrit alors rien.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { CatalogDatasetError, importCatalog } from '../src/services/catalog-import.js';

const file = resolve(process.argv[2] ?? 'catalog/catalog.json');
const db = new PrismaClient();

try {
  const report = await importCatalog(db, JSON.parse(await readFile(file, 'utf8')));
  console.log(
    `Catalogue importé depuis ${file} : ${report.items} appareils, ` +
      `${report.compatibilities} compatibilités, ${report.sources} sources.`,
  );
  if (report.hidden.length)
    console.log(`Masqués (retirés du fichier) : ${report.hidden.join(', ')}`);
} catch (err) {
  console.error(err instanceof CatalogDatasetError ? err.message : err);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
