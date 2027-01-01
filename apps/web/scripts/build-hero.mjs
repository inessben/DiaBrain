/**
 * Photo de l'accueil, recadrée, allégée et sans métadonnées. À relancer si la photo change :
 * node apps/web/scripts/build-hero.mjs chemin/vers/photo.jpg
 */
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const source = process.argv[2];
if (!source) throw new Error('Indiquez le chemin de la photo.');

const { width, height } = await sharp(source).metadata();
// Le parquet du bas n'apporte rien : on garde les visages, le tapis et la lumière du haut.
const photo = sharp(source).extract({ left: 0, top: 0, width, height: Math.round(height * 0.88) });
const out = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url));

await Promise.all(
  [800, 1600, 2560].flatMap((w) => [
    photo
      .clone()
      .resize(w)
      .avif({ quality: 52 })
      .toFile(out(`accueil-${w}.avif`)),
    photo
      .clone()
      .resize(w)
      .webp({ quality: 74 })
      .toFile(out(`accueil-${w}.webp`)),
  ]),
);

/**
 * Cadrages de la même photo pour le reste de l'accueil, en fractions de l'image :
 * [gauche, haut, largeur, hauteur], puis les largeurs produites.
 */
const CROPS = {
  'photo-parent': [
    [0.068, 0.153, 0.293, 0.56],
    [700, 1400],
  ],
  'photo-jeu': [
    [0.463, 0.249, 0.3145, 0.601],
    [700, 1400],
  ],
  'photo-salon': [
    [0.43, 0.14, 0.42, 0.36],
    [1000, 1800],
  ],
  'photo-tapis': [
    [0.463, 0.383, 0.46, 0.4],
    [1000, 1800],
  ],
  'photo-famille': [
    [0.11, 0.15, 0.45, 0.4],
    [1000, 1800],
  ],
  'photo-crayons': [
    [0.38, 0.62, 0.34, 0.26],
    [1000, 1800],
  ],
};

await Promise.all(
  Object.entries(CROPS).flatMap(([name, [[left, top, w, h], sizes]]) => {
    const crop = sharp(source).extract({
      left: Math.round(left * width),
      top: Math.round(top * height),
      width: Math.round(w * width),
      height: Math.round(h * height),
    });
    return sizes.flatMap((size) => [
      crop
        .clone()
        .resize(size)
        .avif({ quality: 52 })
        .toFile(out(`${name}-${size}.avif`)),
      crop
        .clone()
        .resize(size)
        .webp({ quality: 74 })
        .toFile(out(`${name}-${size}.webp`)),
    ]);
  }),
);
