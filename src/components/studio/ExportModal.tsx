'use client';

import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Film,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { probeWebCodecsH264 } from '@/lib/renderer/capabilities';
import { exportTripToMp4 } from '@/lib/renderer/webcodecs-export';
import { getAssetWorkingBlob } from '@/lib/storage/db';
import type {
  ExportDiagnostics,
  ExportProgress,
  WebCodecsCapability,
} from '@/types/render';
import { getExportDimensions, type TripProject } from '@/types/trip';

interface ExportModalProps {
  project: TripProject;
  open: boolean;
  onClose: () => void;
}

function formatDurationSec(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function ExportModal({ project, open, onClose }: ExportModalProps) {
  const [quality, setQuality] = useState<'1080p' | '720p'>('1080p');
  const [fps, setFps] = useState<30 | 60>(30);
  const [capability, setCapability] = useState<WebCodecsCapability | null>(null);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [diagnostics, setDiagnostics] = useState<ExportDiagnostics | null>(null);
  const [mp4Url, setMp4Url] = useState<string | null>(null);
  const [mp4SizeMb, setMp4SizeMb] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const liveMonitorCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const schedule = useMemo(() => buildRenderSchedule(project), [project]);
  const spec = getExportDimensions(project.settings.aspectRatio, quality, fps);
  const estMb = Math.max(
    1,
    Math.round(((spec.bitrate / 8) * (schedule.totalDurationMs / 1000)) / (1024 * 1024))
  );

  // Live Monitor preview box dimensions matching aspect ratio cleanly
  const monitorDims =
    project.settings.aspectRatio === '9:16'
      ? { w: 144, h: 256 }
      : project.settings.aspectRatio === '1:1'
        ? { w: 200, h: 200 }
        : { w: 288, h: 162 };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    probeWebCodecsH264(spec.width, spec.height, spec.bitrate, fps).then((cap) => {
      if (!cancelled) setCapability(cap);
    });
    return () => {
      cancelled = true;
    };
  }, [open, spec.width, spec.height, spec.bitrate, fps]);

  useEffect(() => {
    return () => {
      if (mp4Url) URL.revokeObjectURL(mp4Url);
    };
  }, [mp4Url]);

  if (!open) return null;

  const isRunning =
    progress !== null &&
    (progress.phase === 'preparing' ||
      progress.phase === 'caching' ||
      progress.phase === 'rendering' ||
      progress.phase === 'muxing');

  async function handleStartExport() {
    setErrorMsg(null);
    setDiagnostics(null);
    if (mp4Url) {
      URL.revokeObjectURL(mp4Url);
      setMp4Url(null);
    }

    const controller = new AbortController();
    abortRef.current = controller;

    // Set initial preparing state first so the in-viewport Live Render Monitor mounts cleanly
    setProgress({
      phase: 'preparing',
      currentFrame: 0,
      totalFrames: Math.ceil((schedule.totalDurationMs / 1000) * fps),
      percent: 0,
      elapsedMs: 0,
      etaMs: null,
      message: 'Initializing local map tile cache…',
    });

    // Wait one tick for React to mount mapHostRef inside the viewport
    await new Promise((r) => requestAnimationFrame(() => r(null)));

    try {
      const result = await exportTripToMp4({
        project,
        config: {
          quality,
          fps,
          aspectRatio: project.settings.aspectRatio,
        },
        getPhotoBlob: getAssetWorkingBlob,
        onProgress: setProgress,
        mapHostEl: mapHostRef.current,
        previewCanvasEl: liveMonitorCanvasRef.current,
        signal: controller.signal,
      });

      const url = URL.createObjectURL(result.blob);
      setMp4Url(url);
      setDiagnostics(result.diagnostics);
      setMp4SizeMb(Math.round((result.blob.size / (1024 * 1024)) * 10) / 10);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setProgress({
          phase: 'cancelled',
          currentFrame: 0,
          totalFrames: 0,
          percent: 0,
          elapsedMs: 0,
          etaMs: null,
          message: 'Export cancelled.',
        });
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Video export failed.');
        setProgress(null);
      }
    } finally {
      abortRef.current = null;
    }
  }

  function handleDownload() {
    if (!mp4Url) return;
    const slug =
      project.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'triplapse-trip';
    const a = document.createElement('a');
    a.href = mp4Url;
    a.download = `${slug}-${project.settings.aspectRatio.replace(':', 'x')}-${quality}-${fps}fps.mp4`;
    a.click();
  }

  function handleClose() {
    if (isRunning) {
      abortRef.current?.abort();
    }
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-border-strong bg-surface-elevated shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent-soft text-accent-text">
              <Film className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-display text-sm font-bold text-ink">Export Silent MP4 Video</h3>
              <p className="text-[11px] text-ink-muted">
                Two-phase local tile cache + strict frame-verified WebCodecs H.264
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 p-5">
          {!mp4Url ? (
            <>
              {/* Resolution Presets */}
              <div className="grid grid-cols-2 gap-2.5">
                {(['1080p', '720p'] as const).map((q) => {
                  const s = getExportDimensions(project.settings.aspectRatio, q);
                  const active = quality === q;
                  return (
                    <button
                      key={q}
                      type="button"
                      disabled={isRunning}
                      onClick={() => setQuality(q)}
                      className={`rounded-xl border p-3 text-left transition ${
                        active
                          ? 'border-accent bg-accent-soft text-ink'
                          : 'border-border-subtle bg-surface text-ink-secondary hover:border-border-hover'
                      } disabled:opacity-50`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display text-sm font-bold">{q}</span>
                        {q === '1080p' && (
                          <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] text-accent-text">
                            Recommended
                          </span>
                        )}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-ink-muted">{s.label}</div>
                    </button>
                  );
                })}
              </div>

              {/* Frame Rate Selector */}
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    { val: 30 as const, label: '30 fps', sub: 'Standard · Faster render' },
                    { val: 60 as const, label: '60 fps', sub: 'Ultra-smooth motion' },
                  ]
                ).map((opt) => {
                  const active = fps === opt.val;
                  return (
                    <button
                      key={opt.val}
                      type="button"
                      disabled={isRunning}
                      onClick={() => setFps(opt.val)}
                      className={`rounded-xl border px-3 py-2 text-left transition ${
                        active
                          ? 'border-info-border bg-info-soft text-ink'
                          : 'border-border-subtle bg-surface text-ink-secondary hover:border-border-hover'
                      } disabled:opacity-50`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-bold">{opt.label}</span>
                        {opt.val === 60 && (
                          <span className="rounded bg-info-soft px-1.5 py-0.5 font-mono text-[10px] text-info-text">
                            Smooth
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[10px] text-ink-muted">{opt.sub}</div>
                    </button>
                  );
                })}
              </div>

              {/* Specs Strip */}
              <div className="flex items-center justify-between rounded-xl border border-border-subtle bg-surface-subtle px-3.5 py-2.5 font-mono text-xs text-ink-secondary">
                <span>Duration: {formatDurationSec(schedule.totalDurationMs)}</span>
                <span>{fps} fps H.264</span>
                <span>Est. ~{estMb} MB</span>
              </div>

              {capability && !capability.supported && (
                <div className="flex items-start gap-2.5 rounded-xl border border-warn-border bg-warn-soft p-3 text-xs text-warn-text">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" />
                  <span>{capability.reason}</span>
                </div>
              )}

              {/* In-Viewport Live Render Monitor + Progress Bar */}
              {progress && isRunning && (
                <div className="space-y-3 rounded-xl border border-border-subtle bg-surface p-3.5">
                  <div className="flex items-center justify-center">
                    <div
                      style={{ width: monitorDims.w, height: monitorDims.h }}
                      className="relative overflow-hidden rounded-xl border border-border-strong bg-stage shadow-inner"
                    >
                      {/* Live in-viewport WebGL MapLibre host (prevents off-screen browser throttling) */}
                      <div
                        ref={mapHostRef}
                        className="absolute inset-0 overflow-hidden opacity-95"
                      />
                      {/* Live composited frame monitor (map + routes + collages + HUD) */}
                      <canvas
                        ref={liveMonitorCanvasRef}
                        width={monitorDims.w * 2}
                        height={monitorDims.h * 2}
                        style={{ width: monitorDims.w, height: monitorDims.h }}
                        className={`absolute inset-0 transition-opacity duration-200 ${
                          progress.phase === 'rendering' || progress.phase === 'muxing'
                            ? 'opacity-100'
                            : 'opacity-0'
                        }`}
                      />
                      <span className="absolute left-2 top-2 rounded-full bg-black/75 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-white backdrop-blur">
                        {progress.phase === 'caching' ? 'Phase 1 · Caching Tiles' : 'Phase 2 · Encoding'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 font-medium text-ink">
                        {progress.phase === 'caching' ? (
                          <Database className="h-3.5 w-3.5 animate-pulse text-info-text" />
                        ) : (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-text" />
                        )}
                        {progress.message}
                      </span>
                      <span className="font-mono text-accent-text">{progress.percent}%</span>
                    </div>
                    <div className="theme-scrubber-track h-2 w-full overflow-hidden rounded-full">
                      <div
                        style={{ width: `${progress.percent}%` }}
                        className={`h-full rounded-full transition-all duration-150 ${
                          progress.phase === 'caching'
                            ? 'bg-gradient-to-r from-sky-500 to-cyan-400'
                            : 'bg-gradient-to-r from-accent to-accent-end'
                        }`}
                      />
                    </div>
                    <div className="flex justify-between font-mono text-[11px] text-ink-faint">
                      <span>Elapsed: {formatDurationSec(progress.elapsedMs)}</span>
                      <span>
                        {progress.tilesCached !== undefined
                          ? `${progress.tilesCached} tiles cached`
                          : ''}
                        {progress.etaMs !== null
                          ? ` · ETA ~${formatDurationSec(progress.etaMs)}`
                          : ''}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl border border-danger-border bg-danger-soft p-3 text-xs text-danger-text">
                  {errorMsg}
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2 pt-1">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="rounded-xl border border-border-strong bg-surface-subtle px-4 py-2 text-xs font-medium text-ink-secondary hover:bg-surface-hover"
                  >
                    Cancel Render
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleClose}
                      className="rounded-xl border border-border-subtle px-4 py-2 text-xs font-medium text-ink-muted hover:text-ink"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      disabled={capability !== null && !capability.supported}
                      onClick={handleStartExport}
                      className="theme-cta-shadow inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-accent to-accent-end px-5 py-2 font-display text-xs font-semibold text-accent-fg transition hover:brightness-110 disabled:opacity-40"
                    >
                      <Film className="h-4 w-4" />
                      Render {quality} · {fps}fps MP4
                    </button>
                  </>
                )}
              </div>
            </>
          ) : (
            /* Completed Video Review & Verification Summary */
            <div className="space-y-4">
              <div className="space-y-1.5 rounded-xl border border-success-border bg-success-soft px-3.5 py-2.5 text-xs text-success-text">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 font-medium">
                    <CheckCircle2 className="h-4 w-4 text-success-text" />
                    MP4 ready ({mp4SizeMb} MB · {spec.width}×{spec.height} · {fps}fps)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(mp4Url);
                      setMp4Url(null);
                      setDiagnostics(null);
                      setProgress(null);
                    }}
                    className="text-success-text underline hover:opacity-80"
                  >
                    Render again
                  </button>
                </div>

                {diagnostics && (
                  <div className="space-y-1 font-mono text-[10px] text-success-text opacity-90">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="inline-flex items-center gap-1">
                        <ShieldCheck className="h-3 w-3" />
                        {diagnostics.verifiedFrames}/{diagnostics.totalFrames} frames map-verified
                      </span>
                      <span>· {diagnostics.tilesCached} tiles cached</span>
                      <span>· {diagnostics.unverifiedFrames} blank frames</span>
                      <span>· {formatDurationSec(diagnostics.elapsedMs)} total</span>
                    </div>
                    <div
                      data-testid="export-benchmark-stats"
                      className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-success-text opacity-80"
                    >
                      <span>{diagnostics.pipelineMode}</span>
                      <span>· Render+Encode: {(diagnostics.renderEncodeMs / 1000).toFixed(2)}s</span>
                      <span>· {diagnostics.renderFps} fps</span>
                      <span>· {diagnostics.avgFrameMs} ms/frame</span>
                      <span>
                        · map {(diagnostics.stageTimingMs.mapPaintMs / 1000).toFixed(1)}s / probe{' '}
                        {(diagnostics.stageTimingMs.blankProbeMs / 1000).toFixed(1)}s / overlay{' '}
                        {(diagnostics.stageTimingMs.compositeMs / 1000).toFixed(1)}s / encode{' '}
                        {(diagnostics.stageTimingMs.encodeMuxMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-center overflow-hidden rounded-xl border border-border-subtle bg-black">
                <video src={mp4Url} controls playsInline loop className="max-h-80 w-auto" />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleClose}
                  className="rounded-xl border border-border-subtle px-4 py-2 text-xs font-medium text-ink-muted hover:text-ink"
                >
                  Back to Studio
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-2 rounded-xl bg-success px-5 py-2 font-display text-xs font-semibold text-success-fg shadow-lg transition hover:brightness-110"
                >
                  <Download className="h-4 w-4" />
                  Download .mp4
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
