import { DEFAULT_LOCALE, getIntlLocale, getMessages, type Locale } from '@/lib/i18n';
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
  manualStops?: ManualStopDraft[];
  preferredModes?: Partial<Record<number, TransportMode>>;
  allowNetworkGeocoding?: boolean;
  locale?: Locale;
}

function formatSubtitle(stops: TripStop[], locale: Locale): string | undefined {
  if (stops.length === 0) return undefined;
  const start = stops[0].startMs;
  const end = stops[stops.length - 1].endMs;
  if (!start || !end) return undefined;

  const fmt = new Intl.DateTimeFormat(getIntlLocale(locale), {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const s = fmt.format(new Date(start));
  const e = fmt.format(new Date(end));
  return s === e ? s : `${s} – ${e}`;
}

function generateDefaultTitle(stops: TripStop[], locale: Locale): string {
  const { tripDefaults } = getMessages(locale);
  if (stops.length === 0) return tripDefaults.myTrip;
  const regions = Array.from(new Set(stops.map((s) => s.region).filter(Boolean)));
  if (regions.length === 1 && regions[0]) {
    return tripDefaults.regionAdventure(regions[0]);
  }
  if (stops.length <= 3) {
    return stops.map((s) => s.name).join(' → ');
  }
  return tripDefaults.fromTo(stops[0].name, stops[stops.length - 1].name);
}

/**
 * Unified Trip Intelligence Assembler:
 * Combines geotagged photos (EXIF / Takeout sidecars), no-GPS photos, and manually
 * entered stops into a ready-to-render `TripProject`.
 */
export async function assembleTripProject(input: AssembleTripInput): Promise<TripProject> {
  const now = Date.now();
  const photos = [...input.photos];

  let stops: TripStop[] = [];
  let unplacedPhotoIds: string[] = [];
  const preferredModes: Partial<Record<number, TransportMode>> = { ...input.preferredModes };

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

    const bucketed = bucketPhotosIntoStopsByDate(seedStops, photos);
    stops = bucketed.stops;
    unplacedPhotoIds = bucketed.unplacedPhotoIds;
  } else {
    // Automatic spatio-temporal clustering from photo EXIF / Takeout GPS coordinates
    const clustered = clusterIntoStops({ photos });
    stops = clustered.stops;
    unplacedPhotoIds = clustered.unplacedPhotoIds;

    // Reverse geocode each auto-clustered stop politely
    for (let i = 0; i < stops.length; i++) {
      const geo = await reverseGeocode(stops[i].center, {
        allowNetwork: input.allowNetworkGeocoding ?? false,
        locale: input.locale,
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

  // Build animated route legs connecting consecutive stops
  const legs = buildRouteLegs(stops, preferredModes);

  // Assemble final TripProject
  const locale = input.locale ?? DEFAULT_LOCALE;
  const title = input.title?.trim() || generateDefaultTitle(stops, locale);
  const subtitle = formatSubtitle(stops, locale);

  return {
    id: input.tripId,
    schemaVersion: 1,
    title,
    subtitle,
    createdAtMs: now,
    updatedAtMs: now,
    photos,
    stops,
    legs,
    unplacedPhotoIds,
    settings: { ...DEFAULT_TRIP_SETTINGS },
  };
}
