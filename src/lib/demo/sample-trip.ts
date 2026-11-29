import { extractExifMetadata } from '@/lib/ingestion/exif-reader';
import { processImageInBrowser } from '@/lib/ingestion/image-processor';
import { parseGoogleTimelineJson, sliceTimeline } from '@/lib/ingestion/timeline-parser';
import { detectTripsFromTimeline } from '@/lib/ingestion/trip-detector';
import { assembleTripProject } from '@/lib/intelligence/trip-assembler';
import { saveAssetBlob, saveTrip } from '@/lib/storage/db';
import type { PhotoAsset, TripProject } from '@/types/trip';

const DEMO_FILENAMES = [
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
];

/**
 * Load the built-in "Autumn in Japan 2025" demo trip by running the REAL EXIF extractor,
 * Timeline.json parser, stop clusterer, photo curator, and route builder on our mock dataset.
 */
export async function createDemoTrip(
  onStatus?: (msg: string) => void
): Promise<TripProject> {
  const tripId = `demo-japan-${Date.now()}`;

  onStatus?.('Loading sample Google Maps Timeline…');
  const timelineRes = await fetch('/api/demo/timeline');
  if (!timelineRes.ok) {
    throw new Error('Failed to load sample timeline data');
  }
  const fullTimeline = parseGoogleTimelineJson(await timelineRes.json());
  const detected = detectTripsFromTimeline(fullTimeline);
  const japanTrip = detected[0];
  const slicedTimeline = japanTrip
    ? sliceTimeline(fullTimeline, japanTrip.startMs, japanTrip.endMs)
    : fullTimeline;

  const photos: PhotoAsset[] = [];

  for (let i = 0; i < DEMO_FILENAMES.length; i++) {
    const filename = DEMO_FILENAMES[i];
    onStatus?.(`Processing demo photo ${i + 1} / ${DEMO_FILENAMES.length}…`);
    const res = await fetch(`/api/demo/photos/${encodeURIComponent(filename)}`);
    if (!res.ok) continue;
    const rawBlob = await res.blob();

    const exif = await extractExifMetadata(rawBlob);
    const processed = await processImageInBrowser(rawBlob);
    const photoId = `${tripId}-p${i + 1}`;

    await saveAssetBlob({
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

  onStatus?.('Clustering stops & generating 3D map itinerary…');
  const project = await assembleTripProject({
    tripId,
    title: 'Autumn in Japan 2025',
    photos,
    timeline: slicedTimeline,
    allowNetworkGeocoding: false,
  });

  // Showcase all 4 collage layouts across the 4 Japan stops for an expressive out-of-the-box demo!
  const showcaseLayouts = ['polaroid-stack', 'editorial-grid', 'hero-strip', 'film-strip'] as const;
  project.stops = project.stops.map((stop, idx) => ({
    ...stop,
    collageLayout: showcaseLayouts[idx % showcaseLayouts.length],
  }));

  await saveTrip(project);
  return project;
}
