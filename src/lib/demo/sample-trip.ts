import { DEFAULT_LOCALE, getMessages, type Locale } from '@/lib/i18n';
import { extractExifMetadata } from '@/lib/ingestion/exif-reader';
import { processImageInBrowser } from '@/lib/ingestion/image-processor';
import { assembleTripProject } from '@/lib/intelligence/trip-assembler';
import { saveTripWithAssets, type StoredAssetRecord } from '@/lib/storage/db';
import type {
  CollageLayout,
  MapThemeId,
  PhotoAsset,
  TransportMode,
  TripProject,
} from '@/types/trip';

export type DemoTripSlug =
  | 'japan-autumn'
  | 'italy-classic'
  | 'patagonia-roadtrip'
  | 'rio-weekend';

export interface DemoTripSummary {
  slug: DemoTripSlug;
  title: string;
  tagline: string;
  dateLabel: string;
  badge: string;
  recommendedTheme: MapThemeId;
  defaultLayouts: CollageLayout[];
  defaultTransportModes: TransportMode[];
  coverFilename: string;
  filenames: string[];
}

export const DEMO_TRIPS: DemoTripSummary[] = [
  {
    slug: 'japan-autumn',
    title: 'Autumn in Japan 2025',
    tagline: 'Tokyo → Hakone → Kyoto → Osaka',
    dateLabel: 'Oct 10 – 19 · 4 stops · 13 photos',
    badge: 'Shinkansen Rail',
    recommendedTheme: 'clean-light',
    defaultLayouts: ['polaroid-stack', 'editorial-grid', 'hero-strip', 'film-strip'],
    defaultTransportModes: ['train', 'train', 'train'],
    coverFilename: 'IMG_20251013_113018_hakone_fuji.jpg',
    filenames: [
      'IMG_20251010_181522_tokyo_shibuya.jpg',
      'IMG_20251011_094210_tokyo_sensoji.jpg',
      'IMG_20251012_201105_tokyo_ramen.jpg',
      'IMG_20251013_113018_hakone_fuji.jpg',
      'IMG_20251013_154500_hakone_autumn.jpg',
      'IMG_20251015_073512_kyoto_fushimi.jpg',
      'IMG_20251015_073520_kyoto_fushimi_burst.jpg',
      'IMG_20251016_101540_kyoto_bamboo.jpg',
      'IMG_20251016_174822_kyoto_gion.jpg',
      'IMG_20251017_112000_kyoto_kinkakuji.jpg',
      'IMG_20251018_193045_osaka_dotonbori.jpg',
      'IMG_20251019_104512_osaka_castle.jpg',
      'IMG_20251019_131530_osaka_takoyaki.jpg',
    ],
  },
  {
    slug: 'italy-classic',
    title: 'Summer in Italy 2025',
    tagline: 'Venice → Florence → Rome → Positano',
    dateLabel: 'Jun 14 – 21 · 4 stops · 9 photos',
    badge: 'Rail & Coast',
    recommendedTheme: 'warm-vintage',
    defaultLayouts: ['editorial-grid', 'polaroid-stack', 'hero-strip', 'polaroid-stack'],
    defaultTransportModes: ['train', 'train', 'car'],
    coverFilename: 'IMG_20250614_194210_venice_canal.jpg',
    filenames: [
      'IMG_20250614_194210_venice_canal.jpg',
      'IMG_20250615_111530_venice_burano.jpg',
      'IMG_20250616_201500_florence_duomo.jpg',
      'IMG_20250617_152045_florence_gelato.jpg',
      'IMG_20250618_174012_rome_colosseum.jpg',
      'IMG_20250618_211805_rome_trevi.jpg',
      'IMG_20250619_204530_rome_pasta.jpg',
      'IMG_20250620_102218_amalfi_positano.jpg',
      'IMG_20250621_143500_amalfi_boat.jpg',
    ],
  },
  {
    slug: 'patagonia-roadtrip',
    title: 'Patagonia & Andes Explorer',
    tagline: 'Buenos Aires → Bariloche → El Chaltén → Ushuaia',
    dateLabel: 'Mar 5 – 13 · 4 stops · 8 photos',
    badge: 'Flights & Ruta 40',
    recommendedTheme: 'dark-modern',
    defaultLayouts: ['film-strip', 'editorial-grid', 'polaroid-stack', 'hero-strip'],
    defaultTransportModes: ['flight', 'car', 'flight'],
    coverFilename: 'IMG_20250310_071230_chalten_fitzroy.jpg',
    filenames: [
      'IMG_20250305_154022_ba_caminito.jpg',
      'IMG_20250306_132010_ba_empanadas.jpg',
      'IMG_20250307_141545_bariloche_lake.jpg',
      'IMG_20250308_105012_bariloche_trail.jpg',
      'IMG_20250310_071230_chalten_fitzroy.jpg',
      'IMG_20250310_134500_chalten_lagoon.jpg',
      'IMG_20250312_113018_ushuaia_lighthouse.jpg',
      'IMG_20250313_162040_ushuaia_harbor.jpg',
    ],
  },
  {
    slug: 'rio-weekend',
    title: 'Rio de Janeiro Weekend',
    tagline: 'Ipanema → Christ the Redeemer → Sugarloaf',
    dateLabel: 'Sep 19 – 21 · 3 stops · 7 photos',
    badge: 'City Landmarks',
    recommendedTheme: 'clean-light',
    defaultLayouts: ['polaroid-stack', 'editorial-grid', 'hero-strip'],
    defaultTransportModes: ['car', 'car'],
    coverFilename: 'IMG_20250920_173010_rio_sugarloaf.jpg',
    filenames: [
      'IMG_20250919_175520_rio_ipanema.jpg',
      'IMG_20250919_182510_rio_caipirinha.jpg',
      'IMG_20250920_103540_rio_corcovado.jpg',
      'IMG_20250920_114515_rio_tijuca.jpg',
      'IMG_20250920_173010_rio_sugarloaf.jpg',
      'IMG_20250921_095000_rio_praia_vermelha.jpg',
      'IMG_20250921_174025_rio_urca.jpg',
    ],
  },
];

const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? '').replace(/\/+$/, '');

export function getDemoPhotoUrl(slug: DemoTripSlug, filename: string): string {
  return `${BASE_PATH}/demo-trips/${slug}/${encodeURIComponent(filename)}`;
}

export function getDemoCoverUrl(trip: DemoTripSummary): string {
  return getDemoPhotoUrl(trip.slug, trip.coverFilename);
}

/**
 * Load any of the 4 built-in example trips through the REAL EXIF extractor,
 * adaptive stop clusterer, photo curator, and curved route builder.
 */
export async function createDemoTrip(
  slug: DemoTripSlug = 'japan-autumn',
  onStatus?: (msg: string) => void,
  locale: Locale = DEFAULT_LOCALE
): Promise<TripProject> {
  const spec = DEMO_TRIPS.find((t) => t.slug === slug) ?? DEMO_TRIPS[0];
  const t = getMessages(locale);
  const demoTitle = t.demoTrips[spec.slug].title;
  const tripId = `demo-${spec.slug}-${Date.now()}`;

  const photos: PhotoAsset[] = [];
  const assetRecords: StoredAssetRecord[] = [];

  for (let i = 0; i < spec.filenames.length; i++) {
    const filename = spec.filenames[i];
    onStatus?.(t.importWizard.busyLoadingSamplePhotos(demoTitle, i + 1, spec.filenames.length));
    const res = await fetch(getDemoPhotoUrl(spec.slug, filename));
    if (!res.ok) continue;
    const rawBlob = await res.blob();

    const exif = await extractExifMetadata(rawBlob);
    const processed = await processImageInBrowser(rawBlob);
    const photoId = `${tripId}-p${i + 1}`;

    assetRecords.push({
      id: photoId,
      tripId,
      workingBlob: processed.workingBlob,
      thumbBlob: processed.thumbBlob,
    });

    photos.push({
      id: photoId,
      tripId,
      filename,
      source: 'demo',
      takenAtMs: exif.takenAtMs,
      location: exif.location,
      locationSource: exif.location ? 'exif' : 'none',
      locationConfidence: exif.location ? 1 : 0,
      width: processed.width,
      height: processed.height,
      aspectRatio: processed.aspectRatio,
    });
  }

  const preferredModes: Partial<Record<number, TransportMode>> = {};
  spec.defaultTransportModes.forEach((mode, idx) => {
    preferredModes[idx] = mode;
  });

  onStatus?.(t.importWizard.busyBuildingMap);
  const project = await assembleTripProject({
    tripId,
    title: demoTitle,
    photos,
    preferredModes,
    allowNetworkGeocoding: false,
    locale,
  });

  project.settings.mapTheme = spec.recommendedTheme;
  project.stops = project.stops.map((stop, idx) => ({
    ...stop,
    collageLayout: spec.defaultLayouts[idx % spec.defaultLayouts.length],
  }));

  await saveTripWithAssets(project, assetRecords);
  return project;
}
