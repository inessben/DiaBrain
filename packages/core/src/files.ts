import type { VAULT_MIME_TYPES } from './schemas/vault.js';

/**
 * Reconnaissance du type réel d'un fichier par sa signature (« magic bytes »), sans se fier
 * à l'extension ni au type déclaré. Partagée : l'appareil peut refuser un fichier avant
 * l'envoi, le serveur revérifie après l'envoi (DiaVault).
 */
export type VaultMimeType = (typeof VAULT_MIME_TYPES)[number];

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/** Marques ISO-BMFF des images HEIF/HEIC. */
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

export function detectFileType(bytes: Uint8Array): VaultMimeType | null {
  if (bytes.length >= 5 && ascii(bytes, 0, 5) === '%PDF-') return 'application/pdf';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)
  )
    return 'image/png';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP')
    return 'image/webp';
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp' && HEIF_BRANDS.has(ascii(bytes, 8, 12)))
    return 'image/heic';
  return null;
}

/**
 * Contenu actif d'un PDF (JavaScript, lancement d'application, fichiers joints, formulaires
 * qui soumettent des données) : refusé dans DiaVault, qui ne stocke que des documents.
 * Heuristique sur les noms d'objets PDF : complétée côté serveur par l'antivirus.
 */
const PDF_ACTIVE = /\/(JavaScript|JS|Launch|EmbeddedFile|SubmitForm|ImportData|RichMedia|XFA)\b/;

export function pdfHasActiveContent(bytes: Uint8Array): boolean {
  // latin1 : un octet = un caractère, les noms d'objets restent lisibles.
  let text = '';
  for (let i = 0; i < bytes.length; i += 65_536) {
    text += String.fromCharCode(...bytes.subarray(i, Math.min(i + 65_536, bytes.length)));
  }
  return PDF_ACTIVE.test(text);
}

/** Motifs de rejet d'un fichier (codes stables, affichés par les clients). */
export const FILE_REJECTION_REASONS = [
  'unknown-type',
  'type-mismatch',
  'active-content',
  'malware',
  'size-mismatch',
  'checksum-mismatch',
  'missing',
] as const;
export type FileRejectionReason = (typeof FILE_REJECTION_REASONS)[number];
