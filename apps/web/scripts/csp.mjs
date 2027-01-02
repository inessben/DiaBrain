/**
 * CSP des scripts, après `next build`. Toutes les pages sont statiques : l'empreinte de chaque
 * script en ligne est connue, et la page reste valable hors connexion (service worker), ce qu'un
 * nonce par requête ne permet pas. Tout autre script en ligne est refusé par le navigateur.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('../.next/server', import.meta.url));
const INLINE = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g;
const MARK = 'http-equiv="Content-Security-Policy"';

const pages = (await readdir(server, { recursive: true })).filter((f) => f.endsWith('.html'));
if (pages.length === 0) throw new Error('CSP : aucune page compilée trouvée.');

for (const page of pages) {
  const file = join(server, page);
  const html = await readFile(file, 'utf8');
  if (html.includes(MARK)) continue;
  const hashes = [...html.matchAll(INLINE)].map(
    ([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`,
  );
  const policy = ["script-src 'self'", ...new Set(hashes)].join(' ');
  // En tête de page : la règle ne vaut que pour les scripts qui la suivent.
  const next = html.replace(/<head[^>]*>/, (head) => `${head}<meta ${MARK} content="${policy}"/>`);
  if (next === html) throw new Error(`CSP : pas de <head> dans ${page}.`);
  await writeFile(file, next);
}
console.log(`CSP : ${pages.length} pages.`);
