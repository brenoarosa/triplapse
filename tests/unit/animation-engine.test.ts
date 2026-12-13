import { describe, expect, it } from 'vitest';
import { computeFrameState } from '@/lib/animation/frame-state';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { getVisualLegPath } from '@/lib/geo/curve';
import { searchPlaces } from '@/lib/intelligence/geocoder';
import {
  precomputeDenseVisualLegs,
  projectFrameGeometry,
} from '@/lib/renderer/canvas-overlay';
import { computeOverlayScale } from '@/lib/renderer/collage-layouts';
import { useStudioStore } from '@/store/studio-store';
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
        pathSource: 'geodesic-arc',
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

  it('honors fixed 15s / 30s / 60s duration presets with exact millisecond totals', () => {
    const project = makeSampleProject();
    for (const preset of [15, 30, 60] as const) {
      project.settings.durationPreset = preset;
      const schedule = buildRenderSchedule(project);
      expect(schedule.totalDurationMs).toBe(preset * 1000);
      expect(schedule.segments[schedule.segments.length - 1].endMs).toBe(preset * 1000);
    }

    // Multi-stop constrained minimum duration (10 stops under 15s preset)
    const manyStops = makeSampleProject();
    manyStops.settings.durationPreset = 15;
    manyStops.stops = Array.from({ length: 10 }, (_, idx) => ({
      ...manyStops.stops[0],
      id: `stop-${idx}`,
      order: idx,
      name: `City ${idx}`,
      center: { lat: 35 + idx * 0.2, lng: 135 + idx * 0.2 },
    }));
    manyStops.legs = Array.from({ length: 9 }, (_, idx) => ({
      ...manyStops.legs[0],
      id: `leg-${idx}`,
      fromStopId: `stop-${idx}`,
      toStopId: `stop-${idx + 1}`,
    }));
    const tightSchedule = buildRenderSchedule(manyStops);
    expect(tightSchedule.totalDurationMs).toBe(15_000);
    for (const seg of tightSchedule.segments) {
      expect(seg.endMs).toBeGreaterThan(seg.startMs);
    }

    // Equal min/base stop holds (baseAboveMin === 0) under 30s preset
    const equalMinProject = makeSampleProject();
    equalMinProject.settings.durationPreset = 30;
    equalMinProject.stops = equalMinProject.stops.map((s) => ({
      ...s,
      holdDurationMs: 500,
    }));
    const equalSchedule = buildRenderSchedule(equalMinProject);
    expect(equalSchedule.totalDurationMs).toBe(30_000);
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

  it('handles photo-free stops cleanly (short beat, centered camera, opposing return arc, deduplicated stats)', () => {
    const base = makeSampleProject();
    // Single-destination trip to Valparaíso with São Paulo added at both start and end
    const valparaisoProject: TripProject = {
      ...base,
      stops: [
        {
          id: 'stop-sp-out',
          order: 0,
          name: 'São Paulo',
          region: 'Brazil',
          center: { lat: -23.5505, lng: -46.6333 },
          startMs: Date.parse('2025-10-09T12:00:00Z'),
          endMs: Date.parse('2025-10-09T12:00:00Z'),
          allPhotoIds: [],
          featuredPhotoIds: [],
          collageLayout: 'polaroid-stack',
        },
        {
          id: 'stop-valpo',
          order: 1,
          name: 'Valparaíso',
          region: 'Chile',
          center: { lat: -33.0472, lng: -71.6127 },
          startMs: Date.parse('2025-10-10T00:00:00Z'),
          endMs: Date.parse('2025-10-14T00:00:00Z'),
          allPhotoIds: ['p1'],
          featuredPhotoIds: ['p1'],
          collageLayout: 'polaroid-stack',
        },
        {
          id: 'stop-sp-back',
          order: 2,
          name: 'São Paulo',
          region: 'Brazil',
          center: { lat: -23.5505, lng: -46.6333 },
          startMs: Date.parse('2025-10-14T18:00:00Z'),
          endMs: Date.parse('2025-10-14T18:00:00Z'),
          allPhotoIds: [],
          featuredPhotoIds: [],
          collageLayout: 'polaroid-stack',
        },
      ],
      legs: [
        {
          id: 'leg-out',
          fromStopId: 'stop-sp-out',
          toStopId: 'stop-valpo',
          transportMode: 'flight',
          path: [
            { lat: -23.5505, lng: -46.6333 },
            { lat: -33.0472, lng: -71.6127 },
          ],
          pathSource: 'geodesic-arc',
          distanceKm: 2630,
        },
        {
          id: 'leg-back',
          fromStopId: 'stop-valpo',
          toStopId: 'stop-sp-back',
          transportMode: 'flight',
          path: [
            { lat: -33.0472, lng: -71.6127 },
            { lat: -23.5505, lng: -46.6333 },
          ],
          pathSource: 'geodesic-arc',
          distanceKm: 2630,
        },
      ],
    };

    const schedule = buildRenderSchedule(valparaisoProject);
    const stopSegs = schedule.segments.filter((s) => s.type === 'stop');
    expect(stopSegs).toHaveLength(3);

    // Photo-free departure/return stops get noticeably shorter beats than the photo stop
    const spOutDur = stopSegs[0].endMs - stopSegs[0].startMs;
    const valpoDur = stopSegs[1].endMs - stopSegs[1].startMs;
    const spBackDur = stopSegs[2].endMs - stopSegs[2].startMs;
    expect(spOutDur).toBeLessThan(valpoDur);
    expect(spBackDur).toBeLessThan(valpoDur);

    // Photo-free stop dead-centers camera on stop.center with no collage popup
    const spMidState = computeFrameState(
      valparaisoProject,
      schedule,
      (stopSegs[0].startMs + stopSegs[0].endMs) / 2
    );
    expect(spMidState.activeCollage).toBeUndefined();
    expect(spMidState.camera.center[0]).toBeCloseTo(-46.6333, 4);
    expect(spMidState.camera.center[1]).toBeCloseTo(-23.5505, 4);

    // Photo stop shifts camera north for collage and emits activeCollage
    const valpoMidState = computeFrameState(
      valparaisoProject,
      schedule,
      (stopSegs[1].startMs + stopSegs[1].endMs) / 2
    );
    expect(valpoMidState.activeCollage?.stopName).toBe('Valparaíso');
    expect(valpoMidState.camera.center[1]).toBeGreaterThan(-33.0472);

    // Outro deduplicates identical start/end home city in stop count while summing round-trip distance
    const outroState = computeFrameState(valparaisoProject, schedule, schedule.totalDurationMs);
    expect(outroState.outroState?.stats.stops).toBe(2);
    expect(outroState.outroState?.stats.totalKm).toBe(5260);

    // Return flight leg bows opposite to outbound flight leg so the two curves form a clean loop
    const outCurve = getVisualLegPath(valparaisoProject.legs[0], valparaisoProject.legs);
    const backCurve = getVisualLegPath(valparaisoProject.legs[1], valparaisoProject.legs);
    const outMid = outCurve[Math.floor(outCurve.length / 2)];
    const backMid = backCurve[Math.floor(backCurve.length / 2)];
    expect(Math.hypot(outMid.lat - backMid.lat, outMid.lng - backMid.lng)).toBeGreaterThan(2);
  });

  it('adds photo-free stops at start, middle, end, or round-trip, preserves transport modes, and assigns unplaced photos', async () => {
    const project = makeSampleProject();
    project.photos.push({
      id: 'p-unplaced',
      tripId: 'anim-test',
      filename: 'no-exif.jpg',
      source: 'local',
      takenAtMs: null,
      location: null,
      locationSource: 'none',
      locationConfidence: 0,
      width: 1000,
      height: 1000,
      aspectRatio: 1,
    });
    project.unplacedPhotoIds = ['p-unplaced'];
    useStudioStore.getState().setProject(project);

    // Add São Paulo as round-trip (start & end)
    useStudioStore.getState().addStop(
      { name: 'São Paulo', region: 'Brazil', center: { lat: -23.5505, lng: -46.6333 } },
      'both'
    );

    let updated = useStudioStore.getState().project!;
    expect(updated.stops.map((s) => s.name)).toEqual(['São Paulo', 'Tokyo', 'Kyoto', 'São Paulo']);
    expect(updated.legs).toHaveLength(3);
    // Outbound and return legs infer flight automatically; unchanged Tokyo -> Kyoto preserves train override
    expect(updated.legs[0].transportMode).toBe('flight');
    expect(updated.legs[1].transportMode).toBe('train');
    expect(updated.legs[2].transportMode).toBe('flight');

    // Insert a photo-free layover right after Tokyo
    const tokyoStop = updated.stops.find((s) => s.name === 'Tokyo')!;
    useStudioStore.getState().selectStop(tokyoStop.id);
    useStudioStore.getState().addStop(
      { name: 'Hakone', region: 'Japan', center: { lat: 35.2324, lng: 139.1069 } },
      'after-selected'
    );

    updated = useStudioStore.getState().project!;
    expect(updated.stops.map((s) => s.name)).toEqual([
      'São Paulo',
      'Tokyo',
      'Hakone',
      'Kyoto',
      'São Paulo',
    ]);
    const hakoneStop = updated.stops[2];
    expect(hakoneStop.featuredPhotoIds).toEqual([]);

    // Assign the no-EXIF unplaced photo manually to Hakone
    useStudioStore.getState().assignUnplacedPhoto('p-unplaced', hakoneStop.id);
    updated = useStudioStore.getState().project!;
    expect(updated.unplacedPhotoIds).toEqual([]);
    expect(updated.stops[2].featuredPhotoIds).toEqual(['p-unplaced']);
    const assignedPhoto = updated.photos.find((p) => p.id === 'p-unplaced')!;
    expect(assignedPhoto.locationSource).toBe('manual');
    expect(assignedPhoto.location).toEqual(hakoneStop.center);

    // Offline place lookup resolves accent-free queries ("Sao Paulo", "Valparaiso")
    const spHits = await searchPlaces('Sao Paulo', { allowNetwork: false });
    const valpoHits = await searchPlaces('Valparaiso', { allowNetwork: false });
    expect(spHits[0]?.name).toBe('São Paulo');
    expect(valpoHits[0]?.name).toBe('Valparaíso');
  });

  it('pre-densifies curved legs and projects compact transferable screen geometry for the export worker', () => {
    const project = makeSampleProject();
    const schedule = buildRenderSchedule(project);
    const legSeg = schedule.segments.find((s) => s.type === 'leg')!;
    const midLegFrame = computeFrameState(project, schedule, (legSeg.startMs + legSeg.endMs) / 2);

    const denseLegs = precomputeDenseVisualLegs(project);
    expect(denseLegs).toHaveLength(1);
    expect(denseLegs[0].length).toBeGreaterThan(20);

    // Minimal MapLibre-compatible projection stub (lng/lat -> linear screen coords)
    const fakeMap = {
      project: ([lng, lat]: [number, number]) => ({
        x: (lng - 130) * 80,
        y: (40 - lat) * 80,
      }),
    } as unknown as Parameters<typeof projectFrameGeometry>[0];

    const projected = projectFrameGeometry(fakeMap, 1080, 1920, project, midLegFrame, denseLegs);
    expect(projected.upcomingLegs).toHaveLength(1);
    expect(projected.upcomingLegs[0]).toBeInstanceOf(Float32Array);
    expect(projected.upcomingLegs[0].length).toBe(denseLegs[0].length * 2);
    expect(projected.revealedLegs).toHaveLength(1);
    expect(projected.revealedLegs[0].length).toBeGreaterThanOrEqual(4);
    expect(projected.stopPoints).toHaveLength(2);
    expect(projected.stopPoints.every((pt) => pt !== null && Number.isFinite(pt.x))).toBe(true);
    expect(projected.transportPoint).toBeDefined();
    expect(Number.isFinite(projected.transportPoint!.x)).toBe(true);
  });

  it('exposes mid-leg transit context on FrameState only during leg segments', () => {
    const project = makeSampleProject();
    const schedule = buildRenderSchedule(project);

    const introSeg = schedule.segments.find((s) => s.type === 'intro')!;
    const stopSeg = schedule.segments.find((s) => s.type === 'stop')!;
    const legSeg = schedule.segments.find((s) => s.type === 'leg')!;
    const outroSeg = schedule.segments.find((s) => s.type === 'outro')!;

    const introFrame = computeFrameState(project, schedule, (introSeg.startMs + introSeg.endMs) / 2);
    const stopFrame = computeFrameState(project, schedule, (stopSeg.startMs + stopSeg.endMs) / 2);
    const legFrame = computeFrameState(project, schedule, (legSeg.startMs + legSeg.endMs) / 2);
    const outroFrame = computeFrameState(project, schedule, (outroSeg.startMs + outroSeg.endMs) / 2);

    expect(legFrame.segmentType).toBe('leg');
    expect(legFrame.activeStopIndex).toBe(0);
    expect(legFrame.fromStopName).toBe('Tokyo');
    expect(legFrame.toStopName).toBe('Kyoto');
    expect(legFrame.activeLegLabel).toBe('Tokyo → Kyoto');

    for (const nonLeg of [introFrame, stopFrame, outroFrame]) {
      expect(nonLeg.activeLegLabel).toBeUndefined();
      expect(nonLeg.fromStopName).toBeUndefined();
      expect(nonLeg.toStopName).toBeUndefined();
    }
  });

  it('preserves canonical calendar dates without ±1 day hemisphere shifts in Eastern and Western timezones', () => {
    const project = makeSampleProject();
    // Simulate legacy longitude-shifted startMs/endMs paired with canonical startDateIso/endDateIso
    // Patagonia (-03:00): Mar 13 .. Mar 15; Kyoto (+09:00): Mar 18 .. Mar 20
    project.stops = [
      {
        ...project.stops[0],
        id: 'patagonia',
        name: 'Bariloche',
        region: 'Argentina',
        center: { lat: -41.1335, lng: -71.3103 },
        startDateIso: '2025-03-13',
        endDateIso: '2025-03-15',
        startMs: Date.parse('2025-03-13T03:00:00Z'),
        endMs: Date.parse('2025-03-16T02:59:59Z'), // +1 day UTC if raw endMs used
      },
      {
        ...project.stops[1],
        id: 'kyoto',
        name: 'Kyoto',
        region: 'Japan',
        center: { lat: 35.0116, lng: 135.7681 },
        startDateIso: '2025-03-18',
        endDateIso: '2025-03-20',
        startMs: Date.parse('2025-03-17T15:00:00Z'), // -1 day UTC if raw startMs used
        endMs: Date.parse('2025-03-19T15:00:00Z'), // -1 day UTC if raw endMs used
      },
    ];
    project.legs[0] = {
      ...project.legs[0],
      fromStopId: 'patagonia',
      toStopId: 'kyoto',
    };

    const schedule = buildRenderSchedule(project);
    const introSeg = schedule.segments.find((s) => s.type === 'intro')!;
    const stopSegs = schedule.segments.filter((s) => s.type === 'stop');
    const outroSeg = schedule.segments.find((s) => s.type === 'outro')!;

    const introFrame = computeFrameState(project, schedule, introSeg.startMs + 50, 'en');
    const patagoniaFrame = computeFrameState(
      project,
      schedule,
      (stopSegs[0].startMs + stopSegs[0].endMs) / 2,
      'en'
    );
    const kyotoFrame = computeFrameState(
      project,
      schedule,
      (stopSegs[1].startMs + stopSegs[1].endMs) / 2,
      'en'
    );
    const outroFrame = computeFrameState(project, schedule, outroSeg.endMs, 'en');

    expect(new Date(introFrame.currentDateMs).toISOString().slice(0, 10)).toBe('2025-03-13');
    expect(patagoniaFrame.activeCollage?.dateLabel).toBe('Mar 13 – Mar 15');
    expect(kyotoFrame.activeCollage?.dateLabel).toBe('Mar 18 – Mar 20');
    expect(new Date(kyotoFrame.currentDateMs).toISOString().slice(0, 10)).toBe('2025-03-19');
    expect(new Date(outroFrame.currentDateMs).toISOString().slice(0, 10)).toBe('2025-03-20');
    // Mar 13 through Mar 20 inclusive = 8 days (not 7 days!)
    expect(outroFrame.outroState?.stats.days).toBe(8);
  });

  it('guards NaN rawTimeMs and 0-stop NaN createdAtMs in computeFrameState', () => {
    const project = makeSampleProject();
    const schedule = buildRenderSchedule(project);

    const nanTimeState = computeFrameState(project, schedule, Number.NaN);
    expect(nanTimeState.timeMs).toBe(0);
    expect(nanTimeState.overallProgress).toBe(0);
    expect(Number.isFinite(nanTimeState.currentDateMs)).toBe(true);
    expect(Number.isFinite(nanTimeState.camera.center[0])).toBe(true);
    expect(Number.isFinite(nanTimeState.camera.center[1])).toBe(true);
    expect(Number.isFinite(nanTimeState.camera.zoom)).toBe(true);
    expect(Number.isFinite(nanTimeState.camera.pitch)).toBe(true);
    expect(Number.isFinite(nanTimeState.camera.bearing)).toBe(true);

    // 0-stop project with NaN createdAtMs and NaN rawTimeMs
    const emptyProject: TripProject = {
      ...project,
      createdAtMs: Number.NaN,
      stops: [],
      legs: [],
      photos: [],
    };
    const emptySchedule = buildRenderSchedule(emptyProject);
    const emptyState = computeFrameState(emptyProject, emptySchedule, Number.NaN);
    expect(emptyState.timeMs).toBe(0);
    expect(emptyState.overallProgress).toBe(0);
    expect(Number.isFinite(emptyState.currentDateMs)).toBe(true);
    expect(Number.isFinite(emptyState.camera.center[0])).toBe(true);
    expect(Number.isFinite(emptyState.camera.center[1])).toBe(true);
    expect(Number.isFinite(emptyState.camera.zoom)).toBe(true);
  });

  it('proportionally scales 35-stop auto preset trips to 75_000ms without starving outro or stops to 1ms', () => {
    const base = makeSampleProject();
    const stops = Array.from({ length: 35 }, (_, idx) => ({
      ...base.stops[0],
      id: `stop-${idx}`,
      order: idx,
      name: `Stop ${idx}`,
      center: { lat: 35 + idx * 0.1, lng: 135 + idx * 0.1 },
      featuredPhotoIds: ['p1'],
      allPhotoIds: ['p1'],
    }));
    const legs = Array.from({ length: 34 }, (_, idx) => ({
      ...base.legs[0],
      id: `leg-${idx}`,
      fromStopId: `stop-${idx}`,
      toStopId: `stop-${idx + 1}`,
    }));
    const longProject: TripProject = {
      ...base,
      stops,
      legs,
      settings: {
        ...base.settings,
        durationPreset: 'auto',
        showIntro: true,
        showOutroStats: true,
      },
    };

    const schedule = buildRenderSchedule(longProject);
    expect(schedule.totalDurationMs).toBe(75_000);
    expect(schedule.segments[schedule.segments.length - 1].endMs).toBe(75_000);

    const durations = schedule.segments.map((s) => s.endMs - s.startMs);
    const minSegDur = Math.min(...durations);
    // Proportional shrink (~0.874x of 900ms leg min = ~787ms), never crushed to 1ms
    expect(minSegDur).toBeGreaterThan(500);

    const outroSeg = schedule.segments.find((s) => s.type === 'outro');
    expect(outroSeg).toBeDefined();
    expect(outroSeg!.endMs - outroSeg!.startMs).toBeGreaterThan(1000);
  });

  it('guards non-finite leg.distanceKm in buildRenderSchedule and computeFrameState', () => {
    const project = makeSampleProject();
    project.legs[0] = {
      ...project.legs[0],
      distanceKm: Number.NaN,
    };

    const schedule = buildRenderSchedule(project);
    expect(Number.isFinite(schedule.totalDurationMs)).toBe(true);
    expect(schedule.totalDurationMs).toBeGreaterThanOrEqual(10_000);
    for (const seg of schedule.segments) {
      expect(Number.isFinite(seg.startMs)).toBe(true);
      expect(Number.isFinite(seg.endMs)).toBe(true);
      expect(seg.endMs).toBeGreaterThan(seg.startMs);
    }

    const legSeg = schedule.segments.find((s) => s.type === 'leg')!;
    const legState = computeFrameState(project, schedule, (legSeg.startMs + legSeg.endMs) / 2);
    expect(Number.isFinite(legState.camera.zoom)).toBe(true);
    expect(Number.isFinite(legState.camera.center[0])).toBe(true);
    expect(Number.isFinite(legState.camera.center[1])).toBe(true);

    const outroState = computeFrameState(project, schedule, schedule.totalDurationMs);
    expect(Number.isFinite(outroState.outroState?.stats.totalKm)).toBe(true);
    expect(outroState.outroState?.stats.totalKm).toBe(0);
  });

  it('clamps negative leg.distanceKm in computeTripStats so outro totalKm is never negative', () => {
    const project = makeSampleProject();
    project.legs[0] = {
      ...project.legs[0],
      distanceKm: -180,
    };

    const schedule = buildRenderSchedule(project);
    const outroState = computeFrameState(project, schedule, schedule.totalDurationMs);
    expect(outroState.outroState?.stats.totalKm).toBe(0);

    // Mixed positive, negative, and NaN leg distances clamp per-leg before summing
    const mixedProject = makeSampleProject();
    mixedProject.stops.push({
      ...mixedProject.stops[1],
      id: 'stop-3',
      order: 2,
      name: 'Osaka',
      center: { lat: 34.6937, lng: 135.5023 },
    });
    mixedProject.legs = [
      { ...mixedProject.legs[0], id: 'leg-pos', distanceKm: 240 },
      {
        ...mixedProject.legs[0],
        id: 'leg-neg',
        fromStopId: 'stop-2',
        toStopId: 'stop-3',
        distanceKm: -50,
      },
      {
        ...mixedProject.legs[0],
        id: 'leg-nan',
        fromStopId: 'stop-2',
        toStopId: 'stop-3',
        distanceKm: Number.NaN,
      },
    ];
    const mixedSchedule = buildRenderSchedule(mixedProject);
    const mixedOutro = computeFrameState(mixedProject, mixedSchedule, mixedSchedule.totalDurationMs);
    expect(mixedOutro.outroState?.stats.totalKm).toBe(240);
  });

  it('normalizes short 2-stop 0-photo auto trips without intro/outro to exact 10_000ms without 9999ms rounding', () => {
    const base = makeSampleProject();
    const shortProject: TripProject = {
      ...base,
      photos: [],
      stops: base.stops.map((s) => ({
        ...s,
        allPhotoIds: [],
        featuredPhotoIds: [],
      })),
      legs: [
        {
          ...base.legs[0],
          // Triggers naturalTotalMs = 4341ms where unnormalized Math.round sums to 9999ms
          distanceKm: 24.92,
        },
      ],
      settings: {
        ...base.settings,
        durationPreset: 'auto',
        showIntro: false,
        showOutroStats: false,
      },
    };

    const schedule = buildRenderSchedule(shortProject);
    expect(schedule.totalDurationMs).toBeGreaterThanOrEqual(10_000);
    expect(schedule.totalDurationMs).toBe(10_000);
    expect(schedule.segments[schedule.segments.length - 1].endMs).toBe(10_000);
    for (let i = 1; i < schedule.segments.length; i++) {
      expect(schedule.segments[i].startMs).toBe(schedule.segments[i - 1].endMs);
    }
  });
});
