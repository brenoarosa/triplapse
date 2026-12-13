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
  { name: 'Bariloche', region: 'Argentina', lat: -41.1335, lng: -71.3103, radiusKm: 30, aliases: ['Patagônia', 'Patagonia', 'Patagonie'] },
  { name: 'El Chaltén', region: 'Argentina', lat: -49.3315, lng: -72.8863, radiusKm: 30, aliases: ['Patagônia', 'Patagonia', 'Patagonie'] },
  { name: 'Ushuaia', region: 'Argentina', lat: -54.8019, lng: -68.3030, radiusKm: 35, aliases: ['Ushuaïa', 'Patagônia', 'Patagonia', 'Patagonie'] },
  // Chile & South America hubs
  { name: 'Valparaíso', region: 'Chile', lat: -33.0472, lng: -71.6127, radiusKm: 20, aliases: ['Chili'] },
  { name: 'Santiago', region: 'Chile', lat: -33.4489, lng: -70.6693, radiusKm: 30, aliases: ['Chili'] },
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

function photonLangForLocale(locale?: Locale): 'en' | 'fr' {
  // Photon supports en, de, fr, default
  return locale === 'fr' ? 'fr' : 'en';
}

function reverseCacheKey(pt: GeoPoint, lang: string): string {
  return `${lang}:${pt.lat.toFixed(2)},${pt.lng.toFixed(2)}`;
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

/**
 * Reverse geocode a coordinate into a clean city/landmark name + region.
 * Uses in-memory cache → optional Photon API → offline well-known fallback.
 */
export async function reverseGeocode(
  pt: GeoPoint,
  options?: { allowNetwork?: boolean; preferLandmark?: boolean; locale?: Locale }
): Promise<{ name: string; region?: string } | null> {
  const photonLang = photonLangForLocale(options?.locale);
  const key = reverseCacheKey(pt, photonLang);
  const cached = memoryReverseCache.get(key);
  if (cached) return cached;

  const allowNetwork = options?.allowNetwork ?? typeof window !== 'undefined';

  if (allowNetwork) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const url = `https://photon.komoot.io/reverse?lat=${pt.lat}&lon=${pt.lng}&lang=${photonLang}`;
      const res = await fetch(url, {
        signal: controller.signal,
        referrerPolicy: 'no-referrer',
        credentials: 'omit',
      });

      if (res.ok) {
        const data = (await res.json()) as {
          features?: Array<{ properties?: Record<string, string> }>;
        };
        const props = data.features?.[0]?.properties;
        if (props) {
          const name = options?.preferLandmark
            ? props.name || props.district || props.city || props.town || props.county
            : props.city || props.town || props.county || props.district || props.name;
          const region = props.country || props.state;
          if (name) {
            const result = { name, region };
            memoryReverseCache.set(key, result);
            return result;
          }
        }
      }
    } catch {
      // Fall back silently to offline table
    } finally {
      clearTimeout(timer);
    }
  }

  const offline = matchWellKnownReverse(pt);
  if (offline) {
    memoryReverseCache.set(key, offline);
    return offline;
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

/**
 * Forward geocode a place search query into candidate places (for Quick Stop & Date Builder).
 */
export async function searchPlaces(
  query: string,
  options?: { allowNetwork?: boolean; limit?: number; locale?: Locale }
): Promise<GeocodedPlace[]> {
  const normalized = normalizeSearchText(query);
  if (normalized.length < 2) return [];

  const photonLang = photonLangForLocale(options?.locale);
  const cacheKey = `${photonLang}:${normalized}`;
  const cached = memoryForwardCache.get(cacheKey);
  if (cached) return cached;

  const limit = options?.limit ?? 5;
  const allowNetwork = options?.allowNetwork ?? typeof window !== 'undefined';

  if (allowNetwork) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query.trim())}&limit=${limit}&lang=${photonLang}`;
      const res = await fetch(url, {
        signal: controller.signal,
        referrerPolicy: 'no-referrer',
        credentials: 'omit',
      });

      if (res.ok) {
        const data = (await res.json()) as {
          features?: Array<{
            geometry?: { coordinates?: [number, number] };
            properties?: Record<string, string>;
          }>;
        };
        const results: GeocodedPlace[] = [];
        for (const f of data.features ?? []) {
          const coords = f.geometry?.coordinates;
          const props = f.properties;
          if (!coords || !props) continue;
          const name = props.name || props.city || props.town;
          if (!name) continue;
          const regionParts = [props.state, props.country].filter(Boolean);
          results.push({
            name,
            region: regionParts.join(', ') || undefined,
            location: { lat: coords[1], lng: coords[0] },
          });
        }
        if (results.length > 0) {
          memoryForwardCache.set(cacheKey, results);
          return results;
        }
      }
    } catch {
      // Fall back to offline table
    } finally {
      clearTimeout(timer);
    }
  }

  const offlineMatches: GeocodedPlace[] = WELL_KNOWN_PLACES.filter(
    (p) =>
      normalizeSearchText(p.name).includes(normalized) ||
      normalizeSearchText(p.region).includes(normalized) ||
      Boolean(p.aliases?.some((a) => normalizeSearchText(a).includes(normalized)))
  )
    .slice(0, limit)
    .map((p) => ({
      name: p.name,
      region: p.region,
      location: { lat: p.lat, lng: p.lng },
    }));

  if (offlineMatches.length > 0) {
    memoryForwardCache.set(cacheKey, offlineMatches);
  }
  return offlineMatches;
}
