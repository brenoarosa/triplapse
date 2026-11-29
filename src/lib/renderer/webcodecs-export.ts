import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { computeFrameState } from '@/lib/animation/frame-state';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { ensureTripMapLayers, syncMapWithFrameState } from '@/lib/map/layers';
import { loadThemedMapStyle } from '@/lib/map/styles';
import type { ExportConfig, ExportProgress, RenderSchedule } from '@/types/render';
import { getExportDimensions, type TripProject } from '@/types/trip';
import { drawFrameOverlay } from './canvas-overlay';
import type { LoadedBitmapMap } from './collage-layouts';
import { probeWebCodecsH264 } from './capabilities';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForMapStyleLoad(map: MapLibreMap, timeoutMs = 12_000): Promise<void> {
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

function waitForNextRender(map: MapLibreMap, timeoutMs = 300): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      map.off('render', finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    map.once('render', finish);
    map.triggerRepaint();
  });
}

function waitForMapIdle(map: MapLibreMap, timeoutMs = 3500): Promise<void> {
  if (map.areTilesLoaded()) return waitForNextRender(map, 200);
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      map.off('idle', finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    map.once('idle', finish);
    map.triggerRepaint();
  });
}

/**
 * Pre-visit key camera poses (Overview, each Stop, each Leg midpoint & quartiles) once upfront
 * so OpenFreeMap vector tiles stay hot in MapLibre's RAM cache throughout the export frame loop.
 */
async function prewarmMapTiles(
  map: MapLibreMap,
  project: TripProject,
  schedule: RenderSchedule,
  signal?: AbortSignal
): Promise<void> {
  const sampleTimes: number[] = [0, schedule.totalDurationMs];
  for (const seg of schedule.segments) {
    const mid = (seg.startMs + seg.endMs) / 2;
    sampleTimes.push(mid);
    if (seg.type === 'leg') {
      sampleTimes.push(seg.startMs + (seg.endMs - seg.startMs) * 0.25);
      sampleTimes.push(seg.startMs + (seg.endMs - seg.startMs) * 0.75);
    }
  }

  for (const t of sampleTimes) {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
    const st = computeFrameState(project, schedule, t);
    map.jumpTo({
      center: st.camera.center,
      zoom: st.camera.zoom,
      pitch: st.camera.pitch,
      bearing: st.camera.bearing,
    });
    await waitForMapIdle(map, 2500);
  }
}

export interface ExportTripVideoOptions {
  project: TripProject;
  config: ExportConfig;
  getPhotoBlob: (photoId: string) => Promise<Blob | null>;
  onProgress: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Deterministic client-side H.264 MP4 exporter using an offscreen MapLibre WebGL instance,
 * synchronized Canvas2D overlay compositing, WebCodecs VideoEncoder, and mp4-muxer.
 */
export async function exportTripToMp4(options: ExportTripVideoOptions): Promise<Blob> {
  const { project, config, getPhotoBlob, onProgress, signal } = options;
  const spec = getExportDimensions(config.aspectRatio, config.quality);
  const fps = config.fps;

  const width = spec.width - (spec.width % 2);
  const height = spec.height - (spec.height % 2);

  const schedule = buildRenderSchedule(project);
  const totalFrames = Math.max(1, Math.ceil((schedule.totalDurationMs / 1000) * fps));
  const startedAt = performance.now();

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

    onProgress({
      phase: 'preparing',
      currentFrame: 0,
      totalFrames,
      percent: 6,
      elapsedMs: performance.now() - startedAt,
      etaMs: null,
      message: 'Pre-warming 3D vector map tiles along itinerary…',
    });

    const container = document.createElement('div');
    container.style.position = 'fixed';
    container.style.left = '-100000px';
    container.style.top = '0px';
    container.style.width = `${width}px`;
    container.style.height = `${height}px`;
    container.style.pointerEvents = 'none';
    container.style.zIndex = '-1';
    document.body.appendChild(container);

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
      });

      await waitForMapStyleLoad(exportMap);
      ensureTripMapLayers(exportMap, project);
      await prewarmMapTiles(exportMap, project, schedule, signal);

      exportMap.jumpTo({
        center: firstFrame.camera.center,
        zoom: firstFrame.camera.zoom,
        pitch: firstFrame.camera.pitch,
        bearing: firstFrame.camera.bearing,
      });
      syncMapWithFrameState(exportMap, project, firstFrame);
      await waitForMapIdle(exportMap, 2500);

      const compositeCanvas = document.createElement('canvas');
      compositeCanvas.width = width;
      compositeCanvas.height = height;
      const ctx = compositeCanvas.getContext('2d');
      if (!ctx) throw new Error('Unable to acquire 2D export compositing context.');

      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: {
          codec: 'avc',
          width,
          height,
        },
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

      const renderStart = performance.now();
      const frameDurationUs = Math.round(1_000_000 / fps);
      let prevSegType = firstFrame.segmentType;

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
        const geoUpdated = syncMapWithFrameState(exportMap, project, frameState);

        if (frameState.segmentType !== prevSegType && !exportMap.areTilesLoaded()) {
          await waitForMapIdle(exportMap, 600);
        } else {
          await waitForNextRender(exportMap, 250);
          if (geoUpdated) {
            await waitForNextRender(exportMap, 120);
          }
        }
        prevSegType = frameState.segmentType;

        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(exportMap.getCanvas(), 0, 0, width, height);
        drawFrameOverlay(ctx, width, height, project, frameState, exportMap, bitmaps);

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

        if (i % 4 === 0 || i === totalFrames - 1) {
          const elapsed = performance.now() - renderStart;
          const progressFrac = (i + 1) / totalFrames;
          const etaMs =
            progressFrac > 0.03 ? Math.max(0, (elapsed / progressFrac) * (1 - progressFrac)) : null;

          onProgress({
            phase: 'rendering',
            currentFrame: i + 1,
            totalFrames,
            percent: Math.min(96, Math.round(10 + progressFrac * 86)),
            elapsedMs: performance.now() - startedAt,
            etaMs,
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

      onProgress({
        phase: 'done',
        currentFrame: totalFrames,
        totalFrames,
        percent: 100,
        elapsedMs: performance.now() - startedAt,
        etaMs: 0,
        message: 'Export complete!',
      });

      return mp4Blob;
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
    }
  } finally {
    for (const bmp of createdBitmaps) {
      bmp.close();
    }
  }
}
