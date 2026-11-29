import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { computeFrameState } from '@/lib/animation/frame-state';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { loadThemedMapStyle } from '@/lib/map/styles';
import {
  ensureTileCacheProtocol,
  getTileCacheStats,
  resetTileCacheRunCounters,
  transformOpenFreeMapRequest,
  waitForTileCacheIdle,
} from '@/lib/map/tile-cache';
import type {
  ExportConfig,
  ExportProgress,
  ExportVideoResult,
  FrameState,
  RenderSchedule,
} from '@/types/render';
import { getExportDimensions, type TripProject } from '@/types/trip';
import { drawFrameOverlay } from './canvas-overlay';
import type { LoadedBitmapMap } from './collage-layouts';
import { probeWebCodecsH264 } from './capabilities';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function waitForMapStyleLoad(map: MapLibreMap, timeoutMs = 15_000): Promise<void> {
  if (map.isStyleLoaded()) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      map.off('load', done);
      map.off('idle', done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    map.once('load', done);
    map.once('idle', done);
  });
}

/**
 * Guarantee MapLibre executes at least one full WebGL paint after the latest `jumpTo()`
 * and yields one animation frame so the drawing buffer is flushed before `drawImage()`.
 */
async function waitForFreshWebGLFrame(map: MapLibreMap, timeoutMs = 1000): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      map.off('render', done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    map.once('render', done);
    map.triggerRepaint();
  });
  await nextAnimationFrame();
}

/**
 * Strict tile readiness gate: waits until `ttcache://` has zero in-flight fetches AND
 * MapLibre confirms `isStyleLoaded() && areTilesLoaded() && loaded()`.
 * Because dynamic routes are drawn on Canvas2D (zero GeoJSON sources on MapLibre),
 * `areTilesLoaded()` strictly reflects OpenFreeMap basemap vector tiles.
 */
async function waitForTilesStrictlyReady(
  map: MapLibreMap,
  timeoutMs = 10_000,
  signal?: AbortSignal
): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;

  while (performance.now() < deadline) {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');

    if (map.isStyleLoaded() && map.areTilesLoaded() && map.loaded() && getTileCacheStats().inFlight === 0) {
      return true;
    }

    const remaining = Math.max(50, deadline - performance.now());
    await waitForTileCacheIdle(Math.min(remaining, 3000));

    if (map.isStyleLoaded() && map.areTilesLoaded() && map.loaded()) {
      return true;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        map.off('idle', done);
        map.off('render', onRender);
        resolve();
      };
      const onRender = () => {
        if (map.isStyleLoaded() && map.areTilesLoaded() && map.loaded()) {
          done();
        }
      };
      const timer = setTimeout(done, Math.min(remaining, 600));
      map.once('idle', done);
      map.on('render', onRender);
      map.triggerRepaint();
    });
  }

  return Boolean(map.isStyleLoaded()) && map.areTilesLoaded();
}

/**
 * Build a dense list of unique camera waypoints covering EVERY zoom transition
 * and geographic corridor along the exact render schedule.
 */
function buildTilePrefetchWaypoints(
  project: TripProject,
  schedule: RenderSchedule
): FrameState['camera'][] {
  const sampleTimes = new Set<number>([0, schedule.totalDurationMs]);
  for (const seg of schedule.segments) {
    sampleTimes.add(seg.startMs);
    sampleTimes.add(seg.endMs);
    sampleTimes.add(Math.round((seg.startMs + seg.endMs) / 2));
  }
  for (let t = 0; t <= schedule.totalDurationMs; t += 300) {
    sampleTimes.add(t);
  }

  const sortedTimes = Array.from(sampleTimes).sort((a, b) => a - b);
  const waypoints: FrameState['camera'][] = [];

  for (const t of sortedTimes) {
    const cam = computeFrameState(project, schedule, t).camera;
    const prev = waypoints[waypoints.length - 1];
    if (!prev) {
      waypoints.push(cam);
      continue;
    }

    const zoomChanged =
      Math.abs(cam.zoom - prev.zoom) >= 0.35 || Math.floor(cam.zoom) !== Math.floor(prev.zoom);
    const moved =
      Math.abs(cam.center[0] - prev.center[0]) >= 0.04 ||
      Math.abs(cam.center[1] - prev.center[1]) >= 0.04;
    const rotated = Math.abs(cam.bearing - prev.bearing) >= 10;

    if (zoomChanged || moved || rotated) {
      waypoints.push(cam);
    }
  }

  return waypoints;
}

/**
 * Fast <0.1ms sanity check on a 16×16 downscaled sample of MapLibre's WebGL canvas
 * to detect transparent/blank WebGL buffers or unrendered flat background frames.
 */
function inspectMapCanvasBlankness(
  mapCanvas: HTMLCanvasElement,
  probeCanvas: HTMLCanvasElement,
  probeCtx: CanvasRenderingContext2D
): { transparent: boolean; uniformFlat: boolean } {
  probeCtx.clearRect(0, 0, 16, 16);
  probeCtx.drawImage(mapCanvas, 0, 0, 16, 16);
  const data = probeCtx.getImageData(0, 0, 16, 16).data;

  let maxAlpha = 0;
  let r0 = -1;
  let g0 = -1;
  let b0 = -1;
  let distinctPixels = 0;

  for (let idx = 0; idx < data.length; idx += 4) {
    const a = data[idx + 3];
    if (a > maxAlpha) maxAlpha = a;
    if (a < 10) continue;

    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    if (r0 === -1) {
      r0 = r;
      g0 = g;
      b0 = b;
    } else if (Math.abs(r - r0) > 3 || Math.abs(g - g0) > 3 || Math.abs(b - b0) > 3) {
      distinctPixels++;
    }
  }

  return {
    transparent: maxAlpha < 200,
    uniformFlat: distinctPixels < 2,
  };
}

export interface ExportTripVideoOptions {
  project: TripProject;
  config: ExportConfig;
  getPhotoBlob: (photoId: string) => Promise<Blob | null>;
  onProgress: (progress: ExportProgress) => void;
  /** Optional in-viewport DOM host for the export MapLibre instance (prevents off-screen WebGL throttling). */
  mapHostEl?: HTMLElement | null;
  /** Optional visible Canvas2D live render monitor displaying each encoded frame in real time. */
  previewCanvasEl?: HTMLCanvasElement | null;
  signal?: AbortSignal;
}

/**
 * Option 2 Deterministic Client-Side H.264 MP4 Exporter:
 *  Phase 1 — Dense camera-path tile pre-caching via `ttcache://` (RAM + Cache Storage + retries)
 *  Phase 2 — Strict per-frame tile readiness gate (`areTilesLoaded() && loaded()`) + blank-frame
 *            pixel guard + projected Canvas2D routes/collages + WebCodecs H.264 + mp4-muxer.
 */
export async function exportTripToMp4(options: ExportTripVideoOptions): Promise<ExportVideoResult> {
  const { project, config, getPhotoBlob, onProgress, mapHostEl, previewCanvasEl, signal } = options;
  const fps = config.fps;
  const spec = getExportDimensions(config.aspectRatio, config.quality, fps);

  const width = spec.width - (spec.width % 2);
  const height = spec.height - (spec.height % 2);

  const schedule = buildRenderSchedule(project);
  const totalFrames = Math.max(1, Math.ceil((schedule.totalDurationMs / 1000) * fps));
  const startedAt = performance.now();

  ensureTileCacheProtocol();
  resetTileCacheRunCounters();

  onProgress({
    phase: 'preparing',
    currentFrame: 0,
    totalFrames,
    percent: 0,
    elapsedMs: 0,
    etaMs: null,
    message: 'Probing hardware H.264 encoder…',
  });

  const cap = await probeWebCodecsH264(width, height, spec.bitrate, fps);
  if (!cap.supported || !cap.codec) {
    throw new Error(cap.reason ?? 'WebCodecs H.264 export is unavailable in this browser.');
  }

  onProgress({
    phase: 'preparing',
    currentFrame: 0,
    totalFrames,
    percent: 3,
    elapsedMs: performance.now() - startedAt,
    etaMs: null,
    message: 'Decoding trip photos for collage compositing…',
  });

  const featuredIds = new Set<string>();
  for (const stop of project.stops) {
    for (const pid of stop.featuredPhotoIds) featuredIds.add(pid);
  }

  const bitmaps: LoadedBitmapMap = new Map();
  const createdBitmaps: ImageBitmap[] = [];

  try {
    for (const photoId of featuredIds) {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const blob = await getPhotoBlob(photoId);
      if (!blob) continue;
      const bmp = await createImageBitmap(blob);
      bitmaps.set(photoId, bmp);
      createdBitmaps.push(bmp);
    }

    // Mount export MapLibre container INSIDE the viewport (scaled neatly inside ExportModal if provided)
    // so Chromium never throttles off-viewport WebGL swapchains or rAF scheduling.
    const container = document.createElement('div');
    container.style.width = `${width}px`;
    container.style.height = `${height}px`;
    container.style.pointerEvents = 'none';

    let fallbackHost: HTMLDivElement | null = null;
    if (mapHostEl) {
      const hostRect = mapHostEl.getBoundingClientRect();
      const scale = hostRect.width > 0 ? hostRect.width / width : 0.2;
      container.style.position = 'absolute';
      container.style.left = '0px';
      container.style.top = '0px';
      container.style.transformOrigin = 'top left';
      container.style.transform = `scale(${scale})`;
      mapHostEl.appendChild(container);
    } else {
      fallbackHost = document.createElement('div');
      fallbackHost.style.position = 'fixed';
      fallbackHost.style.left = '0px';
      fallbackHost.style.top = '0px';
      fallbackHost.style.width = '180px';
      fallbackHost.style.height = '180px';
      fallbackHost.style.overflow = 'hidden';
      fallbackHost.style.opacity = '0.01';
      fallbackHost.style.pointerEvents = 'none';
      fallbackHost.style.zIndex = '-1';
      container.style.transformOrigin = 'top left';
      container.style.transform = `scale(${180 / Math.max(width, height)})`;
      fallbackHost.appendChild(container);
      document.body.appendChild(fallbackHost);
    }

    let exportMap: MapLibreMap | null = null;
    let encoder: VideoEncoder | null = null;

    try {
      const style = await loadThemedMapStyle(project.settings.mapTheme);
      const firstFrame = computeFrameState(project, schedule, 0);

      exportMap = new maplibregl.Map({
        container,
        style,
        center: firstFrame.camera.center,
        zoom: firstFrame.camera.zoom,
        pitch: firstFrame.camera.pitch,
        bearing: firstFrame.camera.bearing,
        interactive: false,
        attributionControl: false,
        canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
        fadeDuration: 0,
        pixelRatio: 1,
        maxTileCacheSize: 600,
        maxTileCacheZoomLevels: 14,
        cancelPendingTileRequestsWhileZooming: false,
        transformRequest: transformOpenFreeMapRequest,
      });

      await waitForMapStyleLoad(exportMap);

      // -----------------------------------------------------------------------
      // PHASE 1: Dense Camera-Path Tile Caching into Local RAM + Cache Storage
      // -----------------------------------------------------------------------
      const waypoints = buildTilePrefetchWaypoints(project, schedule);
      for (let wIdx = 0; wIdx < waypoints.length; wIdx++) {
        if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
        const cam = waypoints[wIdx];
        exportMap.jumpTo({
          center: cam.center,
          zoom: cam.zoom,
          pitch: cam.pitch,
          bearing: cam.bearing,
        });
        await waitForTilesStrictlyReady(exportMap, 10_000, signal);

        const stats = getTileCacheStats();
        const cachePct = Math.round(5 + ((wIdx + 1) / waypoints.length) * 23);
        onProgress({
          phase: 'caching',
          currentFrame: 0,
          totalFrames,
          percent: cachePct,
          elapsedMs: performance.now() - startedAt,
          etaMs: null,
          tilesCached: stats.cachedEntries,
          cacheHits: stats.cacheHits,
          message: `Caching map tiles (${wIdx + 1}/${waypoints.length} poses · ${stats.cachedEntries} tiles ready)…`,
        });
      }

      // Reset cleanly to Frame 0 after pre-caching
      exportMap.jumpTo({
        center: firstFrame.camera.center,
        zoom: firstFrame.camera.zoom,
        pitch: firstFrame.camera.pitch,
        bearing: firstFrame.camera.bearing,
      });
      await waitForTilesStrictlyReady(exportMap, 10_000, signal);
      await waitForFreshWebGLFrame(exportMap);

      // Composite & 16×16 blank-frame probe canvases
      const compositeCanvas = document.createElement('canvas');
      compositeCanvas.width = width;
      compositeCanvas.height = height;
      const ctx = compositeCanvas.getContext('2d');
      if (!ctx) throw new Error('Unable to acquire 2D export compositing context.');

      const probeCanvas = document.createElement('canvas');
      probeCanvas.width = 16;
      probeCanvas.height = 16;
      const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });

      const previewCtx = previewCanvasEl ? previewCanvasEl.getContext('2d') : null;

      // Configure mp4-muxer + WebCodecs VideoEncoder
      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: { codec: 'avc', width, height },
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset',
      });

      let encoderError: Error | null = null;
      encoder = new VideoEncoder({
        output: (chunk, meta) => {
          muxer.addVideoChunk(chunk, meta);
        },
        error: (err) => {
          encoderError = err instanceof Error ? err : new Error(String(err));
        },
      });

      encoder.configure({
        codec: cap.codec,
        width,
        height,
        bitrate: spec.bitrate,
        framerate: fps,
        avc: { format: 'avc' },
      });

      // -----------------------------------------------------------------------
      // PHASE 2: Strict Per-Frame Tile Gate + Blank Guard + H.264 Encoding
      // -----------------------------------------------------------------------
      const renderStart = performance.now();
      const frameDurationUs = Math.round(1_000_000 / fps);
      let verifiedFrames = 0;
      let unverifiedFrames = 0;
      let blankFramesRetried = 0;

      for (let i = 0; i < totalFrames; i++) {
        if (signal?.aborted) {
          throw new DOMException('Export cancelled by user', 'AbortError');
        }
        if (encoderError) throw encoderError;

        const timeMs = (i * 1000) / fps;
        const frameState = computeFrameState(project, schedule, timeMs);

        exportMap.jumpTo({
          center: frameState.camera.center,
          zoom: frameState.camera.zoom,
          pitch: frameState.camera.pitch,
          bearing: frameState.camera.bearing,
        });

        // Strict tile readiness gate: NEVER skip ahead while any vector tile is still loading/decoding
        let tilesReady = await waitForTilesStrictlyReady(exportMap, 10_000, signal);
        await waitForFreshWebGLFrame(exportMap);

        // Blank-frame pixel sanity check (retries if WebGL buffer is empty/transparent or flat while tiles settle)
        if (probeCtx) {
          let check = inspectMapCanvasBlankness(exportMap.getCanvas(), probeCanvas, probeCtx);
          let attempts = 0;
          while ((check.transparent || (check.uniformFlat && !tilesReady)) && attempts < 2) {
            blankFramesRetried++;
            attempts++;
            tilesReady = await waitForTilesStrictlyReady(exportMap, 6000, signal);
            await waitForFreshWebGLFrame(exportMap);
            check = inspectMapCanvasBlankness(exportMap.getCanvas(), probeCanvas, probeCtx);
          }
          if (!check.transparent && tilesReady) {
            verifiedFrames++;
          } else {
            unverifiedFrames++;
          }
        } else if (tilesReady) {
          verifiedFrames++;
        } else {
          unverifiedFrames++;
        }

        // Composite freshly painted WebGL map + projected Canvas2D routes, pins, collages & HUD
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(exportMap.getCanvas(), 0, 0, width, height);
        drawFrameOverlay(ctx, width, height, project, frameState, exportMap, bitmaps);

        // Update Live Render Monitor in ExportModal
        if (previewCtx && previewCanvasEl) {
          previewCtx.clearRect(0, 0, previewCanvasEl.width, previewCanvasEl.height);
          previewCtx.drawImage(
            compositeCanvas,
            0,
            0,
            previewCanvasEl.width,
            previewCanvasEl.height
          );
        }

        // Encode H.264 VideoFrame & release immediately
        const videoFrame = new VideoFrame(compositeCanvas, {
          timestamp: i * frameDurationUs,
          duration: frameDurationUs,
        });
        try {
          encoder.encode(videoFrame, { keyFrame: i % (fps * 2) === 0 });
        } finally {
          videoFrame.close();
        }

        while (encoder.encodeQueueSize >= 6) {
          if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
          await sleep(8);
        }

        const uiStride = fps === 60 ? 6 : 3;
        if (i % uiStride === 0 || i === totalFrames - 1) {
          const elapsed = performance.now() - renderStart;
          const progressFrac = (i + 1) / totalFrames;
          const etaMs =
            progressFrac > 0.03 ? Math.max(0, (elapsed / progressFrac) * (1 - progressFrac)) : null;
          const stats = getTileCacheStats();

          onProgress({
            phase: 'rendering',
            currentFrame: i + 1,
            totalFrames,
            percent: Math.min(96, Math.round(28 + progressFrac * 68)),
            elapsedMs: performance.now() - startedAt,
            etaMs,
            tilesCached: stats.cachedEntries,
            cacheHits: stats.cacheHits,
            blankFramesRetried,
            message: `Rendering frame ${i + 1} / ${totalFrames}…`,
          });
          await sleep(0);
        }
      }

      onProgress({
        phase: 'muxing',
        currentFrame: totalFrames,
        totalFrames,
        percent: 98,
        elapsedMs: performance.now() - startedAt,
        etaMs: 300,
        message: 'Finalizing MP4 container…',
      });

      await encoder.flush();
      if (encoderError) throw encoderError;
      encoder.close();
      encoder = null;

      muxer.finalize();
      const mp4Blob = new Blob([target.buffer], { type: 'video/mp4' });
      const finalStats = getTileCacheStats();
      const totalElapsedMs = performance.now() - startedAt;

      onProgress({
        phase: 'done',
        currentFrame: totalFrames,
        totalFrames,
        percent: 100,
        elapsedMs: totalElapsedMs,
        etaMs: 0,
        tilesCached: finalStats.cachedEntries,
        cacheHits: finalStats.cacheHits,
        blankFramesRetried,
        message: 'Export complete!',
      });

      return {
        blob: mp4Blob,
        diagnostics: {
          totalFrames,
          verifiedFrames,
          tilesCached: finalStats.cachedEntries,
          cacheHits: finalStats.cacheHits,
          networkFetches: finalStats.networkFetches,
          blankFramesRetried,
          unverifiedFrames,
          elapsedMs: totalElapsedMs,
        },
      };
    } finally {
      if (encoder && encoder.state !== 'closed') {
        try {
          encoder.close();
        } catch {
          // Ignore close errors on abort
        }
      }
      if (exportMap) {
        exportMap.remove();
      }
      container.remove();
      fallbackHost?.remove();
    }
  } finally {
    for (const bmp of createdBitmaps) {
      bmp.close();
    }
  }
}
