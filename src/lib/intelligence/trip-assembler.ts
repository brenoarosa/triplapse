import type { NormalizedTimeline } from '@/types/timeline';
import {
  DEFAULT_TRIP_SETTINGS,
  type GeoPoint,
  type PhotoAsset,
  type TransportMode,
  type TripProject,
  type TripStop,
} from '@/types/trip';
import { reverseGeocode } from './geocoder';
import { buildRouteLegs } from './route-builder';
import { bucketPhotosIntoStopsByDate, clusterIntoStops } from './stop-clustering';
import { enrichPhotosWithTimeline } from './timestamp-matcher';

export interface ManualStopDraft {
  name: string;
  region?: string;
  location: GeoPoint;
  startMs: number;
  endMs: number;
  transportModeToHere?: TransportMode;
}

export interface AssembleTripInput {
  tripId: string;
  title?: string;
  photos: PhotoAsset[];
  timeline?: NormalizedTimeline | null;
  manualStops?: ManualStopDraft[];
  allowNetworkGeocoding?: boolean;
}

function formatSubtitle(stops: TripStop[]): string | undefined {
  if (stops.length === 0) return undefined;
  const start = stops[0].startMs;
  const end = stops[stops.length - 1].endMs;
  if (!start || !end) return undefined;

  const fmt = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const s = fmt.format(new Date(start));
  const e = fmt.format(new Date(end));
  return s === e ? s : `${s} – ${e}`;
}

function generateDefaultTitle(stops: TripStop[]): string {
  if (stops.length === 0) return 'My Trip';
  const regions = Array.from(new Set(stops.map((s) => s.region).filter(Boolean)));
  if (regions.length === 1 && regions[0]) {
    return `${regions[0]} Adventure`;
  }
  if (stops.length <= 3) {
    return stops.map((s) => s.name).join(' → ');
  }
  return `${stops[0].name} to ${stops[stops.length - 1].name}`;
}

/**
 * Unified Trip Intelligence Assembler:
 * Combines any subset of geotagged photos, no-GPS photos, Google Maps Timeline.json,
 * and manually entered stops into a ready-to-render `TripProject`.
 */
export async function assembleTripProject(input: AssembleTripInput): Promise<TripProject> {
  const now = Date.now();

  // 1. Enrich GPS-less photos via Timeline timestamp correlation if Timeline is present
  const enrichedPhotos = input.timeline
    ? enrichPhotosWithTimeline(input.photos, input.timeline)
    : [...input.photos];

  let stops: TripStop[] = [];
  let unplacedPhotoIds: string[] = [];
  const preferredModes: Partial<Record<number, TransportMode>> = {};

  if (input.manualStops && input.manualStops.length > 0) {
    // Manual Quick Stop & Date mode
    const seedStops: TripStop[] = input.manualStops.map((draft, idx) => {
      if (idx > 0 && draft.transportModeToHere) {
        preferredModes[idx - 1] = draft.transportModeToHere;
      }
      return {
        id: `stop-${idx + 1}`,
        order: idx,
        name: draft.name,
        region: draft.region,
        center: draft.location,
        startMs: draft.startMs,
        endMs: draft.endMs,
        allPhotoIds: [],
        featuredPhotoIds: [],
        collageLayout: 'polaroid-stack',
      };
    });

    const bucketed = bucketPhotosIntoStopsByDate(seedStops, enrichedPhotos);
    stops = bucketed.stops;
    unplacedPhotoIds = bucketed.unplacedPhotoIds;
  } else {
    // Automatic spatio-temporal clustering from photo GPS and/or Timeline visits
    const clustered = clusterIntoStops({
      photos: enrichedPhotos,
      visits: input.timeline?.visits,
    });
    stops = clustered.stops;
    unplacedPhotoIds = clustered.unplacedPhotoIds;

    // Reverse geocode each auto-clustered stop politely
    for (let i = 0; i < stops.length; i++) {
      const geo = await reverseGeocode(stops[i].center, {
        allowNetwork: input.allowNetworkGeocoding ?? false,
      });
      if (geo) {
        stops[i] = {
          ...stops[i],
          name: geo.name,
          region: geo.region,
        };
      }
    }
  }

  // 2. Build animated route legs connecting consecutive stops
  const legs = buildRouteLegs(stops, input.timeline, preferredModes);

  // 3. Assemble final TripProject
  const title = input.title?.trim() || generateDefaultTitle(stops);
  const subtitle = formatSubtitle(stops);

  return {
    id: input.tripId,
    schemaVersion: 1,
    title,
    subtitle,
    createdAtMs: now,
    updatedAtMs: now,
    photos: enrichedPhotos,
    stops,
    legs,
    unplacedPhotoIds,
    settings: { ...DEFAULT_TRIP_SETTINGS },
  };
}
