import { describe, expect, it } from 'vitest';
import { computeFrameState } from '@/lib/animation/frame-state';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { getVisualLegPath } from '@/lib/geo/curve';
import { computeOverlayScale } from '@/lib/renderer/collage-layouts';
import { DEFAULT_TRIP_SETTINGS, getExportDimensions, type TripProject } from '@/types/trip';

function makeSampleProject(): TripProject {
  return {
    id: 'anim-test',
    schemaVersion: 1,
    title: 'Autumn in Japan',
    subtitle: 'Oct 10 – Oct 19, 2025',
    createdAtMs: Date.parse('2025-10-10T00:00:00Z'),
    updatedAtMs: Date.parse('2025-10-19T00:00:00Z'),
    photos: [
      {
        id: 'p1',
        tripId: 'anim-test',
        filename: 'a.jpg',
        source: 'demo',
        takenAtMs: Date.parse('2025-10-10T09:00:00Z'),
        location: { lat: 35.6762, lng: 139.6503 },
        locationSource: 'exif',
        locationConfidence: 1,
        width: 1200,
        height: 900,
        aspectRatio: 4 / 3,
      },
      {
        id: 'p2',
        tripId: 'anim-test',
        filename: 'b.jpg',
        source: 'demo',
        takenAtMs: Date.parse('2025-10-15T09:00:00Z'),
        location: { lat: 35.0116, lng: 135.7681 },
        locationSource: 'exif',
        locationConfidence: 1,
        width: 900,
        height: 1200,
        aspectRatio: 3 / 4,
      },
    ],
    stops: [
      {
        id: 'stop-1',
        order: 0,
        name: 'Tokyo',
        region: 'Japan',
        center: { lat: 35.6762, lng: 139.6503 },
        startMs: Date.parse('2025-10-10T00:00:00Z'),
        endMs: Date.parse('2025-10-12T00:00:00Z'),
        allPhotoIds: ['p1'],
        featuredPhotoIds: ['p1'],
        collageLayout: 'polaroid-stack',
      },
      {
        id: 'stop-2',
        order: 1,
        name: 'Kyoto',
        region: 'Japan',
        center: { lat: 35.0116, lng: 135.7681 },
        startMs: Date.parse('2025-10-15T00:00:00Z'),
        endMs: Date.parse('2025-10-17T00:00:00Z'),
        allPhotoIds: ['p2'],
        featuredPhotoIds: ['p2'],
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
          { lat: 35.6762, lng: 139.6503 },
          { lat: 35.2, lng: 137.7 },
          { lat: 35.0116, lng: 135.7681 },
        ],
        pathSource: 'timeline-gps',
        distanceKm: 370,
      },
    ],
    unplacedPhotoIds: [],
    settings: { ...DEFAULT_TRIP_SETTINGS },
  };
}

describe('Deterministic Animation Scheduler & FrameState', () => {
  it('allocates contiguous non-overlapping segments across intro, stops, legs, and outro', () => {
    const project = makeSampleProject();
    const schedule = buildRenderSchedule(project);

    expect(schedule.segments.map((s) => s.type)).toEqual(['intro', 'stop', 'leg', 'stop', 'outro']);
    expect(schedule.segments[0].startMs).toBe(0);
    for (let i = 1; i < schedule.segments.length; i++) {
      expect(schedule.segments[i].startMs).toBe(schedule.segments[i - 1].endMs);
    }
    expect(schedule.totalDurationMs).toBe(schedule.segments[schedule.segments.length - 1].endMs);
  });

  it('honors fixed 15s / 30s / 60s duration presets', () => {
    const project = makeSampleProject();
    for (const preset of [15, 30, 60] as const) {
      project.settings.durationPreset = preset;
      const schedule = buildRenderSchedule(project);
      expect(Math.abs(schedule.totalDurationMs - preset * 1000)).toBeLessThan(100);
    }
  });

  it('produces continuous, finite camera and progress states across 30fps samples', () => {
    const project = makeSampleProject();
    const schedule = buildRenderSchedule(project);
    const totalFrames = Math.ceil((schedule.totalDurationMs / 1000) * 30);

    let prevProgress = -1;
    let sawCollage = false;
    let sawTransport = false;
    let sawOutro = false;

    for (let f = 0; f <= totalFrames; f++) {
      const state = computeFrameState(project, schedule, (f * 1000) / 30);
      expect(Number.isFinite(state.camera.center[0])).toBe(true);
      expect(Number.isFinite(state.camera.center[1])).toBe(true);
      expect(Number.isFinite(state.camera.zoom)).toBe(true);
      expect(state.camera.zoom).toBeGreaterThan(1.5);
      expect(state.camera.zoom).toBeLessThan(18);
      expect(state.overallProgress).toBeGreaterThanOrEqual(prevProgress);
      prevProgress = state.overallProgress;

      if (state.activeCollage) sawCollage = true;
      if (state.activeTransport) sawTransport = true;
      if (state.outroState && state.outroState.opacity > 0.5) sawOutro = true;
    }

    expect(sawCollage).toBe(true);
    expect(sawTransport).toBe(true);
    expect(sawOutro).toBe(true);
  });

  it('curves straight/geodesic legs smoothly while keeping exact start/end stop coordinates pinned', () => {
    const straightLeg = {
      id: 'leg-straight',
      fromStopId: 'stop-1',
      toStopId: 'stop-2',
      transportMode: 'flight' as const,
      path: [
        { lat: -34.6037, lng: -58.3816 },
        { lat: -41.1335, lng: -71.3103 },
      ],
      pathSource: 'geodesic-arc' as const,
      distanceKm: 1340,
    };

    const curved = getVisualLegPath(straightLeg);
    expect(curved.length).toBeGreaterThan(30);
    expect(curved[0].lat).toBeCloseTo(straightLeg.path[0].lat, 5);
    expect(curved[0].lng).toBeCloseTo(straightLeg.path[0].lng, 5);
    expect(curved[curved.length - 1].lat).toBeCloseTo(straightLeg.path[1].lat, 5);
    expect(curved[curved.length - 1].lng).toBeCloseTo(straightLeg.path[1].lng, 5);

    // Midpoint should visibly bow off the straight chord midpoint
    const midChordLat = (straightLeg.path[0].lat + straightLeg.path[1].lat) / 2;
    const midChordLng = (straightLeg.path[0].lng + straightLeg.path[1].lng) / 2;
    const midCurve = curved[Math.floor(curved.length / 2)];
    const bowDelta = Math.hypot(midCurve.lat - midChordLat, midCurve.lng - midChordLng);
    expect(bowDelta).toBeGreaterThan(0.5);
  });

  it('scales overlays proportionally smaller on 1:1 and 16:9 and scales 60fps export bitrates', () => {
    const scale916 = computeOverlayScale(1080, 1920);
    const scale11 = computeOverlayScale(1080, 1080);
    const scale169 = computeOverlayScale(1920, 1080);

    expect(scale916).toBeCloseTo(1.0, 2);
    expect(scale11).toBeLessThan(scale916);
    expect(scale169).toBeLessThan(scale916);

    const spec30 = getExportDimensions('16:9', '1080p', 30);
    const spec60 = getExportDimensions('16:9', '1080p', 60);
    expect(spec60.bitrate).toBeGreaterThan(spec30.bitrate);
  });
});
