'use client';

import {
  ArrowDown,
  ArrowUp,
  Bus,
  Car,
  Check,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Footprints,
  LayoutGrid,
  MapPin,
  Plane,
  Plus,
  Ship,
  TrainFront,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { PlaceSearchInput } from '@/components/common/PlaceSearchInput';
import { useStudioStore, type AddStopPosition } from '@/store/studio-store';
import type { CollageLayout, TransportMode } from '@/types/trip';

interface StopSidebarProps {
  thumbUrls: Record<string, string>;
}

const TRANSPORT_OPTIONS: Array<{ mode: TransportMode; label: string; Icon: typeof Plane }> = [
  { mode: 'flight', label: 'Flight', Icon: Plane },
  { mode: 'train', label: 'Train', Icon: TrainFront },
  { mode: 'car', label: 'Car', Icon: Car },
  { mode: 'bus', label: 'Bus', Icon: Bus },
  { mode: 'ferry', label: 'Ferry', Icon: Ship },
  { mode: 'walk', label: 'Walk', Icon: Footprints },
];

const COLLAGE_OPTIONS: Array<{ id: CollageLayout; label: string }> = [
  { id: 'polaroid-stack', label: 'Polaroid' },
  { id: 'editorial-grid', label: 'Editorial' },
  { id: 'hero-strip', label: 'Hero Strip' },
  { id: 'film-strip', label: 'Film Strip' },
];

function toDateInputVal(ms: number): string {
  try {
    return new Date(ms).toISOString().slice(0, 10);
  } catch {
    return '2025-10-10';
  }
}

export function StopSidebar({ thumbUrls }: StopSidebarProps) {
  const project = useStudioStore((s) => s.project);
  const selectedStopId = useStudioStore((s) => s.selectedStopId);
  const isPinPickingMode = useStudioStore((s) => s.isPinPickingMode);
  const jumpToStop = useStudioStore((s) => s.jumpToStop);
  const selectStop = useStudioStore((s) => s.selectStop);
  const updateStop = useStudioStore((s) => s.updateStop);
  const setStopCollageLayout = useStudioStore((s) => s.setStopCollageLayout);
  const toggleFeaturedPhoto = useStudioStore((s) => s.toggleFeaturedPhoto);
  const reorderStops = useStudioStore((s) => s.reorderStops);
  const deleteStop = useStudioStore((s) => s.deleteStop);
  const addStop = useStudioStore((s) => s.addStop);
  const assignUnplacedPhoto = useStudioStore((s) => s.assignUnplacedPhoto);
  const updateLegTransport = useStudioStore((s) => s.updateLegTransport);
  const setPinPickingMode = useStudioStore((s) => s.setPinPickingMode);

  const [showAddStop, setShowAddStop] = useState(false);
  const [addPosition, setAddPosition] = useState<AddStopPosition>('start');

  if (!project) return null;

  const selectedStopIndex = selectedStopId
    ? project.stops.findIndex((s) => s.id === selectedStopId)
    : -1;
  const effectiveAddPosition: AddStopPosition =
    addPosition === 'after-selected' && selectedStopIndex < 0 ? 'end' : addPosition;
  const positionOptions: Array<{ id: AddStopPosition; label: string }> = [
    { id: 'start', label: 'Start' },
    ...(selectedStopIndex >= 0
      ? [{ id: 'after-selected' as const, label: `After #${selectedStopIndex + 1}` }]
      : []),
    { id: 'end', label: 'End' },
    { id: 'both', label: 'Round-trip' },
  ];

  return (
    <aside className="flex h-full w-full flex-col border-r border-slate-800/90 bg-slate-950/80 lg:w-80 xl:w-[340px]">
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-white">
            Itinerary Stops ({project.stops.length})
          </h2>
          <p className="text-[11px] text-slate-500">Click any stop to preview or add waypoints</p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddStop((v) => !v)}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
            showAddStop
              ? 'border-rose-500 bg-rose-500/20 text-rose-200'
              : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-rose-500/60 hover:text-white'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
          Add Stop
        </button>
      </div>

      {showAddStop && (
        <div className="space-y-2.5 border-b border-slate-800 bg-slate-900/90 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Insert photo-free stop at:
            </span>
          </div>
          <div
            className={`grid gap-1 rounded-lg bg-slate-950 p-0.5 text-[11px] ${
              positionOptions.length === 4 ? 'grid-cols-2' : 'grid-cols-3'
            }`}
          >
            {positionOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setAddPosition(opt.id)}
                className={`rounded-md py-1 font-medium transition ${
                  effectiveAddPosition === opt.id
                    ? 'bg-rose-500 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <PlaceSearchInput
            placeholder={
              effectiveAddPosition === 'both'
                ? 'Home city (e.g. São Paulo) — adds start & return…'
                : 'Search city or landmark (e.g. São Paulo, Valparaíso)…'
            }
            onSelect={(place) => {
              addStop(
                {
                  name: place.name,
                  region: place.region,
                  center: place.location,
                },
                effectiveAddPosition
              );
              setShowAddStop(false);
            }}
          />
          <p className="text-[10px] text-slate-500">
            No photos required — reorder freely with ↑↓ arrows anytime.
          </p>
        </div>
      )}

      {/* Scrollable Stop Cards + Leg Connectors */}
      <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
        {project.stops.map((stop, idx) => {
          const isSelected = selectedStopId === stop.id;
          const leg = project.legs[idx];
          const photoCount = stop.allPhotoIds.length;

          return (
            <div key={stop.id}>
              <div
                className={`rounded-xl border transition ${
                  isSelected
                    ? 'border-rose-500/60 bg-slate-900/95 shadow-lg shadow-black/30'
                    : 'border-slate-800/80 bg-slate-900/40 hover:border-slate-700'
                }`}
              >
                {/* Stop Summary Header */}
                <div
                  onClick={() => jumpToStop(stop.id)}
                  className="flex cursor-pointer items-center gap-2.5 p-2.5"
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                      isSelected
                        ? 'bg-rose-500 text-white'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {idx + 1}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-sm font-semibold text-white">
                      {stop.name}
                      {stop.region && (
                        <span className="ml-1 font-sans text-xs font-normal text-slate-400">
                          {stop.region}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {toDateInputVal(stop.startMs)}
                      {toDateInputVal(stop.endMs) !== toDateInputVal(stop.startMs)
                        ? ` → ${toDateInputVal(stop.endMs)}`
                        : ''}{' '}
                      ·{' '}
                      {photoCount === 0 ? (
                        <span className="text-sky-400/90">Waypoint (no photos)</span>
                      ) : (
                        `${stop.featuredPhotoIds.length}/${photoCount} photos`
                      )}
                    </div>
                  </div>

                  {/* Mini thumbnail stack */}
                  <div className="flex -space-x-2">
                    {stop.featuredPhotoIds.slice(0, 3).map((pid) =>
                      thumbUrls[pid] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={pid}
                          src={thumbUrls[pid]}
                          alt=""
                          className="h-7 w-7 rounded-md border border-slate-900 object-cover"
                        />
                      ) : null
                    )}
                  </div>

                  {isSelected ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />
                  )}
                </div>

                {/* Expanded Inline Stop Inspector */}
                {isSelected && (
                  <div className="space-y-3 border-t border-slate-800/90 p-3 text-xs">
                    {/* Name & Region */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-slate-500">
                          Stop Name
                        </label>
                        <input
                          type="text"
                          value={stop.name}
                          onChange={(e) => updateStop(stop.id, { name: e.target.value })}
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none focus:border-rose-500"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-slate-500">
                          Region / Country
                        </label>
                        <input
                          type="text"
                          value={stop.region ?? ''}
                          onChange={(e) => updateStop(stop.id, { region: e.target.value })}
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none focus:border-rose-500"
                        />
                      </div>
                    </div>

                    {/* Dates */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-slate-500">
                          Start Date
                        </label>
                        <input
                          type="date"
                          value={toDateInputVal(stop.startMs)}
                          onChange={(e) => {
                            const ms = Date.parse(`${e.target.value}T09:00:00Z`);
                            if (Number.isFinite(ms)) updateStop(stop.id, { startMs: ms });
                          }}
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-slate-500">
                          End Date
                        </label>
                        <input
                          type="date"
                          value={toDateInputVal(stop.endMs)}
                          onChange={(e) => {
                            const ms = Date.parse(`${e.target.value}T18:00:00Z`);
                            if (Number.isFinite(ms)) updateStop(stop.id, { endMs: ms });
                          }}
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
                        />
                      </div>
                    </div>

                    {/* Collage Layout Picker (only relevant when stop has photos) */}
                    {stop.allPhotoIds.length > 0 && (
                      <div>
                        <label className="mb-1.5 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-500">
                          <LayoutGrid className="h-3 w-3" />
                          Collage Style
                        </label>
                        <div className="grid grid-cols-4 gap-1">
                          {COLLAGE_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setStopCollageLayout(stop.id, opt.id)}
                              className={`rounded-lg border px-1.5 py-1.5 text-[11px] font-medium transition ${
                                stop.collageLayout === opt.id
                                  ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Featured Collage Photo Picker (0..4) */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-slate-500">
                        <span>Collage Photos (0–4)</span>
                        <span className="font-mono text-rose-400">
                          {stop.featuredPhotoIds.length}/4
                        </span>
                      </div>
                      {stop.allPhotoIds.length === 0 ? (
                        <p className="rounded-lg border border-dashed border-slate-800 px-2 py-2.5 text-center text-[11px] text-slate-400">
                          Photo-free waypoint (e.g. Home departure, return, or layover) — shows a
                          brief centered map beat before flying to the next stop.
                        </p>
                      ) : (
                        <div className="grid grid-cols-4 gap-1.5">
                          {stop.allPhotoIds.map((pid) => {
                            const orderNum = stop.featuredPhotoIds.indexOf(pid);
                            const active = orderNum >= 0;
                            return (
                              <button
                                key={pid}
                                type="button"
                                onClick={() => toggleFeaturedPhoto(stop.id, pid)}
                                className={`group relative aspect-square overflow-hidden rounded-lg border-2 transition ${
                                  active
                                    ? 'border-rose-500 ring-1 ring-rose-500/50'
                                    : 'border-transparent opacity-55 hover:opacity-90'
                                }`}
                              >
                                {thumbUrls[pid] ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={thumbUrls[pid]}
                                    alt=""
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="h-full w-full bg-slate-800" />
                                )}
                                {active && (
                                  <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 font-mono text-[10px] font-bold text-white shadow">
                                    {orderNum + 1}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Actions Row: Move Up/Down, Reposition Pin, Delete */}
                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => reorderStops(idx, idx - 1)}
                          title="Move stop earlier"
                          className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:border-slate-600 hover:text-white disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === project.stops.length - 1}
                          onClick={() => reorderStops(idx, idx + 1)}
                          title="Move stop later"
                          className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:border-slate-600 hover:text-white disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPinPickingMode(!isPinPickingMode)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                            isPinPickingMode
                              ? 'border-rose-400 bg-rose-500/20 text-rose-200'
                              : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <Crosshair className="h-3 w-3" />
                          {isPinPickingMode ? 'Picking…' : 'Move Pin'}
                        </button>
                      </div>

                      {project.stops.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            selectStop(null);
                            deleteStop(stop.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Inter-Stop Route Leg Transport Switcher */}
              {leg && (
                <div className="my-1 ml-5 flex items-center gap-2 border-l-2 border-dashed border-slate-800 py-1 pl-4">
                  <div className="flex items-center gap-0.5 rounded-full border border-slate-800 bg-slate-900/90 p-0.5">
                    {TRANSPORT_OPTIONS.map(({ mode, label, Icon }) => {
                      const active = leg.transportMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          title={label}
                          onClick={() => updateLegTransport(leg.id, mode)}
                          className={`rounded-full p-1 transition ${
                            active
                              ? 'bg-rose-500 text-white shadow'
                              : 'text-slate-500 hover:text-slate-200'
                          }`}
                        >
                          <Icon className="h-3 w-3" />
                        </button>
                      );
                    })}
                  </div>
                  <span className="font-mono text-[10px] text-slate-500">
                    {Math.round(leg.distanceKm).toLocaleString()} km
                  </span>
                </div>
              )}
            </div>
          );
        })}

        {/* Unplaced Photos Tray */}
        {project.unplacedPhotoIds.length > 0 && (
          <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <MapPin className="h-3.5 w-3.5" />
              Unplaced Photos ({project.unplacedPhotoIds.length})
            </div>
            <p className="mb-2 text-[11px] text-amber-200/70">
              Click a photo to assign it to the currently selected stop:
            </p>
            <div className="grid grid-cols-4 gap-1.5">
              {project.unplacedPhotoIds.map((pid) => (
                <button
                  key={pid}
                  type="button"
                  disabled={!selectedStopId}
                  onClick={() => selectedStopId && assignUnplacedPhoto(pid, selectedStopId)}
                  className="group relative aspect-square overflow-hidden rounded-lg border border-amber-400/40"
                >
                  {thumbUrls[pid] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumbUrls[pid]} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="h-full w-full bg-slate-800" />
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-slate-950/60 opacity-0 transition group-hover:opacity-100">
                    <Check className="h-4 w-4 text-emerald-400" />
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
