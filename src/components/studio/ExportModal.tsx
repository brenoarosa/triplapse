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
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-500/20 text-rose-400">
              <Film className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-display text-sm font-bold text-white">Export Silent MP4 Video</h3>
              <p className="text-[11px] text-slate-400">
                Two-phase local tile cache + strict frame-verified WebCodecs H.264
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-900 hover:text-white"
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
                          ? 'border-rose-500 bg-rose-500/15 text-white'
                          : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                      } disabled:opacity-50`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display text-sm font-bold">{q}</span>
                        {q === '1080p' && (
                          <span className="rounded bg-rose-500/25 px-1.5 py-0.5 font-mono text-[10px] text-rose-200">
                            Recommended
                          </span>
                        )}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-400">{s.label}</div>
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
                          ? 'border-sky-400/80 bg-sky-500/15 text-white'
                          : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                      } disabled:opacity-50`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-bold">{opt.label}</span>
                        {opt.val === 60 && (
                          <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] text-sky-200">
                            Smooth
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400">{opt.sub}</div>
                    </button>
                  );
                })}
              </div>

              {/* Specs Strip */}
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5 font-mono text-xs text-slate-300">
                <span>Duration: {formatDurationSec(schedule.totalDurationMs)}</span>
                <span>{fps} fps H.264</span>
                <span>Est. ~{estMb} MB</span>
              </div>

              {capability && !capability.supported && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <span>{capability.reason}</span>
                </div>
              )}

              {/* In-Viewport Live Render Monitor + Progress Bar */}
              {progress && isRunning && (
                <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
                  <div className="flex items-center justify-center">
                    <div
                      style={{ width: monitorDims.w, height: monitorDims.h }}
                      className="relative overflow-hidden rounded-xl border border-slate-700/90 bg-slate-950 shadow-inner"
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
                      <span className="absolute left-2 top-2 rounded-full bg-slate-950/80 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-rose-300 backdrop-blur">
                        {progress.phase === 'caching' ? 'Phase 1 · Caching Tiles' : 'Phase 2 · Encoding'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 font-medium text-white">
                        {progress.phase === 'caching' ? (
                          <Database className="h-3.5 w-3.5 animate-pulse text-sky-400" />
                        ) : (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-rose-400" />
                        )}
                        {progress.message}
                      </span>
                      <span className="font-mono text-rose-300">{progress.percent}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        style={{ width: `${progress.percent}%` }}
                        className={`h-full rounded-full transition-all duration-150 ${
                          progress.phase === 'caching'
                            ? 'bg-gradient-to-r from-sky-500 to-cyan-400'
                            : 'bg-gradient-to-r from-rose-500 to-orange-400'
                        }`}
                      />
                    </div>
                    <div className="flex justify-between font-mono text-[11px] text-slate-500">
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
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2 pt-1">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    Cancel Render
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleClose}
                      className="rounded-xl border border-slate-800 px-4 py-2 text-xs font-medium text-slate-400 hover:text-white"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      disabled={capability !== null && !capability.supported}
                      onClick={handleStartExport}
                      className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-rose-500 to-orange-500 px-5 py-2 font-display text-xs font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110 disabled:opacity-40"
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
              <div className="space-y-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 font-medium">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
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
                    className="text-emerald-300 underline hover:text-white"
                  >
                    Render again
                  </button>
                </div>

                {diagnostics && (
                  <div className="space-y-1 font-mono text-[10px] text-emerald-300/90">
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
                      className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-emerald-200/80"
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

              <div className="flex justify-center overflow-hidden rounded-xl border border-slate-800 bg-black">
                <video src={mp4Url} controls playsInline loop className="max-h-80 w-auto" />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleClose}
                  className="rounded-xl border border-slate-800 px-4 py-2 text-xs font-medium text-slate-400 hover:text-white"
                >
                  Back to Studio
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2 font-display text-xs font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400"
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
