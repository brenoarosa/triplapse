import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { slicePolyline } from '@/lib/geo/math';
import type { FrameState } from '@/types/render';
import type { TripProject } from '@/types/trip';
import { MAP_THEMES } from './styles';

const SRC_UPCOMING = 'tt-route-upcoming';
const SRC_COMPLETED = 'tt-route-completed';
const SRC_STOPS = 'tt-stops';

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

interface LayerSyncCache {
  upcomingKey: string;
  completedKey: string;
  stopsKey: string;
}

const syncCacheByMap = new WeakMap<MapLibreMap, LayerSyncCache>();

function getCache(map: MapLibreMap): LayerSyncCache {
  let cache = syncCacheByMap.get(map);
  if (!cache) {
    cache = { upcomingKey: '', completedKey: '', stopsKey: '' };
    syncCacheByMap.set(map, cache);
  }
  return cache;
}

/**
 * Attach Travel Ticks animated route & stop pin layers onto a MapLibre map instance.
 * Safe to call repeatedly after style switches.
 */
export function ensureTripMapLayers(map: MapLibreMap, project: TripProject): void {
  const palette = MAP_THEMES[project.settings.mapTheme];
  let resetCache = false;

  if (!map.getSource(SRC_UPCOMING)) {
    map.addSource(SRC_UPCOMING, { type: 'geojson', data: EMPTY_FC });
    resetCache = true;
  }
  if (!map.getSource(SRC_COMPLETED)) {
    map.addSource(SRC_COMPLETED, { type: 'geojson', data: EMPTY_FC });
    resetCache = true;
  }
  if (!map.getSource(SRC_STOPS)) {
    map.addSource(SRC_STOPS, { type: 'geojson', data: EMPTY_FC });
    resetCache = true;
  }

  if (resetCache) {
    syncCacheByMap.set(map, { upcomingKey: '', completedKey: '', stopsKey: '' });
  }

  if (!map.getLayer('tt-route-upcoming-line')) {
    map.addLayer({
      id: 'tt-route-upcoming-line',
      type: 'line',
      source: SRC_UPCOMING,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': palette.routeUpcoming,
        'line-width': 3.5,
        'line-dasharray': [2.2, 2.2],
      },
    });
  } else {
    map.setPaintProperty('tt-route-upcoming-line', 'line-color', palette.routeUpcoming);
  }

  if (!map.getLayer('tt-route-completed-glow')) {
    map.addLayer({
      id: 'tt-route-completed-glow',
      type: 'line',
      source: SRC_COMPLETED,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': palette.routeGlow,
        'line-width': 13,
        'line-blur': 5,
      },
    });
  } else {
    map.setPaintProperty('tt-route-completed-glow', 'line-color', palette.routeGlow);
  }

  if (!map.getLayer('tt-route-completed-line')) {
    map.addLayer({
      id: 'tt-route-completed-line',
      type: 'line',
      source: SRC_COMPLETED,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': palette.routePrimary,
        'line-width': 5,
      },
    });
  } else {
    map.setPaintProperty('tt-route-completed-line', 'line-color', palette.routePrimary);
  }

  if (!map.getLayer('tt-stop-pulse')) {
    map.addLayer({
      id: 'tt-stop-pulse',
      type: 'circle',
      source: SRC_STOPS,
      filter: ['==', ['get', 'active'], true],
      paint: {
        'circle-radius': 18,
        'circle-color': palette.routeGlow,
        'circle-opacity': 0.55,
      },
    });
  } else {
    map.setPaintProperty('tt-stop-pulse', 'circle-color', palette.routeGlow);
  }

  if (!map.getLayer('tt-stop-circles')) {
    map.addLayer({
      id: 'tt-stop-circles',
      type: 'circle',
      source: SRC_STOPS,
      paint: {
        'circle-radius': ['case', ['==', ['get', 'active'], true], 9, 6.5],
        'circle-color': [
          'case',
          ['==', ['get', 'visited'], true],
          palette.pinFill,
          palette.pinStroke,
        ],
        'circle-stroke-color': palette.pinStroke,
        'circle-stroke-width': 3,
      },
    });
  } else {
    map.setPaintProperty('tt-stop-circles', 'circle-color', [
      'case',
      ['==', ['get', 'visited'], true],
      palette.pinFill,
      palette.pinStroke,
    ]);
    map.setPaintProperty('tt-stop-circles', 'circle-stroke-color', palette.pinStroke);
  }
}

/**
 * Push only changed route & stop pin states into MapLibre's WebGL sources.
 * Returns `true` if any GeoJSON source data was updated on this frame.
 */
export function syncMapWithFrameState(
  map: MapLibreMap,
  project: TripProject,
  frame: FrameState
): boolean {
  ensureTripMapLayers(map, project);
  const cache = getCache(map);
  let didUpdateSource = false;

  // 1. Full upcoming itinerary dashed polyline (only updates when project geometry changes)
  const upcomingKey = `${project.id}:${project.updatedAtMs}:${project.legs.length}`;
  if (cache.upcomingKey !== upcomingKey) {
    const upcomingFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = project.legs
      .filter((l) => l.path.length >= 2)
      .map((l) => ({
        type: 'Feature',
        properties: { legId: l.id },
        geometry: {
          type: 'LineString',
          coordinates: l.path.map((p) => [p.lng, p.lat]),
        },
      }));

    const upcomingSrc = map.getSource(SRC_UPCOMING) as GeoJSONSource | undefined;
    upcomingSrc?.setData({ type: 'FeatureCollection', features: upcomingFeatures });
    cache.upcomingKey = upcomingKey;
    didUpdateSource = true;
  }

  // 2. Revealed (animated) completed legs — only updates when progress actually advances
  const completedKey = `${project.updatedAtMs}|${frame.revealedLegs
    .map((r) => `${r.legId}:${r.progress.toFixed(3)}`)
    .join(',')}`;

  if (cache.completedKey !== completedKey) {
    const progressByLeg = new Map(frame.revealedLegs.map((r) => [r.legId, r.progress]));
    const completedFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];

    for (const leg of project.legs) {
      const progress = progressByLeg.get(leg.id) ?? 0;
      if (progress <= 0.001 || leg.path.length < 2) continue;
      const sliced = slicePolyline(leg.path, progress);
      if (sliced.length >= 2) {
        completedFeatures.push({
          type: 'Feature',
          properties: { legId: leg.id },
          geometry: {
            type: 'LineString',
            coordinates: sliced.map((p) => [p.lng, p.lat]),
          },
        });
      }
    }

    const completedSrc = map.getSource(SRC_COMPLETED) as GeoJSONSource | undefined;
    completedSrc?.setData({ type: 'FeatureCollection', features: completedFeatures });
    cache.completedKey = completedKey;
    didUpdateSource = true;
  }

  // 3. Stop pins — only updates when active stop or segment type flips
  const isStopSeg = frame.segmentType === 'stop';
  const stopsKey = `${project.updatedAtMs}:${frame.activeStopIndex}:${isStopSeg ? 1 : 0}`;
  if (cache.stopsKey !== stopsKey) {
    const stopFeatures: GeoJSON.Feature<GeoJSON.Point>[] = project.stops.map((stop, idx) => ({
      type: 'Feature',
      properties: {
        id: stop.id,
        name: stop.name,
        visited: idx <= frame.activeStopIndex,
        active: idx === frame.activeStopIndex && isStopSeg,
      },
      geometry: {
        type: 'Point',
        coordinates: [stop.center.lng, stop.center.lat],
      },
    }));

    const stopsSrc = map.getSource(SRC_STOPS) as GeoJSONSource | undefined;
    stopsSrc?.setData({ type: 'FeatureCollection', features: stopFeatures });
    cache.stopsKey = stopsKey;
    didUpdateSource = true;
  }

  return didUpdateSource;
}
