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
import { useI18n } from '@/components/i18n/I18nProvider';
import { formatNumber } from '@/lib/i18n';
import { useStudioStore, type AddStopPosition } from '@/store/studio-store';
import type { CollageLayout, TransportMode } from '@/types/trip';

interface StopSidebarProps {
  thumbUrls: Record<string, string>;
}

const TRANSPORT_ICONS: Array<{ mode: TransportMode; Icon: typeof Plane }> = [
  { mode: 'flight', Icon: Plane },
  { mode: 'train', Icon: TrainFront },
  { mode: 'car', Icon: Car },
  { mode: 'bus', Icon: Bus },
  { mode: 'ferry', Icon: Ship },
  { mode: 'walk', Icon: Footprints },
];

const COLLAGE_IDS: readonly CollageLayout[] = [
  'polaroid-stack',
  'editorial-grid',
  'hero-strip',
  'film-strip',
];

function toDateInputVal(ms: number): string {
  try {
    return new Date(ms).toISOString().slice(0, 10);
  } catch {
    return '2025-10-10';
  }
}

export function StopSidebar({ thumbUrls }: StopSidebarProps) {
  const { locale, t } = useI18n();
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
    { id: 'start', label: t.stopSidebar.positionStart },
    ...(selectedStopIndex >= 0
      ? [{ id: 'after-selected' as const, label: t.stopSidebar.positionAfter(selectedStopIndex + 1) }]
      : []),
    { id: 'end', label: t.stopSidebar.positionEnd },
    { id: 'both', label: t.stopSidebar.positionRoundTrip },
  ];

  return (
    <aside className="theme-panel flex h-full w-full flex-col border-r border-border-subtle lg:w-80 xl:w-[340px]">
      <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-ink">
            {t.stopSidebar.title(project.stops.length)}
          </h2>
          <p className="text-[11px] text-ink-faint">{t.stopSidebar.subtitle}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddStop((v) => !v)}
          className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
            showAddStop
              ? 'border-accent bg-accent-soft text-accent-text'
              : 'border-border-strong bg-surface-elevated text-ink-secondary hover:border-accent-border hover:text-ink'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
          {t.stopSidebar.addStopButton}
        </button>
      </div>

      {showAddStop && (
        <div className="space-y-2.5 border-b border-border-subtle bg-surface p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              {t.stopSidebar.addStopAtLabel}
            </span>
          </div>
          <div
            className={`grid gap-1 rounded-lg bg-surface-subtle p-0.5 text-[11px] ${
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
                    ? 'bg-accent text-accent-fg shadow'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <PlaceSearchInput
            placeholder={
              effectiveAddPosition === 'both'
                ? t.stopSidebar.roundTripPlaceholder
                : t.stopSidebar.searchPlacePlaceholder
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
          <p className="text-[10px] text-ink-faint">{t.stopSidebar.noPhotosRequiredHint}</p>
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
                    ? 'border-accent-border bg-surface-elevated shadow-md'
                    : 'border-border-subtle bg-surface hover:border-border-hover'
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
                        ? 'bg-accent text-accent-fg'
                        : 'bg-surface-subtle text-ink-secondary'
                    }`}
                  >
                    {idx + 1}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-sm font-semibold text-ink">
                      {stop.name}
                      {stop.region && (
                        <span className="ml-1 font-sans text-xs font-normal text-ink-muted">
                          {stop.region}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-ink-faint">
                      {toDateInputVal(stop.startMs)}
                      {toDateInputVal(stop.endMs) !== toDateInputVal(stop.startMs)
                        ? ` → ${toDateInputVal(stop.endMs)}`
                        : ''}{' '}
                      ·{' '}
                      {photoCount === 0 ? (
                        <span className="text-info-text">{t.stopSidebar.stopOnlyNoPhotos}</span>
                      ) : (
                        t.stopSidebar.photosRatio(stop.featuredPhotoIds.length, photoCount)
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
                          className="h-7 w-7 rounded-md border border-surface-elevated object-cover"
                        />
                      ) : null
                    )}
                  </div>

                  {isSelected ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" />
                  )}
                </div>

                {/* Expanded Inline Stop Inspector */}
                {isSelected && (
                  <div className="space-y-3 border-t border-border-subtle p-3 text-xs">
                    {/* Name & Region */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-ink-faint">
                          {t.stopSidebar.stopNameLabel}
                        </label>
                        <input
                          type="text"
                          value={stop.name}
                          onChange={(e) => updateStop(stop.id, { name: e.target.value })}
                          className="w-full rounded-lg border border-border-strong bg-surface-subtle px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-ink-faint">
                          {t.stopSidebar.regionCountryLabel}
                        </label>
                        <input
                          type="text"
                          value={stop.region ?? ''}
                          onChange={(e) => updateStop(stop.id, { region: e.target.value })}
                          className="w-full rounded-lg border border-border-strong bg-surface-subtle px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
                        />
                      </div>
                    </div>

                    {/* Dates */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-ink-faint">
                          {t.stopSidebar.startDateLabel}
                        </label>
                        <input
                          type="date"
                          value={toDateInputVal(stop.startMs)}
                          onChange={(e) => {
                            const ms = Date.parse(`${e.target.value}T09:00:00Z`);
                            if (Number.isFinite(ms)) updateStop(stop.id, { startMs: ms });
                          }}
                          className="w-full rounded-lg border border-border-strong bg-surface-subtle px-2 py-1 text-[11px] text-ink"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-ink-faint">
                          {t.stopSidebar.endDateLabel}
                        </label>
                        <input
                          type="date"
                          value={toDateInputVal(stop.endMs)}
                          onChange={(e) => {
                            const ms = Date.parse(`${e.target.value}T18:00:00Z`);
                            if (Number.isFinite(ms)) updateStop(stop.id, { endMs: ms });
                          }}
                          className="w-full rounded-lg border border-border-strong bg-surface-subtle px-2 py-1 text-[11px] text-ink"
                        />
                      </div>
                    </div>

                    {/* Collage Layout Picker (only relevant when stop has photos) */}
                    {stop.allPhotoIds.length > 0 && (
                      <div>
                        <label className="mb-1.5 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-ink-faint">
                          <LayoutGrid className="h-3 w-3" />
                          {t.stopSidebar.collageStyleLabel}
                        </label>
                        <div className="grid grid-cols-4 gap-1">
                          {COLLAGE_IDS.map((layoutId) => (
                            <button
                              key={layoutId}
                              type="button"
                              onClick={() => setStopCollageLayout(stop.id, layoutId)}
                              className={`rounded-lg border px-1.5 py-1.5 text-[11px] font-medium transition ${
                                stop.collageLayout === layoutId
                                  ? 'border-accent bg-accent-soft text-accent-text'
                                  : 'border-border-subtle bg-surface-subtle text-ink-muted hover:border-border-hover hover:text-ink'
                              }`}
                            >
                              {t.stopSidebar.collageLayouts[layoutId]}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Featured Collage Photo Picker (0..4) */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-ink-faint">
                        <span>{t.stopSidebar.collagePhotosLabel}</span>
                        <span className="font-mono text-accent-text">
                          {stop.featuredPhotoIds.length}/4
                        </span>
                      </div>
                      {stop.allPhotoIds.length === 0 ? (
                        <p className="rounded-lg border border-dashed border-border-strong px-2 py-2.5 text-center text-[11px] text-ink-muted">
                          {t.stopSidebar.emptyStopHint}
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
                                    ? 'border-accent ring-1 ring-accent-border'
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
                                  <div className="h-full w-full bg-surface-subtle" />
                                )}
                                {active && (
                                  <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-accent font-mono text-[10px] font-bold text-accent-fg shadow">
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
                          title={t.stopSidebar.moveEarlierTitle}
                          className="rounded-lg border border-border-subtle bg-surface-subtle p-1.5 text-ink-muted hover:border-border-hover hover:text-ink disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === project.stops.length - 1}
                          onClick={() => reorderStops(idx, idx + 1)}
                          title={t.stopSidebar.moveLaterTitle}
                          className="rounded-lg border border-border-subtle bg-surface-subtle p-1.5 text-ink-muted hover:border-border-hover hover:text-ink disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPinPickingMode(!isPinPickingMode)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                            isPinPickingMode
                              ? 'border-accent bg-accent-soft text-accent-text'
                              : 'border-border-subtle bg-surface-subtle text-ink-secondary hover:border-border-hover'
                          }`}
                        >
                          <Crosshair className="h-3 w-3" />
                          {isPinPickingMode ? t.stopSidebar.clickMap : t.stopSidebar.movePin}
                        </button>
                      </div>

                      {project.stops.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            selectStop(null);
                            deleteStop(stop.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-ink-faint transition hover:bg-danger-soft hover:text-danger-text"
                        >
                          <Trash2 className="h-3 w-3" />
                          {t.stopSidebar.deleteStop}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Inter-Stop Route Leg Transport Switcher */}
              {leg && (
                <div className="my-1 ml-5 flex items-center gap-2 border-l-2 border-dashed border-border-subtle py-1 pl-4">
                  <div className="flex items-center gap-0.5 rounded-full border border-border-subtle bg-surface-elevated p-0.5">
                    {TRANSPORT_ICONS.map(({ mode, Icon }) => {
                      const active = leg.transportMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          title={t.stopSidebar.transportModes[mode]}
                          onClick={() => updateLegTransport(leg.id, mode)}
                          className={`rounded-full p-1 transition ${
                            active
                              ? 'bg-accent text-accent-fg shadow'
                              : 'text-ink-faint hover:text-ink'
                          }`}
                        >
                          <Icon className="h-3 w-3" />
                        </button>
                      );
                    })}
                  </div>
                  <span className="font-mono text-[10px] text-ink-faint">
                    {formatNumber(Math.round(leg.distanceKm), locale)} km
                  </span>
                </div>
              )}
            </div>
          );
        })}

        {/* Unplaced Photos Tray */}
        {project.unplacedPhotoIds.length > 0 && (
          <div className="mt-4 rounded-xl border border-warn-border bg-warn-soft p-3">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-warn-text">
              <MapPin className="h-3.5 w-3.5" />
              {t.stopSidebar.unplacedTitle(project.unplacedPhotoIds.length)}
            </div>
            <p className="mb-2 text-[11px] text-warn-text opacity-80">
              {t.stopSidebar.unplacedHint}
            </p>
            <div className="grid grid-cols-4 gap-1.5">
              {project.unplacedPhotoIds.map((pid) => (
                <button
                  key={pid}
                  type="button"
                  disabled={!selectedStopId}
                  onClick={() => selectedStopId && assignUnplacedPhoto(pid, selectedStopId)}
                  className="group relative aspect-square overflow-hidden rounded-lg border border-warn-border"
                >
                  {thumbUrls[pid] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumbUrls[pid]} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="h-full w-full bg-surface-subtle" />
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/60 opacity-0 transition group-hover:opacity-100">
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
