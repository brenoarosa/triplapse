import type { AspectRatio, CollageLayout, TransportMode } from './trip';

export type CueSegment =
  | { type: 'intro'; startMs: number; endMs: number }
  | { type: 'stop'; stopIndex: number; stopId: string; startMs: number; endMs: number }
  | { type: 'leg'; legIndex: number; legId: string; startMs: number; endMs: number }
  | { type: 'outro'; startMs: number; endMs: number };

export interface RenderSchedule {
  segments: CueSegment[];
  totalDurationMs: number;
}

export interface RevealedLegState {
  legId: string;
  progress: number; // 0..1
}

export interface ActiveCollageState {
  stopId: string;
  stopName: string;
  region?: string;
  dateLabel: string;
  layout: CollageLayout;
  photoIds: string[];
  phase: 'enter' | 'hold' | 'exit';
  phaseProgress: number; // 0..1
  overallStopProgress: number; // 0..1
}

export interface ActiveTransportState {
  mode: TransportMode;
  position: [number, number]; // [lng, lat]
  bearingDeg: number;
}

export interface OutroStatsState {
  opacity: number;
  revealProgress: number; // 0..1
  stats: {
    totalKm: number;
    days: number;
    stops: number;
    photos: number;
  };
}

export interface FrameState {
  timeMs: number;
  totalDurationMs: number;
  overallProgress: number; // 0..1
  currentDateMs: number;
  camera: {
    center: [number, number]; // [lng, lat]
    zoom: number;
    pitch: number;
    bearing: number;
  };
  revealedLegs: RevealedLegState[];
  activeTransport?: ActiveTransportState;
  activeCollage?: ActiveCollageState;
  introOpacity: number;
  outroState?: OutroStatsState;
  activeStopIndex: number;
  segmentType: CueSegment['type'];
  activeLegLabel?: string;
  fromStopName?: string;
  toStopName?: string;
}

export interface ExportConfig {
  quality: '1080p' | '720p';
  fps: 30 | 60;
  aspectRatio: AspectRatio;
}

export interface ExportStageTimingMs {
  mapPaintMs: number;
  blankProbeMs: number;
  compositeMs: number;
  encodeMuxMs: number;
}

export interface ExportDiagnostics {
  totalFrames: number;
  verifiedFrames: number;
  tilesCached: number;
  cacheHits: number;
  networkFetches: number;
  blankFramesRetried: number;
  unverifiedFrames: number;
  elapsedMs: number;
  cachingMs: number;
  renderEncodeMs: number;
  renderFps: number;
  avgFrameMs: number;
  stageTimingMs: ExportStageTimingMs;
  pipelineMode: 'single-thread' | 'worker-pipeline';
}

export interface ExportProgress {
  phase: 'preparing' | 'caching' | 'rendering' | 'muxing' | 'done' | 'cancelled' | 'error';
  currentFrame: number;
  totalFrames: number;
  percent: number;
  elapsedMs: number;
  etaMs: number | null;
  message?: string;
  tilesCached?: number;
  cacheHits?: number;
  blankFramesRetried?: number;
}

export interface ExportVideoResult {
  blob: Blob;
  diagnostics: ExportDiagnostics;
}

export interface WebCodecsCapability {
  supported: boolean;
  codec?: string;
  reason?: string;
}
