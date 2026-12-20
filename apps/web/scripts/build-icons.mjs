/**
 * Icônes PNG (PWA, iOS, Android) tirées de `public/icon.svg`. À relancer quand le logo définitif
 * remplacera l'icône provisoire : pnpm --filter @diabrain/web icons
 */
import { mkdir, readFile } from 'node:fs/promises';
import sharp from 'sharp';

const pub = new URL('../public/', import.meta.url);
const mobile = new URL('../../mobile/assets/', import.meta.url);
const svg = await readFile(new URL('icon.svg', pub), 'utf8');
// Iconographie masquée par le système (Android, iOS) : fond plein, sans coins arrondis.
const full = svg.replace('rx="112"', 'rx="0"');
// Zone sûre des icônes masquables : le dessin tient dans les 66 % centraux.
const inner = full.replace(/<rect[^>]*\/>/, '').replace(/<\/?svg[^>]*>/g, '');
const safe = (background) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${background}<g transform="translate(87 87) scale(.66)">${inner}</g></svg>`;
const blue = '<rect width="512" height="512" fill="#1f48c7"/>';

const png = (source, size, dir, name) =>
  sharp(Buffer.from(source), { density: 300 })
    .resize(size, size)
    .png()
    .toFile(new URL(name, dir).pathname.replace(/^\/([A-Z]:)/, '$1'));

await mkdir(mobile, { recursive: true });
await Promise.all([
  png(svg, 192, pub, 'icon-192.png'),
  png(svg, 512, pub, 'icon-512.png'),
  png(safe(blue), 512, pub, 'icon-maskable-512.png'),
  png(full, 180, pub, 'apple-touch-icon.png'),
  png(full, 1024, mobile, 'icon.png'),
  png(safe(''), 1024, mobile, 'adaptive-icon.png'),
  // Android n'utilise que la transparence de l'icône de notification : silhouette blanche.
  png(safe('').replaceAll('#f2a33a', '#ffffff'), 96, mobile, 'notification-icon.png'),
]);
