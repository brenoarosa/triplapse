import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import {
  assertSafeImageDimensions,
  inspectImageHeaderDimensions,
} from '@/lib/ingestion/image-processor';
import { extractPhotosFromZip, streamPhotosFromZip } from '@/lib/ingestion/zip-importer';
import { readZipEntryUint8ArrayBounded, ZipLimitError } from '@/lib/ingestion/zip-limits';
import { reverseGeocode, searchPlaces } from '@/lib/intelligence/geocoder';
import {
  getMapThemePalette,
  isMapThemeId,
  loadThemedMapStyle,
  MAP_THEMES,
} from '@/lib/map/styles';
import { validateAndSanitizeBackupProject } from '@/lib/storage/project-io';
import type { TripProject } from '@/types/trip';

const TRIPS_ROOT = path.resolve(__dirname, '../../mock-data/trips');

function buildValidBackupPayload(): Record<string, unknown> {
  return {
    id: 'old-trip-1',
    schemaVersion: 1,
    title: 'Summer Escape',
    subtitle: 'Jun 14 – Jun 16',
    createdAtMs: 1700000000000,
    updatedAtMs: 1700000000000,
    photos: [
      {
        id: 'old-p1',
        tripId: 'old-trip-1',
        filename: 'IMG_001.jpg',
        source: 'local',
        takenAtMs: 1700000000000,
        location: { lat: 45.4408, lng: 12.3155 },
        locationSource: 'exif',
        locationConfidence: 1,
        width: 1200,
        height: 900,
        aspectRatio: 1200 / 900,
      },
      {
        id: 'old-p2',
        tripId: 'old-trip-1',
        filename: 'IMG_002.jpg',
        source: 'zip',
        takenAtMs: 1700003600000,
        location: null,
        locationSource: 'none',
        locationConfidence: 0,
        width: 900,
        height: 1200,
        aspectRatio: 0.75,
      },
    ],
    stops: [
      {
        id: 'stop-1',
        order: 0,
        name: 'Venice',
        region: 'Italy',
        center: { lat: 45.4408, lng: 12.3155 },
        startMs: 1700000000000,
        endMs: 1700086400000,
        allPhotoIds: ['old-p1', 'nonexistent-id'],
        featuredPhotoIds: ['old-p1'],
        collageLayout: 'polaroid-stack',
      },
      {
        id: 'stop-2',
        order: 1,
        name: 'Florence',
        region: 'Italy',
        center: { lat: 43.7696, lng: 11.2558 },
        startMs: 1700086400000,
        endMs: 1700172800000,
        allPhotoIds: [],
        featuredPhotoIds: [],
        collageLayout: 'editorial-grid',
      },
    ],
    legs: [
      {
        id: 'leg-1',
        fromStopId: 'stop-1',
        toStopId: 'stop-2',
        transportMode: 'train',
        path: [
          { lat: 45.4408, lng: 12.3155 },
          { lat: 43.7696, lng: 11.2558 },
        ],
        pathSource: 'geodesic-arc',
        distanceKm: 205,
      },
    ],
    unplacedPhotoIds: ['old-p2', 'missing-photo'],
    settings: {
      aspectRatio: '9:16',
      mapTheme: 'warm-vintage',
      durationPreset: 30,
      showIntro: true,
      showOutroStats: true,
      showTimelineHud: true,
      distanceUnit: 'km',
    },
  };
}

function makeMinimalPngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8); // IHDR
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

describe('Security & Input Hardening', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sanitizes valid backup payloads, remaps IDs, and strips prototype/unknown keys', () => {
    const raw = JSON.parse(
      JSON.stringify({
        ...buildValidBackupPayload(),
        extraField: 'should-be-dropped',
      })
    ) as Record<string, unknown>;
    (raw.settings as Record<string, unknown>).mapTheme = 'constructor';
    (raw.settings as Record<string, unknown>).durationPreset = 999_999;
    (raw.stops as Array<Record<string, unknown>>)[0].holdDurationMs = 99_999_999;

    const { project, idMap } = validateAndSanitizeBackupProject(
      raw,
      'trip-fresh-1',
      'Unsupported backup'
    );

    expect(project.id).toBe('trip-fresh-1');
    expect('extraField' in project).toBe(false);
    expect(project.settings.mapTheme).toBe('clean-light');
    expect(project.settings.durationPreset).toBe('auto');
    expect(project.stops[0].holdDurationMs).toBe(15_000);
    expect(project.stops[0].allPhotoIds).toEqual(['trip-fresh-1-p1']);
    expect(project.unplacedPhotoIds).toEqual(['trip-fresh-1-p2']);
    expect(idMap.get('old-p1')).toBe('trip-fresh-1-p1');
    expect(idMap.get('old-p2')).toBe('trip-fresh-1-p2');
  });

  it('rejects malformed backup payloads, path-traversal photo IDs, and out-of-range coordinates', () => {
    // Path traversal photo ID
    const traversalPayload = buildValidBackupPayload();
    (traversalPayload.photos as Array<Record<string, unknown>>)[0].id = '../project';
    expect(() =>
      validateAndSanitizeBackupProject(traversalPayload, 'trip-new', 'Unsupported backup')
    ).toThrow('Unsupported backup');

    // Out-of-range coordinate
    const badCoordPayload = buildValidBackupPayload();
    (badCoordPayload.stops as Array<Record<string, unknown>>)[0].center = { lat: 999, lng: 12 };
    expect(() =>
      validateAndSanitizeBackupProject(badCoordPayload, 'trip-new', 'Unsupported backup')
    ).toThrow('Unsupported backup');

    // Missing required arrays
    const missingArrays = buildValidBackupPayload();
    delete missingArrays.photos;
    expect(() =>
      validateAndSanitizeBackupProject(missingArrays, 'trip-new', 'Unsupported backup')
    ).toThrow('Unsupported backup');

    // Oversized leg path
    const hugePath = buildValidBackupPayload();
    (hugePath.legs as Array<Record<string, unknown>>)[0].path = Array.from(
      { length: 600 },
      () => ({ lat: 45, lng: 12 })
    );
    expect(() =>
      validateAndSanitizeBackupProject(hugePath, 'trip-new', 'Unsupported backup')
    ).toThrow('Unsupported backup');
  });

  it('guards MAP_THEMES lookups and clamps render schedule bounds', () => {
    expect(isMapThemeId('clean-light')).toBe(true);
    expect(isMapThemeId('constructor')).toBe(false);
    expect(isMapThemeId('__proto__')).toBe(false);
    expect(getMapThemePalette('constructor')).toBe(MAP_THEMES['clean-light']);
    expect(getMapThemePalette('nonexistent')).toBe(MAP_THEMES['clean-light']);

    const { project } = validateAndSanitizeBackupProject(
      buildValidBackupPayload(),
      'trip-sched',
      'Unsupported backup'
    );
    const corrupted: TripProject = {
      ...project,
      stops: project.stops.map((s) => ({ ...s, holdDurationMs: 5_000_000 })),
      settings: {
        ...project.settings,
        durationPreset: 999_999 as unknown as TripProject['settings']['durationPreset'],
      },
    };
    const schedule = buildRenderSchedule(corrupted);
    expect(schedule.totalDurationMs).toBeLessThanOrEqual(75_000);
  });

  it('aborts oversized deflate ZIP bombs and enforces entry/archive ceilings', async () => {
    const zip = new JSZip();
    zip.file('bomb.json', 'A'.repeat(2 * 1024 * 1024)); // compresses tiny, expands to 2 MB
    const archive = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    expect(archive.byteLength).toBeLessThan(16 * 1024);

    const loaded = await JSZip.loadAsync(archive);
    const entry = loaded.file('bomb.json')!;
    await expect(readZipEntryUint8ArrayBounded(entry, 64 * 1024, 'bomb.json')).rejects.toThrow(
      ZipLimitError
    );

    await expect(
      extractPhotosFromZip(archive, { maxSidecarBytes: 32 * 1024 })
    ).rejects.toThrow(ZipLimitError);

    await expect(
      extractPhotosFromZip(archive, { maxArchiveBytes: 100 })
    ).rejects.toThrow(ZipLimitError);

    // Streaming real mock album works cleanly one photo at a time
    const rioAlbum = await fs.readFile(path.join(TRIPS_ROOT, 'rio-weekend', 'album.zip'));
    const seenIndices: number[] = [];
    const total = await streamPhotosFromZip(rioAlbum, (_photo, idx) => {
      seenIndices.push(idx);
    });
    expect(total).toBe(7);
    expect(seenIndices).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('parses JPEG/PNG headers and rejects oversized image dimension bombs', async () => {
    const sampleJpg = await fs.readFile(
      path.join(
        TRIPS_ROOT,
        'rio-weekend',
        'photos-with-exif',
        'IMG_20250919_175520_rio_ipanema.jpg'
      )
    );
    const jpgDims = inspectImageHeaderDimensions(new Uint8Array(sampleJpg));
    expect(jpgDims).toEqual({ width: 1200, height: 900 });
    expect(() => assertSafeImageDimensions(jpgDims!.width, jpgDims!.height)).not.toThrow();

    const bombPng = makeMinimalPngHeader(20_000, 20_000);
    const pngDims = inspectImageHeaderDimensions(bombPng);
    expect(pngDims).toEqual({ width: 20_000, height: 20_000 });
    expect(() => assertSafeImageDimensions(pngDims!.width, pngDims!.height)).toThrow();

    const pixelBombPng = makeMinimalPngHeader(10_000, 10_000); // 100 MP > 64 MP cap
    const mpDims = inspectImageHeaderDimensions(pixelBombPng);
    expect(() => assertSafeImageDimensions(mpDims!.width, mpDims!.height)).toThrow();
  });

  it('sends no-referrer and credentials: omit on external geocoder and map style requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await reverseGeocode({ lat: 12.3456, lng: 56.7891 }, { allowNetwork: true, locale: 'en' });
    await searchPlaces('UniqueTestCityXYZ', { allowNetwork: true, locale: 'en' });
    await loadThemedMapStyle('clean-light');

    expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
    for (const [, init] of fetchSpy.mock.calls) {
      expect(init?.referrerPolicy).toBe('no-referrer');
      expect(init?.credentials).toBe('omit');
      expect(init?.signal).toBeDefined();
    }
  });
});
