import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CatalogDatasetError,
  importCatalog,
  parseCatalogDataset,
} from '../services/catalog-import.js';
import { createTestApp, hasTestDb, signUp } from '../test/helpers.js';

const datasetFile = new URL('../../catalog/catalog.json', import.meta.url);
const loadDataset = async () => JSON.parse(await readFile(datasetFile, 'utf8'));

describe('jeu de données du catalogue (fichier versionné)', () => {
  it('est valide : chaque fait cite une source existante', async () => {
    const data = parseCatalogDataset(await loadDataset());
    expect(data.items.length).toBeGreaterThan(0);
    expect(data.sources.every((s) => s.url.startsWith('https://'))).toBe(true);
  });

  it('refuse un fait sans source', async () => {
    const data = await loadDataset();
    data.compatibilities.push({
      a: 'dexcom-g7',
      b: 'minimed-780g',
      status: 'compatible',
      reviewStatus: 'draft',
      source: 'source-inventee',
    });
    expect(() => parseCatalogDataset(data)).toThrow(CatalogDatasetError);
  });
});

describe.skipIf(!hasTestDb)('catalogue, régions et matériel', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
    await importCatalog(t.db, await loadDataset());
  });
  afterAll(() => t.close());

  const get = (url: string) => t.app.inject({ method: 'GET', url });

  it('liste les régions du monde et enregistre le pays choisi', async () => {
    const { regions } = (await get('/v1/regions?locale=fr')).json();
    expect(regions.map((r: { id: string }) => r.id)).toContain('europe');
    const u = await signUp(t.app);
    expect((await u.call('PUT', '/v1/me/region', { country: 'ZZ' })).statusCode).toBe(400);
    const set = await u.call('PUT', '/v1/me/region', { country: 'fr' });
    expect(set.json()).toEqual({ country: 'FR', countryName: 'France', region: 'europe' });
    expect((await u.call('GET', '/v1/me')).json().region).toMatchObject({ country: 'FR' });
  });

  it('expose chaque fait avec sa source et filtre par pays', async () => {
    const sensors = (await get('/v1/catalog?kind=cgm-sensor&country=US')).json().items;
    expect(sensors.every((i: { kind: string }) => i.kind === 'cgm-sensor')).toBe(true);
    expect(sensors[0].availability).toMatchObject({ country: 'US' });

    const availableUs = (await get('/v1/catalog?country=US&available=true')).json().items;
    expect(availableUs.map((i: { id: string }) => i.id)).toContain('omnipod-5');
    expect(availableUs.map((i: { id: string }) => i.id)).not.toContain('novopen-6');

    const pen = (await get('/v1/catalog/novopen-6?country=US')).json();
    expect(pen.availability.status).toBe('not-available');
    expect(pen.specs.find((s: { key: string }) => s.key === 'doseMemory')).toMatchObject({
      value: 800,
      source: { publisher: 'Novo Nordisk' },
    });
    // Pays sans source : inconnu, jamais supposé.
    expect((await get('/v1/catalog/novopen-6?country=JP')).json().availability.status).toBe(
      'unknown',
    );
  });

  it('ne transpose pas une compatibilité à un pays non couvert par la source', async () => {
    const pod = (id: string, country: string) =>
      get(`/v1/catalog/omnipod-5?country=${country}`).then((r) =>
        r.json().compatibilities.filter((c: { item: { id: string } }) => c.item.id === id),
      );
    const g7InFrance = await pod('dexcom-g7', 'FR');
    expect(g7InFrance.some((c: { verdict: string }) => c.verdict === 'compatible')).toBe(true);
    const libre3InFrance = await pod('freestyle-libre-3-plus', 'FR');
    expect(
      libre3InFrance.map((c: { verdict: string; countryCoverage: string }) => [
        c.verdict,
        c.countryCoverage,
      ]),
    ).toEqual([['unknown', 'not-covered']]);
  });

  it('masque un appareil sans source et un appareil retiré du fichier', async () => {
    await t.db.catalogItem.create({
      data: { brand: 'Inconnu', model: `Sans source ${Date.now()}`, category: 'OTHER' },
    });
    const all = (await get('/v1/catalog?q=Inconnu')).json().items;
    expect(all).toHaveLength(0);

    const data = await loadDataset();
    data.items = data.items.filter((i: { id: string }) => i.id !== 'glooko');
    data.compatibilities = data.compatibilities.filter(
      (c: { a: string; b: string }) => c.a !== 'glooko' && c.b !== 'glooko',
    );
    const report = await importCatalog(t.db, data);
    expect(report.hidden).toEqual(['glooko']);
    expect((await get('/v1/catalog/glooko')).statusCode).toBe(404);
    await importCatalog(t.db, await loadDataset());
    expect((await get('/v1/catalog/glooko')).statusCode).toBe(200);
  });

  it('Mon matériel : catalogue, équipement personnalisé et compatibilités sourcées', async () => {
    const u = await signUp(t.app, { plan: 'PLUS', db: t.db });
    await u.call('PUT', '/v1/me/region', { country: 'US' });
    const profileId = (await u.call('POST', '/v1/profiles', { firstName: 'Alex' })).json().id;
    const p = `/v1/profiles/${profileId}/devices`;

    const pump = await u.call('POST', p, {
      catalogItemId: 'tandem-tslim-x2',
      softwareVersion: '7.7',
    });
    expect(pump.statusCode).toBe(201);
    expect(pump.json()).toMatchObject({ kind: 'insulin-pump', brand: 'Tandem', custom: false });
    await u.call('POST', p, { catalogItemId: 'freestyle-libre-3-plus' });
    const custom = await u.call('POST', p, {
      kind: 'accessory',
      brand: 'Fait maison',
      model: 'Brassard de maintien',
    });
    expect(custom.json()).toMatchObject({ custom: true, kind: 'accessory' });
    expect((await u.call('POST', p, { brand: 'Incomplet' })).statusCode).toBe(400);
    expect((await u.call('POST', p, { catalogItemId: 'n-existe-pas' })).statusCode).toBe(404);
    expect((await u.call('PATCH', `${p}/${pump.json().id}`, { model: 'Autre' })).statusCode).toBe(
      400,
    );

    const check = async () => (await u.call('GET', `${p}/compatibility`)).json();
    let result = await check();
    expect(result.country).toBe('US');
    const pair = (r: typeof result, a: string, b: string) =>
      r.pairs.find((x: { labels: string[] }) => x.labels.includes(a) && x.labels.includes(b));
    // Pompe en 7.7 : la source exige 7.10 pour le Libre 3 Plus.
    expect(pair(result, 'Tandem t:slim X2', 'FreeStyle Libre 3 Plus')).toMatchObject({
      verdict: 'version-too-old',
      reason: 'sourced',
      evidence: [{ source: { id: 'tandem-libre-compat' } }],
    });
    // Équipement personnalisé : jamais déclaré compatible ni incompatible.
    expect(pair(result, 'Tandem t:slim X2', 'Fait maison Brassard de maintien')).toMatchObject({
      verdict: 'unknown',
      reason: 'custom-or-unlisted',
    });

    await u.call('PATCH', `${p}/${pump.json().id}`, { softwareVersion: '7.10' });
    result = await check();
    expect(pair(result, 'Tandem t:slim X2', 'FreeStyle Libre 3 Plus').verdict).toBe('compatible');

    // Dans un pays non couvert par la source : inconnu.
    const fr = (await u.call('GET', `${p}/compatibility?country=FR`)).json();
    expect(pair(fr, 'Tandem t:slim X2', 'FreeStyle Libre 3 Plus').verdict).toBe('unknown');

    const timeline = (
      await u.call('GET', `/v1/profiles/${profileId}/timeline?feature=equipment-catalog`)
    ).json();
    expect(timeline.events.map((e: { title: string }) => e.title)).toContain(
      'Équipement personnalisé ajouté : Fait maison Brassard de maintien',
    );

    // Mon Brain suggère de reporter le matériel porté sur la carte d'urgence.
    await u.call('PUT', `/v1/profiles/${profileId}/emergency-card`, {
      displayName: 'Alex',
      equipment: ['Tandem t:slim X2'],
    });
    const brain = (await u.call('GET', `/v1/profiles/${profileId}/brain`)).json();
    expect(brain.emergencyCard.suggestedEquipment).toEqual([
      'FreeStyle Libre 3 Plus',
      'Fait maison Brassard de maintien',
    ]);
  });
});
