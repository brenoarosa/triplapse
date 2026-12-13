/// <reference lib="webworker" />

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { DEFAULT_LOCALE, type Locale } from '@/lib/i18n';
import {
  drawFrameOverlay,
  type ProjectedFrameGeometry,
} from '@/lib/renderer/canvas-overlay';
import type { LoadedBitmapMap } from '@/lib/renderer/collage-layouts';
import type { FrameState } from '@/types/render';
import type { TripProject } from '@/types/trip';

export interface WorkerFontDescriptor {
  family: string;
  src: string;
  weight?: string;
  style?: string;
}

export type FrameEncoderInMessage =
  | {
      type: 'init';
      width: number;
      height: number;
      fps: 30 | 60;
      codec: string;
      bitrate: number;
      project: TripProject;
      photos: Array<{ id: string; bitmap: ImageBitmap }>;
      fonts: WorkerFontDescriptor[];
      previewWidth: number;
      previewHeight: number;
      locale?: Locale;
    }
  | {
      type: 'frame';
      frameIndex: number;
      timestampUs: number;
      durationUs: number;
      keyFrame: boolean;
      frameState: FrameState;
      projected: ProjectedFrameGeometry;
      mapBitmap: ImageBitmap;
      wantPreview: boolean;
    }
  | { type: 'finalize' }
  | { type: 'abort' };

export type FrameEncoderOutMessage =
  | { type: 'ready' }
  | { type: 'ack'; frameIndex: number; previewBitmap?: ImageBitmap }
  | { type: 'done'; buffer: ArrayBuffer; compositeMs: number; encodeMuxMs: number }
  | { type: 'error'; message: string };

const ctxScope = self as unknown as DedicatedWorkerGlobalScope;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let width = 0;
let height = 0;
let project: TripProject | null = null;
let locale: Locale = DEFAULT_LOCALE;
let bitmaps: LoadedBitmapMap = new Map();
let ownedPhotoBitmaps: ImageBitmap[] = [];

let compositeCanvas: OffscreenCanvas | null = null;
let compositeCtx: OffscreenCanvasRenderingContext2D | null = null;
let previewCanvas: OffscreenCanvas | null = null;
let previewCtx: OffscreenCanvasRenderingContext2D | null = null;

let target: ArrayBufferTarget | null = null;
let muxer: Muxer<ArrayBufferTarget> | null = null;
let encoder: VideoEncoder | null = null;
let encoderError: Error | null = null;

let compositeMs = 0;
let encodeMuxMs = 0;
let aborted = false;

// Strict FIFO processing chain so frames always encode in exact monotonic order
let messageQueue: Promise<void> = Promise.resolve();

function cleanupResources(): void {
  if (encoder && encoder.state !== 'closed') {
    try {
      encoder.close();
    } catch {
      // Ignore close errors during abort/cleanup
    }
  }
  encoder = null;
  muxer = null;
  target = null;
  compositeCanvas = null;
  compositeCtx = null;
  previewCanvas = null;
  previewCtx = null;
  for (const bmp of ownedPhotoBitmaps) {
    try {
      bmp.close();
    } catch {
      // Ignore already-closed bitmap
    }
  }
  ownedPhotoBitmaps = [];
  bitmaps.clear();
  project = null;
}

async function registerWorkerFonts(fonts: WorkerFontDescriptor[]): Promise<void> {
  if (!fonts.length || typeof FontFace === 'undefined' || !ctxScope.fonts) return;
  await Promise.allSettled(
    fonts.map(async (f) => {
      const face = new FontFace(f.family, f.src, {
        weight: f.weight || 'normal',
        style: f.style || 'normal',
      });
      const loaded = await face.load();
      ctxScope.fonts.add(loaded);
    })
  );
}

async function handleInit(msg: Extract<FrameEncoderInMessage, { type: 'init' }>): Promise<void> {
  aborted = false;
  encoderError = null;
  compositeMs = 0;
  encodeMuxMs = 0;

  width = msg.width;
  height = msg.height;
  project = msg.project;
  locale = msg.locale ?? DEFAULT_LOCALE;
  bitmaps = new Map();
  ownedPhotoBitmaps = [];

  for (const item of msg.photos) {
    bitmaps.set(item.id, item.bitmap);
    ownedPhotoBitmaps.push(item.bitmap);
  }

  await registerWorkerFonts(msg.fonts);

  compositeCanvas = new OffscreenCanvas(width, height);
  compositeCtx = compositeCanvas.getContext('2d');
  if (!compositeCtx) {
    throw new Error('Unable to acquire OffscreenCanvas 2D context in export worker.');
  }

  if (msg.previewWidth > 0 && msg.previewHeight > 0) {
    previewCanvas = new OffscreenCanvas(msg.previewWidth, msg.previewHeight);
    previewCtx = previewCanvas.getContext('2d');
  } else {
    previewCanvas = null;
    previewCtx = null;
  }

  target = new ArrayBufferTarget();
  muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer?.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure({
    codec: msg.codec,
    width,
    height,
    bitrate: msg.bitrate,
    framerate: msg.fps,
    avc: { format: 'avc' },
  });

  ctxScope.postMessage({ type: 'ready' } satisfies FrameEncoderOutMessage);
}

async function handleFrame(msg: Extract<FrameEncoderInMessage, { type: 'frame' }>): Promise<void> {
  if (aborted) {
    msg.mapBitmap.close();
    return;
  }
  if (encoderError) {
    msg.mapBitmap.close();
    throw encoderError;
  }
  if (!compositeCanvas || !compositeCtx || !project || !encoder) {
    msg.mapBitmap.close();
    throw new Error('Export worker received frame before initialization.');
  }

  let previewBitmap: ImageBitmap | undefined;

  // 1. Composite WebGL map bitmap + Canvas2D routes, pins, collages & HUD off-main-thread
  const tComp0 = performance.now();
  try {
    compositeCtx.clearRect(0, 0, width, height);
    compositeCtx.drawImage(msg.mapBitmap, 0, 0, width, height);
  } finally {
    msg.mapBitmap.close();
  }

  drawFrameOverlay(compositeCtx, width, height, project, msg.frameState, msg.projected, bitmaps, {
    locale,
  });

  if (msg.wantPreview && previewCanvas && previewCtx) {
    previewCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
    previewCtx.drawImage(compositeCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
    previewBitmap = previewCanvas.transferToImageBitmap();
  }
  compositeMs += performance.now() - tComp0;

  // 2. Encode H.264 VideoFrame & close immediately
  const tEnc0 = performance.now();
  const videoFrame = new VideoFrame(compositeCanvas, {
    timestamp: msg.timestampUs,
    duration: msg.durationUs,
  });
  try {
    encoder.encode(videoFrame, { keyFrame: msg.keyFrame });
  } finally {
    videoFrame.close();
  }

  // Propagate encoder backpressure smoothly so memory stays bounded
  while (!aborted && !encoderError && encoder.encodeQueueSize >= 6) {
    await sleep(4);
  }
  encodeMuxMs += performance.now() - tEnc0;

  if (encoderError) {
    previewBitmap?.close();
    throw encoderError;
  }

  if (previewBitmap) {
    ctxScope.postMessage(
      { type: 'ack', frameIndex: msg.frameIndex, previewBitmap } satisfies FrameEncoderOutMessage,
      [previewBitmap]
    );
  } else {
    ctxScope.postMessage({ type: 'ack', frameIndex: msg.frameIndex } satisfies FrameEncoderOutMessage);
  }
}

async function handleFinalize(): Promise<void> {
  if (aborted) return;
  if (encoderError) throw encoderError;
  if (!encoder || !muxer || !target) {
    throw new Error('Export worker finalize called without active encoder.');
  }

  const tFlush0 = performance.now();
  await encoder.flush();
  if (encoderError) throw encoderError;
  encoder.close();
  encoder = null;

  muxer.finalize();
  encodeMuxMs += performance.now() - tFlush0;

  const buffer = target.buffer;
  cleanupResources();

  ctxScope.postMessage(
    {
      type: 'done',
      buffer,
      compositeMs: Math.round(compositeMs),
      encodeMuxMs: Math.round(encodeMuxMs),
    } satisfies FrameEncoderOutMessage,
    [buffer]
  );
}

ctxScope.onmessage = (event: MessageEvent<FrameEncoderInMessage>) => {
  const msg = event.data;

  if (msg.type === 'abort') {
    aborted = true;
    cleanupResources();
    return;
  }

  messageQueue = messageQueue
    .then(async () => {
      if (aborted) {
        if (msg.type === 'frame') msg.mapBitmap.close();
        return;
      }
      if (msg.type === 'init') {
        await handleInit(msg);
      } else if (msg.type === 'frame') {
        await handleFrame(msg);
      } else if (msg.type === 'finalize') {
        await handleFinalize();
      }
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      cleanupResources();
      ctxScope.postMessage({ type: 'error', message } satisfies FrameEncoderOutMessage);
    });
};
