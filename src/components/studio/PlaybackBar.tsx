'use client';

import { Eye, Pause, Play, RotateCcw } from 'lucide-react';
import { useMemo } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { useStudioStore } from '@/store/studio-store';

function formatTimeSec(totalSec: number): string {
  const clamped = Math.max(0, Math.round(totalSec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function PlaybackBar() {
  const { t } = useI18n();
  const project = useStudioStore((s) => s.project);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const currentTimeMs = useStudioStore((s) => s.currentTimeMs);
  const showSafeZones = useStudioStore((s) => s.showSafeZones);
  const setPlaying = useStudioStore((s) => s.setPlaying);
  const setCurrentTimeMs = useStudioStore((s) => s.setCurrentTimeMs);
  const toggleSafeZones = useStudioStore((s) => s.toggleSafeZones);
  const jumpToStop = useStudioStore((s) => s.jumpToStop);

  const schedule = useMemo(
    () => (project ? buildRenderSchedule(project) : null),
    [project]
  );

  if (!project || !schedule) return null;

  const total = schedule.totalDurationMs;
  const totalRoundedSec = Math.max(0, Math.round(total / 1000));
  const elapsedSec =
    total > 0 && currentTimeMs >= total - 20
      ? totalRoundedSec
      : Math.min(totalRoundedSec, Math.max(0, Math.floor(currentTimeMs / 1000)));
  const pct = total > 0 ? Math.max(0, Math.min(100, (currentTimeMs / total) * 100)) : 0;

  const stopTicks = schedule.segments
    .filter((seg): seg is Extract<typeof seg, { type: 'stop' }> => seg.type === 'stop')
    .map((seg) => {
      const stop = project.stops[seg.stopIndex];
      const midMs = (seg.startMs + seg.endMs) / 2;
      const rawPct = total > 0 ? (midMs / total) * 100 : 0;
      return {
        stopId: seg.stopId,
        name: stop?.name ?? `#${seg.stopIndex + 1}`,
        leftPct: Math.max(0, Math.min(100, rawPct)),
      };
    });

  return (
    <div className="theme-panel border-t border-border-subtle px-3 py-2.5 sm:px-4 sm:py-3">
      <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-x-2.5 gap-y-2 sm:flex-nowrap sm:gap-3">
        <button
          type="button"
          onClick={() => {
            if (currentTimeMs >= total - 50) {
              setCurrentTimeMs(0);
              setPlaying(true);
            } else {
              setPlaying(!isPlaying);
            }
          }}
          aria-label={isPlaying ? t.playback.pauseAria : t.playback.playAria}
          className="theme-cta-shadow order-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg transition hover:bg-accent-hover"
        >
          {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={() => {
            setCurrentTimeMs(0);
            setPlaying(true);
          }}
          title={t.playback.restartTitle}
          className="order-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-elevated text-ink-secondary transition hover:border-border-hover hover:text-ink"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>

        <span className="order-3 shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-ink-secondary">
          {formatTimeSec(elapsedSec)} / {formatTimeSec(totalRoundedSec)}
        </span>

        {/* Interactive Scrubber with Stop Tick Markers */}
        <div className="relative order-5 flex basis-full items-center py-2 sm:order-4 sm:basis-auto sm:flex-1">
          <div className="theme-scrubber-track h-1.5 w-full overflow-hidden rounded-full">
            <div
              style={{ width: `${pct}%` }}
              className="h-full rounded-full bg-gradient-to-r from-accent to-accent-end"
            />
          </div>

          {stopTicks.map((tick) => (
            <button
              key={tick.stopId}
              type="button"
              title={t.playback.jumpToStopTitle(tick.name)}
              onClick={() => jumpToStop(tick.stopId)}
              style={{ left: `${tick.leftPct}%` }}
              className="theme-scrubber-dot absolute top-1/2 z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition hover:scale-125 hover:bg-accent"
            />
          ))}

          <input
            type="range"
            min={0}
            max={total}
            step={33}
            value={Math.round(currentTimeMs)}
            onChange={(e) => {
              setPlaying(false);
              setCurrentTimeMs(Number(e.target.value));
            }}
            aria-label={t.playback.scrubberAria}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>

        {project.settings.aspectRatio === '9:16' && (
          <button
            type="button"
            onClick={toggleSafeZones}
            title={t.playback.reelsGuideTitle}
            className={`order-4 ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition sm:order-5 sm:ml-0 ${
              showSafeZones
                ? 'border-warn-border bg-warn-soft text-warn-text'
                : 'border-border-subtle bg-surface-elevated text-ink-muted hover:text-ink'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            {t.playback.reelsGuide}
          </button>
        )}
      </div>
    </div>
  );
}
