import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractExifMetadata } from '@/lib/ingestion/exif-reader';
import {
  dateIsoToLocalRangeMs,
  parseQuickItineraryText,
} from '@/lib/ingestion/quick-itinerary';
import { extractPhotosFromZip } from '@/lib/ingestion/zip-importer';
import {
  clearGeocoderCachesForTesting,
  reverseGeocode,
  searchPlaces,
} from '@/lib/intelligence/geocoder';
import { curateStopPhotos } from '@/lib/intelligence/photo-curator';
import { assembleTripProject, formatSubtitle } from '@/lib/intelligence/trip-assembler';
import { getStopDateRangeIso, parseIsoDateToUtcMs } from '@/lib/utils/trip-format';
import type { PhotoAsset, TransportMode } from '@/types/trip';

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
}

interface GroundTruth {
  tripTitle: string;
  photos: PhotoTruth[];
  allPhotosByTrip: Record<string, PhotoTruth[]>;
}

async function loadGroundTruth(): Promise<GroundTruth> {
  const raw = await fs.readFile(path.join(MOCK_ROOT, 'expected-ground-truth.json'), 'utf-8');
  return JSON.parse(raw) as GroundTruth;
}

describe('Mock Data Validation — 4 Example Trips & Trip Intelligence', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearGeocoderCachesForTesting();
  });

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

  it('routes GPS-less photos cleanly to unplacedPhotoIds without dropping them', async () => {
    const gt = await loadGroundTruth();
    const sample = gt.photos[0];
    const buf = await fs.readFile(
      path.join(TRIPS_ROOT, 'japan-autumn', 'photos-no-gps', sample.filename)
    );
    const meta = await extractExifMetadata(buf);

    expect(meta.location).toBeNull();
    expect(meta.takenAtMs).toBe(Date.parse(sample.takenAtIso));

    // Mixed batch: 1 geotagged photo + 1 no-GPS photo
    const geoBuf = await fs.readFile(
      path.join(TRIPS_ROOT, 'japan-autumn', 'photos-with-exif', gt.photos[1].filename)
    );
    const geoMeta = await extractExifMetadata(geoBuf);

    const project = await assembleTripProject({
      tripId: 'mixed-exif',
      photos: [
        {
          id: 'p-no-gps',
          tripId: 'mixed-exif',
          filename: sample.filename,
          source: 'local',
          takenAtMs: meta.takenAtMs,
          location: null,
          locationSource: 'none',
          locationConfidence: 0,
          width: sample.width,
          height: sample.height,
          aspectRatio: sample.width / sample.height,
        },
        {
          id: 'p-with-gps',
          tripId: 'mixed-exif',
          filename: gt.photos[1].filename,
          source: 'local',
          takenAtMs: geoMeta.takenAtMs,
          location: geoMeta.location,
          locationSource: 'exif',
          locationConfidence: 1,
          width: gt.photos[1].width,
          height: gt.photos[1].height,
          aspectRatio: gt.photos[1].width / gt.photos[1].height,
        },
      ],
      allowNetworkGeocoding: false,
    });

    expect(project.stops).toHaveLength(1);
    expect(project.stops[0].name).toBe('Tokyo');
    expect(project.unplacedPhotoIds).toEqual(['p-no-gps']);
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

  it('auto-clusters all 4 trips purely from photo EXIF GPS and deduplicates burst shots', async () => {
    const gt = await loadGroundTruth();

    const cases: Array<{
      slug: string;
      expectedStops: string[];
      preferredModes?: Partial<Record<number, TransportMode>>;
      expectedModes: TransportMode[];
      expectedPhotoCounts: number[];
    }> = [
      {
        slug: 'japan-autumn',
        expectedStops: ['Tokyo', 'Hakone', 'Kyoto', 'Osaka'],
        preferredModes: { 0: 'train', 1: 'train', 2: 'train' },
        expectedModes: ['train', 'train', 'train'],
        expectedPhotoCounts: [3, 2, 5, 3],
      },
      {
        slug: 'italy-classic',
        expectedStops: ['Venice', 'Florence', 'Rome', 'Positano'],
        preferredModes: { 2: 'car' },
        expectedModes: ['train', 'train', 'car'],
        expectedPhotoCounts: [2, 2, 3, 2],
      },
      {
        slug: 'patagonia-roadtrip',
        expectedStops: ['Buenos Aires', 'Bariloche', 'El Chaltén', 'Ushuaia'],
        preferredModes: { 1: 'car' },
        expectedModes: ['flight', 'car', 'flight'],
        expectedPhotoCounts: [2, 2, 2, 2],
      },
      {
        slug: 'rio-weekend',
        expectedStops: ['Ipanema', 'Christ the Redeemer', 'Sugarloaf & Urca'],
        expectedModes: ['walk', 'car'],
        expectedPhotoCounts: [2, 2, 3],
      },
    ];

    for (const tc of cases) {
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
        preferredModes: tc.preferredModes,
        allowNetworkGeocoding: false,
      });

      expect(project.stops.map((s) => s.name), tc.slug).toEqual(tc.expectedStops);
      expect(project.stops.map((s) => s.allPhotoIds.length), tc.slug).toEqual(tc.expectedPhotoCounts);
      expect(project.legs.map((l) => l.transportMode), tc.slug).toEqual(tc.expectedModes);
      expect(project.unplacedPhotoIds, tc.slug).toHaveLength(0);

      if (tc.slug === 'japan-autumn') {
        const kyotoStop = project.stops[2];
        const kyotoPhotos = project.photos.filter((p) => kyotoStop.allPhotoIds.includes(p.id));
        expect(
          curateStopPhotos(kyotoPhotos, kyotoStop.endMs - kyotoStop.startMs).uniquePhotoIds
        ).toHaveLength(4);
      }
    }
  });

  it('parses quick-itinerary.txt, buckets GPS-less photos by local date, and preserves undated photos as unplaced', async () => {
    const gt = await loadGroundTruth();
    const rawText = await fs.readFile(
      path.join(TRIPS_ROOT, 'japan-autumn', 'quick-itinerary.txt'),
      'utf-8'
    );
    const parsed = parseQuickItineraryText(rawText, 2025);

    expect(parsed).toHaveLength(4);
    expect(parsed.map((p) => p.name)).toEqual(['Tokyo', 'Hakone', 'Kyoto', 'Osaka']);

    const noGpsPhotos: PhotoAsset[] = [
      ...gt.photos.map((p, idx) => ({
        id: `p-${idx + 1}`,
        tripId: 'quick-trip',
        filename: p.filename,
        source: 'local' as const,
        takenAtMs: Date.parse(p.takenAtIso),
        location: null,
        locationSource: 'none' as const,
        locationConfidence: 0,
        width: p.width,
        height: p.height,
        aspectRatio: p.width / p.height,
      })),
      {
        id: 'p-undated',
        tripId: 'quick-trip',
        filename: 'whatsapp_no_exif.jpg',
        source: 'local' as const,
        takenAtMs: null,
        location: null,
        locationSource: 'none' as const,
        locationConfidence: 0,
        width: 1080,
        height: 1080,
        aspectRatio: 1,
      },
    ];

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

    expect(project.unplacedPhotoIds).toEqual(['p-undated']);
    expect(project.stops.map((s) => s.allPhotoIds.length)).toEqual([3, 2, 5, 3]);
    expect(project.legs.map((l) => l.transportMode)).toEqual(['train', 'train', 'train']);
  });

  it('preserves exact calendar dates across Eastern and Western hemispheres without ±1 day shifts', async () => {
    const gt = await loadGroundTruth();

    // 1. Auto-clustered Japan trip (Kyoto first photo is 2025-10-15T07:35:12+09:00 = Oct 14 22:35Z)
    const japanSpecs = gt.allPhotosByTrip['japan-autumn'];
    const japanPhotos: PhotoAsset[] = [];
    for (let i = 0; i < japanSpecs.length; i++) {
      const buf = await fs.readFile(
        path.join(TRIPS_ROOT, 'japan-autumn', 'photos-with-exif', japanSpecs[i].filename)
      );
      const exif = await extractExifMetadata(buf);
      japanPhotos.push({
        id: `jp-${i + 1}`,
        tripId: 'jp-cal',
        filename: japanSpecs[i].filename,
        source: 'local',
        takenAtMs: exif.takenAtMs,
        location: exif.location,
        locationSource: 'exif',
        locationConfidence: 1,
        width: japanSpecs[i].width,
        height: japanSpecs[i].height,
        aspectRatio: japanSpecs[i].width / japanSpecs[i].height,
      });
    }

    const autoJapan = await assembleTripProject({
      tripId: 'jp-cal',
      photos: japanPhotos,
      allowNetworkGeocoding: false,
      locale: 'en',
    });

    expect(autoJapan.subtitleCustomized).toBe(false);
    expect(autoJapan.subtitle).toBe('Oct 10, 2025 – Oct 19, 2025');
    expect(getStopDateRangeIso(autoJapan.stops[2])).toEqual({
      startDateIso: '2025-10-15',
      endDateIso: '2025-10-17',
    });

    // 2. Manual stops with canonical startDateIso/endDateIso + noon/daytime UTC ms across Italy, Japan, Patagonia
    const manualProject = await assembleTripProject({
      tripId: 'hemi-manual',
      photos: [
        {
          id: 'p-kyoto-morning',
          tripId: 'hemi-manual',
          filename: 'kyoto.jpg',
          source: 'local',
          takenAtMs: Date.parse('2025-10-15T07:35:12+09:00'),
          location: null,
          locationSource: 'none',
          locationConfidence: 0,
          width: 1200,
          height: 900,
          aspectRatio: 4 / 3,
        },
        {
          id: 'p-patagonia-evening',
          tripId: 'hemi-manual',
          filename: 'chalten.jpg',
          source: 'local',
          takenAtMs: Date.parse('2025-03-13T22:30:00-03:00'),
          location: null,
          locationSource: 'none',
          locationConfidence: 0,
          width: 1200,
          height: 900,
          aspectRatio: 4 / 3,
        },
      ],
      manualStops: [
        {
          name: 'El Chaltén',
          region: 'Argentina',
          location: { lat: -49.3315, lng: -72.8863 },
          startDateIso: '2025-03-05',
          endDateIso: '2025-03-13',
          startMs: parseIsoDateToUtcMs('2025-03-05', 9),
          endMs: parseIsoDateToUtcMs('2025-03-13', 18),
        },
        {
          name: 'Venice',
          region: 'Italy',
          location: { lat: 45.4408, lng: 12.3155 },
          startDateIso: '2025-06-14',
          endDateIso: '2025-06-21',
          startMs: parseIsoDateToUtcMs('2025-06-14', 9),
          endMs: parseIsoDateToUtcMs('2025-06-21', 18),
        },
        {
          name: 'Kyoto',
          region: 'Japan',
          location: { lat: 35.0116, lng: 135.7681 },
          startDateIso: '2025-10-15',
          endDateIso: '2025-10-17',
          startMs: parseIsoDateToUtcMs('2025-10-15', 9),
          endMs: parseIsoDateToUtcMs('2025-10-17', 18),
        },
      ],
      locale: 'en',
    });

    expect(getStopDateRangeIso(manualProject.stops[0])).toEqual({
      startDateIso: '2025-03-05',
      endDateIso: '2025-03-13',
    });
    expect(getStopDateRangeIso(manualProject.stops[1])).toEqual({
      startDateIso: '2025-06-14',
      endDateIso: '2025-06-21',
    });
    expect(getStopDateRangeIso(manualProject.stops[2])).toEqual({
      startDateIso: '2025-10-15',
      endDateIso: '2025-10-17',
    });
    expect(formatSubtitle(manualProject.stops, 'en')).toBe('Mar 5, 2025 – Oct 17, 2025');

    // Local solar-time photo bucketing still assigns both morning Asia and late-night Patagonia photos
    expect(manualProject.stops[0].allPhotoIds).toEqual(['p-patagonia-evening']);
    expect(manualProject.stops[2].allPhotoIds).toEqual(['p-kyoto-morning']);
  });

  it('parses multilingual itineraries, preserves non-transport parentheticals, and handles cross-year/numbered lists', () => {
    expect(parseQuickItineraryText('19-21 Juin Rome\n12-13 Out Ushuaia (voo)', 2025)).toEqual([
      { name: 'Rome', startDateIso: '2025-06-19', endDateIso: '2025-06-21', transportMode: undefined },
      { name: 'Ushuaia', startDateIso: '2025-10-12', endDateIso: '2025-10-13', transportMode: 'flight' },
    ]);

    expect(
      parseQuickItineraryText(
        '10-12 Maggio · Roma\n10.-12. Okt Berlin\n10. Mär Wien (Zug)\nFév 13-14 Paris (tgv)\nAoût 1-3 Nice\nDéc 20-22 Lyon\nMarço 5-6 Buenos Aires',
        2025
      )
    ).toEqual([
      { name: 'Roma', startDateIso: '2025-05-10', endDateIso: '2025-05-12', transportMode: undefined },
      { name: 'Berlin', startDateIso: '2025-10-10', endDateIso: '2025-10-12', transportMode: undefined },
      { name: 'Wien', startDateIso: '2025-03-10', endDateIso: '2025-03-10', transportMode: 'train' },
      { name: 'Paris', startDateIso: '2025-02-13', endDateIso: '2025-02-14', transportMode: 'train' },
      { name: 'Nice', startDateIso: '2025-08-01', endDateIso: '2025-08-03', transportMode: undefined },
      { name: 'Lyon', startDateIso: '2025-12-20', endDateIso: '2025-12-22', transportMode: undefined },
      { name: 'Buenos Aires', startDateIso: '2025-03-05', endDateIso: '2025-03-06', transportMode: undefined },
    ]);

    // Non-transport geographic parentheticals must remain untouched
    expect(
      parseQuickItineraryText(
        'Mar 7-8 Santiago (Chile)\nMar 9-10 Bariloche (Rio Negro)\nOct 10-12 Cartagena (Caribbean)',
        2025
      )
    ).toEqual([
      { name: 'Santiago (Chile)', startDateIso: '2025-03-07', endDateIso: '2025-03-08', transportMode: undefined },
      { name: 'Bariloche (Rio Negro)', startDateIso: '2025-03-09', endDateIso: '2025-03-10', transportMode: undefined },
      { name: 'Cartagena (Caribbean)', startDateIso: '2025-10-10', endDateIso: '2025-10-12', transportMode: undefined },
    ]);

    // Comma-separated single-day, `de` forms, numbered items, and cross-year rollover
    expect(
      parseQuickItineraryText('19 Juin Venice, 20 Juin Florence, 21 Juin Rome', 2025)
    ).toEqual([
      { name: 'Venice', startDateIso: '2025-06-19', endDateIso: '2025-06-19', transportMode: undefined },
      { name: 'Florence', startDateIso: '2025-06-20', endDateIso: '2025-06-20', transportMode: undefined },
      { name: 'Rome', startDateIso: '2025-06-21', endDateIso: '2025-06-21', transportMode: undefined },
    ]);

    expect(
      parseQuickItineraryText(
        '1. Oct 10-12 Tokyo\n2. Oct 13-14 Hakone (train)\n1) 10 de out Tóquio, 2) 13-15 de out Paraty (ônibus)\n30 déc - 2 jan Tokyo',
        2025
      )
    ).toEqual([
      { name: 'Tokyo', startDateIso: '2025-10-10', endDateIso: '2025-10-12', transportMode: undefined },
      { name: 'Hakone', startDateIso: '2025-10-13', endDateIso: '2025-10-14', transportMode: 'train' },
      { name: 'Tóquio', startDateIso: '2025-10-10', endDateIso: '2025-10-10', transportMode: undefined },
      { name: 'Paraty', startDateIso: '2025-10-13', endDateIso: '2025-10-15', transportMode: 'bus' },
      { name: 'Tokyo', startDateIso: '2025-12-30', endDateIso: '2026-01-02', transportMode: undefined },
    ]);
  });

  it('filters cityOnly results, applies regional proximity bias without breaking intercontinental queries, and avoids admin sub-units in reverseGeocode', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/') && url.includes('q=Bariloche')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-96.8, 32.8] },
                properties: {
                  name: 'Bariloche Drive',
                  osm_key: 'highway',
                  type: 'street',
                  state: 'Texas',
                  country: 'United States',
                },
              },
              {
                geometry: { coordinates: [-97.1, 31.5] },
                properties: {
                  name: 'Bariloche',
                  osm_key: 'place',
                  osm_value: 'town',
                  type: 'city',
                  state: 'Texas',
                  country: 'United States',
                },
              },
              {
                geometry: { coordinates: [-71.3103, -41.1335] },
                properties: {
                  name: 'San Carlos de Bariloche',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Río Negro',
                  country: 'Argentina',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/') && url.includes('q=Paris')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [2.3522, 48.8566] },
                properties: {
                  name: 'Paris',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  country: 'France',
                },
              },
              {
                geometry: { coordinates: [-95.5555, 33.6609] },
                properties: {
                  name: 'Paris',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Texas',
                  country: 'United States',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/') && url.includes('q=Tokyo')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [139.6503, 35.6762] },
                properties: {
                  name: 'Tokyo',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Tokyo',
                  country: 'Japan',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/reverse') && url.includes('lat=-34.6037')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                properties: {
                  name: 'Comuna 3',
                  district: 'Comuna 3',
                  county: 'Comuna 3',
                  country: 'Argentina',
                },
              },
              {
                properties: {
                  city: 'Buenos Aires',
                  country: 'Argentina',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/reverse') && url.includes('lat=-41.1335')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                properties: {
                  name: 'Ejido Villa Llao Llao',
                  county: 'Departamento Bariloche',
                  state: 'Río Negro',
                  country: 'Argentina',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const buenosAires = { lat: -34.6037, lng: -58.3816 };

    const barilocheHits = await searchPlaces('Bariloche', {
      allowNetwork: true,
      cityOnly: true,
      proximity: buenosAires,
      limit: 5,
    });
    expect(barilocheHits[0].name).toBe('San Carlos de Bariloche');
    expect(barilocheHits[0].region).toBe('Río Negro, Argentina');
    expect(barilocheHits.some((h) => h.name === 'Bariloche Drive')).toBe(false);

    // Intercontinental query from Buenos Aires to Paris still prefers Paris, France
    const parisHits = await searchPlaces('Paris', {
      allowNetwork: true,
      cityOnly: true,
      proximity: buenosAires,
      limit: 5,
    });
    expect(parisHits[0].name).toBe('Paris');
    expect(parisHits[0].region).toBe('France');

    // Deduplicates state === name ("Tokyo, Tokyo, Japan" -> "Japan")
    const tokyoHits = await searchPlaces('Tokyo', { allowNetwork: true, cityOnly: true });
    expect(tokyoHits[0].region).toBe('Japan');

    // reverseGeocode skips "Comuna 3" and finds "Buenos Aires" from limit=5 features
    const revBa = await reverseGeocode(buenosAires, { allowNetwork: true });
    expect(revBa).toEqual({ name: 'Buenos Aires', region: 'Argentina' });

    // reverseGeocode falls back to WELL_KNOWN_PLACES before returning "Ejido Villa Llao Llao"
    const revBrc = await reverseGeocode({ lat: -41.1335, lng: -71.3103 }, { allowNetwork: true });
    expect(revBrc).toEqual({ name: 'Bariloche', region: 'Argentina' });

    // Verify URL params & security headers on every fetch
    const apiUrls = fetchSpy.mock.calls.map(([u]) => String(u));
    expect(apiUrls.some((u) => u.includes('layer=city') && u.includes('lat=-34.6037') && u.includes('lon=-58.3816'))).toBe(true);
    expect(apiUrls.some((u) => u.includes('/reverse') && u.includes('limit=5'))).toBe(true);
    for (const [, init] of fetchSpy.mock.calls) {
      expect(init?.referrerPolicy).toBe('no-referrer');
      expect(init?.credentials).toBe('omit');
      expect(init?.signal).toBeDefined();
    }
  });

  it('rejects invalid calendar dates and parses explicit cross-year ranges in quick-itinerary', () => {
    expect(
      parseQuickItineraryText(
        'Feb 30 Tokyo\nApr 31 Rome\nFeb 29 Kyoto\n2025-02-30 Osaka\n30 Feb 2025 Nara',
        2025
      )
    ).toEqual([
      { name: 'Tokyo', startDateIso: null, endDateIso: null, transportMode: undefined },
      { name: 'Rome', startDateIso: null, endDateIso: null, transportMode: undefined },
      { name: 'Kyoto', startDateIso: null, endDateIso: null, transportMode: undefined },
      { name: 'Osaka', startDateIso: null, endDateIso: null, transportMode: undefined },
      { name: 'Nara', startDateIso: null, endDateIso: null, transportMode: undefined },
    ]);

    expect(parseQuickItineraryText('Feb 29 Kyoto', 2024)).toEqual([
      { name: 'Kyoto', startDateIso: '2024-02-29', endDateIso: '2024-02-29', transportMode: undefined },
    ]);

    expect(
      parseQuickItineraryText(
        'Dec 30, 2025 - Jan 2, 2026 Tokyo\n30 Dec 2025 - 2 Jan 2026 Kyoto\nDec 30 - Jan 2, 2026 Osaka\n30 Dec 2025 - 2 Jan Hakone (train)',
        2025
      )
    ).toEqual([
      { name: 'Tokyo', startDateIso: '2025-12-30', endDateIso: '2026-01-02', transportMode: undefined },
      { name: 'Kyoto', startDateIso: '2025-12-30', endDateIso: '2026-01-02', transportMode: undefined },
      { name: 'Osaka', startDateIso: '2025-12-30', endDateIso: '2026-01-02', transportMode: undefined },
      { name: 'Hakone', startDateIso: '2025-12-30', endDateIso: '2026-01-02', transportMode: 'train' },
    ]);
  });

  it('prevents regional namesake towns/villages within 2500 km from hijacking rank-0 global capitals while keeping regional cities preferred over distant towns', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/') && url.includes('q=Paris')) {
        // When near BA, return Paris FR (rank 0 city) + small village París in BA (rank 1 village);
        // otherwise return Paris FR (rank 0 city) + Paris TX (rank 1 city)
        const isBa = url.includes('lat=-34.6');
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [2.3522, 48.8566] },
                properties: {
                  name: 'Paris',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  country: 'France',
                },
              },
              isBa
                ? {
                    geometry: { coordinates: [-58.5, -34.7] },
                    properties: {
                      name: 'París',
                      osm_key: 'place',
                      osm_value: 'village',
                      type: 'city',
                      state: 'Buenos Aires',
                      country: 'Argentina',
                    },
                  }
                : {
                    geometry: { coordinates: [-95.5555, 33.6609] },
                    properties: {
                      name: 'Paris',
                      osm_key: 'place',
                      osm_value: 'city',
                      type: 'city',
                      state: 'Texas',
                      country: 'United States',
                    },
                  },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/') && url.includes('q=London')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-0.1278, 51.5074] },
                properties: {
                  name: 'London',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  country: 'United Kingdom',
                },
              },
              {
                geometry: { coordinates: [-81.2453, 42.9849] },
                properties: {
                  name: 'London',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Ontario',
                  country: 'Canada',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/') && url.includes('q=Rome')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [12.4964, 41.9028] },
                properties: {
                  name: 'Rome',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  country: 'Italy',
                },
              },
              {
                geometry: { coordinates: [-75.4557, 43.2128] },
                properties: {
                  name: 'Rome',
                  osm_key: 'place',
                  osm_value: 'town',
                  type: 'city',
                  state: 'New York',
                  country: 'United States',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/') && url.includes('q=Bariloche')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-97.1, 31.5] },
                properties: {
                  name: 'Bariloche',
                  osm_key: 'place',
                  osm_value: 'town',
                  type: 'city',
                  state: 'Texas',
                  country: 'United States',
                },
              },
              {
                geometry: { coordinates: [-71.3103, -41.1335] },
                properties: {
                  name: 'San Carlos de Bariloche',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Río Negro',
                  country: 'Argentina',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    // Mexico City -> Paris (Paris TX at 1622 km must NOT beat Paris France)
    const mexParis = await searchPlaces('Paris', {
      allowNetwork: true,
      cityOnly: true,
      proximity: { lat: 19.4326, lng: -99.1332 },
    });
    expect(mexParis[0]).toMatchObject({ name: 'Paris', region: 'France' });

    // NYC -> London (London ON at 638 km must NOT beat London UK)
    const nycLondon = await searchPlaces('London', {
      allowNetwork: true,
      cityOnly: true,
      proximity: { lat: 40.7128, lng: -74.006 },
    });
    expect(nycLondon[0]).toMatchObject({ name: 'London', region: 'United Kingdom' });

    // NYC -> Rome (Rome NY at 305 km must NOT beat Rome Italy)
    const nycRome = await searchPlaces('Rome', {
      allowNetwork: true,
      cityOnly: true,
      proximity: { lat: 40.7128, lng: -74.006 },
    });
    expect(nycRome[0]).toMatchObject({ name: 'Rome', region: 'Italy' });

    // Buenos Aires -> Paris (local village París in BA must NOT beat Paris France)
    const baParis = await searchPlaces('Paris', {
      allowNetwork: true,
      cityOnly: true,
      proximity: { lat: -34.6, lng: -58.4 },
    });
    expect(baParis[0]).toMatchObject({ name: 'Paris', region: 'France' });

    // Buenos Aires -> Bariloche & local Bariloche -> Bariloche still prefer San Carlos de Bariloche, Argentina
    const baBariloche = await searchPlaces('Bariloche', {
      allowNetwork: true,
      cityOnly: true,
      proximity: { lat: -34.6, lng: -58.4 },
    });
    expect(baBariloche[0]).toMatchObject({
      name: 'San Carlos de Bariloche',
      region: 'Río Negro, Argentina',
    });

    const localBariloche = await searchPlaces('Bariloche', {
      allowNetwork: true,
      cityOnly: true,
      proximity: { lat: -41.1, lng: -71.3 },
    });
    expect(localBariloche[0]).toMatchObject({
      name: 'San Carlos de Bariloche',
      region: 'Río Negro, Argentina',
    });
  });

  it('resolves parenthesized and comma-separated region qualifiers online & offline and keeps cache keys isolated', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/') && url.includes('Santiago')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-8.5448, 42.8782] },
                properties: {
                  name: 'Santiago de Compostela',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Galicia',
                  country: 'Spain',
                },
              },
              {
                geometry: { coordinates: [-70.6693, -33.4489] },
                properties: {
                  name: 'Santiago',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Región Metropolitana',
                  country: 'Chile',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/') && url.includes('Bariloche')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-97.1, 31.5] },
                properties: {
                  name: 'Bariloche',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Texas',
                  country: 'United States',
                },
              },
              {
                geometry: { coordinates: [-43.1729, -22.9068] },
                properties: {
                  name: 'Bariloche',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Rio de Janeiro',
                  country: 'Brazil',
                },
              },
              {
                geometry: { coordinates: [-71.3103, -41.1335] },
                properties: {
                  name: 'San Carlos de Bariloche',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Río Negro',
                  country: 'Argentina',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const buenosAires = { lat: -34.6037, lng: -58.3816 };

    // Online parenthesized & comma-separated (with and without proximity)
    const santiagoParens = await searchPlaces('Santiago (Chile)', {
      allowNetwork: true,
      cityOnly: true,
      proximity: buenosAires,
    });
    expect(santiagoParens[0]).toMatchObject({
      name: 'Santiago',
      region: 'Región Metropolitana, Chile',
    });

    const santiagoNoProx = await searchPlaces('Santiago (Chile)', {
      allowNetwork: true,
      cityOnly: true,
    });
    expect(santiagoNoProx[0]).toMatchObject({
      name: 'Santiago',
      region: 'Región Metropolitana, Chile',
    });

    const santiagoComma = await searchPlaces('Santiago, Chile', {
      allowNetwork: true,
      cityOnly: true,
      proximity: buenosAires,
    });
    expect(santiagoComma[0]).toMatchObject({
      name: 'Santiago',
      region: 'Región Metropolitana, Chile',
    });

    // Unqualified Santiago still resolves rank-0 from Photon (cache key isolated from qualified)
    const santiagoPlain = await searchPlaces('Santiago', {
      allowNetwork: true,
      cityOnly: true,
      proximity: buenosAires,
    });
    expect(santiagoPlain[0]).toMatchObject({
      name: 'Santiago de Compostela',
      region: 'Galicia, Spain',
    });

    // Multi-word parenthesized qualifier "Rio Negro" matches Río Negro, Argentina (not Rio de Janeiro or Texas)
    const barilocheParens = await searchPlaces('Bariloche (Rio Negro)', {
      allowNetwork: true,
      cityOnly: true,
      proximity: buenosAires,
    });
    expect(barilocheParens[0]).toMatchObject({
      name: 'San Carlos de Bariloche',
      region: 'Río Negro, Argentina',
    });

    const barilocheComma = await searchPlaces('Bariloche, Rio Negro', {
      allowNetwork: true,
      cityOnly: true,
      proximity: buenosAires,
    });
    expect(barilocheComma[0]).toMatchObject({
      name: 'San Carlos de Bariloche',
      region: 'Río Negro, Argentina',
    });

    // Distinct cache keys should have triggered separate network requests for each distinct query
    expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(5);

    // Offline (allowNetwork: false)
    clearGeocoderCachesForTesting();
    const santiagoOffline = await searchPlaces('Santiago (Chile)', {
      allowNetwork: false,
      cityOnly: true,
    });
    expect(santiagoOffline).toHaveLength(1);
    expect(santiagoOffline[0]).toMatchObject({ name: 'Santiago', region: 'Chile' });

    const santiagoCommaOffline = await searchPlaces('Santiago, Chile', {
      allowNetwork: false,
      cityOnly: true,
    });
    expect(santiagoCommaOffline[0]).toMatchObject({ name: 'Santiago', region: 'Chile' });

    const barilocheOffline = await searchPlaces('Bariloche (Rio Negro)', {
      allowNetwork: false,
      cityOnly: true,
    });
    expect(barilocheOffline).toHaveLength(1);
    expect(barilocheOffline[0]).toMatchObject({ name: 'Bariloche', region: 'Argentina' });

    const barilocheCommaOffline = await searchPlaces('Bariloche, Rio Negro', {
      allowNetwork: false,
      cityOnly: true,
    });
    expect(barilocheCommaOffline[0]).toMatchObject({ name: 'Bariloche', region: 'Argentina' });

    // Mismatched qualifier offline must NOT return wrong region
    const santiagoWrongOffline = await searchPlaces('Santiago (Spain)', {
      allowNetwork: false,
      cityOnly: true,
    });
    expect(santiagoWrongOffline).toEqual([]);
  });

  it('ranks rank-1 cities above rank-0 towns, supports administrative city boundaries, and preserves rank-0 equal-tier cities', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/') && url.includes('q=Paris')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-95.5555, 33.6609] },
                properties: {
                  name: 'Paris',
                  osm_key: 'place',
                  osm_value: 'town',
                  type: 'city',
                  state: 'Texas',
                  country: 'United States',
                },
              },
              {
                geometry: { coordinates: [2.3522, 48.8566] },
                properties: {
                  name: 'Paris',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  country: 'France',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/') && url.includes('q=Rome')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-75.4557, 43.2128] },
                properties: {
                  name: 'Rome',
                  osm_key: 'place',
                  osm_value: 'town',
                  type: 'city',
                  state: 'New York',
                  country: 'United States',
                },
              },
              {
                geometry: { coordinates: [12.4964, 41.9028] },
                properties: {
                  name: 'Rome',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  country: 'Italy',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/') && url.includes('q=Bariloche')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-97.1, 31.5] },
                properties: {
                  name: 'Bariloche',
                  osm_key: 'place',
                  osm_value: 'town',
                  type: 'city',
                  state: 'Texas',
                  country: 'United States',
                },
              },
              {
                geometry: { coordinates: [-71.3103, -41.1335] },
                properties: {
                  name: 'San Carlos de Bariloche',
                  osm_key: 'boundary',
                  osm_value: 'administrative',
                  type: 'city',
                  state: 'Río Negro',
                  country: 'Argentina',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/') && url.includes('q=Springfield')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-89.6501, 39.7817] },
                properties: {
                  name: 'Springfield',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Illinois',
                  country: 'United States',
                },
              },
              {
                geometry: { coordinates: [-72.5898, 42.1015] },
                properties: {
                  name: 'Springfield',
                  osm_key: 'place',
                  osm_value: 'city',
                  type: 'city',
                  state: 'Massachusetts',
                  country: 'United States',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    // Paris TX (town, rank 0) must lose to Paris FR (city, rank 1) from Mexico City
    const parisFromMexico = await searchPlaces('Paris', {
      allowNetwork: true,
      cityOnly: true,
      proximity: { lat: 19.4326, lng: -99.1332 },
    });
    expect(parisFromMexico[0]).toMatchObject({ name: 'Paris', region: 'France' });

    // Rome NY (town, rank 0) must lose to Rome IT (city, rank 1) from NYC
    const romeFromNyc = await searchPlaces('Rome', {
      allowNetwork: true,
      cityOnly: true,
      proximity: { lat: 40.7128, lng: -74.006 },
    });
    expect(romeFromNyc[0]).toMatchObject({ name: 'Rome', region: 'Italy' });

    // Bariloche (osm_value: 'administrative', type: 'city', rank 1) beats Bariloche TX (town, rank 0)
    const barilocheAdmin = await searchPlaces('Bariloche', {
      allowNetwork: true,
      cityOnly: true,
      proximity: { lat: -34.6037, lng: -58.3816 },
    });
    expect(barilocheAdmin[0]).toMatchObject({
      name: 'San Carlos de Bariloche',
      region: 'Río Negro, Argentina',
    });

    // Equal-tier rank-0 city (Springfield, IL) still beats rank-1 city (Springfield, MA) even near Boston
    const springfieldFromBoston = await searchPlaces('Springfield', {
      allowNetwork: true,
      cityOnly: true,
      proximity: { lat: 42.3601, lng: -71.0589 },
    });
    expect(springfieldFromBoston[0]).toMatchObject({
      name: 'Springfield',
      region: 'Illinois, United States',
    });
  });

  it('rejects out-of-range day numbers (>31 or 0) without leaking date tokens into stop names', () => {
    expect(
      parseQuickItineraryText(
        '10-32 Oct Tokyo\nOct 32 Tokyo\n32 Oct Tokyo\nOct 0 Tokyo\n0 Oct Tokyo\nOct 10-32 Tokyo',
        2025
      )
    ).toEqual([
      { name: 'Tokyo', startDateIso: null, endDateIso: null, transportMode: undefined },
      { name: 'Tokyo', startDateIso: null, endDateIso: null, transportMode: undefined },
      { name: 'Tokyo', startDateIso: null, endDateIso: null, transportMode: undefined },
      { name: 'Tokyo', startDateIso: null, endDateIso: null, transportMode: undefined },
      { name: 'Tokyo', startDateIso: null, endDateIso: null, transportMode: undefined },
      { name: 'Tokyo', startDateIso: null, endDateIso: null, transportMode: undefined },
    ]);
  });
});
