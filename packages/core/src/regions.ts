/**
 * Choix de la région dans le monde : l'utilisateur choisit son pays (ISO 3166-1 alpha-2),
 * la région en découle. Le pays filtre le catalogue (disponibilités, compatibilités).
 * Les noms de pays viennent d'`Intl.DisplayNames` (aucune liste de libellés à maintenir).
 */
export const WORLD_REGIONS = [
  'europe',
  'north-america',
  'latin-america',
  'africa',
  'middle-east',
  'asia',
  'oceania',
] as const;
export type WorldRegion = (typeof WORLD_REGIONS)[number];

export const REGION_LABELS: Record<WorldRegion, string> = {
  europe: 'Europe',
  'north-america': 'Amérique du Nord',
  'latin-america': 'Amérique latine et Caraïbes',
  africa: 'Afrique',
  'middle-east': 'Moyen-Orient',
  asia: 'Asie',
  oceania: 'Océanie',
};

const split = (codes: string) => codes.split(' ');

/** Codes ISO 3166-1 alpha-2 par région (chaînes séparées par des espaces). */
const COUNTRIES_BY_REGION: Record<WorldRegion, readonly string[]> = {
  europe: split(
    'AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE ' +
      'IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM ' +
      'UA VA XK',
  ),
  'north-america': split('BM CA GL PM US'),
  'latin-america': split(
    'AG AI AR AW BB BL BO BQ BR BS BZ CL CO CR CU CW DM DO EC FK GD GF GP GT GY ' +
      'HN HT JM KN KY LC MF MQ MS MX NI PA PE PR PY SR SV SX TC TT UY VC VE VG VI',
  ),
  africa: split(
    'AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EH ER ET GA GH GM GN GQ GW KE KM LR ' +
      'LS LY MA MG ML MR MU MW MZ NA NE NG RE RW SC SD SH SL SN SO SS ST SZ TD TG ' +
      'TN TZ UG YT ZA ZM ZW',
  ),
  'middle-east': split('AE BH EG IL IQ IR JO KW LB OM PS QA SA SY TR YE'),
  asia: split(
    'AF AM AZ BD BN BT CN GE HK ID IN IO JP KG KH KP KR KZ LA LK MM MN MO MV MY ' +
      'NP PH PK SG TH TJ TL TM TW UZ VN',
  ),
  oceania: split(
    'AS AU CC CK CX FJ FM GU KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV UM' + ' ' + 'VU WF WS',
  ),
};

const REGION_OF = new Map<string, WorldRegion>(
  WORLD_REGIONS.flatMap((r) => COUNTRIES_BY_REGION[r].map((c) => [c, r] as const)),
);

/** Codes pays pris en charge (ISO 3166-1 alpha-2, plus XK pour le Kosovo). */
export const COUNTRY_CODES: readonly string[] = [...REGION_OF.keys()].sort();

export function isCountryCode(code: string): boolean {
  return REGION_OF.has(code);
}

export function regionOf(country: string): WorldRegion | null {
  return REGION_OF.get(country.toUpperCase()) ?? null;
}

export function countriesOf(region: WorldRegion): readonly string[] {
  return COUNTRIES_BY_REGION[region];
}

/** Nom du pays dans la langue demandée (repli sur le code si l'environnement l'ignore). */
export function countryName(code: string, locale = 'fr'): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Régions et pays, triés par nom, pour l'écran de choix de la région. */
export function regionDirectory(locale = 'fr') {
  return WORLD_REGIONS.map((id) => ({
    id,
    label: REGION_LABELS[id],
    countries: COUNTRIES_BY_REGION[id]
      .map((code) => ({ code, name: countryName(code, locale) }))
      .sort((a, b) => a.name.localeCompare(b.name, locale)),
  }));
}
