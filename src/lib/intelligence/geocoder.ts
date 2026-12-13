import { haversineKm } from '@/lib/geo/math';
import type { Locale } from '@/lib/i18n';
import type { GeoPoint } from '@/types/trip';

export interface GeocodedPlace {
  name: string;
  region?: string;
  location: GeoPoint;
}

interface WellKnownPlace {
  name: string;
  region: string;
  lat: number;
  lng: number;
  radiusKm: number;
  aliases?: string[];
  regionAliases?: string[];
}

// Built-in offline fallback table for instant resolution even without network access
const WELL_KNOWN_PLACES: WellKnownPlace[] = [
  // Japan
  { name: 'Tokyo', region: 'Japan', lat: 35.6762, lng: 139.6503, radiusKm: 35, aliases: ['Tóquio', 'Tokio', 'Japão', 'Japón', 'Japon'] },
  { name: 'Hakone', region: 'Japan', lat: 35.2324, lng: 139.1069, radiusKm: 22, aliases: ['Japão', 'Japón', 'Japon'] },
  { name: 'Kyoto', region: 'Japan', lat: 35.0116, lng: 135.7681, radiusKm: 20, aliases: ['Quioto', 'Kioto', 'Japão', 'Japón', 'Japon'] },
  { name: 'Osaka', region: 'Japan', lat: 34.6937, lng: 135.5023, radiusKm: 22, aliases: ['Japão', 'Japón', 'Japon'] },
  { name: 'Nara', region: 'Japan', lat: 34.6851, lng: 135.8048, radiusKm: 15, aliases: ['Japão', 'Japón', 'Japon'] },
  // Italy
  { name: 'Venice', region: 'Italy', lat: 45.4408, lng: 12.3155, radiusKm: 20, aliases: ['Veneza', 'Venecia', 'Venise', 'Itália', 'Italia', 'Italie'] },
  { name: 'Florence', region: 'Italy', lat: 43.7696, lng: 11.2558, radiusKm: 18, aliases: ['Florença', 'Florencia', 'Itália', 'Italia', 'Italie'] },
  { name: 'Rome', region: 'Italy', lat: 41.9028, lng: 12.4964, radiusKm: 25, aliases: ['Roma', 'Itália', 'Italia', 'Italie'] },
  { name: 'Positano', region: 'Italy', lat: 40.6281, lng: 14.4850, radiusKm: 22, aliases: ['Itália', 'Italia', 'Italie'] },
  { name: 'Amalfi Coast', region: 'Italy', lat: 40.6333, lng: 14.6029, radiusKm: 22, aliases: ['Costa Amalfitana', 'Côte Amalfitaine'] },
  // Argentina / Patagonia
  { name: 'Buenos Aires', region: 'Argentina', lat: -34.6037, lng: -58.3816, radiusKm: 35, aliases: ['Argentine'] },
  {
    name: 'Bariloche',
    region: 'Argentina',
    lat: -41.1335,
    lng: -71.3103,
    radiusKm: 30,
    aliases: ['Patagônia', 'Patagonia', 'Patagonie'],
    regionAliases: ['Río Negro', 'Patagônia', 'Patagonia', 'Patagonie'],
  },
  { name: 'El Chaltén', region: 'Argentina', lat: -49.3315, lng: -72.8863, radiusKm: 30, aliases: ['Patagônia', 'Patagonia', 'Patagonie'] },
  { name: 'Ushuaia', region: 'Argentina', lat: -54.8019, lng: -68.3030, radiusKm: 35, aliases: ['Ushuaïa', 'Patagônia', 'Patagonia', 'Patagonie'] },
  // Chile & South America hubs
  { name: 'Valparaíso', region: 'Chile', lat: -33.0472, lng: -71.6127, radiusKm: 20, aliases: ['Chili'] },
  {
    name: 'Santiago',
    region: 'Chile',
    lat: -33.4489,
    lng: -70.6693,
    radiusKm: 30,
    aliases: ['Chili'],
    regionAliases: ['Región Metropolitana', 'Chili'],
  },
  { name: 'Montevideo', region: 'Uruguay', lat: -34.9011, lng: -56.1645, radiusKm: 25, aliases: ['Montevidéu', 'Uruguai'] },
  { name: 'Lima', region: 'Peru', lat: -12.0464, lng: -77.0428, radiusKm: 30, aliases: ['Perú', 'Pérou'] },
  { name: 'Cusco', region: 'Peru', lat: -13.5319, lng: -71.9675, radiusKm: 20, aliases: ['Cuzco', 'Perú', 'Pérou'] },
  // Rio de Janeiro landmarks (tight radius for intra-city trips) + city fallback
  { name: 'Ipanema', region: 'Rio de Janeiro', lat: -22.9847, lng: -43.1986, radiusKm: 2.2 },
  { name: 'Christ the Redeemer', region: 'Rio de Janeiro', lat: -22.9519, lng: -43.2105, radiusKm: 2.2, aliases: ['Cristo Redentor', 'Christ Rédempteur'] },
  { name: 'Sugarloaf & Urca', region: 'Rio de Janeiro', lat: -22.9492, lng: -43.1545, radiusKm: 2.2, aliases: ['Pão de Açúcar', 'Pan de Azúcar', 'Pain de Sucre'] },
  { name: 'Rio de Janeiro', region: 'Brazil', lat: -22.9068, lng: -43.1729, radiusKm: 30, aliases: ['Brasil', 'Brésil'] },
  { name: 'São Paulo', region: 'Brazil', lat: -23.5505, lng: -46.6333, radiusKm: 35, aliases: ['Brasil', 'Brésil'] },
  // Other popular cities
  { name: 'Paris', region: 'France', lat: 48.8566, lng: 2.3522, radiusKm: 28, aliases: ['França', 'Francia'] },
  { name: 'London', region: 'United Kingdom', lat: 51.5074, lng: -0.1278, radiusKm: 30, aliases: ['Londres', 'Reino Unido', 'Royaume-Uni'] },
  { name: 'Lisbon', region: 'Portugal', lat: 38.7223, lng: -9.1393, radiusKm: 22, aliases: ['Lisboa', 'Lisbonne'] },
  { name: 'Porto', region: 'Portugal', lat: 41.1579, lng: -8.6291, radiusKm: 18 },
  { name: 'Barcelona', region: 'Spain', lat: 41.3874, lng: 2.1686, radiusKm: 22, aliases: ['Barcelone', 'Espanha', 'España', 'Espagne'] },
  { name: 'Madrid', region: 'Spain', lat: 40.4168, lng: -3.7038, radiusKm: 28, aliases: ['Madri', 'Espanha', 'España', 'Espagne'] },
  { name: 'New York', region: 'United States', lat: 40.7128, lng: -74.006, radiusKm: 30, aliases: ['Nova York', 'Nova Iorque', 'Nueva York', 'Estados Unidos', 'États-Unis'] },
  { name: 'San Francisco', region: 'United States', lat: 37.7749, lng: -122.4194, radiusKm: 22, aliases: ['São Francisco', 'Estados Unidos', 'États-Unis'] },
];

const memoryReverseCache = new Map<string, { name: string; region?: string }>();
const memoryForwardCache = new Map<string, GeocodedPlace[]>();

const NON_CITY_OSM_KEYS = new Set([
  'highway',
  'amenity',
  'shop',
  'tourism',
  'leisure',
  'building',
  'railway',
]);
const NON_CITY_TYPES = new Set(['street', 'house']);
const PRIMARY_CITY_OSM_VALUES = new Set(['city', 'town', 'village', 'municipality']);
const CITY_OSM_VALUES = new Set([
  'city',
  'town',
  'village',
  'municipality',
  'borough',
  'hamlet',
  'locality',
]);

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, string>;
}

/**
 * Clear in-memory forward and reverse geocoding caches (for deterministic unit testing).
 */
export function clearGeocoderCachesForTesting(): void {
  memoryReverseCache.clear();
  memoryForwardCache.clear();
}

function photonLangForLocale(locale?: Locale): 'en' | 'fr' {
  // Photon supports en, de, fr, default
  return locale === 'fr' ? 'fr' : 'en';
}

function reverseCacheKey(pt: GeoPoint, lang: string, preferLandmark?: boolean): string {
  return `${lang}:${preferLandmark ? 'lm' : 'city'}:${pt.lat.toFixed(2)},${pt.lng.toFixed(2)}`;
}

function isAdminSubunitName(val: string | undefined): boolean {
  if (!val) return false;
  const trimmed = val.trim();
  return (
    /^(comuna|ejido|departamento|partido|distrito|municipio|arrondissement|borough|ward|precinct|township)\b/i.test(
      trimmed
    ) || /\b(county|province|prefecture)\b/i.test(trimmed)
  );
}

function matchWellKnownReverse(pt: GeoPoint): { name: string; region: string } | null {
  let best: { name: string; region: string; dist: number } | null = null;
  for (const place of WELL_KNOWN_PLACES) {
    const dist = haversineKm(pt, { lat: place.lat, lng: place.lng });
    if (dist <= place.radiusKm && (!best || dist < best.dist)) {
      best = { name: place.name, region: place.region, dist };
    }
  }
  return best ? { name: best.name, region: best.region } : null;
}

function pickCleanReverseFromFeatures(
  features: PhotonFeature[],
  preferLandmark: boolean
): { name: string; region?: string } | null {
  const firstProps = features[0]?.properties;
  const fallbackRegion = firstProps?.country || firstProps?.state;

  if (preferLandmark) {
    for (const f of features) {
      const props = f.properties;
      if (!props) continue;
      const name =
        props.name ||
        props.district ||
        props.city ||
        props.town ||
        props.village ||
        props.locality ||
        props.county;
      if (name) {
        return { name, region: props.country || props.state || fallbackRegion };
      }
    }
    return null;
  }

  // Pass 1: Prefer a clean city/town/village/locality across all returned features (skipping Comuna/Ejido/County)
  for (const f of features) {
    const props = f.properties;
    if (!props) continue;
    const placeNameCandidate =
      props.osm_key === 'place' && CITY_OSM_VALUES.has(props.osm_value ?? '')
        ? props.name
        : undefined;
    const candidates = [
      props.city,
      props.town,
      props.village,
      props.locality,
      placeNameCandidate,
    ];
    for (const cand of candidates) {
      if (cand && !isAdminSubunitName(cand)) {
        return { name: cand, region: props.country || props.state || fallbackRegion };
      }
    }
  }

  return null;
}

function pickLastResortReverseFromFeatures(
  features: PhotonFeature[]
): { name: string; region?: string } | null {
  const firstProps = features[0]?.properties;
  const fallbackRegion = firstProps?.country || firstProps?.state;

  for (const f of features) {
    const props = f.properties;
    if (!props) continue;
    const name =
      props.city ||
      props.town ||
      props.village ||
      props.locality ||
      props.district ||
      props.name ||
      props.county;
    if (name) {
      return { name, region: props.country || props.state || fallbackRegion };
    }
  }
  return null;
}

/**
 * Reverse geocode a coordinate into a clean city/landmark name + region.
 * Uses in-memory cache → optional Photon API → offline well-known fallback.
 */
export async function reverseGeocode(
  pt: GeoPoint,
  options?: { allowNetwork?: boolean; preferLandmark?: boolean; locale?: Locale }
): Promise<{ name: string; region?: string } | null> {
  const photonLang = photonLangForLocale(options?.locale);
  const preferLandmark = Boolean(options?.preferLandmark);
  const key = reverseCacheKey(pt, photonLang, preferLandmark);
  const cached = memoryReverseCache.get(key);
  if (cached) return cached;

  const allowNetwork = options?.allowNetwork ?? typeof window !== 'undefined';
  let networkFeatures: PhotonFeature[] = [];

  if (allowNetwork) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const url = `https://photon.komoot.io/reverse?lat=${pt.lat}&lon=${pt.lng}&limit=5&lang=${photonLang}`;
      const res = await fetch(url, {
        signal: controller.signal,
        referrerPolicy: 'no-referrer',
        credentials: 'omit',
      });

      if (res.ok) {
        const data = (await res.json()) as { features?: PhotonFeature[] };
        networkFeatures = data.features ?? [];
        const clean = pickCleanReverseFromFeatures(networkFeatures, preferLandmark);
        if (clean) {
          memoryReverseCache.set(key, clean);
          return clean;
        }
      }
    } catch {
      // Fall back silently to offline table
    } finally {
      clearTimeout(timer);
    }
  }

  // Pass 2: Check curated well-known places BEFORE accepting any administrative sub-unit (Comuna / Ejido / County)
  const offline = matchWellKnownReverse(pt);
  if (offline) {
    memoryReverseCache.set(key, offline);
    return offline;
  }

  // Pass 3: Last-resort feature properties if Photon returned only sub-units outside WELL_KNOWN_PLACES
  if (networkFeatures.length > 0) {
    const fallback = pickLastResortReverseFromFeatures(networkFeatures);
    if (fallback) {
      memoryReverseCache.set(key, fallback);
      return fallback;
    }
  }

  return null;
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function isValidGeoPoint(pt?: GeoPoint): pt is GeoPoint {
  return Boolean(pt && Number.isFinite(pt.lat) && Number.isFinite(pt.lng));
}

function buildPlaceRegion(name: string, props: Record<string, string>): string | undefined {
  const normName = normalizeSearchText(name);
  const seen = new Set<string>();
  const parts: string[] = [];

  for (const rawPart of [props.state, props.country]) {
    if (!rawPart) continue;
    const trimmed = rawPart.trim();
    if (!trimmed) continue;
    const normPart = normalizeSearchText(trimmed);
    if (normPart === normName || seen.has(normPart)) continue;
    seen.add(normPart);
    parts.push(trimmed);
  }

  return parts.join(', ') || undefined;
}

type SettlementTier = 'city' | 'town' | 'village' | 'other';

interface PlaceCandidate {
  place: GeocodedPlace;
  tier: SettlementTier;
}

function classifySettlementTier(props: Record<string, string>): SettlementTier {
  const osmValue = (props.osm_value ?? '').toLowerCase();
  if (osmValue === 'town') {
    return 'town';
  }
  if (osmValue === 'village' || osmValue === 'hamlet') {
    return 'village';
  }
  if (
    osmValue === 'city' ||
    osmValue === 'municipality' ||
    (props.type === 'city' &&
      (!osmValue || osmValue === 'administrative' || osmValue === 'city' || osmValue === 'municipality'))
  ) {
    return 'city';
  }
  return 'other';
}

function settlementTierScore(tier: SettlementTier): number {
  switch (tier) {
    case 'city':
      return 300;
    case 'town':
      return 65;
    case 'village':
      return 15;
    default:
      return 0;
  }
}

function filterAndMapPhotonFeatures(
  features: PhotonFeature[],
  options: { cityOnly: boolean; rejectStreetsOnly?: boolean }
): PlaceCandidate[] {
  const mappedPrimary: PlaceCandidate[] = [];
  const mappedSecondary: PlaceCandidate[] = [];

  for (const f of features) {
    const coords = f.geometry?.coordinates;
    const props = f.properties;
    if (!coords || !props) continue;

    if (options.cityOnly) {
      if (NON_CITY_TYPES.has(props.type ?? '') || NON_CITY_OSM_KEYS.has(props.osm_key ?? '')) {
        continue;
      }
    } else if (options.rejectStreetsOnly) {
      if (NON_CITY_TYPES.has(props.type ?? '')) {
        continue;
      }
    }

    const name = props.name || props.city || props.town || props.village || props.locality;
    if (!name) continue;

    const candidate: PlaceCandidate = {
      place: {
        name,
        region: buildPlaceRegion(name, props),
        location: { lat: coords[1], lng: coords[0] },
      },
      tier: classifySettlementTier(props),
    };

    if (!options.cityOnly) {
      mappedPrimary.push(candidate);
      continue;
    }

    const isPrimaryCity =
      props.type === 'city' || PRIMARY_CITY_OSM_VALUES.has(props.osm_value ?? '');
    if (isPrimaryCity) {
      mappedPrimary.push(candidate);
    } else if (
      CITY_OSM_VALUES.has(props.osm_value ?? '') ||
      props.type === 'locality' ||
      props.type === 'district' ||
      (!props.type && !props.osm_key)
    ) {
      mappedSecondary.push(candidate);
    }
  }

  return mappedPrimary.length > 0 ? mappedPrimary : mappedSecondary;
}

function cleanAlnumWords(value: string): string {
  return value.replace(/[^a-z0-9]+/g, ' ').trim();
}

function parsePlaceQuery(normalizedQuery: string): {
  baseQuery: string;
  qualifiers: string[];
} {
  const qualifiers: string[] = [];
  for (const match of normalizedQuery.matchAll(/\(([^)]+)\)/g)) {
    for (const part of match[1].split(',')) {
      const cleaned = cleanAlnumWords(part);
      if (cleaned) qualifiers.push(cleaned);
    }
  }

  const withoutParens = normalizedQuery.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const commaParts = withoutParens.split(',').map((s) => s.trim()).filter(Boolean);
  const baseQuery = (commaParts[0] ?? '').replace(/\s+/g, ' ').trim();
  for (const extra of commaParts.slice(1)) {
    const cleaned = cleanAlnumWords(extra);
    if (cleaned) qualifiers.push(cleaned);
  }

  return { baseQuery, qualifiers };
}

function qualifierMatchesTarget(qualifier: string, target: string): boolean {
  const normTarget = cleanAlnumWords(normalizeSearchText(target));
  if (!normTarget) return false;
  const paddedTarget = ` ${normTarget} `;
  if (paddedTarget.includes(` ${qualifier} `)) {
    return true;
  }
  const words = qualifier.split(' ').filter((w) => w.length >= 2);
  return words.length > 0 && words.every((w) => paddedTarget.includes(` ${w} `));
}

function hasExplicitRegionMatch(normalizedQuery: string, region?: string): boolean {
  if (!region) return false;
  const { qualifiers } = parsePlaceQuery(normalizedQuery);
  if (qualifiers.length > 0) {
    return qualifiers.some((q) => qualifierMatchesTarget(q, region));
  }
  if (!normalizedQuery.includes(' ')) return false;
  const normRegionClean = cleanAlnumWords(normalizeSearchText(region));
  if (!normRegionClean) return false;
  const paddedRegion = ` ${normRegionClean} `;
  const queryTokens = normalizedQuery
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
  return queryTokens.some((tok) => paddedRegion.includes(` ${tok} `));
}

function rankAndDedupePlaces(
  candidates: PlaceCandidate[],
  normalizedQuery: string,
  proximity: GeoPoint | undefined,
  limit: number
): GeocodedPlace[] {
  const deduped: PlaceCandidate[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const key = `${normalizeSearchText(c.place.name)}|${normalizeSearchText(c.place.region ?? '')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(c);
  }

  const hasProximity = isValidGeoPoint(proximity);
  const scored = deduped.map((candidate, rankIndex) => {
    const distKm = hasProximity ? haversineKm(proximity, candidate.place.location) : 0;
    const explicitRegion = hasExplicitRegionMatch(normalizedQuery, candidate.place.region);
    // Principled scoring:
    // - Photon's rankIndex (already &lat=&lon= weighted) carries -130 per rank step.
    // - Settlement tier (city=300, town=65, village=15, other=0) ensures a `city` at rank 1
    //   (>= 170) always beats a `town` at rank 0 (<= 165), while equal-tier rank-0 cities
    //   (>= 300) always beat rank-1 cities (<= 270).
    // - Bounded proximity bonus (up to +100 within 2500 km).
    // - Explicit region match (+10_000) overrides rank, tier, and proximity.
    const proximityBonus = hasProximity && distKm <= 2500 ? (1 - distKm / 2500) * 100 : 0;
    const score =
      (explicitRegion ? 10_000 : 0) +
      settlementTierScore(candidate.tier) -
      rankIndex * 130 +
      proximityBonus;

    return {
      place: candidate.place,
      rankIndex,
      score,
    };
  });

  scored.sort((a, b) => b.score - a.score || a.rankIndex - b.rankIndex);

  return scored.slice(0, limit).map((s) => s.place);
}

function matchWellKnownForward(
  normalized: string,
  options: { cityOnly: boolean; limit: number; proximity?: GeoPoint }
): GeocodedPlace[] {
  const { baseQuery, qualifiers } = parsePlaceQuery(normalized);
  if (!baseQuery) return [];

  const matches = WELL_KNOWN_PLACES.filter((p) => {
    const nameMatch = normalizeSearchText(p.name).includes(baseQuery);
    const aliasMatch = Boolean(p.aliases?.some((a) => normalizeSearchText(a).includes(baseQuery)));

    if (qualifiers.length > 0) {
      if (!nameMatch && !aliasMatch) return false;
      const regionTargets = [p.region, ...(p.regionAliases ?? []), ...(p.aliases ?? [])];
      return qualifiers.some((q) => regionTargets.some((t) => qualifierMatchesTarget(q, t)));
    }

    if (options.cityOnly) {
      return nameMatch || aliasMatch;
    }
    return nameMatch || aliasMatch || normalizeSearchText(p.region).includes(baseQuery);
  });

  const ranked = matches
    .map((p, idx) => {
      const exactMatch =
        normalizeSearchText(p.name) === baseQuery ||
        Boolean(p.aliases?.some((a) => normalizeSearchText(a) === baseQuery));
      const distKm = isValidGeoPoint(options.proximity)
        ? haversineKm(options.proximity, { lat: p.lat, lng: p.lng })
        : 0;
      return { p, idx, exactMatch, distKm };
    })
    .sort((a, b) => {
      if (a.exactMatch !== b.exactMatch) return a.exactMatch ? -1 : 1;
      if (isValidGeoPoint(options.proximity)) {
        const aRegional = a.distKm <= 2500;
        const bRegional = b.distKm <= 2500;
        if (aRegional !== bRegional) return aRegional ? -1 : 1;
        if (aRegional && bRegional && Math.abs(a.distKm - b.distKm) > 1e-3) {
          return a.distKm - b.distKm;
        }
      }
      return a.idx - b.idx;
    });

  return ranked.slice(0, options.limit).map((item) => ({
    name: item.p.name,
    region: item.p.region,
    location: { lat: item.p.lat, lng: item.p.lng },
  }));
}

function formatPhotonQuery(query: string): string {
  return query
    .replace(/,?\s*\(([^)]+)\)\s*/g, ', $1 ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/^,\s*|,\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchPhotonSearch(
  query: string,
  options: {
    fetchLimit: number;
    photonLang: 'en' | 'fr';
    cityOnly: boolean;
    proximity?: GeoPoint;
  }
): Promise<{ ok: boolean; features: PhotonFeature[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const photonQuery = formatPhotonQuery(query);
    let url = `https://photon.komoot.io/api/?q=${encodeURIComponent(photonQuery)}&limit=${options.fetchLimit}&lang=${options.photonLang}`;
    if (options.cityOnly) {
      url += '&layer=city';
    }
    if (isValidGeoPoint(options.proximity)) {
      url += `&lat=${options.proximity.lat}&lon=${options.proximity.lng}`;
    }

    const res = await fetch(url, {
      signal: controller.signal,
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
    });
    if (!res.ok) {
      return { ok: false, features: [] };
    }
    const data = (await res.json()) as { features?: PhotonFeature[] };
    return { ok: true, features: data.features ?? [] };
  } catch {
    return { ok: false, features: [] };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Forward geocode a place search query into candidate places (for Quick Stop & Date Builder).
 */
export async function searchPlaces(
  query: string,
  options?: {
    allowNetwork?: boolean;
    limit?: number;
    locale?: Locale;
    cityOnly?: boolean;
    proximity?: GeoPoint;
  }
): Promise<GeocodedPlace[]> {
  const normalized = normalizeSearchText(query);
  if (normalized.length < 2) return [];

  const photonLang = photonLangForLocale(options?.locale);
  const limit = options?.limit ?? 5;
  const cityOnly = Boolean(options?.cityOnly);
  const proximity = isValidGeoPoint(options?.proximity) ? options.proximity : undefined;
  const proxKey = proximity
    ? `${proximity.lat.toFixed(1)},${proximity.lng.toFixed(1)}`
    : 'none';
  const cacheKey = `${photonLang}:${cityOnly ? 'city' : 'any'}:${limit}:${proxKey}:${normalized}`;

  const cached = memoryForwardCache.get(cacheKey);
  if (cached) return cached;

  const allowNetwork = options?.allowNetwork ?? typeof window !== 'undefined';
  const fetchLimit = cityOnly || proximity ? Math.max(limit, 8) : limit;

  if (allowNetwork) {
    const primaryResp = await fetchPhotonSearch(query, {
      fetchLimit,
      photonLang,
      cityOnly,
      proximity,
    });
    const primaryPlaces = filterAndMapPhotonFeatures(primaryResp.features, { cityOnly });

    if (primaryPlaces.length > 0) {
      const ranked = rankAndDedupePlaces(primaryPlaces, normalized, proximity, limit);
      memoryForwardCache.set(cacheKey, ranked);
      return ranked;
    }

    // When cityOnly yields 0 city hits, check WELL_KNOWN_PLACES before issuing an unfiltered fallback
    if (cityOnly) {
      const wellKnownCityHits = matchWellKnownForward(normalized, {
        cityOnly: true,
        limit,
        proximity,
      });
      if (wellKnownCityHits.length > 0) {
        memoryForwardCache.set(cacheKey, wellKnownCityHits);
        return wellKnownCityHits;
      }

      if (primaryResp.ok) {
        const fallbackResp = await fetchPhotonSearch(query, {
          fetchLimit,
          photonLang,
          cityOnly: false,
          proximity,
        });
        const fallbackPlaces = filterAndMapPhotonFeatures(fallbackResp.features, {
          cityOnly: false,
          rejectStreetsOnly: true,
        });
        if (fallbackPlaces.length > 0) {
          const ranked = rankAndDedupePlaces(fallbackPlaces, normalized, proximity, limit);
          memoryForwardCache.set(cacheKey, ranked);
          return ranked;
        }
      }
    }
  }

  const offlineMatches = matchWellKnownForward(normalized, {
    cityOnly,
    limit,
    proximity,
  });

  if (offlineMatches.length > 0) {
    memoryForwardCache.set(cacheKey, offlineMatches);
  }
  return offlineMatches;
}
