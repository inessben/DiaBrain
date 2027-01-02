/**
 * Catalogue matériel DT1 : dispositifs, caractéristiques, versions, compatibilités et
 * disponibilités par pays.
 *
 * Règle absolue : **aucun fait sans source**. Chaque appareil, caractéristique, version,
 * compatibilité et disponibilité cite une source (fabricant, autorité de santé, régulateur…)
 * consultée à une date donnée. L'absence de donnée se lit « inconnu », jamais « compatible »
 * ni « incompatible ». Les données sont relues par un professionnel avant publication
 * (`reviewStatus`).
 */
import { z } from 'zod';
import { isCountryCode } from './regions.js';
import { dateSchema } from './schemas/common.js';
import { SUPPLY_CATEGORIES } from './schemas/stock.js';

export const DEVICE_KINDS = [
  'cgm-sensor',
  'bg-meter',
  'cgm-reader',
  'insulin-pump',
  'patch-pump',
  'smart-pen',
  'pen-cap',
  'aid-algorithm',
  'app',
  'accessory',
  'consumable',
] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

export const DEVICE_KIND_LABELS: Record<DeviceKind, string> = {
  'cgm-sensor': 'Capteur de glucose',
  'bg-meter': 'Lecteur de glycémie',
  'cgm-reader': 'Lecteur de capteur',
  'insulin-pump': 'Pompe à insuline',
  'patch-pump': 'Pompe patch',
  'smart-pen': 'Stylo connecté',
  'pen-cap': 'Capuchon connecté',
  'aid-algorithm': 'Système automatisé (boucle)',
  app: 'Application',
  accessory: 'Accessoire',
  consumable: 'Consommable',
};

/** UNVERIFIED : sans source, jamais affiché. DRAFT : sourcé, relecture en attente. */
export const REVIEW_STATUSES = ['unverified', 'draft', 'reviewed'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const SOURCE_KINDS = [
  'manufacturer',
  'regulator',
  'health-authority',
  'clinical',
  'other',
] as const;

export const AVAILABILITY_STATUSES = [
  'available',
  'not-available',
  'announced',
  'discontinued',
] as const;
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number];

export const COMPATIBILITY_STATUSES = ['compatible', 'incompatible'] as const;
export const VERSION_TYPES = ['hardware', 'firmware', 'software', 'app'] as const;

/** Caractéristiques reconnues (logistique et usage, jamais de paramètre thérapeutique). */
export const SPEC_KEYS = {
  wearDays: { label: 'Durée de port', unit: 'jours' },
  gracePeriodHours: { label: 'Période de grâce', unit: 'heures' },
  warmupMinutes: { label: 'Préchauffage', unit: 'minutes' },
  readingIntervalMinutes: { label: 'Fréquence des mesures', unit: 'minutes' },
  fingerstickCalibration: { label: 'Calibration capillaire requise', unit: null },
  minAgeYears: { label: 'Âge minimal indiqué', unit: 'ans' },
  doseMemory: { label: 'Mémoire des injections', unit: 'injections' },
  connectivity: { label: 'Connexion', unit: null },
  tubing: { label: 'Tubulure', unit: null },
  phoneRequirement: { label: 'Téléphone requis', unit: null },
  separateTransmitter: { label: 'Transmetteur séparé', unit: null },
} as const;
export type SpecKey = keyof typeof SPEC_KEYS;
const SPEC_KEY_LIST = Object.keys(SPEC_KEYS) as [SpecKey, ...SpecKey[]];

export const countryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isCountryCode, 'Code pays ISO 3166-1 alpha-2 inconnu.');

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Identifiant en kebab-case.');
const isoDate = dateSchema;
const sourceRef = slug.describe('Identifiant d’une source du jeu de données');

/** Jeu de données du catalogue (fichier versionné, relu par revue de code, puis importé). */
export const catalogDatasetSchema = z.object({
  version: z.literal(1),
  sources: z
    .array(
      z.object({
        id: slug,
        title: z.string().min(3).max(300),
        publisher: z.string().min(2).max(200),
        url: z.url().refine((u) => u.startsWith('https://'), 'Source en HTTPS uniquement.'),
        kind: z.enum(SOURCE_KINDS),
        publishedAt: isoDate.optional(),
        accessedAt: isoDate,
      }),
    )
    .min(1),
  items: z.array(
    z.object({
      id: slug,
      kind: z.enum(DEVICE_KINDS),
      brand: z.string().min(1).max(100),
      model: z.string().min(1).max(150),
      manufacturer: z.string().min(1).max(150).optional(),
      /** Catégorie de stock correspondante (pour relier un consommable au catalogue). */
      supplyCategory: z.enum(SUPPLY_CATEGORIES),
      description: z.string().max(1000).optional(),
      reviewStatus: z.enum(['draft', 'reviewed']),
      source: sourceRef,
      discontinuedAt: isoDate.optional(),
      specs: z
        .array(
          z.object({
            key: z.enum(SPEC_KEY_LIST),
            value: z.union([z.string().min(1).max(200), z.number(), z.boolean()]),
            source: sourceRef,
          }),
        )
        .default([]),
      versions: z
        .array(
          z.object({
            type: z.enum(VERSION_TYPES),
            version: z.string().min(1).max(50),
            releasedAt: isoDate.optional(),
            notes: z.string().max(500).optional(),
            source: sourceRef,
          }),
        )
        .default([]),
      availability: z
        .array(
          z.object({
            country: countryCodeSchema,
            status: z.enum(AVAILABILITY_STATUSES),
            notes: z.string().max(500).optional(),
            source: sourceRef,
          }),
        )
        .default([]),
    }),
  ),
  compatibilities: z.array(
    z.object({
      a: slug,
      b: slug,
      /** Troisième élément du système (ex. l'algorithme qui relie pompe et capteur). */
      via: slug.optional(),
      status: z.enum(COMPATIBILITY_STATUSES),
      /** Pays couverts par la source ; vide : la source ne restreint pas géographiquement. */
      countries: z.array(countryCodeSchema).default([]),
      /** La source précise que la compatibilité varie selon les pays sans les lister. */
      regionalVariations: z.boolean().default(false),
      minVersionA: z.string().max(50).optional(),
      minVersionB: z.string().max(50).optional(),
      validFrom: isoDate.optional(),
      validUntil: isoDate.optional(),
      notes: z.string().max(500).optional(),
      reviewStatus: z.enum(['draft', 'reviewed']),
      source: sourceRef,
    }),
  ),
});
export type CatalogDataset = z.infer<typeof catalogDatasetSchema>;

/**
 * Contrôles qui dépassent le schéma : références existantes, unicité, cohérence.
 * Retourne la liste des erreurs (vide si le jeu de données est importable).
 */
export function validateCatalogDataset(data: CatalogDataset): string[] {
  const errors: string[] = [];
  const sources = new Set<string>();
  for (const s of data.sources) {
    if (sources.has(s.id)) errors.push(`Source en double : ${s.id}`);
    sources.add(s.id);
  }
  const used = new Set<string>();
  const ref = (id: string, where: string) => {
    used.add(id);
    if (!sources.has(id)) errors.push(`${where} : source inconnue « ${id} »`);
  };

  const items = new Set<string>();
  const brandModels = new Set<string>();
  for (const item of data.items) {
    if (items.has(item.id)) errors.push(`Appareil en double : ${item.id}`);
    items.add(item.id);
    const bm = `${item.brand}|${item.model}`.toLowerCase();
    if (brandModels.has(bm))
      errors.push(`Marque et modèle en double : ${item.brand} ${item.model}`);
    brandModels.add(bm);
    ref(item.source, item.id);
    const specKeys = new Set<string>();
    for (const s of item.specs) {
      if (specKeys.has(s.key)) errors.push(`${item.id} : caractéristique en double ${s.key}`);
      specKeys.add(s.key);
      ref(s.source, `${item.id}.${s.key}`);
    }
    const versions = new Set<string>();
    for (const v of item.versions) {
      const k = `${v.type}|${v.version}`;
      if (versions.has(k)) errors.push(`${item.id} : version en double ${v.version}`);
      versions.add(k);
      ref(v.source, `${item.id} version ${v.version}`);
    }
    const countries = new Set<string>();
    for (const a of item.availability) {
      if (countries.has(a.country))
        errors.push(`${item.id} : disponibilité en double ${a.country}`);
      countries.add(a.country);
      ref(a.source, `${item.id} disponibilité ${a.country}`);
    }
  }

  const pairs = new Set<string>();
  for (const c of data.compatibilities) {
    const where = `compatibilité ${c.a} ↔ ${c.b}`;
    for (const id of [c.a, c.b, ...(c.via ? [c.via] : [])]) {
      if (!items.has(id)) errors.push(`${where} : appareil inconnu « ${id} »`);
    }
    if (c.a === c.b || c.via === c.a || c.via === c.b)
      errors.push(`${where} : éléments identiques`);
    const key = [[c.a, c.b].sort().join('|'), c.via ?? '', c.source].join('#');
    if (pairs.has(key)) errors.push(`${where} : en double`);
    pairs.add(key);
    if (c.validFrom && c.validUntil && c.validUntil < c.validFrom) {
      errors.push(`${where} : période de validité inversée`);
    }
    ref(c.source, where);
  }

  for (const s of sources) if (!used.has(s)) errors.push(`Source jamais utilisée : ${s}`);
  return errors;
}

/** Compare deux versions « 7.10 » / « 7.7.1 » numériquement ; null si non comparables. */
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string) =>
    /^\d+(\.\d+)*$/.test(v.trim()) ? v.trim().split('.').map(Number) : null;
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

export type CompatibilityVerdict =
  | 'compatible'
  | 'incompatible'
  /** Compatible selon la source, sous réserve d'une version que l'on ne connaît pas. */
  | 'version-to-confirm'
  /** Version connue mais inférieure au minimum indiqué par la source. */
  | 'version-too-old'
  /** Aucune source : ni compatible ni incompatible. */
  | 'unknown';

export interface CompatibilityFact {
  aId: string;
  bId: string;
  viaId?: string | null;
  status: 'compatible' | 'incompatible';
  countries: readonly string[];
  regionalVariations?: boolean;
  minVersionA?: string | null;
  minVersionB?: string | null;
  validFrom?: Date | null;
  validUntil?: Date | null;
}

export interface CompatibilityContext {
  /** Pays de l'utilisateur ; sans pays, les restrictions géographiques restent à vérifier. */
  country?: string | null;
  /** Versions logicielles connues, par appareil. */
  versions?: ReadonlyMap<string, string>;
  now?: Date;
}

export interface CompatibilityAssessment {
  verdict: CompatibilityVerdict;
  /** La source couvre-t-elle le pays ? `unknown` : pays non renseigné ou non couvert. */
  country: 'covered' | 'not-covered' | 'unrestricted' | 'unknown';
  fact: CompatibilityFact | null;
}

/**
 * Évalue la compatibilité de deux appareils à partir des seuls faits sourcés.
 * Une source limitée à d'autres pays ne vaut ni oui ni non pour le pays de l'utilisateur.
 */
export function assessCompatibility(
  x: string,
  y: string,
  facts: readonly CompatibilityFact[],
  ctx: CompatibilityContext = {},
): CompatibilityAssessment[] {
  const now = ctx.now ?? new Date();
  const matching = facts.filter(
    (f) => (f.aId === x && f.bId === y) || (f.aId === y && f.bId === x),
  );
  if (matching.length === 0) return [{ verdict: 'unknown', country: 'unknown', fact: null }];

  return matching.map((f) => {
    const country: CompatibilityAssessment['country'] =
      f.countries.length === 0
        ? f.regionalVariations
          ? 'unknown'
          : 'unrestricted'
        : !ctx.country
          ? 'unknown'
          : f.countries.includes(ctx.country)
            ? 'covered'
            : 'not-covered';
    const active = (!f.validFrom || f.validFrom <= now) && (!f.validUntil || f.validUntil > now);
    if (!active) {
      // Une compatibilité expirée n'est plus garantie ; une incompatibilité future ne l'est pas encore.
      return { verdict: 'unknown', country, fact: f };
    }
    if (country === 'not-covered') return { verdict: 'unknown', country, fact: f };
    if (f.status === 'incompatible') return { verdict: 'incompatible', country, fact: f };

    let verdict: CompatibilityVerdict = 'compatible';
    for (const [id, min] of [
      [f.aId, f.minVersionA],
      [f.bId, f.minVersionB],
    ] as const) {
      if (!min) continue;
      const known = ctx.versions?.get(id);
      const cmp = known ? compareVersions(known, min) : null;
      if (cmp === null) verdict = verdict === 'version-too-old' ? verdict : 'version-to-confirm';
      else if (cmp < 0) verdict = 'version-too-old';
    }
    return { verdict, country, fact: f };
  });
}

/** Statut de disponibilité dans un pays : `unknown` sans source pour ce pays. */
export function availabilityIn(
  availability: readonly { country: string; status: AvailabilityStatus }[],
  country: string | null | undefined,
): AvailabilityStatus | 'unknown' {
  if (!country) return 'unknown';
  return availability.find((a) => a.country === country)?.status ?? 'unknown';
}

/** Équipement personnalisé (hors catalogue) ou appareil du catalogue, pour un profil. */
export const profileDeviceSchema = z.object({
  catalogItemId: z.string().min(1).optional(),
  kind: z.enum(DEVICE_KINDS).optional(),
  brand: z.string().trim().min(1).max(100).optional(),
  model: z.string().trim().min(1).max(150).optional(),
  /** Version logicielle ou firmware lue sur l'appareil par l'utilisateur. */
  softwareVersion: z.string().trim().min(1).max(50).optional(),
  startedAt: dateSchema.optional(),
  endedAt: dateSchema.optional(),
  notes: z.string().trim().max(2000).optional(),
});
export type ProfileDeviceInput = z.infer<typeof profileDeviceSchema>;

export const PROFILE_DEVICE_RULE =
  'Choisissez un appareil du catalogue, ou décrivez un équipement personnalisé (type, marque et modèle).';

export const profileDeviceCreateSchema = profileDeviceSchema.refine(
  (d) => Boolean(d.catalogItemId) !== Boolean(d.kind && d.brand && d.model),
  { message: PROFILE_DEVICE_RULE },
);

export const regionChoiceSchema = z.object({ country: countryCodeSchema });
