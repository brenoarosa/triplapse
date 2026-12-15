'use client';

import { create } from 'zustand';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { haversineKm } from '@/lib/geo/math';
import { DEFAULT_LOCALE, type Locale } from '@/lib/i18n';
import { buildRouteLegs } from '@/lib/intelligence/route-builder';
import { formatSubtitle } from '@/lib/intelligence/trip-assembler';
import { saveTrip } from '@/lib/storage/db';
import {
  addDaysIso,
  getStopDateRangeIso,
  parseIsoDateToUtcMs,
  todayIso,
} from '@/lib/utils/trip-format';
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

export interface HistorySnapshot {
  project: TripProject;
  selectedStopId: string | null;
}

export interface FeaturedLimitNotice {
  stopId: string;
  photoId: string;
  ts: number;
}

export type ToggleFeaturedResult =
  | { ok: true }
  | { ok: false; reason: 'limit' | 'missing' };

const MAX_HISTORY = 50;

interface StudioState {
  project: TripProject | null;
  locale: Locale;
  selectedStopId: string | null;
  isPlaying: boolean;
  currentTimeMs: number;
  showSafeZones: boolean;
  isPinPickingMode: boolean;
  saveStatus: 'idle' | 'saving' | 'saved';
  featuredLimitNotice: FeaturedLimitNotice | null;

  past: HistorySnapshot[];
  future: HistorySnapshot[];
  canUndo: boolean;
  canRedo: boolean;

  setProject: (project: TripProject | null) => void;
  setLocale: (locale: Locale) => void;
  selectStop: (stopId: string | null) => void;
  setPlaying: (playing: boolean) => void;
  setCurrentTimeMs: (ms: number) => void;
  jumpToStop: (stopId: string) => void;
  toggleSafeZones: () => void;
  setPinPickingMode: (active: boolean) => void;
  clearFeaturedLimitNotice: () => void;
  undo: () => void;
  redo: () => void;

  updateMeta: (patch: { title?: string; subtitle?: string }) => void;
  updateSettings: (patch: Partial<TripSettings>) => void;
  updateStop: (stopId: string, patch: Partial<TripStop>) => void;
  updateStopLocation: (stopId: string, center: GeoPoint) => void;
  setStopCollageLayout: (stopId: string, layout: CollageLayout) => void;
  toggleFeaturedPhoto: (stopId: string, photoId: string) => ToggleFeaturedResult;
  moveFeaturedPhoto: (stopId: string, photoId: string, direction: -1 | 1) => void;
  reorderStops: (fromIndex: number, toIndex: number) => void;
  deleteStop: (stopId: string) => void;
  addStop: (draft: StopPlaceDraft, position?: AddStopPosition) => void;
  assignUnplacedPhoto: (photoId: string, targetStopId: string) => void;
  updateLegTransport: (legId: string, mode: TransportMode) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let stopIdSeq = 0;

function clearPendingSaveTimer(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

function schedulePersist(
  get: () => StudioState,
  set: (partial: Partial<StudioState>) => void
): void {
  set({ saveStatus: 'saving' });
  clearPendingSaveTimer();
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const proj = get().project;
    if (!proj) return;
    const projId = proj.id;
    if (typeof indexedDB === 'undefined') {
      if (get().project?.id === projId) set({ saveStatus: 'idle' });
      return;
    }
    try {
      await saveTrip(proj);
      if (get().project?.id === projId) set({ saveStatus: 'saved' });
    } catch {
      if (get().project?.id === projId) set({ saveStatus: 'idle' });
    }
  }, 450);
}

function withAutoSubtitle(
  project: TripProject,
  stops: TripStop[],
  locale: Locale
): string | undefined {
  if (project.subtitleCustomized === true) {
    return project.subtitle;
  }
  return formatSubtitle(stops, locale) || undefined;
}

function commitProjectChange(
  get: () => StudioState,
  set: (partial: Partial<StudioState>) => void,
  nextProject: TripProject,
  extra?: Partial<StudioState>
): void {
  const state = get();
  if (!state.project) return;
  const nextPast = [
    ...state.past,
    { project: state.project, selectedStopId: state.selectedStopId },
  ].slice(-MAX_HISTORY);

  set({
    project: { ...nextProject, updatedAtMs: Date.now() },
    past: nextPast,
    future: [],
    canUndo: nextPast.length > 0,
    canRedo: false,
    featuredLimitNotice: null,
    ...extra,
  });
  schedulePersist(get, set);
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
  locale: DEFAULT_LOCALE,
  selectedStopId: null,
  isPlaying: false,
  currentTimeMs: 0,
  showSafeZones: false,
  isPinPickingMode: false,
  saveStatus: 'idle',
  featuredLimitNotice: null,
  past: [],
  future: [],
  canUndo: false,
  canRedo: false,

  setProject: (project) => {
    clearPendingSaveTimer();
    set({
      project,
      selectedStopId: project?.stops[0]?.id ?? null,
      isPlaying: false,
      currentTimeMs: 0,
      isPinPickingMode: false,
      saveStatus: project ? 'saved' : 'idle',
      featuredLimitNotice: null,
      past: [],
      future: [],
      canUndo: false,
      canRedo: false,
    });
  },

  setLocale: (locale) =>
    set((state) => {
      if (!state.project || state.project.subtitleCustomized === true) {
        return { locale };
      }
      const nextSubtitle = formatSubtitle(state.project.stops, locale) || undefined;
      if (nextSubtitle === state.project.subtitle) {
        return { locale };
      }
      return {
        locale,
        project: {
          ...state.project,
          subtitle: nextSubtitle,
        },
      };
    }),

  selectStop: (stopId) =>
    set({ selectedStopId: stopId, isPinPickingMode: false, featuredLimitNotice: null }),

  setPlaying: (isPlaying) => set({ isPlaying }),

  setCurrentTimeMs: (currentTimeMs) => set({ currentTimeMs }),

  jumpToStop: (stopId) => {
    const project = get().project;
    if (!project) return;
    const schedule = buildRenderSchedule(project);
    const seg = schedule.segments.find((s) => s.type === 'stop' && s.stopId === stopId);
    if (seg) {
      const targetMs = seg.startMs + Math.round((seg.endMs - seg.startMs) * 0.42);
      set({
        selectedStopId: stopId,
        currentTimeMs: targetMs,
        isPlaying: false,
        isPinPickingMode: false,
        featuredLimitNotice: null,
      });
    } else {
      set({
        selectedStopId: stopId,
        isPinPickingMode: false,
        featuredLimitNotice: null,
      });
    }
  },

  toggleSafeZones: () => set((s) => ({ showSafeZones: !s.showSafeZones })),

  setPinPickingMode: (isPinPickingMode) => set({ isPinPickingMode }),

  clearFeaturedLimitNotice: () => set({ featuredLimitNotice: null }),

  undo: () => {
    const state = get();
    if (state.past.length === 0 || !state.project) return;
    const prev = state.past[state.past.length - 1];
    const nextPast = state.past.slice(0, -1);
    const nextFuture = [
      ...state.future,
      { project: state.project, selectedStopId: state.selectedStopId },
    ].slice(-MAX_HISTORY);

    const restoredProject: TripProject = {
      ...prev.project,
      subtitle:
        prev.project.subtitleCustomized !== true && prev.project.subtitle !== undefined
          ? withAutoSubtitle(prev.project, prev.project.stops, state.locale)
          : prev.project.subtitle,
      updatedAtMs: Date.now(),
    };
    const validSelectedStopId =
      prev.selectedStopId && restoredProject.stops.some((s) => s.id === prev.selectedStopId)
        ? prev.selectedStopId
        : (restoredProject.stops[0]?.id ?? null);
    const maxDuration = buildRenderSchedule(restoredProject).totalDurationMs;
    const clampedTimeMs = Math.max(0, Math.min(state.currentTimeMs, maxDuration));

    set({
      project: restoredProject,
      selectedStopId: validSelectedStopId,
      past: nextPast,
      future: nextFuture,
      canUndo: nextPast.length > 0,
      canRedo: nextFuture.length > 0,
      isPlaying: false,
      isPinPickingMode: false,
      featuredLimitNotice: null,
      currentTimeMs: clampedTimeMs,
    });
    schedulePersist(get, set);
  },

  redo: () => {
    const state = get();
    if (state.future.length === 0 || !state.project) return;
    const next = state.future[state.future.length - 1];
    const nextFuture = state.future.slice(0, -1);
    const nextPast = [
      ...state.past,
      { project: state.project, selectedStopId: state.selectedStopId },
    ].slice(-MAX_HISTORY);

    const restoredProject: TripProject = {
      ...next.project,
      subtitle:
        next.project.subtitleCustomized !== true && next.project.subtitle !== undefined
          ? withAutoSubtitle(next.project, next.project.stops, state.locale)
          : next.project.subtitle,
      updatedAtMs: Date.now(),
    };
    const validSelectedStopId =
      next.selectedStopId && restoredProject.stops.some((s) => s.id === next.selectedStopId)
        ? next.selectedStopId
        : (restoredProject.stops[0]?.id ?? null);
    const maxDuration = buildRenderSchedule(restoredProject).totalDurationMs;
    const clampedTimeMs = Math.max(0, Math.min(state.currentTimeMs, maxDuration));

    set({
      project: restoredProject,
      selectedStopId: validSelectedStopId,
      past: nextPast,
      future: nextFuture,
      canUndo: nextPast.length > 0,
      canRedo: nextFuture.length > 0,
      isPlaying: false,
      isPinPickingMode: false,
      featuredLimitNotice: null,
      currentTimeMs: clampedTimeMs,
    });
    schedulePersist(get, set);
  },

  updateMeta: (patch) => {
    const project = get().project;
    if (!project) return;
    const titleChanged =
      'title' in patch && patch.title !== undefined && patch.title !== project.title;
    const hasSubtitlePatch = 'subtitle' in patch;
    const subtitleCleared = hasSubtitlePatch && (patch.subtitle ?? '').trim() === '';
    const nextSubtitle = hasSubtitlePatch
      ? subtitleCleared
        ? undefined
        : patch.subtitle
      : project.subtitle;
    const nextSubtitleCustomized = hasSubtitlePatch
      ? !subtitleCleared
      : project.subtitleCustomized;
    const subtitleChanged = nextSubtitle !== project.subtitle;
    const subtitleCustomizedChanged =
      nextSubtitleCustomized !== project.subtitleCustomized;

    if (!titleChanged && !subtitleChanged && !subtitleCustomizedChanged) return;

    commitProjectChange(get, set, {
      ...project,
      ...(titleChanged ? { title: patch.title } : {}),
      subtitle: nextSubtitle,
      subtitleCustomized: nextSubtitleCustomized,
    });
  },

  updateSettings: (patch) => {
    const project = get().project;
    if (!project) return;
    const hasChange = (Object.keys(patch) as Array<keyof TripSettings>).some(
      (key) => patch[key] !== project.settings[key]
    );
    if (!hasChange) return;

    commitProjectChange(get, set, {
      ...project,
      settings: { ...project.settings, ...patch },
    });
  },

  updateStop: (stopId, patch) => {
    const { project, locale } = get();
    if (!project) return;
    const target = project.stops.find((s) => s.id === stopId);
    if (!target) return;

    const stops = project.stops.map((s) => (s.id === stopId ? { ...s, ...patch } : s));
    const datesTouched =
      'startMs' in patch ||
      'endMs' in patch ||
      'startDateIso' in patch ||
      'endDateIso' in patch;
    const subtitle = datesTouched ? withAutoSubtitle(project, stops, locale) : project.subtitle;

    commitProjectChange(get, set, {
      ...project,
      stops,
      subtitle,
    });
  },

  updateStopLocation: (stopId, center) => {
    const project = get().project;
    if (!project) return;
    const target = project.stops.find((s) => s.id === stopId);
    if (!target) return;

    const stops = project.stops.map((s) => (s.id === stopId ? { ...s, center } : s));
    const legs = rebuildLegsPreservingModes(project, stops);
    commitProjectChange(get, set, { ...project, stops, legs }, { isPinPickingMode: false });
  },

  setStopCollageLayout: (stopId, collageLayout) => {
    const stop = get().project?.stops.find((s) => s.id === stopId);
    if (!stop || stop.collageLayout === collageLayout) return;
    get().updateStop(stopId, { collageLayout });
  },

  toggleFeaturedPhoto: (stopId, photoId) => {
    const project = get().project;
    if (!project) return { ok: false, reason: 'missing' };
    const stop = project.stops.find((s) => s.id === stopId);
    if (!stop) return { ok: false, reason: 'missing' };

    const exists = stop.featuredPhotoIds.includes(photoId);
    if (exists) {
      const nextFeatured = stop.featuredPhotoIds.filter((id) => id !== photoId);
      get().updateStop(stopId, { featuredPhotoIds: nextFeatured });
      return { ok: true };
    }

    if (stop.featuredPhotoIds.length >= 4) {
      set({
        featuredLimitNotice: { stopId, photoId, ts: Date.now() },
      });
      return { ok: false, reason: 'limit' };
    }

    const nextFeatured = [...stop.featuredPhotoIds, photoId];
    get().updateStop(stopId, { featuredPhotoIds: nextFeatured });
    return { ok: true };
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
    const { project, locale } = get();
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
    const subtitle = withAutoSubtitle(project, reindexed, locale);

    commitProjectChange(
      get,
      set,
      { ...project, stops: reindexed, legs, subtitle },
      { isPinPickingMode: false }
    );
  },

  deleteStop: (stopId) => {
    const { project, locale, selectedStopId } = get();
    if (!project || project.stops.length <= 1) return;
    const removed = project.stops.find((s) => s.id === stopId);
    if (!removed) return;

    const remaining = reindexStops(project.stops.filter((s) => s.id !== stopId));
    const legs = rebuildLegsPreservingModes(project, remaining);
    const nextUnplaced = Array.from(new Set([...project.unplacedPhotoIds, ...removed.allPhotoIds]));
    const subtitle = withAutoSubtitle(project, remaining, locale);
    const nextSelectedStopId =
      selectedStopId === stopId ? (remaining[0]?.id ?? null) : selectedStopId;

    commitProjectChange(
      get,
      set,
      {
        ...project,
        stops: remaining,
        legs,
        unplacedPhotoIds: nextUnplaced,
        subtitle,
      },
      {
        selectedStopId: nextSelectedStopId,
        isPinPickingMode: false,
      }
    );
  },

  addStop: (draft, position = 'end') => {
    const { project, locale, selectedStopId } = get();
    if (!project) return;

    const firstStop = project.stops[0];
    const lastStop = project.stops[project.stops.length - 1];
    const nowTag = Date.now().toString(36);

    const makeStop = (suffix: string, startDateIso: string, endDateIso: string): TripStop => ({
      id: `stop-${nowTag}-${++stopIdSeq}-${suffix}`,
      order: 0,
      name: draft.name,
      region: draft.region,
      center: draft.center,
      startMs: parseIsoDateToUtcMs(startDateIso, 9),
      endMs: parseIsoDateToUtcMs(endDateIso, 18),
      startDateIso,
      endDateIso,
      allPhotoIds: [],
      featuredPhotoIds: [],
      collageLayout: 'polaroid-stack',
    });

    let nextStops = [...project.stops];
    let focusStopId: string;

    if (position === 'start') {
      const iso = firstStop
        ? addDaysIso(getStopDateRangeIso(firstStop).startDateIso, -1)
        : todayIso();
      const s = makeStop('start', iso, iso);
      nextStops = [s, ...nextStops];
      focusStopId = s.id;
    } else if (position === 'both') {
      const startIso = firstStop
        ? addDaysIso(getStopDateRangeIso(firstStop).startDateIso, -1)
        : todayIso();
      const endIso = lastStop
        ? addDaysIso(getStopDateRangeIso(lastStop).endDateIso, 1)
        : addDaysIso(startIso, 1);
      const startStop = makeStop('start', startIso, startIso);
      const endStop = makeStop('end', endIso, endIso);
      nextStops = [startStop, ...nextStops, endStop];
      focusStopId = startStop.id;
    } else if (position === 'after-selected') {
      const selIdx = project.stops.findIndex((s) => s.id === selectedStopId);
      const insertIdx = selIdx >= 0 ? selIdx + 1 : nextStops.length;
      const prevStop = nextStops[insertIdx - 1];
      const afterStop = nextStops[insertIdx];
      let iso: string;
      if (prevStop && afterStop) {
        const prevEndIso = getStopDateRangeIso(prevStop).endDateIso;
        const afterStartIso = getStopDateRangeIso(afterStop).startDateIso;
        const diffDays = Math.round(
          (parseIsoDateToUtcMs(afterStartIso, 12) - parseIsoDateToUtcMs(prevEndIso, 12)) /
            86_400_000
        );
        iso = diffDays >= 2 ? addDaysIso(prevEndIso, Math.floor(diffDays / 2)) : prevEndIso;
      } else if (prevStop) {
        iso = addDaysIso(getStopDateRangeIso(prevStop).endDateIso, 1);
      } else if (afterStop) {
        iso = addDaysIso(getStopDateRangeIso(afterStop).startDateIso, -1);
      } else {
        iso = todayIso();
      }
      const s = makeStop('mid', iso, iso);
      nextStops.splice(insertIdx, 0, s);
      focusStopId = s.id;
    } else {
      const iso = lastStop
        ? addDaysIso(getStopDateRangeIso(lastStop).endDateIso, 1)
        : todayIso();
      const s = makeStop('end', iso, iso);
      nextStops = [...nextStops, s];
      focusStopId = s.id;
    }

    const reindexed = reindexStops(nextStops);
    const legs = rebuildLegsPreservingModes(project, reindexed);
    const subtitle = withAutoSubtitle(project, reindexed, locale);
    const nextProject: TripProject = {
      ...project,
      stops: reindexed,
      legs,
      subtitle,
      updatedAtMs: Date.now(),
    };

    const schedule = buildRenderSchedule(nextProject);
    const focusSeg = schedule.segments.find((s) => s.type === 'stop' && s.stopId === focusStopId);
    const targetMs = focusSeg
      ? focusSeg.startMs + Math.round((focusSeg.endMs - focusSeg.startMs) * 0.42)
      : 0;

    commitProjectChange(get, set, nextProject, {
      selectedStopId: focusStopId,
      currentTimeMs: targetMs,
      isPlaying: false,
      isPinPickingMode: false,
    });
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

    commitProjectChange(get, set, {
      ...project,
      photos,
      stops,
      unplacedPhotoIds,
    });
  },

  updateLegTransport: (legId, transportMode) => {
    const project = get().project;
    if (!project) return;
    const target = project.legs.find((l) => l.id === legId);
    if (!target || target.transportMode === transportMode) return;
    const legs = project.legs.map((l) => (l.id === legId ? { ...l, transportMode } : l));
    commitProjectChange(get, set, {
      ...project,
      legs,
    });
  },
}));
