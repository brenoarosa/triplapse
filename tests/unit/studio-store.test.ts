import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatSubtitle } from '@/lib/intelligence/trip-assembler';
import { saveTrip } from '@/lib/storage/db';
import { useStudioStore } from '@/store/studio-store';
import { DEFAULT_TRIP_SETTINGS, type PhotoAsset, type TripProject, type TripStop } from '@/types/trip';

vi.mock('@/lib/storage/db', () => ({
  saveTrip: vi.fn().mockResolvedValue(undefined),
}));

const mockedSaveTrip = vi.mocked(saveTrip);

function makePhoto(id: string, filename = `${id}.jpg`): PhotoAsset {
  return {
    id,
    tripId: 'store-test-trip',
    filename,
    source: 'local',
    takenAtMs: Date.parse('2025-10-10T09:00:00Z'),
    location: { lat: 35.6762, lng: 139.6503 },
    locationSource: 'exif',
    locationConfidence: 1,
    width: 1200,
    height: 900,
    aspectRatio: 4 / 3,
  };
}

function makeStop(
  id: string,
  order: number,
  name: string,
  startDateIso: string,
  endDateIso: string,
  center: { lat: number; lng: number },
  allPhotoIds: string[] = [],
  featuredPhotoIds: string[] = []
): TripStop {
  return {
    id,
    order,
    name,
    region: 'Japan',
    center,
    startDateIso,
    endDateIso,
    startMs: Date.parse(`${startDateIso}T09:00:00Z`),
    endMs: Date.parse(`${endDateIso}T18:00:00Z`),
    allPhotoIds,
    featuredPhotoIds,
    collageLayout: 'polaroid-stack',
  };
}

function makeTestProject(): TripProject {
  const stops: TripStop[] = [
    makeStop(
      'stop-1',
      0,
      'Tokyo',
      '2025-10-10',
      '2025-10-12',
      { lat: 35.6762, lng: 139.6503 },
      ['p1', 'p2', 'p3', 'p4', 'p5'],
      ['p1', 'p2', 'p3', 'p4']
    ),
    makeStop(
      'stop-2',
      1,
      'Kyoto',
      '2025-10-15',
      '2025-10-17',
      { lat: 35.0116, lng: 135.7681 },
      ['p6'],
      ['p6']
    ),
    makeStop(
      'stop-3',
      2,
      'Osaka',
      '2025-10-18',
      '2025-10-19',
      { lat: 34.6937, lng: 135.5023 },
      [],
      []
    ),
  ];

  return {
    id: 'store-test-trip',
    schemaVersion: 1,
    title: 'Autumn in Japan',
    subtitle: formatSubtitle(stops, 'en'),
    subtitleCustomized: false,
    createdAtMs: Date.parse('2025-10-10T00:00:00Z'),
    updatedAtMs: Date.parse('2025-10-19T00:00:00Z'),
    photos: [
      makePhoto('p1', 'shibuya.jpg'),
      makePhoto('p2', 'asakusa.jpg'),
      makePhoto('p3', 'meiji.jpg'),
      makePhoto('p4', 'shinjuku.jpg'),
      makePhoto('p5', 'ginza.jpg'),
      makePhoto('p6', 'fushimi.jpg'),
      makePhoto('p-unplaced', 'ramen.jpg'),
    ],
    stops,
    legs: [
      {
        id: 'leg-1',
        fromStopId: 'stop-1',
        toStopId: 'stop-2',
        transportMode: 'train',
        path: [
          { lat: 35.6762, lng: 139.6503 },
          { lat: 35.0116, lng: 135.7681 },
        ],
        pathSource: 'geodesic-arc',
        distanceKm: 370,
      },
      {
        id: 'leg-2',
        fromStopId: 'stop-2',
        toStopId: 'stop-3',
        transportMode: 'train',
        path: [
          { lat: 35.0116, lng: 135.7681 },
          { lat: 34.6937, lng: 135.5023 },
        ],
        pathSource: 'geodesic-arc',
        distanceKm: 43,
      },
    ],
    unplacedPhotoIds: ['p-unplaced'],
    settings: { ...DEFAULT_TRIP_SETTINGS },
  };
}

describe('studio-store — Undo/Redo, Calendar Dates, Photo Curation & Auto-Subtitle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockedSaveTrip.mockClear();
    useStudioStore.getState().setLocale('en');
    useStudioStore.getState().setProject(makeTestProject());
  });

  afterEach(() => {
    useStudioStore.getState().setProject(null);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('supports undo/redo across stop delete (restoring selection), edits, reorder, add, pin move, and photo ops', async () => {
    vi.stubGlobal('indexedDB', {});
    const store = useStudioStore.getState();
    expect(store.canUndo).toBe(false);
    expect(store.canRedo).toBe(false);

    // 1. Delete selected stop-2 -> undo restores stop-2 AND selectedStopId === 'stop-2'
    store.selectStop('stop-2');
    store.deleteStop('stop-2');

    let state = useStudioStore.getState();
    expect(state.project!.stops.map((s) => s.id)).toEqual(['stop-1', 'stop-3']);
    expect(state.project!.unplacedPhotoIds).toContain('p6');
    expect(state.selectedStopId).toBe('stop-1');
    expect(state.canUndo).toBe(true);
    expect(state.canRedo).toBe(false);

    await vi.advanceTimersByTimeAsync(500);
    expect(mockedSaveTrip).toHaveBeenCalledTimes(1);
    expect(useStudioStore.getState().saveStatus).toBe('saved');

    state.undo();
    state = useStudioStore.getState();
    expect(state.project!.stops.map((s) => s.id)).toEqual(['stop-1', 'stop-2', 'stop-3']);
    expect(state.project!.unplacedPhotoIds).toEqual(['p-unplaced']);
    expect(state.selectedStopId).toBe('stop-2');
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(true);

    state.redo();
    state = useStudioStore.getState();
    expect(state.project!.stops.map((s) => s.id)).toEqual(['stop-1', 'stop-3']);
    expect(state.canUndo).toBe(true);
    expect(state.canRedo).toBe(false);

    // Undo back to 3 stops, then test new edit clears redo stack
    state.undo();
    expect(useStudioStore.getState().canRedo).toBe(true);

    // 2. Edit stop, pin location, reorder, add stop, assign photo, change leg transport, update settings
    useStudioStore.getState().updateStop('stop-2', { name: 'Kyoto Old Town' });
    expect(useStudioStore.getState().canRedo).toBe(false);

    useStudioStore.getState().setPinPickingMode(true);
    useStudioStore.getState().updateStopLocation('stop-2', { lat: 35.02, lng: 135.75 });
    expect(useStudioStore.getState().isPinPickingMode).toBe(false);
    expect(useStudioStore.getState().project!.stops[1].center).toEqual({ lat: 35.02, lng: 135.75 });

    useStudioStore.getState().reorderStops(0, 1);
    expect(useStudioStore.getState().project!.stops.map((s) => s.id)).toEqual([
      'stop-2',
      'stop-1',
      'stop-3',
    ]);

    useStudioStore.getState().addStop(
      { name: 'Nara', region: 'Japan', center: { lat: 34.6851, lng: 135.8048 } },
      'end'
    );
    expect(useStudioStore.getState().project!.stops).toHaveLength(4);

    useStudioStore.getState().assignUnplacedPhoto('p-unplaced', 'stop-3');
    expect(useStudioStore.getState().project!.unplacedPhotoIds).toEqual([]);

    const firstLegId = useStudioStore.getState().project!.legs[0].id;
    useStudioStore.getState().updateLegTransport(firstLegId, 'bus');
    expect(useStudioStore.getState().project!.legs[0].transportMode).toBe('bus');

    useStudioStore.getState().updateSettings({ distanceUnit: 'mi' });
    expect(useStudioStore.getState().project!.settings.distanceUnit).toBe('mi');

    // Undo everything back step-by-step
    while (useStudioStore.getState().canUndo) {
      useStudioStore.getState().undo();
    }
    state = useStudioStore.getState();
    expect(state.project!.stops.map((s) => s.name)).toEqual(['Tokyo', 'Kyoto', 'Osaka']);
    expect(state.project!.settings.distanceUnit).toBe('km');
    expect(state.project!.unplacedPhotoIds).toEqual(['p-unplaced']);
  });

  it('caps history at 50 entries and clamps currentTimeMs when undo shrinks duration', () => {
    const store = useStudioStore.getState();
    for (let i = 1; i <= 55; i++) {
      store.updateMeta({ title: `Trip v${i}` });
    }
    expect(useStudioStore.getState().past).toHaveLength(50);
    expect(useStudioStore.getState().project!.title).toBe('Trip v55');

    // Switch to 60s preset, scrub near 58s, then undo back to Auto (<60s) -> time clamps cleanly
    useStudioStore.getState().updateSettings({ durationPreset: 60 });
    useStudioStore.getState().setCurrentTimeMs(58_000);
    useStudioStore.getState().undo();
    const state = useStudioStore.getState();
    expect(state.project!.settings.durationPreset).toBe('auto');
    expect(state.currentTimeMs).toBeLessThan(58_000);
    expect(state.isPlaying).toBe(false);
  });

  it('clears pending save timers on setProject and handles missing indexedDB cleanly', async () => {
    useStudioStore.getState().updateMeta({ title: 'Edited Title' });
    expect(useStudioStore.getState().saveStatus).toBe('saving');

    // Switching projects cancels pending save timer from previous project
    useStudioStore.getState().setProject(null);
    await vi.advanceTimersByTimeAsync(500);
    expect(mockedSaveTrip).not.toHaveBeenCalled();

    // Without indexedDB global, schedulePersist resolves to idle cleanly without calling saveTrip
    useStudioStore.getState().setProject(makeTestProject());
    useStudioStore.getState().updateMeta({ title: 'Node Env Edit' });
    await vi.advanceTimersByTimeAsync(500);
    expect(mockedSaveTrip).not.toHaveBeenCalled();
    expect(useStudioStore.getState().saveStatus).toBe('idle');
  });

  it('preserves exact calendar YYYY-MM-DD dates in addStop without +/-12h UTC rollover across hemispheres', () => {
    // Eastern hemisphere (Japan: Oct 10..19)
    useStudioStore.getState().addStop(
      { name: 'Sapporo', region: 'Japan', center: { lat: 43.0618, lng: 141.3545 } },
      'start'
    );
    let stops = useStudioStore.getState().project!.stops;
    expect(stops[0].startDateIso).toBe('2025-10-09');
    expect(stops[0].endDateIso).toBe('2025-10-09');
    expect(new Date(stops[0].startMs).toISOString()).toBe('2025-10-09T09:00:00.000Z');
    expect(new Date(stops[0].endMs).toISOString()).toBe('2025-10-09T18:00:00.000Z');

    // Insert in gap between stop-1 (ends Oct 12) and stop-2 (starts Oct 15) -> Oct 13
    useStudioStore.getState().selectStop('stop-1');
    useStudioStore.getState().addStop(
      { name: 'Hakone', region: 'Japan', center: { lat: 35.2324, lng: 139.1069 } },
      'after-selected'
    );
    stops = useStudioStore.getState().project!.stops;
    const hakone = stops.find((s) => s.name === 'Hakone')!;
    expect(hakone.startDateIso).toBe('2025-10-13');
    expect(hakone.endDateIso).toBe('2025-10-13');

    // Western hemisphere (Patagonia: Mar 5..13) with 'both' (round-trip)
    const patagonia: TripProject = {
      ...makeTestProject(),
      id: 'patagonia',
      stops: [
        makeStop('p1', 0, 'El Chaltén', '2025-03-05', '2025-03-09', { lat: -49.3315, lng: -72.8863 }),
        makeStop('p2', 1, 'Ushuaia', '2025-03-10', '2025-03-13', { lat: -54.8019, lng: -68.303 }),
      ],
      legs: [],
    };
    useStudioStore.getState().setProject(patagonia);
    useStudioStore.getState().addStop(
      { name: 'Buenos Aires', region: 'Argentina', center: { lat: -34.6037, lng: -58.3816 } },
      'both'
    );
    stops = useStudioStore.getState().project!.stops;
    expect(stops[0].startDateIso).toBe('2025-03-04');
    expect(stops[stops.length - 1].startDateIso).toBe('2025-03-14');
    expect(stops[stops.length - 1].endDateIso).toBe('2025-03-14');
  });

  it('rejects 5th featured photo without overwriting #4, sets featuredLimitNotice, and reorders via moveFeaturedPhoto', async () => {
    vi.stubGlobal('indexedDB', {});
    const resLimit = useStudioStore.getState().toggleFeaturedPhoto('stop-1', 'p5');
    expect(resLimit).toEqual({ ok: false, reason: 'limit' });

    const state = useStudioStore.getState();
    expect(state.project!.stops[0].featuredPhotoIds).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(state.featuredLimitNotice).toMatchObject({ stopId: 'stop-1', photoId: 'p5' });
    expect(state.canUndo).toBe(false);

    await vi.advanceTimersByTimeAsync(500);
    expect(mockedSaveTrip).not.toHaveBeenCalled();

    // Missing stop returns missing
    expect(useStudioStore.getState().toggleFeaturedPhoto('nope', 'p1')).toEqual({
      ok: false,
      reason: 'missing',
    });

    useStudioStore.getState().clearFeaturedLimitNotice();
    expect(useStudioStore.getState().featuredLimitNotice).toBeNull();

    // Deselect p2 -> succeeds, then select p5 -> succeeds
    expect(useStudioStore.getState().toggleFeaturedPhoto('stop-1', 'p2')).toEqual({ ok: true });
    expect(useStudioStore.getState().toggleFeaturedPhoto('stop-1', 'p5')).toEqual({ ok: true });
    expect(useStudioStore.getState().project!.stops[0].featuredPhotoIds).toEqual([
      'p1',
      'p3',
      'p4',
      'p5',
    ]);

    // Move p3 earlier (-1) and p5 later (+1 out-of-bounds no-op)
    useStudioStore.getState().moveFeaturedPhoto('stop-1', 'p3', -1);
    expect(useStudioStore.getState().project!.stops[0].featuredPhotoIds).toEqual([
      'p3',
      'p1',
      'p4',
      'p5',
    ]);
    const pastLenBeforeNoop = useStudioStore.getState().past.length;
    useStudioStore.getState().moveFeaturedPhoto('stop-1', 'p5', 1);
    expect(useStudioStore.getState().past.length).toBe(pastLenBeforeNoop);
  });

  it('auto-syncs subtitle on stop/date/locale changes unless subtitle was customized', () => {
    // Editing title keeps auto-sync active
    useStudioStore.getState().updateMeta({ title: 'Japan 2025' });
    expect(useStudioStore.getState().project!.subtitleCustomized).toBe(false);

    // Extending end date updates auto-generated subtitle
    useStudioStore.getState().updateStop('stop-3', {
      endDateIso: '2025-10-24',
      endMs: Date.parse('2025-10-24T18:00:00Z'),
    });
    expect(useStudioStore.getState().project!.subtitle).toContain('24');

    // Switching locale refreshes non-customized subtitle without pushing undo history
    const pastLen = useStudioStore.getState().past.length;
    useStudioStore.getState().setLocale('pt-BR');
    expect(useStudioStore.getState().past.length).toBe(pastLen);
    expect(useStudioStore.getState().project!.subtitle?.toLowerCase()).toContain('out');

    // Customizing subtitle locks it against subsequent stop/date/locale changes
    useStudioStore.getState().updateMeta({ subtitle: 'My Custom Subtitle' });
    expect(useStudioStore.getState().project!.subtitleCustomized).toBe(true);

    useStudioStore.getState().addStop(
      { name: 'Hiroshima', region: 'Japan', center: { lat: 34.3853, lng: 132.4553 } },
      'end'
    );
    expect(useStudioStore.getState().project!.subtitle).toBe('My Custom Subtitle');

    useStudioStore.getState().setLocale('fr');
    expect(useStudioStore.getState().project!.subtitle).toBe('My Custom Subtitle');
  });

  it('restores subtitle auto-sync when subtitle is cleared via updateMeta', () => {
    useStudioStore.getState().updateMeta({ subtitle: 'Custom' });
    expect(useStudioStore.getState().project!.subtitle).toBe('Custom');
    expect(useStudioStore.getState().project!.subtitleCustomized).toBe(true);

    // Clearing subtitle resets subtitleCustomized to false and clears subtitle to undefined
    useStudioStore.getState().updateMeta({ subtitle: '' });
    expect(useStudioStore.getState().project!.subtitleCustomized).toBe(false);
    expect(useStudioStore.getState().project!.subtitle).toBeUndefined();

    // Redundant blank/whitespace update does not push duplicate history
    const pastLenAfterClear = useStudioStore.getState().past.length;
    useStudioStore.getState().updateMeta({ subtitle: '   ' });
    expect(useStudioStore.getState().past.length).toBe(pastLenAfterClear);

    // Undo restores custom subtitle, redo restores cleared state
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().project!.subtitle).toBe('Custom');
    expect(useStudioStore.getState().project!.subtitleCustomized).toBe(true);

    useStudioStore.getState().redo();
    expect(useStudioStore.getState().project!.subtitle).toBeUndefined();
    expect(useStudioStore.getState().project!.subtitleCustomized).toBe(false);

    // Subsequent date and locale updates re-populate auto-generated subtitle
    useStudioStore.getState().updateStop('stop-3', {
      endDateIso: '2025-10-25',
      endMs: Date.parse('2025-10-25T18:00:00Z'),
    });
    expect(useStudioStore.getState().project!.subtitle).toBe(
      formatSubtitle(useStudioStore.getState().project!.stops, 'en')
    );

    useStudioStore.getState().setLocale('pt-BR');
    expect(useStudioStore.getState().project!.subtitle).toBe(
      formatSubtitle(useStudioStore.getState().project!.stops, 'pt-BR')
    );
  });

  it('re-syncs non-customized auto-subtitle to current locale across undo() and redo()', () => {
    const initialStops = useStudioStore.getState().project!.stops;
    expect(useStudioStore.getState().project!.subtitle).toBe(formatSubtitle(initialStops, 'en'));

    // Edit stop in 'en', then switch locale to 'pt-BR' without pushing undo history
    useStudioStore.getState().updateStop('stop-1', { name: 'Tokyo Bay' });
    useStudioStore.getState().setLocale('pt-BR');
    expect(useStudioStore.getState().project!.subtitle).toBe(formatSubtitle(initialStops, 'pt-BR'));

    // Undo keeps auto-subtitle in 'pt-BR' instead of reverting to 'en'
    useStudioStore.getState().undo();
    const afterUndo = useStudioStore.getState();
    expect(afterUndo.project!.stops[0].name).toBe('Tokyo');
    expect(afterUndo.project!.subtitle).toBe(formatSubtitle(afterUndo.project!.stops, 'pt-BR'));

    // Switch locale to 'fr' then redo -> keeps auto-subtitle in 'fr'
    useStudioStore.getState().setLocale('fr');
    useStudioStore.getState().redo();
    const afterRedo = useStudioStore.getState();
    expect(afterRedo.project!.stops[0].name).toBe('Tokyo Bay');
    expect(afterRedo.project!.subtitle).toBe(formatSubtitle(afterRedo.project!.stops, 'fr'));

    // Customized subtitle remains preserved across locale switch + undo/redo
    useStudioStore.getState().updateMeta({ subtitle: 'Pinned Custom Title' });
    useStudioStore.getState().updateStop('stop-1', { name: 'Shibuya' });
    useStudioStore.getState().setLocale('es');
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().project!.subtitle).toBe('Pinned Custom Title');
    useStudioStore.getState().redo();
    expect(useStudioStore.getState().project!.subtitle).toBe('Pinned Custom Title');
  });
});
