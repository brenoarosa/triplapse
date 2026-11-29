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
const TRIPS_ROOT = path.join(MOCK_ROOT, 'trips');

interface PhotoTruth {
  filename: string;
  stopId: string;
  stopName?: string;
  takenAtIso: string;
  lat: number;
  lng: number;
  width: number;
  height: number;
  isBurstDuplicate: boolean;
  expectedTimelineMatchType: string;
}

interface GroundTruth {
  tripTitle: string;
  expectedHome: { lat: number; lng: number; city: string };
  expectedDetectedTrips: Array<{
    slug: string;
    startDate: string;
    endDate: string;
    destination: string;
  }>;
  photos: PhotoTruth[];
  allPhotosByTrip: Record<string, PhotoTruth[]>;
}

async function loadGroundTruth(): Promise<GroundTruth> {
  const raw = await fs.readFile(path.join(MOCK_ROOT, 'expected-ground-truth.json'), 'utf-8');
  return JSON.parse(raw) as GroundTruth;
}

describe('Mock Data Validation — 4 Example Trips & Trip Intelligence', () => {
  it('extracts authentic EXIF GPS (N/S/E/W) and multi-timezone timestamps across all 37 photos in all 4 trips', async () => {
    const gt = await loadGroundTruth();
    const tripSlugs = Object.keys(gt.allPhotosByTrip);
    expect(tripSlugs).toHaveLength(4);

    let totalVerified = 0;
    for (const slug of tripSlugs) {
      for (const expected of gt.allPhotosByTrip[slug]) {
        const buf = await fs.readFile(
          path.join(TRIPS_ROOT, slug, 'photos-with-exif', expected.filename)
        );
        const meta = await extractExifMetadata(buf);

        expect(meta.location, `${slug}/${expected.filename} should have EXIF GPS`).not.toBeNull();
        expect(meta.location!.lat).toBeCloseTo(expected.lat, 3);
        expect(meta.location!.lng).toBeCloseTo(expected.lng, 3);
        expect(meta.takenAtMs).toBe(Date.parse(expected.takenAtIso));
        totalVerified++;
      }
    }
    expect(totalVerified).toBe(37);
  });

  it('extracts timestamps with null GPS from photos-no-gps', async () => {
    const gt = await loadGroundTruth();
    const sample = gt.photos[0];
    const buf = await fs.readFile(
      path.join(TRIPS_ROOT, 'japan-autumn', 'photos-no-gps', sample.filename)
    );
    const meta = await extractExifMetadata(buf);

    expect(meta.location).toBeNull();
    expect(meta.takenAtMs).toBe(Date.parse(sample.takenAtIso));
  });

  it('unpacks album.zip (EXIF) and takeout.zip (JSON sidecars) cleanly across trips', async () => {
    const albumBuf = await fs.readFile(path.join(TRIPS_ROOT, 'japan-autumn', 'album.zip'));
    const albumPhotos = await extractPhotosFromZip(albumBuf);
    expect(albumPhotos).toHaveLength(13);
    expect(albumPhotos.every((p) => p.location !== null && p.locationSource === 'exif')).toBe(true);

    const patagoniaTakeout = await fs.readFile(
      path.join(TRIPS_ROOT, 'patagonia-roadtrip', 'takeout.zip')
    );
    const patagoniaPhotos = await extractPhotosFromZip(patagoniaTakeout);
    expect(patagoniaPhotos).toHaveLength(8);
    expect(
      patagoniaPhotos.every(
        (p) =>
          p.location !== null &&
          p.location.lat < -30 &&
          p.location.lng < -50 &&
          p.locationSource === 'takeout-sidecar'
      )
    ).toBe(true);
  });

  it('parses master Android and iOS Timeline.json with identical parity, São Paulo home base, and all 4 auto-detected trips', async () => {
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

    const homeAndroid = estimateHomeLocation(android);
    const homeIos = estimateHomeLocation(ios);
    expect(homeAndroid).not.toBeNull();
    expect(homeIos).not.toBeNull();
    expect(haversineKm(homeAndroid!, gt.expectedHome)).toBeLessThan(2);
    expect(haversineKm(homeIos!, gt.expectedHome)).toBeLessThan(2);

    // Master 2025 timeline auto-detects ALL 4 trips (most recent first: Japan, Rio, Italy, Patagonia)
    const tripsAndroid = detectTripsFromTimeline(android);
    const tripsIos = detectTripsFromTimeline(ios);
    expect(tripsAndroid).toHaveLength(4);
    expect(tripsIos).toHaveLength(4);
    expect(tripsAndroid.map((t) => new Date(t.startMs).toISOString().slice(0, 7))).toEqual([
      '2025-10',
      '2025-09',
      '2025-06',
      '2025-03',
    ]);
  });

  it('recovers Japan GPS via Timeline timestamp matching (exact + interpolated), clusters 4 stops, and deduplicates burst shots', async () => {
    const gt = await loadGroundTruth();
    const androidRaw = JSON.parse(
      await fs.readFile(path.join(MOCK_ROOT, 'timelines/timeline-android.json'), 'utf-8')
    );
    const fullTimeline = parseGoogleTimelineJson(androidRaw);
    const japanTrip = detectTripsFromTimeline(fullTimeline)[0];
    const slicedTimeline = sliceTimeline(fullTimeline, japanTrip.startMs, japanTrip.endMs);

    const noGpsPhotos: PhotoAsset[] = [];
    for (let i = 0; i < gt.photos.length; i++) {
      const spec = gt.photos[i];
      const buf = await fs.readFile(
        path.join(TRIPS_ROOT, 'japan-autumn', 'photos-no-gps', spec.filename)
      );
      const exif = await extractExifMetadata(buf);
      noGpsPhotos.push({
        id: `photo-${i + 1}`,
        tripId: 'test-japan',
        filename: spec.filename,
        source: 'local',
        takenAtMs: exif.takenAtMs,
        location: exif.location,
        locationSource: 'none',
        locationConfidence: 0,
        width: spec.width,
        height: spec.height,
        aspectRatio: spec.width / spec.height,
      });
    }

    const project = await assembleTripProject({
      tripId: 'test-japan',
      title: 'Autumn in Japan 2025',
      photos: noGpsPhotos,
      timeline: slicedTimeline,
      allowNetworkGeocoding: false,
    });

    expect(project.unplacedPhotoIds).toHaveLength(0);
    const hakoneTransitPhoto = project.photos.find((p) => p.filename.includes('hakone_autumn'));
    expect(hakoneTransitPhoto?.locationSource).toBe('timeline-interpolated');
    expect(
      haversineKm(hakoneTransitPhoto!.location!, { lat: 35.2442, lng: 139.0488 })
    ).toBeLessThan(0.5);

    expect(project.stops.map((s) => s.name)).toEqual(['Tokyo', 'Hakone', 'Kyoto', 'Osaka']);
    expect(project.stops.map((s) => s.allPhotoIds.length)).toEqual([3, 2, 5, 3]);

    const kyotoStop = project.stops[2];
    const kyotoPhotos = project.photos.filter((p) => kyotoStop.allPhotoIds.includes(p.id));
    expect(curateStopPhotos(kyotoPhotos, kyotoStop.endMs - kyotoStop.startMs).uniquePhotoIds).toHaveLength(4);
    expect(project.legs.map((l) => l.transportMode)).toEqual(['train', 'train', 'train']);
  });

  it('assembles Italy (train+car), Patagonia (flights+Ruta 40), and Rio (tight single-city landmarks) accurately', async () => {
    const gt = await loadGroundTruth();

    const cases: Array<{
      slug: string;
      expectedStops: string[];
      expectedModes: string[];
    }> = [
      {
        slug: 'italy-classic',
        expectedStops: ['Venice', 'Florence', 'Rome', 'Positano'],
        expectedModes: ['train', 'train', 'car'],
      },
      {
        slug: 'patagonia-roadtrip',
        expectedStops: ['Buenos Aires', 'Bariloche', 'El Chaltén', 'Ushuaia'],
        expectedModes: ['flight', 'car', 'flight'],
      },
      {
        slug: 'rio-weekend',
        expectedStops: ['Ipanema', 'Christ the Redeemer', 'Sugarloaf & Urca'],
        expectedModes: ['car', 'car'],
      },
    ];

    for (const tc of cases) {
      const timelineRaw = JSON.parse(
        await fs.readFile(path.join(TRIPS_ROOT, tc.slug, 'timeline-android.json'), 'utf-8')
      );
      const timeline = parseGoogleTimelineJson(timelineRaw);
      const specs = gt.allPhotosByTrip[tc.slug];

      const photos: PhotoAsset[] = [];
      for (let i = 0; i < specs.length; i++) {
        const buf = await fs.readFile(
          path.join(TRIPS_ROOT, tc.slug, 'photos-with-exif', specs[i].filename)
        );
        const exif = await extractExifMetadata(buf);
        photos.push({
          id: `${tc.slug}-p${i + 1}`,
          tripId: tc.slug,
          filename: specs[i].filename,
          source: 'local',
          takenAtMs: exif.takenAtMs,
          location: exif.location,
          locationSource: 'exif',
          locationConfidence: 1,
          width: specs[i].width,
          height: specs[i].height,
          aspectRatio: specs[i].width / specs[i].height,
        });
      }

      const project = await assembleTripProject({
        tripId: tc.slug,
        photos,
        timeline,
        allowNetworkGeocoding: false,
      });

      expect(project.stops.map((s) => s.name), tc.slug).toEqual(tc.expectedStops);
      expect(project.legs.map((l) => l.transportMode), tc.slug).toEqual(tc.expectedModes);
      expect(project.unplacedPhotoIds, tc.slug).toHaveLength(0);
    }
  });

  it('parses quick-itinerary.txt and buckets GPS-less photos by destination local date', async () => {
    const gt = await loadGroundTruth();
    const rawText = await fs.readFile(path.join(TRIPS_ROOT, 'japan-autumn', 'quick-itinerary.txt'), 'utf-8');
    const parsed = parseQuickItineraryText(rawText, 2025);

    expect(parsed).toHaveLength(4);
    expect(parsed.map((p) => p.name)).toEqual(['Tokyo', 'Hakone', 'Kyoto', 'Osaka']);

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
