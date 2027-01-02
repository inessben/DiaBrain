import { execSync } from 'node:child_process';

/**
 * Applique les migrations manquantes à la base de test (on teste ainsi les migrations réelles).
 * Non destructif : chaque test crée ses propres comptes (adresses uniques), rien n'est effacé.
 * Sans TEST_DATABASE_URL, les tests d'intégration sont ignorés et seuls les tests unitaires tournent.
 */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    console.warn('TEST_DATABASE_URL absent : tests d’intégration ignorés.');
    return;
  }
  // Garde-fou : les tests écrivent des données, jamais ailleurs que dans une base *_test.
  if (!new URL(url).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL doit désigner une base dont le nom se termine par _test.');
  }
  execSync('prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
}
