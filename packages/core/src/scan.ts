/**
 * Brain Scan : structuration d'un document à partir de son texte (OCR fait sur l'appareil).
 *
 * Règles volontairement prudentes :
 *  - on n'extrait que de la logistique : type de document, dates, consommables et nombre de
 *    boîtes / unités ;
 *  - aucune posologie n'est extraite : les nombres suivis d'une unité de dose (UI, U, mg, ml…)
 *    sont ignorés, et pour l'insuline seul un conditionnement explicite (stylos, flacons,
 *    cartouches) est retenu ;
 *  - le résultat est une **proposition** que l'utilisateur relit avant de l'appliquer.
 */
import type { DocumentKind } from './schemas/vault.js';
import type { SupplyCategory } from './schemas/stock.js';

export const SCAN_RESULT_VERSION = 1;

export interface ScanSupplySuggestion {
  /** Ligne du document, nettoyée, telle qu'affichée à l'utilisateur. */
  label: string;
  category: SupplyCategory;
  /** Nombre d'unités ou de boîtes lu dans le document, s'il est explicite. */
  quantity?: number;
  /** Équipement du catalogue reconnu dans la ligne. */
  catalogItemId?: string;
  /** Consommable déjà présent dans le stock du profil, à réapprovisionner. */
  matchedSupplyItemId?: string;
}

export interface ScanResult {
  version: number;
  detectedKind?: DocumentKind;
  issuedAt?: string;
  expiresAt?: string;
  supplies: ScanSupplySuggestion[];
  /** Informations pour l'utilisateur (jamais d'interprétation médicale). */
  notes: string[];
}

export interface ScanContext {
  catalog?: readonly { id: string; brand: string; model: string; category: SupplyCategory }[];
  supplies?: readonly {
    id: string;
    name: string;
    category: SupplyCategory;
    catalogItemId?: string | null;
  }[];
}

const KIND_RULES: readonly [DocumentKind, RegExp][] = [
  ['school-plan', /projet d['’]accueil individualis|\bPAI\b/i],
  ['travel-certificate', /certificat\b.*\b(voyage|transport|a[ée]rien)|travel certificate/i],
  ['prescription', /\bordonnance\b|\bprescription\b|\bQSP\b|renouvel/i],
  ['lab-result', /\blaboratoire\b|\bbiologie\b|r[ée]sultats? d['’]analyse/i],
  ['insurance', /\bmutuelle\b|\bassurance\b|carte vitale|attestation de droits/i],
  ['medical-report', /compte[- ]rendu|courrier m[ée]dical|\bconsultation\b/i],
];

const CATEGORY_RULES: readonly [SupplyCategory, RegExp][] = [
  ['sensor', /\bcapteurs?\b|\bsensors?\b|\bCGM\b|\bMCG\b/i],
  [
    'pump-consumable',
    /\bcath[ée]ters?\b|\br[ée]servoirs?\b|\bpods?\b|set de perfusion|tubulures?/i,
  ],
  ['pen-needle', /\baiguilles?\b/i],
  ['test-strip', /\bbandelettes?\b/i],
  ['lancet', /\blancettes?\b/i],
  ['hypo-kit', /\bglucagon\b|\bresucrage\b|\bbaqsimi\b/i],
  ['insulin', /\binsuline\b|\bstylos?\b.*\binsuline\b/i],
];

/** Nombres suivis d'une unité de dose ou de volume : jamais extraits. */
const DOSE_UNITS = /^\s*(UI|U\b|unit[ée]s? d['’]insuline|mg|mcg|µg|ml|mL|g\b|%)/i;
const PACKAGING =
  /(bo[iî]tes?|unit[ée]s?|capteurs?|cath[ée]ters?|r[ée]servoirs?|pods?|aiguilles?|bandelettes?|lancettes?|stylos?|flacons?|cartouches?|kits?|sets?)\b/i;
const INSULIN_PACKAGING = /^(stylos?|flacons?|cartouches?|bo[iî]tes?)$/i;

const MONTHS: Record<string, number> = {
  janvier: 1,
  février: 2,
  fevrier: 2,
  mars: 3,
  avril: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  août: 8,
  aout: 8,
  septembre: 9,
  octobre: 10,
  novembre: 11,
  décembre: 12,
  decembre: 12,
};

interface FoundDate {
  date: Date;
  index: number;
}

function validDate(y: number, m: number, d: number): Date | null {
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d && y >= 1990 && y <= 2100
    ? date
    : null;
}

function findDates(text: string): FoundDate[] {
  const found: FoundDate[] = [];
  const patterns: [RegExp, (m: RegExpExecArray) => Date | null][] = [
    [/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/g, (m) => validDate(+m[3]!, +m[2]!, +m[1]!)],
    [/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => validDate(+m[1]!, +m[2]!, +m[3]!)],
    [
      /\b(\d{1,2})(?:er)?\s+(janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre)\s+(\d{4})\b/gi,
      (m) => validDate(+m[3]!, MONTHS[m[2]!.toLowerCase()] ?? 0, +m[1]!),
    ],
  ];
  for (const [re, toDate] of patterns) {
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const date = toDate(m);
      if (date && !found.some((f) => f.index === m!.index)) found.push({ date, index: m.index });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

const EXPIRY_HINT =
  /(valable|valide|validit[ée]|expir|jusqu['’]au|fin de|date limite)[^\n]{0,40}$/i;
const ISSUE_HINT = /(fait le|d[ée]livr[ée]e? le|[ée]tabli[e]? le|date\s*:|\ble)\s*$/i;

function pickDates(text: string, dates: FoundDate[]) {
  let issuedAt: Date | undefined;
  let expiresAt: Date | undefined;
  for (const { date, index } of dates) {
    const before = text.slice(Math.max(0, index - 50), index);
    if (!expiresAt && EXPIRY_HINT.test(before)) expiresAt = date;
    else if (!issuedAt && ISSUE_HINT.test(before)) issuedAt = date;
  }
  // À défaut d'indice, la première date non attribuée est la date du document.
  issuedAt ??= dates.find((d) => d.date !== expiresAt)?.date;
  if (issuedAt && expiresAt && expiresAt < issuedAt) expiresAt = undefined;
  return { issuedAt, expiresAt };
}

function quantityIn(line: string, category: SupplyCategory): number | undefined {
  const re = /(?:\bx\s*)?(\d{1,4})(?=\s*([^\d\s][^\s]*))/gi;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const after = line.slice(m.index + m[0].length);
    if (DOSE_UNITS.test(after)) continue;
    const word = /^\s*([^\s,.;:()]+)/.exec(after)?.[1] ?? '';
    if (category === 'insulin' ? !INSULIN_PACKAGING.test(word) : !PACKAGING.test(word)) continue;
    const n = Number(m[1]);
    if (n > 0 && n <= 1000) return n;
  }
  const times = /\bx\s*(\d{1,3})\b/i.exec(line);
  if (times && category !== 'insulin') return Number(times[1]);
  return undefined;
}

/**
 * Retire d'un libellé toute posologie (« 24 UI le soir », « 2 mg/kg ») et ce qui la suit
 * jusqu'au séparateur : le libellé proposé ne contient que le produit et le conditionnement.
 */
const DOSE_EXPRESSION =
  /\b\d+(?:[.,]\d+)?\s*(?:UI|U|unit[ée]s? d['’]insuline|mg|mcg|µg|ml|mL)(?![\p{L}])[^,;]*/giu;

export function stripDoses(line: string): string {
  return line
    .replace(DOSE_EXPRESSION, '')
    .replace(/[\s,;:–-]+$/u, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Analyse le texte d'un document et propose une structuration à faire valider. */
export function analyzeDocumentText(text: string, context: ScanContext = {}): ScanResult {
  const clean = text.replace(/\r/g, '').slice(0, 50_000);
  const detectedKind = KIND_RULES.find(([, re]) => re.test(clean))?.[0];
  const { issuedAt, expiresAt } = pickDates(clean, findDates(clean));

  const supplies: ScanSupplySuggestion[] = [];
  const catalog = context.catalog ?? [];
  for (const raw of clean.split('\n')) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (line.length < 3 || line.length > 200) continue;
    const n = normalize(line);
    const catalogItem =
      catalog.find((c) => n.includes(normalize(c.model)) && n.includes(normalize(c.brand))) ??
      catalog.find((c) => normalize(c.model).length >= 4 && n.includes(normalize(c.model)));
    const category = catalogItem?.category ?? CATEGORY_RULES.find(([, re]) => re.test(line))?.[0];
    if (!category) continue;
    if (supplies.some((s) => normalize(s.label) === n)) continue;

    const label = stripDoses(line);
    if (!label) continue;
    const suggestion: ScanSupplySuggestion = { label, category };
    const quantity = quantityIn(line, category);
    if (quantity !== undefined) suggestion.quantity = quantity;
    if (catalogItem) suggestion.catalogItemId = catalogItem.id;
    const existing =
      context.supplies?.find((s) => catalogItem && s.catalogItemId === catalogItem.id) ??
      context.supplies?.find((s) => s.category === category && n.includes(normalize(s.name)));
    if (existing) suggestion.matchedSupplyItemId = existing.id;
    supplies.push(suggestion);
  }

  const notes: string[] = [];
  if (supplies.some((s) => s.category === 'insulin')) {
    notes.push(
      'Pour l’insuline, seul le conditionnement est repris. Les doses ne sont jamais extraites.',
    );
  }
  if (!detectedKind && supplies.length === 0 && !issuedAt) {
    notes.push('Aucune information reconnue : vérifiez la qualité de la photo ou du fichier.');
  }

  return {
    version: SCAN_RESULT_VERSION,
    ...(detectedKind && { detectedKind }),
    ...(issuedAt && { issuedAt: issuedAt.toISOString() }),
    ...(expiresAt && { expiresAt: expiresAt.toISOString() }),
    supplies: supplies.slice(0, 50),
    notes,
  };
}
