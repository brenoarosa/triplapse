import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { haversineKm } from '@/lib/geo/math';
import { extractExifMetadata } from '@/lib/ingestion/exif-reader';
import {
  dateIsoToLocalRangeMs,
  parseQuickItineraryText,
} from '@/lib/ingestion/quick-itinerary';
import { parseGoogleTimelineJson, sliceTimeline } from '@/lib/ingestion/timeline-parser';
import { detectTripsFromTimeline, estimateHomeLocation } from '@/lib/ingestion/trip-detector';
import { extractPhotosFromZip } from '@/lib/ingestion/zip-importer';
import { curateStopPhotos } from '@/lib/intelligence/photo-curator';
import { assembleTripProject } from '@/lib/intelligence/trip-assembler';
import type { PhotoAsset } from '@/types/trip';

const MOCK_ROOT = path.resolve(__dirname, '../../mock-data');

interface GroundTruth {
  tripTitle: string;
  expectedHome: { lat: number; lng: number; city: string };
  expectedDetectedTrips: Array<{
    id: string;
    startDate: string;
    endDate: string;
    destinationRegion: string;
  }>;
  expectedStops: Array<{
    id: string;
    name: string;
    region: string;
    approxCenter: { lat: number; lng: number };
    photoCount: number;
    expectedUniqueNonBurstCount?: number;
    expectedFeaturedCount: number;
  }>;
  expectedLegs: Array<{ from: string; to: string; transportMode: string; approxKm: number }>;
  photos: Array<{
    filename: string;
    stopId: string;
    takenAtIso: string;
    lat: number;
    lng: number;
    width: number;
    height: number;
    isBurstDuplicate: boolean;
    expectedTimelineMatchType: string;
  }>;
}

async function loadGroundTruth(): Promise<GroundTruth> {
  const raw = await fs.readFile(path.join(MOCK_ROOT, 'expected-ground-truth.json'), 'utf-8');
  return JSON.parse(raw) as GroundTruth;
}

describe('Mock Data Validation — Ingestion & Trip Intelligence', () => {
  it('extracts authentic EXIF GPS and JST timestamps from all 13 photos-with-exif', async () => {
    const gt = await loadGroundTruth();

    for (const expected of gt.photos) {
      const buf = await fs.readFile(path.join(MOCK_ROOT, 'photos-with-exif', expected.filename));
      const meta = await extractExifMetadata(buf);

      expect(meta.location, `${expected.filename} should have EXIF GPS`).not.toBeNull();
      expect(meta.location!.lat).toBeCloseTo(expected.lat, 3);
      expect(meta.location!.lng).toBeCloseTo(expected.lng, 3);
      expect(meta.takenAtMs).toBe(Date.parse(expected.takenAtIso));
      expect(meta.cameraMake).toBe('Google');
      expect(meta.cameraModel).toBe('Pixel 9 Pro');
    }
  });

  it('extracts timestamps with null GPS from photos-no-gps', async () => {
    const gt = await loadGroundTruth();
    const sample = gt.photos[0];
    const buf = await fs.readFile(path.join(MOCK_ROOT, 'photos-no-gps', sample.filename));
    const meta = await extractExifMetadata(buf);

    expect(meta.location).toBeNull();
    expect(meta.takenAtMs).toBe(Date.parse(sample.takenAtIso));
  });

  it('unpacks google-photos-album.zip with EXIF GPS and google-takeout-sample.zip with JSON sidecars', async () => {
    const albumBuf = await fs.readFile(path.join(MOCK_ROOT, 'google-photos-album.zip'));
    const albumPhotos = await extractPhotosFromZip(albumBuf);
    expect(albumPhotos).toHaveLength(13);
    expect(albumPhotos.every((p) => p.location !== null && p.locationSource === 'exif')).toBe(true);

    const takeoutBuf = await fs.readFile(path.join(MOCK_ROOT, 'google-takeout-sample.zip'));
    const takeoutPhotos = await extractPhotosFromZip(takeoutBuf);
    expect(takeoutPhotos).toHaveLength(13);
    expect(
      takeoutPhotos.every((p) => p.location !== null && p.locationSource === 'takeout-sidecar')
    ).toBe(true);
    expect(takeoutPhotos.some((p) => (p.caption ?? '').includes('Shibuya'))).toBe(true);
  });

  it('parses Android and iOS Timeline.json with identical segment counts, home base, and 2 detected trips', async () => {
    const gt = await loadGroundTruth();
    const androidRaw = JSON.parse(
      await fs.readFile(path.join(MOCK_ROOT, 'timelines/timeline-android.json'), 'utf-8')
    );
    const iosRaw = JSON.parse(
      await fs.readFile(path.join(MOCK_ROOT, 'timelines/timeline-ios.json'), 'utf-8')
    );

    const android = parseGoogleTimelineJson(androidRaw);
    const ios = parseGoogleTimelineJson(iosRaw);

    expect(android.format).toBe('android');
    expect(ios.format).toBe('ios');
    expect(android.visits.length).toBe(ios.visits.length);
    expect(android.activities.length).toBe(ios.activities.length);
    expect(android.pathPoints.length).toBe(ios.pathPoints.length);

    // Home detection works on both Android (declaredHome) and iOS (inferred home)
    const homeAndroid = estimateHomeLocation(android);
    const homeIos = estimateHomeLocation(ios);
    expect(homeAndroid).not.toBeNull();
    expect(homeIos).not.toBeNull();
    expect(haversineKm(homeAndroid!, gt.expectedHome)).toBeLessThan(2);
    expect(haversineKm(homeIos!, gt.expectedHome)).toBeLessThan(2);

    // Multi-trip detection finds both Japan (Oct) and Rio Weekend (Sept)
    const tripsAndroid = detectTripsFromTimeline(android);
    const tripsIos = detectTripsFromTimeline(ios);
    expect(tripsAndroid).toHaveLength(2);
    expect(tripsIos).toHaveLength(2);

    // Most recent first: Japan trip then Rio weekend
    expect(tripsAndroid[0].dayCount).toBeGreaterThanOrEqual(9);
    expect(tripsAndroid[0].maxDistanceFromHomeKm).toBeGreaterThan(15000);
    expect(tripsAndroid[1].dayCount).toBeLessThanOrEqual(4);
    expect(tripsAndroid[1].maxDistanceFromHomeKm).toBeGreaterThan(300);
  });

  it('recovers GPS via Timeline timestamp matching (exact + interpolated), clusters 4 stops, deduplicates burst shots, and builds train routes', async () => {
    const gt = await loadGroundTruth();
    const androidRaw = JSON.parse(
      await fs.readFile(path.join(MOCK_ROOT, 'timelines/timeline-android.json'), 'utf-8')
    );
    const fullTimeline = parseGoogleTimelineJson(androidRaw);
    const trips = detectTripsFromTimeline(fullTimeline);
    const japanTrip = trips[0];
    const slicedTimeline = sliceTimeline(fullTimeline, japanTrip.startMs, japanTrip.endMs);

    // Build PhotoAssets from photos-no-gps/ (simulating stripped GPS!)
    const noGpsPhotos: PhotoAsset[] = [];
    for (let i = 0; i < gt.photos.length; i++) {
      const spec = gt.photos[i];
      const buf = await fs.readFile(path.join(MOCK_ROOT, 'photos-no-gps', spec.filename));
      const exif = await extractExifMetadata(buf);
      noGpsPhotos.push({
        id: `photo-${i + 1}`,
        tripId: 'test-trip',
        filename: spec.filename,
        source: 'local',
        takenAtMs: exif.takenAtMs,
        location: exif.location, // null!
        locationSource: 'none',
        locationConfidence: 0,
        width: spec.width,
        height: spec.height,
        aspectRatio: spec.width / spec.height,
      });
    }

    const project = await assembleTripProject({
      tripId: 'test-trip',
      title: 'Autumn in Japan 2025',
      photos: noGpsPhotos,
      timeline: slicedTimeline,
      allowNetworkGeocoding: false,
    });

    expect(project.unplacedPhotoIds).toHaveLength(0);
    expect(project.photos.every((p) => p.location !== null)).toBe(true);

    // Verify Hakone mid-transit photo used linear timelinePath interpolation
    const hakoneTransitPhoto = project.photos.find((p) =>
      p.filename.includes('hakone_autumn')
    );
    expect(hakoneTransitPhoto?.locationSource).toBe('timeline-interpolated');
    expect(
      haversineKm(hakoneTransitPhoto!.location!, { lat: 35.2442, lng: 139.0488 })
    ).toBeLessThan(0.5);

    // Verify all 12 other photos matched exact visits
    const exactMatches = project.photos.filter((p) => p.locationSource === 'timeline-exact');
    expect(exactMatches).toHaveLength(12);

    // Verify 4 stops in exact chronological order: Tokyo -> Hakone -> Kyoto -> Osaka
    expect(project.stops.map((s) => s.name)).toEqual(['Tokyo', 'Hakone', 'Kyoto', 'Osaka']);
    expect(project.stops.map((s) => s.allPhotoIds.length)).toEqual([3, 2, 5, 3]);

    // Verify Kyoto burst-shot deduplication (5 raw photos -> 4 unique -> 3 featured)
    const kyotoStop = project.stops[2];
    const kyotoPhotos = project.photos.filter((p) => kyotoStop.allPhotoIds.includes(p.id));
    const curated = curateStopPhotos(kyotoPhotos, kyotoStop.endMs - kyotoStop.startMs);
    expect(curated.uniquePhotoIds).toHaveLength(4);
    expect(kyotoStop.featuredPhotoIds).toHaveLength(3);

    // Verify 3 intercity legs inferred as train with real Timeline GPS polylines
    expect(project.legs).toHaveLength(3);
    expect(project.legs.map((l) => l.transportMode)).toEqual(['train', 'train', 'train']);
    expect(project.legs.every((l) => l.pathSource === 'timeline-gps')).toBe(true);
    expect(project.legs[1].distanceKm).toBeGreaterThan(300);
  });

  it('parses quick-itinerary.txt and buckets GPS-less photos by date', async () => {
    const gt = await loadGroundTruth();
    const rawText = await fs.readFile(path.join(MOCK_ROOT, 'quick-itinerary.txt'), 'utf-8');
    const parsed = parseQuickItineraryText(rawText, 2025);

    expect(parsed).toHaveLength(4);
    expect(parsed.map((p) => p.name)).toEqual(['Tokyo', 'Hakone', 'Kyoto', 'Osaka']);
    expect(parsed[1].transportMode).toBe('train');
    expect(parsed[0].startDateIso).toBe('2025-10-10');
    expect(parsed[3].endDateIso).toBe('2025-10-19');

    const noGpsPhotos: PhotoAsset[] = gt.photos.map((p, idx) => ({
      id: `p-${idx + 1}`,
      tripId: 'quick-trip',
      filename: p.filename,
      source: 'local',
      takenAtMs: Date.parse(p.takenAtIso),
      location: null,
      locationSource: 'none',
      locationConfidence: 0,
      width: p.width,
      height: p.height,
      aspectRatio: p.width / p.height,
    }));

    const coordsByCity: Record<string, { lat: number; lng: number }> = {
      Tokyo: { lat: 35.6762, lng: 139.6503 },
      Hakone: { lat: 35.2324, lng: 139.1069 },
      Kyoto: { lat: 35.0116, lng: 135.7681 },
      Osaka: { lat: 34.6937, lng: 135.5023 },
    };

    const project = await assembleTripProject({
      tripId: 'quick-trip',
      photos: noGpsPhotos,
      manualStops: parsed.map((p) => {
        const loc = coordsByCity[p.name];
        const range = dateIsoToLocalRangeMs(p.startDateIso!, p.endDateIso!, loc.lng);
        return {
          name: p.name,
          region: 'Japan',
          location: loc,
          startMs: range.startMs,
          endMs: range.endMs,
          transportModeToHere: p.transportMode,
        };
      }),
    });

    expect(project.unplacedPhotoIds).toHaveLength(0);
    expect(project.stops.map((s) => s.allPhotoIds.length)).toEqual([3, 2, 5, 3]);
    expect(project.legs.map((l) => l.transportMode)).toEqual(['train', 'train', 'train']);
  });
});
