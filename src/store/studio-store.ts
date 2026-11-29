'use client';

import { create } from 'zustand';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { haversineKm } from '@/lib/geo/math';
import { buildRouteLegs } from '@/lib/intelligence/route-builder';
import { saveTrip } from '@/lib/storage/db';
import type {
  CollageLayout,
  GeoPoint,
  RouteLeg,
  TransportMode,
  TripProject,
  TripSettings,
  TripStop,
} from '@/types/trip';

export type AddStopPosition = 'start' | 'after-selected' | 'end' | 'both';

export interface StopPlaceDraft {
  name: string;
  region?: string;
  center: GeoPoint;
}

interface StudioState {
  project: TripProject | null;
  selectedStopId: string | null;
  isPlaying: boolean;
  currentTimeMs: number;
  showSafeZones: boolean;
  isPinPickingMode: boolean;
  saveStatus: 'idle' | 'saving' | 'saved';

  setProject: (project: TripProject | null) => void;
  selectStop: (stopId: string | null) => void;
  setPlaying: (playing: boolean) => void;
  setCurrentTimeMs: (ms: number) => void;
  jumpToStop: (stopId: string) => void;
  toggleSafeZones: () => void;
  setPinPickingMode: (active: boolean) => void;

  updateMeta: (patch: { title?: string; subtitle?: string }) => void;
  updateSettings: (patch: Partial<TripSettings>) => void;
  updateStop: (stopId: string, patch: Partial<TripStop>) => void;
  updateStopLocation: (stopId: string, center: GeoPoint) => void;
  setStopCollageLayout: (stopId: string, layout: CollageLayout) => void;
  toggleFeaturedPhoto: (stopId: string, photoId: string) => void;
  moveFeaturedPhoto: (stopId: string, photoId: string, direction: -1 | 1) => void;
  reorderStops: (fromIndex: number, toIndex: number) => void;
  deleteStop: (stopId: string) => void;
  addStop: (draft: StopPlaceDraft, position?: AddStopPosition) => void;
  assignUnplacedPhoto: (photoId: string, targetStopId: string) => void;
  updateLegTransport: (legId: string, mode: TransportMode) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let stopIdSeq = 0;

function schedulePersist(
  get: () => StudioState,
  set: (partial: Partial<StudioState>) => void
): void {
  set({ saveStatus: 'saving' });
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const proj = get().project;
    if (!proj) return;
    try {
      await saveTrip(proj);
      set({ saveStatus: 'saved' });
    } catch {
      set({ saveStatus: 'idle' });
    }
  }, 450);
}

/**
 * Rebuild inter-stop legs after adding, deleting, reordering, or moving stops.
 * Preserves existing RouteLegs and user transport-mode overrides for any
 * consecutive stop pair whose endpoints have not moved.
 */
function rebuildLegsPreservingModes(project: TripProject, nextStops: TripStop[]): RouteLeg[] {
  const existingLegs = new Map<string, RouteLeg>();
  for (const leg of project.legs) {
    existingLegs.set(`${leg.fromStopId}->${leg.toStopId}`, leg);
  }

  const preferred: Partial<Record<number, TransportMode>> = {};
  for (let i = 0; i < nextStops.length - 1; i++) {
    const key = `${nextStops[i].id}->${nextStops[i + 1].id}`;
    const existing = existingLegs.get(key);
    if (existing) preferred[i] = existing.transportMode;
  }

  const rebuilt = buildRouteLegs(nextStops, preferred);
  return rebuilt.map((freshLeg, i) => {
    const fromStop = nextStops[i];
    const toStop = nextStops[i + 1];
    const prev = existingLegs.get(`${fromStop.id}->${toStop.id}`);
    if (prev && prev.path.length >= 2) {
      const startUnchanged = haversineKm(prev.path[0], fromStop.center) < 0.05;
      const endUnchanged = haversineKm(prev.path[prev.path.length - 1], toStop.center) < 0.05;
      if (startUnchanged && endUnchanged) {
        return prev;
      }
    }
    return freshLeg;
  });
}

function reindexStops(stops: TripStop[]): TripStop[] {
  return stops.map((s, idx) => ({ ...s, order: idx }));
}

export const useStudioStore = create<StudioState>((set, get) => ({
  project: null,
  selectedStopId: null,
  isPlaying: false,
  currentTimeMs: 0,
  showSafeZones: false,
  isPinPickingMode: false,
  saveStatus: 'idle',

  setProject: (project) =>
    set({
      project,
      selectedStopId: project?.stops[0]?.id ?? null,
      isPlaying: false,
      currentTimeMs: 0,
      isPinPickingMode: false,
      saveStatus: project ? 'saved' : 'idle',
    }),

  selectStop: (stopId) => set({ selectedStopId: stopId, isPinPickingMode: false }),

  setPlaying: (isPlaying) => set({ isPlaying }),

  setCurrentTimeMs: (currentTimeMs) => set({ currentTimeMs }),

  jumpToStop: (stopId) => {
    const project = get().project;
    if (!project) return;
    const schedule = buildRenderSchedule(project);
    const seg = schedule.segments.find((s) => s.type === 'stop' && s.stopId === stopId);
    if (seg) {
      const targetMs = seg.startMs + Math.round((seg.endMs - seg.startMs) * 0.42);
      set({ selectedStopId: stopId, currentTimeMs: targetMs, isPlaying: false });
    } else {
      set({ selectedStopId: stopId });
    }
  },

  toggleSafeZones: () => set((s) => ({ showSafeZones: !s.showSafeZones })),

  setPinPickingMode: (isPinPickingMode) => set({ isPinPickingMode }),

  updateMeta: (patch) => {
    const project = get().project;
    if (!project) return;
    set({
      project: {
        ...project,
        ...patch,
        updatedAtMs: Date.now(),
      },
    });
    schedulePersist(get, set);
  },

  updateSettings: (patch) => {
    const project = get().project;
    if (!project) return;
    set({
      project: {
        ...project,
        settings: { ...project.settings, ...patch },
        updatedAtMs: Date.now(),
      },
    });
    schedulePersist(get, set);
  },

  updateStop: (stopId, patch) => {
    const project = get().project;
    if (!project) return;
    const stops = project.stops.map((s) => (s.id === stopId ? { ...s, ...patch } : s));
    set({
      project: { ...project, stops, updatedAtMs: Date.now() },
    });
    schedulePersist(get, set);
  },

  updateStopLocation: (stopId, center) => {
    const project = get().project;
    if (!project) return;
    const stops = project.stops.map((s) => (s.id === stopId ? { ...s, center } : s));
    const legs = rebuildLegsPreservingModes(project, stops);
    set({
      project: { ...project, stops, legs, updatedAtMs: Date.now() },
      isPinPickingMode: false,
    });
    schedulePersist(get, set);
  },

  setStopCollageLayout: (stopId, collageLayout) => {
    get().updateStop(stopId, { collageLayout });
  },

  toggleFeaturedPhoto: (stopId, photoId) => {
    const project = get().project;
    if (!project) return;
    const stop = project.stops.find((s) => s.id === stopId);
    if (!stop) return;

    const exists = stop.featuredPhotoIds.includes(photoId);
    let nextFeatured: string[];
    if (exists) {
      nextFeatured = stop.featuredPhotoIds.filter((id) => id !== photoId);
    } else if (stop.featuredPhotoIds.length >= 4) {
      nextFeatured = [...stop.featuredPhotoIds.slice(0, 3), photoId];
    } else {
      nextFeatured = [...stop.featuredPhotoIds, photoId];
    }

    get().updateStop(stopId, { featuredPhotoIds: nextFeatured });
  },

  moveFeaturedPhoto: (stopId, photoId, direction) => {
    const project = get().project;
    if (!project) return;
    const stop = project.stops.find((s) => s.id === stopId);
    if (!stop) return;
    const idx = stop.featuredPhotoIds.indexOf(photoId);
    const nextIdx = idx + direction;
    if (idx < 0 || nextIdx < 0 || nextIdx >= stop.featuredPhotoIds.length) return;
    const copy = [...stop.featuredPhotoIds];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    get().updateStop(stopId, { featuredPhotoIds: copy });
  },

  reorderStops: (fromIndex, toIndex) => {
    const project = get().project;
    if (!project) return;
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= project.stops.length ||
      toIndex >= project.stops.length
    ) {
      return;
    }

    const nextStops = [...project.stops];
    const [moved] = nextStops.splice(fromIndex, 1);
    nextStops.splice(toIndex, 0, moved);
    const reindexed = reindexStops(nextStops);
    const legs = rebuildLegsPreservingModes(project, reindexed);

    set({
      project: { ...project, stops: reindexed, legs, updatedAtMs: Date.now() },
    });
    schedulePersist(get, set);
  },

  deleteStop: (stopId) => {
    const project = get().project;
    if (!project || project.stops.length <= 1) return;
    const removed = project.stops.find((s) => s.id === stopId);
    const remaining = reindexStops(project.stops.filter((s) => s.id !== stopId));
    const legs = rebuildLegsPreservingModes(project, remaining);
    const nextUnplaced = removed
      ? Array.from(new Set([...project.unplacedPhotoIds, ...removed.allPhotoIds]))
      : project.unplacedPhotoIds;

    set({
      project: {
        ...project,
        stops: remaining,
        legs,
        unplacedPhotoIds: nextUnplaced,
        updatedAtMs: Date.now(),
      },
      selectedStopId:
        get().selectedStopId === stopId ? (remaining[0]?.id ?? null) : get().selectedStopId,
    });
    schedulePersist(get, set);
  },

  addStop: (draft, position = 'end') => {
    const project = get().project;
    if (!project) return;

    const firstStop = project.stops[0];
    const lastStop = project.stops[project.stops.length - 1];
    const nowTag = Date.now().toString(36);

    const makeStop = (suffix: string, timestampMs: number): TripStop => ({
      id: `stop-${nowTag}-${++stopIdSeq}-${suffix}`,
      order: 0,
      name: draft.name,
      region: draft.region,
      center: draft.center,
      startMs: timestampMs,
      endMs: timestampMs,
      allPhotoIds: [],
      featuredPhotoIds: [],
      collageLayout: 'polaroid-stack',
    });

    let nextStops = [...project.stops];
    let focusStopId: string;

    if (position === 'start') {
      const startMs = firstStop ? firstStop.startMs - 12 * 3600_000 : Date.now();
      const s = makeStop('start', startMs);
      nextStops = [s, ...nextStops];
      focusStopId = s.id;
    } else if (position === 'both') {
      const startMs = firstStop ? firstStop.startMs - 12 * 3600_000 : Date.now();
      const endMs = lastStop ? lastStop.endMs + 12 * 3600_000 : startMs + 86_400_000;
      const startStop = makeStop('start', startMs);
      const endStop = makeStop('end', endMs);
      nextStops = [startStop, ...nextStops, endStop];
      focusStopId = startStop.id;
    } else if (position === 'after-selected') {
      const selIdx = project.stops.findIndex((s) => s.id === get().selectedStopId);
      const insertIdx = selIdx >= 0 ? selIdx + 1 : nextStops.length;
      const prevStop = nextStops[insertIdx - 1];
      const afterStop = nextStops[insertIdx];
      const timestampMs =
        prevStop && afterStop
          ? Math.round((prevStop.endMs + afterStop.startMs) / 2)
          : prevStop
            ? prevStop.endMs + 12 * 3600_000
            : afterStop
              ? afterStop.startMs - 12 * 3600_000
              : Date.now();
      const s = makeStop('mid', timestampMs);
      nextStops.splice(insertIdx, 0, s);
      focusStopId = s.id;
    } else {
      const endMs = lastStop ? lastStop.endMs + 12 * 3600_000 : Date.now();
      const s = makeStop('end', endMs);
      nextStops = [...nextStops, s];
      focusStopId = s.id;
    }

    const reindexed = reindexStops(nextStops);
    const legs = rebuildLegsPreservingModes(project, reindexed);
    const nextProject: TripProject = {
      ...project,
      stops: reindexed,
      legs,
      updatedAtMs: Date.now(),
    };

    const schedule = buildRenderSchedule(nextProject);
    const focusSeg = schedule.segments.find((s) => s.type === 'stop' && s.stopId === focusStopId);
    const targetMs = focusSeg
      ? focusSeg.startMs + Math.round((focusSeg.endMs - focusSeg.startMs) * 0.42)
      : 0;

    set({
      project: nextProject,
      selectedStopId: focusStopId,
      currentTimeMs: targetMs,
      isPlaying: false,
    });
    schedulePersist(get, set);
  },

  assignUnplacedPhoto: (photoId, targetStopId) => {
    const project = get().project;
    if (!project) return;
    const targetStop = project.stops.find((s) => s.id === targetStopId);
    if (!targetStop) return;

    const stops = project.stops.map((s) => {
      if (s.id !== targetStopId) return s;
      const allPhotoIds = s.allPhotoIds.includes(photoId)
        ? s.allPhotoIds
        : [...s.allPhotoIds, photoId];
      const featuredPhotoIds =
        s.featuredPhotoIds.length < 4 && !s.featuredPhotoIds.includes(photoId)
          ? [...s.featuredPhotoIds, photoId]
          : s.featuredPhotoIds;
      return { ...s, allPhotoIds, featuredPhotoIds };
    });
    const photos = project.photos.map((p) =>
      p.id === photoId
        ? {
            ...p,
            location: p.location ?? { ...targetStop.center },
            locationSource: p.location ? p.locationSource : ('manual' as const),
            locationConfidence: p.location ? p.locationConfidence : 1,
          }
        : p
    );
    const unplacedPhotoIds = project.unplacedPhotoIds.filter((id) => id !== photoId);
    set({
      project: { ...project, photos, stops, unplacedPhotoIds, updatedAtMs: Date.now() },
    });
    schedulePersist(get, set);
  },

  updateLegTransport: (legId, transportMode) => {
    const project = get().project;
    if (!project) return;
    const legs = project.legs.map((l) => (l.id === legId ? { ...l, transportMode } : l));
    set({
      project: { ...project, legs, updatedAtMs: Date.now() },
    });
    schedulePersist(get, set);
  },
}));
