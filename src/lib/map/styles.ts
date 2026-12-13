import type { StyleSpecification } from 'maplibre-gl';
import type { MapThemeId } from '@/types/trip';

export interface MapThemePalette {
  id: MapThemeId;
  label: string;
  description: string;
  previewBg: string;
  routePrimary: string;
  routeGlow: string;
  routeUpcoming: string;
  pinFill: string;
  pinStroke: string;
  hudBg: string;
  hudBorder: string;
  hudText: string;
  hudSubtext: string;
  cardBg: string;
  cardText: string;
  accent: string;
}

export const MAP_THEMES: Record<MapThemeId, MapThemePalette> = {
  'clean-light': {
    id: 'clean-light',
    label: 'Clean Travel',
    description: 'Bright editorial map with crisp coral routes',
    previewBg: 'linear-gradient(135deg, #e0f2fe 0%, #f8fafc 60%, #fef2f2 100%)',
    routePrimary: '#f43f5e',
    routeGlow: 'rgba(244, 63, 94, 0.35)',
    routeUpcoming: 'rgba(15, 23, 42, 0.25)',
    pinFill: '#f43f5e',
    pinStroke: '#ffffff',
    hudBg: 'rgba(255, 255, 255, 0.95)',
    hudBorder: 'rgba(15, 23, 42, 0.16)',
    hudText: '#0f172a',
    hudSubtext: '#475569',
    cardBg: '#ffffff',
    cardText: '#0f172a',
    accent: '#f43f5e',
  },
  'dark-modern': {
    id: 'dark-modern',
    label: 'Dark Neon',
    description: 'Obsidian night map with glowing cyan trails',
    previewBg: 'linear-gradient(135deg, #070d19 0%, #111c30 60%, #0c4a6e 100%)',
    routePrimary: '#38bdf8',
    routeGlow: 'rgba(56, 189, 248, 0.45)',
    routeUpcoming: 'rgba(148, 163, 184, 0.28)',
    pinFill: '#38bdf8',
    pinStroke: '#090d16',
    hudBg: 'rgba(15, 23, 42, 0.95)',
    hudBorder: 'rgba(148, 163, 184, 0.28)',
    hudText: '#f8fafc',
    hudSubtext: '#94a3b8',
    cardBg: '#111827',
    cardText: '#f8fafc',
    accent: '#38bdf8',
  },
  'warm-vintage': {
    id: 'warm-vintage',
    label: 'Warm Atlas',
    description: 'Parchment paper atlas with terracotta routes',
    previewBg: 'linear-gradient(135deg, #f3ead8 0%, #e7d8be 55%, #b8cfd2 100%)',
    routePrimary: '#c85a32',
    routeGlow: 'rgba(200, 90, 50, 0.34)',
    routeUpcoming: 'rgba(92, 68, 48, 0.28)',
    pinFill: '#c85a32',
    pinStroke: '#faf5eb',
    hudBg: 'rgba(250, 245, 235, 0.96)',
    hudBorder: 'rgba(120, 90, 60, 0.26)',
    hudText: '#3b281c',
    hudSubtext: '#7c5d46',
    cardBg: '#fbf7ef',
    cardText: '#3b281c',
    accent: '#c85a32',
  },
};

export function isMapThemeId(value: unknown): value is MapThemeId {
  return typeof value === 'string' && Object.hasOwn(MAP_THEMES, value);
}

/**
 * Safely resolve a MapThemePalette with an own-property check so malformed or
 * prototype-key theme names (e.g. "constructor") never crash rendering.
 */
export function getMapThemePalette(themeId: unknown): MapThemePalette {
  return isMapThemeId(themeId) ? MAP_THEMES[themeId] : MAP_THEMES['clean-light'];
}

const OPENFREEMAP_POSITRON_URL = 'https://tiles.openfreemap.org/styles/positron';
const OPENFREEMAP_BRIGHT_URL = 'https://tiles.openfreemap.org/styles/bright';

let cachedPositronStyle: StyleSpecification | null = null;
let cachedBrightStyle: StyleSpecification | null = null;

function cloneStyle(style: StyleSpecification): StyleSpecification {
  return JSON.parse(JSON.stringify(style)) as StyleSpecification;
}

function buildFallbackOfflineStyle(themeId: MapThemeId): StyleSpecification {
  const bg =
    themeId === 'dark-modern'
      ? '#0b1322'
      : themeId === 'warm-vintage'
        ? '#f3ead8'
        : '#eef2f6';
  return {
    version: 8,
    name: `triplapse-fallback-${themeId}`,
    sources: {},
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': bg },
      },
    ],
  };
}

function recolorStyleForDark(base: StyleSpecification): StyleSpecification {
  const style = cloneStyle(base);
  style.name = 'triplapse-dark-modern';
  for (const layer of style.layers) {
    const id = layer.id.toLowerCase();
    const paint = (layer.paint ?? {}) as Record<string, unknown>;

    if (layer.type === 'background') {
      paint['background-color'] = '#0d1526';
    } else if (layer.type === 'fill') {
      if (id.includes('water')) {
        paint['fill-color'] = '#060c17';
      } else if (id.includes('park') || id.includes('wood') || id.includes('forest') || id.includes('grass') || id.includes('landcover')) {
        paint['fill-color'] = '#0f202c';
      } else if (id.includes('building')) {
        paint['fill-color'] = '#162238';
      } else {
        paint['fill-color'] = '#111c30';
      }
    } else if (layer.type === 'line') {
      if (id.includes('water')) {
        paint['line-color'] = '#091426';
      } else if (id.includes('boundary') || id.includes('border')) {
        paint['line-color'] = '#334155';
      } else if (id.includes('highway') || id.includes('motorway') || id.includes('trunk')) {
        paint['line-color'] = '#283b5c';
      } else {
        paint['line-color'] = '#1a2740';
      }
    } else if (layer.type === 'symbol') {
      paint['text-color'] = id.includes('water') ? '#38bdf8' : '#cbd5e1';
      paint['text-halo-color'] = '#070d19';
      paint['text-halo-width'] = 1.4;
    }

    layer.paint = paint;
  }
  return style;
}

function recolorStyleForVintage(base: StyleSpecification): StyleSpecification {
  const style = cloneStyle(base);
  style.name = 'triplapse-warm-vintage';
  for (const layer of style.layers) {
    const id = layer.id.toLowerCase();
    const paint = (layer.paint ?? {}) as Record<string, unknown>;

    if (layer.type === 'background') {
      paint['background-color'] = '#f3ead8';
    } else if (layer.type === 'fill') {
      if (id.includes('water')) {
        paint['fill-color'] = '#b4ccd0';
      } else if (id.includes('park') || id.includes('wood') || id.includes('forest') || id.includes('grass')) {
        paint['fill-color'] = '#dfd9bc';
      } else if (id.includes('building')) {
        paint['fill-color'] = '#e6dac3';
      } else {
        paint['fill-color'] = '#efe4ce';
      }
    } else if (layer.type === 'line') {
      if (id.includes('water')) {
        paint['line-color'] = '#9ab7bc';
      } else if (id.includes('boundary') || id.includes('border')) {
        paint['line-color'] = '#b0977a';
      } else if (id.includes('highway') || id.includes('motorway') || id.includes('trunk')) {
        paint['line-color'] = '#d7b996';
      } else {
        paint['line-color'] = '#e1d3ba';
      }
    } else if (layer.type === 'symbol') {
      paint['text-color'] = id.includes('water') ? '#496e75' : '#4a3525';
      paint['text-halo-color'] = '#f6efe0';
      paint['text-halo-width'] = 1.4;
    }

    layer.paint = paint;
  }
  return style;
}

const STYLE_FETCH_TIMEOUT_MS = 8000;

async function fetchStyleJson(url: string): Promise<StyleSpecification> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STYLE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as StyleSpecification;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch and transform OpenFreeMap vector styles cleanly in memory for all 3 Triplapse themes.
 * Uses zero paid API keys and works with CORS-clean OpenStreetMap vector tiles.
 */
export async function loadThemedMapStyle(themeId: MapThemeId): Promise<StyleSpecification> {
  const safeTheme: MapThemeId = isMapThemeId(themeId) ? themeId : 'clean-light';
  try {
    if (safeTheme === 'clean-light') {
      if (!cachedBrightStyle) {
        cachedBrightStyle = await fetchStyleJson(OPENFREEMAP_BRIGHT_URL);
      }
      return cloneStyle(cachedBrightStyle);
    }

    if (!cachedPositronStyle) {
      cachedPositronStyle = await fetchStyleJson(OPENFREEMAP_POSITRON_URL);
    }

    return safeTheme === 'dark-modern'
      ? recolorStyleForDark(cachedPositronStyle)
      : recolorStyleForVintage(cachedPositronStyle);
  } catch {
    return buildFallbackOfflineStyle(safeTheme);
  }
}
