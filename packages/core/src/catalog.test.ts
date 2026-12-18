import { describe, expect, it } from 'vitest';
import {
  COUNTRY_CODES,
  assessCompatibility,
  availabilityIn,
  catalogDatasetSchema,
  compareVersions,
  countryName,
  profileDeviceCreateSchema,
  regionDirectory,
  regionOf,
  validateCatalogDataset,
  type CompatibilityFact,
} from './index.js';

describe('régions du monde', () => {
  it('rattache chaque pays à une seule région', () => {
    expect(COUNTRY_CODES.length).toBeGreaterThan(240);
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    expect(regionOf('fr')).toBe('europe');
    expect(regionOf('MA')).toBe('africa');
    expect(regionOf('ZZ')).toBeNull();
  });

  it('nomme les pays dans la langue choisie', () => {
    expect(countryName('DE', 'fr')).toBe('Allemagne');
    const europe = regionDirectory('fr').find((r) => r.id === 'europe')!;
    expect(europe.countries.map((c) => c.code)).toContain('FR');
  });
});

const source = {
  id: 'fab',
  title: 'Notice',
  publisher: 'Fabricant',
  url: 'https://example.org/notice',
  kind: 'manufacturer',
  accessedAt: '2026-12-01',
};
const item = (id: string) => ({
  id,
  kind: 'cgm-sensor',
  brand: 'Marque',
  model: id,
  supplyCategory: 'sensor',
  reviewStatus: 'draft',
  source: 'fab',
});

describe('jeu de données du catalogue', () => {
  it('refuse un fait sans source connue', () => {
    const data = catalogDatasetSchema.parse({
      version: 1,
      sources: [source],
      items: [
        item('a'),
        {
          ...item('b'),
          availability: [{ country: 'FR', status: 'available', source: 'inventee' }],
        },
      ],
      compatibilities: [
        { a: 'a', b: 'c', status: 'compatible', reviewStatus: 'draft', source: 'fab' },
      ],
    });
    expect(validateCatalogDataset(data)).toEqual([
      'b disponibilité FR : source inconnue « inventee »',
      'compatibilité a ↔ c : appareil inconnu « c »',
    ]);
  });

  it('refuse une source non HTTPS, un pays inconnu ou une caractéristique inconnue', () => {
    const bad = (patch: object) =>
      catalogDatasetSchema.safeParse({
        version: 1,
        sources: [source],
        items: [],
        compatibilities: [],
        ...patch,
      }).success;
    expect(bad({ sources: [{ ...source, url: 'http://example.org' }] })).toBe(false);
    expect(
      bad({
        items: [
          { ...item('a'), availability: [{ country: 'XX', status: 'available', source: 'fab' }] },
        ],
      }),
    ).toBe(false);
    expect(
      bad({ items: [{ ...item('a'), specs: [{ key: 'doseInsuline', value: 1, source: 'fab' }] }] }),
    ).toBe(false);
  });
});

describe('compatibilités', () => {
  const now = new Date('2026-12-18');
  const fact = (f: Partial<CompatibilityFact>): CompatibilityFact => ({
    aId: 'pompe',
    bId: 'capteur',
    status: 'compatible',
    countries: [],
    ...f,
  });

  it('compare les versions numériquement', () => {
    expect(compareVersions('7.10', '7.7')).toBe(1);
    expect(compareVersions('7.7', '7.7.0')).toBe(0);
    expect(compareVersions('beta', '1')).toBeNull();
  });

  it('dit « inconnu » sans source, jamais compatible ni incompatible', () => {
    expect(assessCompatibility('pompe', 'stylo', [fact({})], { now })).toEqual([
      { verdict: 'unknown', country: 'unknown', fact: null },
    ]);
  });

  it('ne transpose pas une source à un autre pays', () => {
    const f = fact({ countries: ['US'] });
    expect(assessCompatibility('capteur', 'pompe', [f], { country: 'US', now })[0]).toMatchObject({
      verdict: 'compatible',
      country: 'covered',
    });
    expect(assessCompatibility('pompe', 'capteur', [f], { country: 'FR', now })[0]).toMatchObject({
      verdict: 'unknown',
      country: 'not-covered',
    });
  });

  it('tient compte des versions logicielles et des dates', () => {
    const f = fact({ minVersionA: '7.10' });
    const verdict = (versions?: Map<string, string>) =>
      assessCompatibility('pompe', 'capteur', [f], { now, versions })[0]!.verdict;
    expect(verdict()).toBe('version-to-confirm');
    expect(verdict(new Map([['pompe', '7.7']]))).toBe('version-too-old');
    expect(verdict(new Map([['pompe', '7.12']]))).toBe('compatible');

    const ended = fact({ status: 'incompatible', validFrom: new Date('2026-06-30') });
    expect(assessCompatibility('pompe', 'capteur', [ended], { now })[0]!.verdict).toBe(
      'incompatible',
    );
    expect(
      assessCompatibility('pompe', 'capteur', [ended], { now: new Date('2026-01-01') })[0]!.verdict,
    ).toBe('unknown');
  });

  it('signale une compatibilité qui varie selon les pays', () => {
    expect(
      assessCompatibility('pompe', 'capteur', [fact({ regionalVariations: true })], {
        country: 'FR',
        now,
      })[0],
    ).toMatchObject({ verdict: 'compatible', country: 'unknown' });
  });

  it('donne la disponibilité d’un pays, inconnue sans source', () => {
    const availability = [{ country: 'US', status: 'not-available' as const }];
    expect(availabilityIn(availability, 'US')).toBe('not-available');
    expect(availabilityIn(availability, 'FR')).toBe('unknown');
  });
});

describe('équipement du profil', () => {
  it('exige soit un appareil du catalogue, soit un équipement personnalisé complet', () => {
    expect(profileDeviceCreateSchema.safeParse({ catalogItemId: 'x' }).success).toBe(true);
    expect(
      profileDeviceCreateSchema.safeParse({ kind: 'accessory', brand: 'Maison', model: 'Étui' })
        .success,
    ).toBe(true);
    expect(profileDeviceCreateSchema.safeParse({ brand: 'Maison' }).success).toBe(false);
    expect(
      profileDeviceCreateSchema.safeParse({
        catalogItemId: 'x',
        kind: 'app',
        brand: 'a',
        model: 'b',
      }).success,
    ).toBe(false);
  });
});
