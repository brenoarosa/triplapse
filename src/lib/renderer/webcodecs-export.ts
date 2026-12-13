import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { computeFrameState } from '@/lib/animation/frame-state';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { DEFAULT_LOCALE, getMessages, type Locale } from '@/lib/i18n';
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
  ExportDiagnostics,
  ExportProgress,
  ExportVideoResult,
  FrameState,
  RenderSchedule,
} from '@/types/render';
import { getExportDimensions, type TripProject } from '@/types/trip';
import type {
  FrameEncoderInMessage,
  FrameEncoderOutMessage,
  WorkerFontDescriptor,
} from '@/workers/frame-encoder.worker';
import {
  drawFrameOverlay,
  precomputeDenseVisualLegs,
  projectFrameGeometry,
  type ProjectedFrameGeometry,
} from './canvas-overlay';
import type { LoadedBitmapMap } from './collage-layouts';
import { probeWebCodecsH264 } from './capabilities';

const MAX_WORKER_IN_FLIGHT = 4;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
 * Strict tile readiness gate used during Phase 1 pre-caching.
 */
async function waitForTilesStrictlyReady(
  map: MapLibreMap,
  timeoutMs = 10_000,
  signal?: AbortSignal
): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;

  while (performance.now() < deadline) {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');

    if (
      map.isStyleLoaded() &&
      map.areTilesLoaded() &&
      map.loaded() &&
      getTileCacheStats().inFlight === 0
    ) {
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
 * Single-paint frame capture: updates camera via `jumpTo()` and awaits the EXACT `render`
 * event where MapLibre's `painter.render()` has just drawn the new pose AND all visible
 * basemap vector tiles are verified loaded (`areTilesLoaded() && loaded() && inFlight === 0`).
 *
 * Eliminates the duplicate repaint + redundant 2nd `requestAnimationFrame` wait that
 * previously halved throughput on every frame, while preserving 100% tile verification.
 */
function renderSingleVerifiedMapFrame(
  map: MapLibreMap,
  cam: FrameState['camera'],
  timeoutMs = 10_000,
  signal?: AbortSignal,
  forceRepaint = false
): Promise<{ tilesReady: boolean; waitedForTiles: boolean }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Export cancelled by user', 'AbortError'));
      return;
    }

    let settled = false;
    let sawTileWait = false;

    const cleanup = () => {
      clearTimeout(timeoutTimer);
      clearInterval(nudgeTimer);
      map.off('render', onRender);
      map.off('idle', onIdle);
      signal?.removeEventListener('abort', onAbort);
    };

    const finish = (tilesReady: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ tilesReady, waitedForTiles: sawTileWait });
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Export cancelled by user', 'AbortError'));
    };

    const isStrictlyReady = () =>
      Boolean(map.isStyleLoaded()) &&
      map.areTilesLoaded() &&
      map.loaded() &&
      getTileCacheStats().inFlight === 0;

    const onRender = () => {
      if (isStrictlyReady()) {
        finish(true);
      } else {
        sawTileWait = true;
      }
    };

    const onIdle = () => {
      if (Boolean(map.isStyleLoaded()) && map.areTilesLoaded() && getTileCacheStats().inFlight === 0) {
        finish(true);
      }
    };

    const timeoutTimer = setTimeout(() => {
      finish(Boolean(map.isStyleLoaded()) && map.areTilesLoaded());
    }, timeoutMs);

    // Safety nudge if a tile finishes decoding from cache without re-triggering a paint
    const nudgeTimer = setInterval(() => {
      if (settled) return;
      if (isStrictlyReady()) {
        finish(true);
      } else if (getTileCacheStats().inFlight === 0) {
        map.triggerRepaint();
      }
    }, 180);

    signal?.addEventListener('abort', onAbort, { once: true });
    map.on('render', onRender);
    map.on('idle', onIdle);

    map.jumpTo({
      center: cam.center,
      zoom: cam.zoom,
      pitch: cam.pitch,
      bearing: cam.bearing,
    });

    // If `jumpTo` did not dirty the map (identical pose) or caller requested an explicit retry repaint
    if (forceRepaint || map.loaded()) {
      map.triggerRepaint();
    }
  });
}

function camerasEqual(a: FrameState['camera'] | null, b: FrameState['camera']): boolean {
  if (!a) return false;
  return (
    a.center[0] === b.center[0] &&
    a.center[1] === b.center[1] &&
    a.zoom === b.zoom &&
    a.pitch === b.pitch &&
    a.bearing === b.bearing
  );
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
 * Fast 16×16 downscaled sanity probe on MapLibre's WebGL canvas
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

/**
 * Collect same-origin @font-face rules loaded by Next.js (`Space Grotesk`, `Plus Jakarta Sans`,
 * `JetBrains Mono`) so Canvas2D text inside the OffscreenCanvas export worker matches Studio identically.
 */
function collectDocumentFontsForWorker(): WorkerFontDescriptor[] {
  if (typeof document === 'undefined' || typeof window === 'undefined') return [];
  const results: WorkerFontDescriptor[] = [];
  const seen = new Set<string>();

  const mapAlias = (rawFamily: string): string | null => {
    const clean = rawFamily.replace(/^['"]|['"]$/g, '');
    const lower = clean.toLowerCase();
    if (lower.includes('space_grotesk') || lower.includes('space grotesk')) return 'Space Grotesk';
    if (lower.includes('plus_jakarta') || lower.includes('plus jakarta')) return 'Plus Jakarta Sans';
    if (lower.includes('jetbrains_mono') || lower.includes('jetbrains mono')) return 'JetBrains Mono';
    return null;
  };

  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
      const style = (rule as CSSFontFaceRule).style;
      const rawFamily = style.getPropertyValue('font-family');
      const rawSrc = style.getPropertyValue('src');
      const alias = mapAlias(rawFamily);
      if (!alias || !rawSrc) continue;

      // Resolve relative Next.js static font URLs cleanly (works both at `/` and under `basePath`)
      const baseUrl = sheet.href || window.location.href;
      const absSrc = rawSrc.replace(/url\((['"]?)([^)'"]+)\1\)/g, (_m, _q, relUrl: string) => {
        try {
          return `url("${new URL(relUrl, baseUrl).href}")`;
        } catch {
          return `url("${relUrl}")`;
        }
      });

      const weight = style.getPropertyValue('font-weight') || '400';
      const fontStyle = style.getPropertyValue('font-style') || 'normal';
      const key = `${alias}|${weight}|${fontStyle}|${absSrc}`;
      if (seen.has(key)) continue;
      seen.add(key);

      results.push({ family: alias, src: absSrc, weight, style: fontStyle });
    }
  }

  return results;
}

function collectProjectedTransferables(projected: ProjectedFrameGeometry): Transferable[] {
  const list: Transferable[] = [];
  for (const buf of projected.upcomingLegs) {
    if (buf.byteLength > 0) list.push(buf.buffer);
  }
  for (const buf of projected.revealedLegs) {
    if (buf.byteLength > 0) list.push(buf.buffer);
  }
  return list;
}

interface WorkerPipelineHandle {
  sendFrame: (
    msg: Omit<Extract<FrameEncoderInMessage, { type: 'frame' }>, 'type'>,
    transfer: Transferable[]
  ) => Promise<void>;
  finalize: () => Promise<{ buffer: ArrayBuffer; compositeMs: number; encodeMuxMs: number }>;
  abort: () => void;
  terminate: () => void;
}

async function createWorkerEncoderPipeline(params: {
  width: number;
  height: number;
  fps: 30 | 60;
  codec: string;
  bitrate: number;
  project: TripProject;
  photos: Array<{ id: string; bitmap: ImageBitmap }>;
  previewWidth: number;
  previewHeight: number;
  locale: Locale;
  onAck: (frameIndex: number, previewBitmap?: ImageBitmap) => void;
  signal?: AbortSignal;
}): Promise<WorkerPipelineHandle> {
  const worker = new Worker(new URL('../../workers/frame-encoder.worker.ts', import.meta.url), {
    type: 'module',
  });

  let inFlight = 0;
  let fatalError: Error | null = null;
  let creditResolver: (() => void) | null = null;
  let readyResolver: (() => void) | null = null;
  let readyRejecter: ((err: Error) => void) | null = null;
  let doneResolver:
    | ((res: { buffer: ArrayBuffer; compositeMs: number; encodeMuxMs: number }) => void)
    | null = null;
  let doneRejecter: ((err: Error) => void) | null = null;

  const failAll = (err: Error) => {
    fatalError = err;
    readyRejecter?.(err);
    readyRejecter = null;
    doneRejecter?.(err);
    doneRejecter = null;
    creditResolver?.();
    creditResolver = null;
  };

  worker.onmessage = (event: MessageEvent<FrameEncoderOutMessage>) => {
    const msg = event.data;
    if (msg.type === 'ready') {
      readyResolver?.();
      readyResolver = null;
    } else if (msg.type === 'ack') {
      inFlight = Math.max(0, inFlight - 1);
      if (creditResolver && inFlight < MAX_WORKER_IN_FLIGHT) {
        const wake = creditResolver;
        creditResolver = null;
        wake();
      }
      params.onAck(msg.frameIndex, msg.previewBitmap);
    } else if (msg.type === 'done') {
      doneResolver?.({
        buffer: msg.buffer,
        compositeMs: msg.compositeMs,
        encodeMuxMs: msg.encodeMuxMs,
      });
      doneResolver = null;
    } else if (msg.type === 'error') {
      failAll(new Error(msg.message));
    }
  };

  worker.onerror = (ev) => {
    failAll(new Error(ev.message || 'Export worker crashed unexpectedly.'));
  };

  const readyPromise = new Promise<void>((resolve, reject) => {
    readyResolver = resolve;
    readyRejecter = reject;
  });

  const fonts = collectDocumentFontsForWorker();
  const initTransfer: Transferable[] = params.photos.map((p) => p.bitmap);
  worker.postMessage(
    {
      type: 'init',
      width: params.width,
      height: params.height,
      fps: params.fps,
      codec: params.codec,
      bitrate: params.bitrate,
      project: params.project,
      photos: params.photos,
      fonts,
      previewWidth: params.previewWidth,
      previewHeight: params.previewHeight,
      locale: params.locale,
    } satisfies FrameEncoderInMessage,
    initTransfer
  );

  await readyPromise;

  return {
    sendFrame: async (framePayload, transfer) => {
      while (inFlight >= MAX_WORKER_IN_FLIGHT) {
        if (params.signal?.aborted) {
          throw new DOMException('Export cancelled by user', 'AbortError');
        }
        if (fatalError) throw fatalError;
        await new Promise<void>((resolve) => {
          creditResolver = resolve;
        });
      }
      if (fatalError) throw fatalError;
      inFlight++;
      worker.postMessage(
        {
          type: 'frame',
          ...framePayload,
        } satisfies FrameEncoderInMessage,
        transfer
      );
    },
    finalize: () => {
      if (fatalError) return Promise.reject(fatalError);
      return new Promise((resolve, reject) => {
        doneResolver = resolve;
        doneRejecter = reject;
        worker.postMessage({ type: 'finalize' } satisfies FrameEncoderInMessage);
      });
    },
    abort: () => {
      try {
        worker.postMessage({ type: 'abort' } satisfies FrameEncoderInMessage);
      } catch {
        // Ignore postMessage on terminated worker
      }
    },
    terminate: () => {
      worker.terminate();
    },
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
  locale?: Locale;
  signal?: AbortSignal;
}

/**
 * Tier 1 Multithreaded Deterministic Client-Side H.264 MP4 Exporter:
 *  Phase 1 — Dense camera-path tile pre-caching via `ttcache://` (RAM + Cache Storage + retries)
 *            with multi-worker MapLibre vector tile decoding (`workerCount = 2..4`).
 *  Phase 2 — Asynchronous 2-stage Producer/Consumer pipeline:
 *            • Main Thread (Producer): single-paint tile-verified MapLibre WebGL capture +
 *              gated 16×16 blank-frame guard + lightweight `projectFrameGeometry()`.
 *            • Dedicated Worker (Consumer): OffscreenCanvas 2D overlay compositing + WebCodecs
 *              H.264 `VideoEncoder` + `mp4-muxer` overlapped via zero-copy `ImageBitmap` transfers.
 */
export async function exportTripToMp4(options: ExportTripVideoOptions): Promise<ExportVideoResult> {
  const {
    project,
    config,
    getPhotoBlob,
    onProgress,
    mapHostEl,
    previewCanvasEl,
    locale = DEFAULT_LOCALE,
    signal,
  } = options;
  const { exportModal: tExport } = getMessages(locale);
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
    message: tExport.statusProbingEncoder,
  });

  const cap = await probeWebCodecsH264(width, height, spec.bitrate, fps, locale);
  if (!cap.supported || !cap.codec) {
    throw new Error(cap.reason ?? tExport.capabilityUnavailableFallback);
  }

  onProgress({
    phase: 'preparing',
    currentFrame: 0,
    totalFrames,
    percent: 3,
    elapsedMs: performance.now() - startedAt,
    etaMs: null,
    message: tExport.statusDecodingPhotos,
  });

  const featuredIds = Array.from(
    new Set(project.stops.flatMap((stop) => stop.featuredPhotoIds))
  );

  // Decode featured photo blobs in parallel
  const photoBlobs = await Promise.all(
    featuredIds.map(async (photoId) => {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const blob = await getPhotoBlob(photoId);
      return blob ? { id: photoId, blob } : null;
    })
  );

  const decodedPhotos: Array<{ id: string; bitmap: ImageBitmap }> = [];
  for (const item of photoBlobs) {
    if (!item) continue;
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
    const bitmap = await createImageBitmap(item.blob);
    decodedPhotos.push({ id: item.id, bitmap });
  }

  // Track ownership so any bitmaps NOT transferred to a worker are always closed in finally
  let unownedBitmapsToClose: ImageBitmap[] = decodedPhotos.map((p) => p.bitmap);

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
  let workerPipeline: WorkerPipelineHandle | null = null;
  let fallbackEncoder: VideoEncoder | null = null;

  try {
    const style = await loadThemedMapStyle(project.settings.mapTheme);
    const firstFrame = computeFrameState(project, schedule, 0, locale);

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
    const cachingStart = performance.now();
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
        message: tExport.statusCachingTiles(wIdx + 1, waypoints.length, stats.cachedEntries),
      });
    }

    // Reset cleanly to Frame 0 after pre-caching
    await renderSingleVerifiedMapFrame(exportMap, firstFrame.camera, 10_000, signal, true);
    const cachingMs = Math.round(performance.now() - cachingStart);

    // Pre-densify curved visual route paths once for the entire export
    const denseLegs = precomputeDenseVisualLegs(project);

    // 16×16 blank-frame probe canvas (used selectively on transition/risky frames)
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 16;
    probeCanvas.height = 16;
    const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
    const previewCtx = previewCanvasEl ? previewCanvasEl.getContext('2d') : null;

    const frameDurationUs = Math.round(1_000_000 / fps);
    const uiStride = fps === 60 ? 6 : 3;
    const previewStride = fps === 60 ? 10 : 5;

    let verifiedFrames = 0;
    let unverifiedFrames = 0;
    let blankFramesRetried = 0;
    let mapPaintMs = 0;
    let blankProbeMs = 0;
    let compositeMs = 0;
    let encodeMuxMs = 0;

    // -----------------------------------------------------------------------
    // PHASE 2: Try Tier 1 Dedicated Worker Pipeline (with automatic fallback)
    // -----------------------------------------------------------------------
    const renderStart = performance.now();
    const canUseWorker =
      typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof createImageBitmap !== 'undefined';

    let pipelineMode: ExportDiagnostics['pipelineMode'] = 'single-thread';

    if (canUseWorker) {
      try {
        workerPipeline = await createWorkerEncoderPipeline({
          width,
          height,
          fps,
          codec: cap.codec,
          bitrate: spec.bitrate,
          project,
          photos: decodedPhotos,
          previewWidth: previewCanvasEl?.width ?? 0,
          previewHeight: previewCanvasEl?.height ?? 0,
          locale,
          signal,
          onAck: (ackedFrameIndex, previewBitmap) => {
            if (previewBitmap) {
              try {
                if (previewCtx && previewCanvasEl) {
                  previewCtx.clearRect(0, 0, previewCanvasEl.width, previewCanvasEl.height);
                  previewCtx.drawImage(
                    previewBitmap,
                    0,
                    0,
                    previewCanvasEl.width,
                    previewCanvasEl.height
                  );
                }
              } finally {
                previewBitmap.close();
              }
            }

            if (ackedFrameIndex % uiStride === 0 || ackedFrameIndex === totalFrames - 1) {
              const elapsed = performance.now() - renderStart;
              const progressFrac = (ackedFrameIndex + 1) / totalFrames;
              const etaMs =
                progressFrac > 0.03
                  ? Math.max(0, (elapsed / progressFrac) * (1 - progressFrac))
                  : null;
              const stats = getTileCacheStats();

              onProgress({
                phase: 'rendering',
                currentFrame: ackedFrameIndex + 1,
                totalFrames,
                percent: Math.min(96, Math.round(28 + progressFrac * 68)),
                elapsedMs: performance.now() - startedAt,
                etaMs,
                tilesCached: stats.cachedEntries,
                cacheHits: stats.cacheHits,
                blankFramesRetried,
                message: tExport.statusRenderingFrame(ackedFrameIndex + 1, totalFrames),
              });
            }
          },
        });
        // Worker now owns all transferred photo ImageBitmaps
        unownedBitmapsToClose = [];
        pipelineMode = 'worker-pipeline';
      } catch (workerErr) {
        console.warn(
          '[TravelTicks] Export worker unavailable, falling back to main-thread encoder:',
          workerErr
        );
        workerPipeline?.terminate();
        workerPipeline = null;
        // Re-decode photo bitmaps in case transfer detached originals before error
        unownedBitmapsToClose = [];
        decodedPhotos.length = 0;
        for (const item of photoBlobs) {
          if (!item) continue;
          const bitmap = await createImageBitmap(item.blob);
          decodedPhotos.push({ id: item.id, bitmap });
          unownedBitmapsToClose.push(bitmap);
        }
      }
    }

    let mp4Buffer: ArrayBuffer;

    if (workerPipeline) {
      // === TIER 1 MULTITHREADED WORKER PIPELINE ===
      let prevCam: FrameState['camera'] | null = firstFrame.camera;
      let prevVerified = true;
      let prevSegmentType: FrameState['segmentType'] | null = null;
      let prevStopIndex = -1;
      let prevZoomFloor = -1;

      for (let i = 0; i < totalFrames; i++) {
        if (signal?.aborted) {
          throw new DOMException('Export cancelled by user', 'AbortError');
        }

        const timeMs = (i * 1000) / fps;
        const frameState = computeFrameState(project, schedule, timeMs, locale);

        // 1. Single-paint verified WebGL map frame on main thread
        const tMap0 = performance.now();
        let tilesReady = true;
        let waitedForTiles = false;
        const reuseCurrentWebGL =
          (i === 0 && camerasEqual(prevCam, frameState.camera) && prevVerified) ||
          (i > 0 && camerasEqual(prevCam, frameState.camera) && prevVerified);

        if (!reuseCurrentWebGL) {
          const res = await renderSingleVerifiedMapFrame(
            exportMap,
            frameState.camera,
            10_000,
            signal
          );
          tilesReady = res.tilesReady;
          waitedForTiles = res.waitedForTiles;
        }
        prevCam = frameState.camera;
        mapPaintMs += performance.now() - tMap0;

        // 2. Smart gated 16×16 blank-frame probe (on first frame, tile waits, transitions, zoom crossings & 1Hz audit)
        const zoomFloor = Math.floor(frameState.camera.zoom);
        const shouldProbe =
          i === 0 ||
          waitedForTiles ||
          !tilesReady ||
          frameState.segmentType !== prevSegmentType ||
          frameState.activeStopIndex !== prevStopIndex ||
          zoomFloor !== prevZoomFloor ||
          i % fps === 0;

        prevSegmentType = frameState.segmentType;
        prevStopIndex = frameState.activeStopIndex;
        prevZoomFloor = zoomFloor;

        const tProbe0 = performance.now();
        if (shouldProbe && probeCtx) {
          let check = inspectMapCanvasBlankness(exportMap.getCanvas(), probeCanvas, probeCtx);
          let attempts = 0;
          while ((check.transparent || (check.uniformFlat && !tilesReady)) && attempts < 2) {
            blankFramesRetried++;
            attempts++;
            const retryRes = await renderSingleVerifiedMapFrame(
              exportMap,
              frameState.camera,
              6000,
              signal,
              true
            );
            tilesReady = retryRes.tilesReady;
            check = inspectMapCanvasBlankness(exportMap.getCanvas(), probeCanvas, probeCtx);
          }
          if (!check.transparent && tilesReady) {
            verifiedFrames++;
            prevVerified = true;
          } else {
            unverifiedFrames++;
            prevVerified = false;
          }
        } else if (tilesReady) {
          verifiedFrames++;
          prevVerified = true;
        } else {
          unverifiedFrames++;
          prevVerified = false;
        }
        blankProbeMs += performance.now() - tProbe0;

        // 3. Project tiny screen-space overlay geometry + zero-copy snapshot WebGL framebuffer
        const tSnap0 = performance.now();
        const projected = projectFrameGeometry(
          exportMap,
          width,
          height,
          project,
          frameState,
          denseLegs
        );
        const mapBitmap = await createImageBitmap(exportMap.getCanvas());
        mapPaintMs += performance.now() - tSnap0;

        // 4. Transfer to Worker for parallel OffscreenCanvas compositing + WebCodecs H.264 + mp4-muxer
        const transfer: Transferable[] = [mapBitmap, ...collectProjectedTransferables(projected)];
        const wantPreview = Boolean(previewCtx && (i % previewStride === 0 || i === totalFrames - 1));

        try {
          await workerPipeline.sendFrame(
            {
              frameIndex: i,
              timestampUs: i * frameDurationUs,
              durationUs: frameDurationUs,
              keyFrame: i % (fps * 2) === 0,
              frameState,
              projected,
              mapBitmap,
              wantPreview,
            },
            transfer
          );
        } catch (sendErr) {
          mapBitmap.close();
          throw sendErr;
        }
      }

      onProgress({
        phase: 'muxing',
        currentFrame: totalFrames,
        totalFrames,
        percent: 98,
        elapsedMs: performance.now() - startedAt,
        etaMs: 200,
        message: tExport.statusFinalizingMp4,
      });

      const finalized = await workerPipeline.finalize();
      mp4Buffer = finalized.buffer;
      compositeMs = finalized.compositeMs;
      encodeMuxMs = finalized.encodeMuxMs;
    } else {
      // === FALLBACK SINGLE-THREAD PIPELINE ===
      const bitmaps: LoadedBitmapMap = new Map(decodedPhotos.map((p) => [p.id, p.bitmap]));
      const compositeCanvas = document.createElement('canvas');
      compositeCanvas.width = width;
      compositeCanvas.height = height;
      const ctx = compositeCanvas.getContext('2d');
      if (!ctx) throw new Error('Unable to acquire 2D export compositing context.');

      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: { codec: 'avc', width, height },
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset',
      });

      let encoderError: Error | null = null;
      fallbackEncoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (err) => {
          encoderError = err instanceof Error ? err : new Error(String(err));
        },
      });
      fallbackEncoder.configure({
        codec: cap.codec,
        width,
        height,
        bitrate: spec.bitrate,
        framerate: fps,
        avc: { format: 'avc' },
      });

      let prevCam: FrameState['camera'] | null = firstFrame.camera;
      let prevVerified = true;
      let prevSegmentType: FrameState['segmentType'] | null = null;
      let prevStopIndex = -1;
      let prevZoomFloor = -1;

      for (let i = 0; i < totalFrames; i++) {
        if (signal?.aborted) throw new DOMException('Export cancelled by user', 'AbortError');
        if (encoderError) throw encoderError;

        const timeMs = (i * 1000) / fps;
        const frameState = computeFrameState(project, schedule, timeMs, locale);

        const tMap0 = performance.now();
        let tilesReady = true;
        let waitedForTiles = false;
        if (!(camerasEqual(prevCam, frameState.camera) && prevVerified)) {
          const res = await renderSingleVerifiedMapFrame(
            exportMap,
            frameState.camera,
            10_000,
            signal
          );
          tilesReady = res.tilesReady;
          waitedForTiles = res.waitedForTiles;
        }
        prevCam = frameState.camera;
        mapPaintMs += performance.now() - tMap0;

        const zoomFloor = Math.floor(frameState.camera.zoom);
        const shouldProbe =
          i === 0 ||
          waitedForTiles ||
          !tilesReady ||
          frameState.segmentType !== prevSegmentType ||
          frameState.activeStopIndex !== prevStopIndex ||
          zoomFloor !== prevZoomFloor ||
          i % fps === 0;
        prevSegmentType = frameState.segmentType;
        prevStopIndex = frameState.activeStopIndex;
        prevZoomFloor = zoomFloor;

        const tProbe0 = performance.now();
        if (shouldProbe && probeCtx) {
          let check = inspectMapCanvasBlankness(exportMap.getCanvas(), probeCanvas, probeCtx);
          let attempts = 0;
          while ((check.transparent || (check.uniformFlat && !tilesReady)) && attempts < 2) {
            blankFramesRetried++;
            attempts++;
            const retryRes = await renderSingleVerifiedMapFrame(
              exportMap,
              frameState.camera,
              6000,
              signal,
              true
            );
            tilesReady = retryRes.tilesReady;
            check = inspectMapCanvasBlankness(exportMap.getCanvas(), probeCanvas, probeCtx);
          }
          if (!check.transparent && tilesReady) {
            verifiedFrames++;
            prevVerified = true;
          } else {
            unverifiedFrames++;
            prevVerified = false;
          }
        } else if (tilesReady) {
          verifiedFrames++;
          prevVerified = true;
        } else {
          unverifiedFrames++;
          prevVerified = false;
        }
        blankProbeMs += performance.now() - tProbe0;

        const tComp0 = performance.now();
        const projected = projectFrameGeometry(
          exportMap,
          width,
          height,
          project,
          frameState,
          denseLegs
        );
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(exportMap.getCanvas(), 0, 0, width, height);
        drawFrameOverlay(ctx, width, height, project, frameState, projected, bitmaps, { locale });
        if (previewCtx && previewCanvasEl && (i % previewStride === 0 || i === totalFrames - 1)) {
          previewCtx.clearRect(0, 0, previewCanvasEl.width, previewCanvasEl.height);
          previewCtx.drawImage(
            compositeCanvas,
            0,
            0,
            previewCanvasEl.width,
            previewCanvasEl.height
          );
        }
        compositeMs += performance.now() - tComp0;

        const tEnc0 = performance.now();
        const videoFrame = new VideoFrame(compositeCanvas, {
          timestamp: i * frameDurationUs,
          duration: frameDurationUs,
        });
        try {
          fallbackEncoder.encode(videoFrame, { keyFrame: i % (fps * 2) === 0 });
        } finally {
          videoFrame.close();
        }
        while (fallbackEncoder.encodeQueueSize >= 6) {
          if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
          await sleep(4);
        }
        encodeMuxMs += performance.now() - tEnc0;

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
            message: tExport.statusRenderingFrame(i + 1, totalFrames),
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
        etaMs: 200,
        message: tExport.statusFinalizingMp4,
      });

      const tFlush0 = performance.now();
      await fallbackEncoder.flush();
      if (encoderError) throw encoderError;
      fallbackEncoder.close();
      fallbackEncoder = null;
      muxer.finalize();
      encodeMuxMs += performance.now() - tFlush0;
      mp4Buffer = target.buffer;
    }

    const mp4Blob = new Blob([mp4Buffer], { type: 'video/mp4' });
    const finalStats = getTileCacheStats();
    const totalElapsedMs = performance.now() - startedAt;
    const renderEncodeMs = Math.max(1, performance.now() - renderStart);
    const renderFps = Math.round((totalFrames / (renderEncodeMs / 1000)) * 10) / 10;
    const avgFrameMs = Math.round((renderEncodeMs / totalFrames) * 10) / 10;

    const diagnostics: ExportDiagnostics = {
      totalFrames,
      verifiedFrames,
      tilesCached: finalStats.cachedEntries,
      cacheHits: finalStats.cacheHits,
      networkFetches: finalStats.networkFetches,
      blankFramesRetried,
      unverifiedFrames,
      elapsedMs: totalElapsedMs,
      cachingMs,
      renderEncodeMs: Math.round(renderEncodeMs),
      renderFps,
      avgFrameMs,
      stageTimingMs: {
        mapPaintMs: Math.round(mapPaintMs),
        blankProbeMs: Math.round(blankProbeMs),
        compositeMs: Math.round(compositeMs),
        encodeMuxMs: Math.round(encodeMuxMs),
      },
      pipelineMode,
    };
    console.info('[TravelTicks Export Benchmark]', diagnostics);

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
      message: tExport.statusComplete,
    });

    return { blob: mp4Blob, diagnostics };
  } finally {
    if (workerPipeline) {
      workerPipeline.abort();
      workerPipeline.terminate();
    }
    if (fallbackEncoder && fallbackEncoder.state !== 'closed') {
      try {
        fallbackEncoder.close();
      } catch {
        // Ignore close errors on abort
      }
    }
    if (exportMap) {
      exportMap.remove();
    }
    container.remove();
    fallbackHost?.remove();
    for (const bmp of unownedBitmapsToClose) {
      try {
        bmp.close();
      } catch {
        // Ignore already-closed bitmap
      }
    }
  }
}
