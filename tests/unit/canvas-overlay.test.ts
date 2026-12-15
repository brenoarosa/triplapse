import { describe, expect, it } from 'vitest';
import { MAP_THEMES } from '@/lib/map/styles';
import { drawFrameOverlay, type ProjectedFrameGeometry } from '@/lib/renderer/canvas-overlay';
import type { Canvas2DContext, LoadedBitmapMap } from '@/lib/renderer/collage-layouts';
import type { FrameState } from '@/types/render';
import { DEFAULT_TRIP_SETTINGS, type CollageLayout, type TripProject } from '@/types/trip';

interface RecordedText {
  text: string;
  x: number;
  y: number;
  rawX: number;
  rawY: number;
  maxWidth?: number;
  font: string;
  fontPx: number;
  fillStyle: string;
  textAlign: string;
  textBaseline: string;
  globalAlpha: number;
}

interface RecordedPathOp {
  op: 'fill' | 'stroke' | 'clip';
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  points: Array<{ x: number; y: number }>;
  arcs: Array<{ x: number; y: number; r: number }>;
  fillStyle: string;
  strokeStyle: string;
  globalAlpha: number;
  lineWidth: number;
}

type Matrix = [number, number, number, number, number, number];

interface CtxState {
  matrix: Matrix;
  fillStyle: string;
  strokeStyle: string;
  globalAlpha: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  lineWidth: number;
}

function parseFontPx(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m ? Number(m[1]) : 16;
}

function mulMatrix(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix, x: number, y: number): { x: number; y: number } {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function createMockCanvas2DContext() {
  const texts: RecordedText[] = [];
  const pathOps: RecordedPathOp[] = [];
  const images: Array<{ dx: number; dy: number; dw: number; dh: number }> = [];

  let state: CtxState = {
    matrix: [1, 0, 0, 1, 0, 0],
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineWidth: 1,
  };
  const stack: CtxState[] = [];

  let currentPoints: Array<{ x: number; y: number }> = [];
  let currentArcs: Array<{ x: number; y: number; r: number }> = [];

  function pushPoint(x: number, y: number) {
    currentPoints.push(applyMatrix(state.matrix, x, y));
  }

  function snapshotOp(op: 'fill' | 'stroke' | 'clip') {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of currentPoints) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    pathOps.push({
      op,
      bounds: { minX, minY, maxX, maxY },
      points: [...currentPoints],
      arcs: [...currentArcs],
      fillStyle: String(state.fillStyle),
      strokeStyle: String(state.strokeStyle),
      globalAlpha: state.globalAlpha,
      lineWidth: state.lineWidth,
    });
  }

  const ctx = {
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(v: string | CanvasGradient | CanvasPattern) {
      state.fillStyle = typeof v === 'string' ? v : '[gradient]';
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(v: string | CanvasGradient | CanvasPattern) {
      state.strokeStyle = typeof v === 'string' ? v : '[gradient]';
    },
    get globalAlpha() {
      return state.globalAlpha;
    },
    set globalAlpha(v: number) {
      state.globalAlpha = v;
    },
    get font() {
      return state.font;
    },
    set font(v: string) {
      state.font = v;
    },
    get textAlign() {
      return state.textAlign as CanvasTextAlign;
    },
    set textAlign(v: CanvasTextAlign) {
      state.textAlign = v;
    },
    get textBaseline() {
      return state.textBaseline as CanvasTextBaseline;
    },
    set textBaseline(v: CanvasTextBaseline) {
      state.textBaseline = v;
    },
    get lineWidth() {
      return state.lineWidth;
    },
    set lineWidth(v: number) {
      state.lineWidth = v;
    },
    lineCap: 'butt' as CanvasLineCap,
    lineJoin: 'miter' as CanvasLineJoin,
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetY: 0,
    shadowOffsetX: 0,

    save() {
      stack.push({ ...state, matrix: [...state.matrix] as Matrix });
    },
    restore() {
      const prev = stack.pop();
      if (prev) state = prev;
    },
    translate(tx: number, ty: number) {
      state.matrix = mulMatrix(state.matrix, [1, 0, 0, 1, tx, ty]);
    },
    scale(sx: number, sy: number) {
      state.matrix = mulMatrix(state.matrix, [sx, 0, 0, sy, 0, 0]);
    },
    rotate(rad: number) {
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      state.matrix = mulMatrix(state.matrix, [c, s, -s, c, 0, 0]);
    },
    beginPath() {
      currentPoints = [];
      currentArcs = [];
    },
    closePath() {},
    moveTo(x: number, y: number) {
      pushPoint(x, y);
    },
    lineTo(x: number, y: number) {
      pushPoint(x, y);
    },
    arcTo(x1: number, y1: number, x2: number, y2: number) {
      pushPoint(x1, y1);
      pushPoint(x2, y2);
    },
    arc(x: number, y: number, r: number) {
      const center = applyMatrix(state.matrix, x, y);
      const scale = Math.hypot(state.matrix[0], state.matrix[1]);
      currentArcs.push({ x: center.x, y: center.y, r: r * scale });
      pushPoint(x - r, y);
      pushPoint(x + r, y);
      pushPoint(x, y - r);
      pushPoint(x, y + r);
    },
    fill() {
      snapshotOp('fill');
    },
    stroke() {
      snapshotOp('stroke');
    },
    clip() {
      snapshotOp('clip');
    },
    setLineDash() {},
    clearRect() {},
    fillRect() {},
    drawImage(_img: unknown, _sx: number, _sy: number, _sw: number, _sh: number, dx: number, dy: number, dw: number, dh: number) {
      const p1 = applyMatrix(state.matrix, dx, dy);
      const p2 = applyMatrix(state.matrix, dx + dw, dy + dh);
      images.push({
        dx: Math.min(p1.x, p2.x),
        dy: Math.min(p1.y, p2.y),
        dw: Math.abs(p2.x - p1.x),
        dh: Math.abs(p2.y - p1.y),
      });
    },
    measureText(text: string) {
      const px = parseFontPx(state.font);
      return { width: text.length * px * 0.58 } as TextMetrics;
    },
    fillText(text: string, x: number, y: number, maxWidth?: number) {
      const pt = applyMatrix(state.matrix, x, y);
      texts.push({
        text,
        x: pt.x,
        y: pt.y,
        rawX: x,
        rawY: y,
        maxWidth,
        font: state.font,
        fontPx: parseFontPx(state.font),
        fillStyle: state.fillStyle,
        textAlign: state.textAlign,
        textBaseline: state.textBaseline,
        globalAlpha: state.globalAlpha,
      });
    },
    createRadialGradient() {
      return { addColorStop() {} } as unknown as CanvasGradient;
    },
  };

  return {
    ctx: ctx as unknown as Canvas2DContext,
    texts,
    pathOps,
    images,
  };
}

function makeProject(overrides?: Partial<TripProject>): TripProject {
  return {
    id: 'overlay-test',
    schemaVersion: 1,
    title: 'Italy Roadtrip',
    subtitle: 'Jun 14 – Jun 20, 2025',
    createdAtMs: Date.parse('2025-06-14T12:00:00Z'),
    updatedAtMs: Date.parse('2025-06-20T12:00:00Z'),
    photos: [
      {
        id: 'p1',
        tripId: 'overlay-test',
        filename: '1.jpg',
        source: 'demo',
        takenAtMs: Date.parse('2025-06-14T12:00:00Z'),
        location: { lat: 41.9028, lng: 12.4964 },
        locationSource: 'exif',
        locationConfidence: 1,
        width: 1200,
        height: 900,
        aspectRatio: 4 / 3,
      },
      {
        id: 'p2',
        tripId: 'overlay-test',
        filename: '2.jpg',
        source: 'demo',
        takenAtMs: Date.parse('2025-06-15T12:00:00Z'),
        location: { lat: 41.9028, lng: 12.4964 },
        locationSource: 'exif',
        locationConfidence: 1,
        width: 1200,
        height: 900,
        aspectRatio: 4 / 3,
      },
      {
        id: 'p3',
        tripId: 'overlay-test',
        filename: '3.jpg',
        source: 'demo',
        takenAtMs: Date.parse('2025-06-16T12:00:00Z'),
        location: { lat: 41.9028, lng: 12.4964 },
        locationSource: 'exif',
        locationConfidence: 1,
        width: 1200,
        height: 900,
        aspectRatio: 4 / 3,
      },
      {
        id: 'p4',
        tripId: 'overlay-test',
        filename: '4.jpg',
        source: 'demo',
        takenAtMs: Date.parse('2025-06-17T12:00:00Z'),
        location: { lat: 41.9028, lng: 12.4964 },
        locationSource: 'exif',
        locationConfidence: 1,
        width: 1200,
        height: 900,
        aspectRatio: 4 / 3,
      },
    ],
    stops: [
      {
        id: 'stop-rome',
        order: 0,
        name: 'Rome',
        region: 'Italy',
        center: { lat: 41.9028, lng: 12.4964 },
        startDateIso: '2025-06-14',
        endDateIso: '2025-06-16',
        startMs: Date.parse('2025-06-14T09:00:00Z'),
        endMs: Date.parse('2025-06-16T18:00:00Z'),
        allPhotoIds: ['p1', 'p2', 'p3', 'p4'],
        featuredPhotoIds: ['p1', 'p2', 'p3', 'p4'],
        collageLayout: 'film-strip',
      },
      {
        id: 'stop-positano',
        order: 1,
        name: 'Positano',
        region: 'Italy',
        center: { lat: 40.6281, lng: 14.485 },
        startDateIso: '2025-06-17',
        endDateIso: '2025-06-20',
        startMs: Date.parse('2025-06-17T09:00:00Z'),
        endMs: Date.parse('2025-06-20T18:00:00Z'),
        allPhotoIds: [],
        featuredPhotoIds: [],
        collageLayout: 'polaroid-stack',
      },
    ],
    legs: [
      {
        id: 'leg-1',
        fromStopId: 'stop-rome',
        toStopId: 'stop-positano',
        transportMode: 'bus',
        path: [
          { lat: 41.9028, lng: 12.4964 },
          { lat: 40.6281, lng: 14.485 },
        ],
        pathSource: 'geodesic-arc',
        distanceKm: 265,
      },
    ],
    unplacedPhotoIds: [],
    settings: { ...DEFAULT_TRIP_SETTINGS, aspectRatio: '9:16', mapTheme: 'clean-light' },
    ...overrides,
  };
}

function makeBitmapMap(count = 4): LoadedBitmapMap {
  const map: LoadedBitmapMap = new Map();
  for (let i = 1; i <= count; i++) {
    map.set(`p${i}`, { width: 1200, height: 900 } as unknown as ImageBitmap);
  }
  return map;
}

describe('Canvas2D Overlay, Safe Zones & Map Styles', () => {
  it('renders 0-photo Outro as "0 PHOTOS" and syncs Intro/Outro unique stop counts on round-trips', () => {
    const project = makeProject({
      photos: [],
      stops: [
        {
          id: 'sp-1',
          order: 0,
          name: 'São Paulo',
          region: 'Brazil',
          center: { lat: -23.5505, lng: -46.6333 },
          startDateIso: '2025-06-10',
          endDateIso: '2025-06-10',
          startMs: Date.parse('2025-06-10T09:00:00Z'),
          endMs: Date.parse('2025-06-10T18:00:00Z'),
          allPhotoIds: [],
          featuredPhotoIds: [],
          collageLayout: 'polaroid-stack',
        },
        {
          id: 'valpo',
          order: 1,
          name: 'Valparaíso',
          region: 'Chile',
          center: { lat: -33.0472, lng: -71.6127 },
          startDateIso: '2025-06-11',
          endDateIso: '2025-06-14',
          startMs: Date.parse('2025-06-11T09:00:00Z'),
          endMs: Date.parse('2025-06-14T18:00:00Z'),
          allPhotoIds: [],
          featuredPhotoIds: [],
          collageLayout: 'polaroid-stack',
        },
        {
          id: 'sp-2',
          order: 2,
          name: 'São Paulo',
          region: 'Brazil',
          center: { lat: -23.5505, lng: -46.6333 },
          startDateIso: '2025-06-15',
          endDateIso: '2025-06-15',
          startMs: Date.parse('2025-06-15T09:00:00Z'),
          endMs: Date.parse('2025-06-15T18:00:00Z'),
          allPhotoIds: [],
          featuredPhotoIds: [],
          collageLayout: 'polaroid-stack',
        },
      ],
    });

    const introMock = createMockCanvas2DContext();
    const introFrame: FrameState = {
      timeMs: 400,
      totalDurationMs: 15_000,
      overallProgress: 0.02,
      currentDateMs: Date.parse('2025-06-10T09:00:00Z'),
      camera: { center: [-46.6333, -23.5505], zoom: 4, pitch: 25, bearing: 0 },
      revealedLegs: [],
      introOpacity: 1,
      activeStopIndex: 0,
      segmentType: 'intro',
    };
    drawFrameOverlay(introMock.ctx, 1080, 1920, project, introFrame, null, new Map());
    const introPill = introMock.texts.find((t) => t.text.includes('STOPS'));
    expect(introPill?.text).toBe('2 STOPS  •  0 MEMORIES');

    const outroMock = createMockCanvas2DContext();
    const outroFrame: FrameState = {
      timeMs: 14_500,
      totalDurationMs: 15_000,
      overallProgress: 0.97,
      currentDateMs: Date.parse('2025-06-15T18:00:00Z'),
      camera: { center: [-58, -28], zoom: 3.5, pitch: 24, bearing: 0 },
      revealedLegs: [],
      introOpacity: 0,
      outroState: {
        opacity: 1,
        revealProgress: 1,
        stats: { totalKm: 5260, days: 6, stops: 2, photos: 0 },
      },
      activeStopIndex: 2,
      segmentType: 'outro',
    };
    drawFrameOverlay(outroMock.ctx, 1080, 1920, project, outroFrame, null, new Map());

    const photosLabelIdx = outroMock.texts.findIndex((t) => t.text === 'PHOTOS');
    expect(photosLabelIdx).toBeGreaterThan(0);
    expect(outroMock.texts[photosLabelIdx - 1].text).toBe('0');
    const stopsLabelIdx = outroMock.texts.findIndex((t) => t.text === 'STOPS');
    expect(outroMock.texts[stopsLabelIdx - 1].text).toBe('2');
  });

  it('keeps Top HUD, Collage, and Outro Card within Reels 9:16 safe zones across vertical viewports', () => {
    const viewports: Array<[number, number]> = [
      [1080, 1920],
      [720, 1280],
      [390, 844],
      [840, 1000],
      [849, 1000],
      [850, 1000],
    ];
    const layouts: CollageLayout[] = ['polaroid-stack', 'editorial-grid', 'hero-strip', 'film-strip'];
    const phaseCases: Array<{ phase: 'enter' | 'hold' | 'exit'; phaseProgress: number }> = [
      { phase: 'enter', phaseProgress: 0.5 },
      { phase: 'enter', phaseProgress: 0.72 },
      { phase: 'enter', phaseProgress: 0.85 },
      { phase: 'hold', phaseProgress: 0.5 },
      { phase: 'exit', phaseProgress: 0.5 },
    ];

    for (const [width, height] of viewports) {
      const palette = MAP_THEMES['clean-light'];

      for (const layout of layouts) {
        for (const { phase, phaseProgress } of phaseCases) {
          const project = makeProject();
          const mock = createMockCanvas2DContext();
          const frame: FrameState = {
            timeMs: 5000,
            totalDurationMs: 30_000,
            overallProgress: 0.2,
            currentDateMs: Date.parse('2025-06-15T12:00:00Z'),
            camera: { center: [12.4964, 41.9028], zoom: 10, pitch: 48, bearing: 0 },
            revealedLegs: [],
            activeCollage: {
              stopId: 'stop-rome',
              stopName: 'Rome',
              region: 'Italy',
              dateLabel: 'Jun 14 – Jun 16',
              layout,
              photoIds: ['p1', 'p2', 'p3', 'p4'],
              phase,
              phaseProgress,
              overallStopProgress: 0.5,
            },
            introOpacity: 0,
            activeStopIndex: 0,
            segmentType: 'stop',
          };

          drawFrameOverlay(mock.ctx, width, height, project, frame, null, makeBitmapMap(4));

          // Top HUD card fill is the rounded rect with fillStyle === palette.hudBg and width > width * 0.5
          const hudFill = mock.pathOps.find(
            (op) =>
              op.op === 'fill' &&
              op.fillStyle === palette.hudBg &&
              op.bounds.maxX - op.bounds.minX > width * 0.5
          );
          expect(hudFill).toBeDefined();
          expect(hudFill!.bounds.minY).toBeGreaterThanOrEqual(height * 0.105);

          // Collage top Y and bottom Y (from card/polaroid fills or photo clips before HUD draws)
          const hudIndex = mock.pathOps.indexOf(hudFill!);
          const collageOps = mock.pathOps
            .slice(0, hudIndex)
            .filter((op) => op.op === 'fill' || op.op === 'clip');
          expect(collageOps.length).toBeGreaterThan(0);
          const collageMinY = Math.min(...collageOps.map((op) => op.bounds.minY));
          const collageMaxY = Math.max(...collageOps.map((op) => op.bounds.maxY));
          expect(hudFill!.bounds.maxY).toBeLessThan(collageMinY);
          expect(collageMaxY).toBeLessThanOrEqual(height * 0.82);
        }
      }

      // Outro card right-edge safe zone & centering
      const project = makeProject();
      const outroMock = createMockCanvas2DContext();
      const outroFrame: FrameState = {
        timeMs: 28_000,
        totalDurationMs: 30_000,
        overallProgress: 0.95,
        currentDateMs: Date.parse('2025-06-20T18:00:00Z'),
        camera: { center: [13.5, 41.2], zoom: 6, pitch: 24, bearing: 0 },
        revealedLegs: [],
        introOpacity: 0,
        outroState: {
          opacity: 1,
          revealProgress: 1,
          stats: { totalKm: 265, days: 7, stops: 2, photos: 4 },
        },
        activeStopIndex: 1,
        segmentType: 'outro',
      };
      drawFrameOverlay(outroMock.ctx, width, height, project, outroFrame, null, new Map());

      const cardCandidates = outroMock.pathOps.filter(
        (op) =>
          op.op === 'fill' &&
          op.fillStyle === palette.hudBg &&
          op.bounds.minY > height * 0.45 &&
          op.bounds.maxX - op.bounds.minX > width * 0.5
      );
      expect(cardCandidates.length).toBe(1);
      const card = cardCandidates[0];
      expect(card.bounds.maxX).toBeLessThanOrEqual(width * 0.84);
      expect(card.bounds.maxY).toBeLessThanOrEqual(height * 0.82);

      const cardCx = (card.bounds.minX + card.bounds.maxX) / 2;
      const titleText = outroMock.texts.find((t) => t.text === project.title);
      const subtitleText = outroMock.texts.find((t) => t.text === project.subtitle);
      expect(titleText).toBeDefined();
      expect(subtitleText).toBeDefined();
      expect(Math.abs(titleText!.x - cardCx)).toBeLessThanOrEqual(1);
      expect(Math.abs(subtitleText!.x - cardCx)).toBeLessThanOrEqual(1);
    }
  });

  it('shows Origin → Destination transit label in Timeline HUD during mid-leg frames', () => {
    const project = makeProject();
    const mockExplicit = createMockCanvas2DContext();
    const legFrameWithLabel: FrameState = {
      timeMs: 14_000,
      totalDurationMs: 30_000,
      overallProgress: 0.47,
      currentDateMs: Date.parse('2025-06-17T02:00:00Z'),
      camera: { center: [13.5, 41.2], zoom: 7, pitch: 38, bearing: 0 },
      revealedLegs: [{ legId: 'leg-1', progress: 0.5 }],
      activeTransport: { mode: 'bus', position: [13.5, 41.2], bearingDeg: 135 },
      introOpacity: 0,
      activeStopIndex: 0,
      segmentType: 'leg',
      fromStopName: 'Rome',
      toStopName: 'Positano',
      activeLegLabel: 'Rome → Positano',
    };

    drawFrameOverlay(mockExplicit.ctx, 1920, 1080, project, legFrameWithLabel, null, new Map());
    expect(mockExplicit.texts.some((t) => t.text === 'Rome → Positano')).toBe(true);
    expect(mockExplicit.texts.some((t) => t.text === 'Rome, Italy')).toBe(false);

    // Fallback when activeLegLabel is omitted on FrameState
    const mockFallback = createMockCanvas2DContext();
    const legFrameWithoutLabel: FrameState = {
      ...legFrameWithLabel,
      activeLegLabel: undefined,
      fromStopName: undefined,
      toStopName: undefined,
    };
    drawFrameOverlay(mockFallback.ctx, 1920, 1080, project, legFrameWithoutLabel, null, new Map());
    expect(mockFallback.texts.some((t) => t.text === 'Rome → Positano')).toBe(true);
  });

  it('draws a distinct coach silhouette for bus legs compared to car legs', () => {
    const projected: ProjectedFrameGeometry = {
      upcomingLegs: [],
      revealedLegs: [],
      stopPoints: [
        { x: 200, y: 200 },
        { x: 800, y: 800 },
      ],
      transportPoint: { x: 500, y: 500 },
    };

    const renderMode = (mode: 'bus' | 'car') => {
      const project = makeProject();
      project.legs[0].transportMode = mode;
      const mock = createMockCanvas2DContext();
      const frame: FrameState = {
        timeMs: 14_000,
        totalDurationMs: 30_000,
        overallProgress: 0.47,
        currentDateMs: Date.parse('2025-06-17T02:00:00Z'),
        camera: { center: [13.5, 41.2], zoom: 7, pitch: 38, bearing: 0 },
        revealedLegs: [{ legId: 'leg-1', progress: 0.5 }],
        activeTransport: { mode, position: [13.5, 41.2], bearingDeg: 135 },
        introOpacity: 0,
        activeStopIndex: 0,
        segmentType: 'leg',
        activeLegLabel: 'Rome → Positano',
      };
      drawFrameOverlay(mock.ctx, 1080, 1920, project, frame, projected, new Map());
      // Glyph strokes are white (#ffffff) centered around (500, 500) excluding the circular badge border (which has 1 arc)
      return mock.pathOps.filter(
        (op) =>
          op.op === 'stroke' &&
          op.strokeStyle === '#ffffff' &&
          op.arcs.length === 0 &&
          op.bounds.minX > 460 &&
          op.bounds.maxX < 540 &&
          op.bounds.minY > 460 &&
          op.bounds.maxY < 540
      );
    };

    const busStrokes = renderMode('bus');
    const carStrokes = renderMode('car');

    expect(busStrokes.length).toBe(2);
    expect(carStrokes.length).toBe(2);

    // Bus body is taller (coach height 1.04*r) than car body (sedan height 0.72*r)
    const busBodyH = busStrokes[0].bounds.maxY - busStrokes[0].bounds.minY;
    const carBodyH = carStrokes[0].bounds.maxY - carStrokes[0].bounds.minY;
    expect(busBodyH).toBeGreaterThan(carBodyH * 1.25);

    // Bus second stroke has 3 line segments (belt + 2 mullions = 6 points) vs car's 4-point roofline
    expect(busStrokes[1].points.length).toBe(6);
    expect(carStrokes[1].points.length).toBe(4);
  });

  it('keeps Film Strip captions cleanly between photo clips and bottom sprockets across all aspect ratios', () => {
    const viewports: Array<[number, number]> = [
      [1920, 1080],
      [1080, 1080],
      [1080, 1920],
      [720, 1280],
      [390, 844],
    ];

    for (const [width, height] of viewports) {
      for (const photoCount of [1, 2, 3, 4]) {
        const project = makeProject();
        const mock = createMockCanvas2DContext();
        const frame: FrameState = {
          timeMs: 5000,
          totalDurationMs: 30_000,
          overallProgress: 0.2,
          currentDateMs: Date.parse('2025-06-15T12:00:00Z'),
          camera: { center: [12.4964, 41.9028], zoom: 10, pitch: 48, bearing: 0 },
          revealedLegs: [],
          activeCollage: {
            stopId: 'stop-rome',
            stopName: 'Rome',
            region: 'Italy',
            dateLabel: 'Jun 14 – Jun 16',
            layout: 'film-strip',
            photoIds: ['p1', 'p2', 'p3', 'p4'].slice(0, photoCount),
            phase: 'hold',
            phaseProgress: 0.5,
            overallStopProgress: 0.5,
          },
          introOpacity: 0,
          activeStopIndex: 0,
          segmentType: 'stop',
        };

        drawFrameOverlay(mock.ctx, width, height, project, frame, null, makeBitmapMap(photoCount));

        const caption = mock.texts.find((t) => t.text === 'ROME // JUN 14 – JUN 16');
        expect(caption).toBeDefined();
        expect(caption!.maxWidth).toBeGreaterThan(0);

        const captionTop = caption!.y - caption!.fontPx / 2;
        const captionBottom = caption!.y + caption!.fontPx / 2;

        const photoClips = mock.pathOps.filter((op) => op.op === 'clip');
        expect(photoClips).toHaveLength(photoCount);
        const maxPhotoClipBottom = Math.max(...photoClips.map((op) => op.bounds.maxY));

        const sprockets = mock.pathOps.filter(
          (op) => op.op === 'fill' && op.fillStyle === 'rgba(255, 255, 255, 0.22)'
        );
        expect(sprockets.length).toBeGreaterThan(2);
        const bottomSprockets = sprockets.filter((op) => op.bounds.minY > caption!.y);
        expect(bottomSprockets.length).toBeGreaterThan(0);
        const minBottomSprocketTop = Math.min(...bottomSprockets.map((op) => op.bounds.minY));

        expect(captionTop).toBeGreaterThan(maxPhotoClipBottom);
        expect(captionBottom).toBeLessThan(minBottomSprocketTop);
      }
    }
  });

  it('uses high-opacity HUD backgrounds across all MAP_THEMES and legible attribution pills', () => {
    for (const theme of Object.values(MAP_THEMES)) {
      const match = /rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/.exec(theme.hudBg);
      expect(match).not.toBeNull();
      const alpha = Number(match![1]);
      expect(alpha).toBeGreaterThanOrEqual(0.94);
    }

    const project = makeProject();
    const mock = createMockCanvas2DContext();
    const frame: FrameState = {
      timeMs: 5000,
      totalDurationMs: 30_000,
      overallProgress: 0.2,
      currentDateMs: Date.parse('2025-06-15T12:00:00Z'),
      camera: { center: [12.4964, 41.9028], zoom: 10, pitch: 48, bearing: 0 },
      revealedLegs: [],
      introOpacity: 0,
      activeStopIndex: 0,
      segmentType: 'stop',
    };
    drawFrameOverlay(mock.ctx, 1920, 1080, project, frame, null, new Map());

    const attrFill = mock.pathOps.find(
      (op) =>
        op.op === 'fill' &&
        op.fillStyle === MAP_THEMES['clean-light'].hudBg &&
        op.bounds.minY > 900
    );
    expect(attrFill).toBeDefined();
    expect(attrFill!.globalAlpha).toBeGreaterThanOrEqual(0.88);
  });

  it('bounds Outro metric values and labels with column maxWidth for large distances', () => {
    for (const [width, height] of [
      [1920, 1080],
      [1280, 720],
      [850, 1000],
      [390, 844],
    ] as const) {
      const project = makeProject();
      const mock = createMockCanvas2DContext();
      const frame: FrameState = {
        timeMs: 28_000,
        totalDurationMs: 30_000,
        overallProgress: 0.95,
        currentDateMs: Date.parse('2025-06-20T18:00:00Z'),
        camera: { center: [13.5, 41.2], zoom: 6, pitch: 24, bearing: 0 },
        revealedLegs: [],
        introOpacity: 0,
        outroState: {
          opacity: 1,
          revealProgress: 1,
          stats: { totalKm: 123456, days: 30, stops: 12, photos: 48 },
        },
        activeStopIndex: 1,
        segmentType: 'outro',
      };
      drawFrameOverlay(mock.ctx, width, height, project, frame, null, new Map());

      const card = mock.pathOps.find(
        (op) =>
          op.op === 'fill' &&
          op.fillStyle === MAP_THEMES['clean-light'].hudBg &&
          op.bounds.minY > height * 0.45 &&
          op.bounds.maxX - op.bounds.minX > width * 0.25
      );
      expect(card).toBeDefined();
      const cardW = card!.bounds.maxX - card!.bounds.minX;
      const colW = cardW / 4;

      const distValue = mock.texts.find((t) => t.text === '123,456');
      const distLabel = mock.texts.find((t) => t.text === 'KM');
      expect(distValue).toBeDefined();
      expect(distLabel).toBeDefined();
      expect(distValue!.maxWidth).toBeGreaterThan(0);
      expect(distValue!.maxWidth).toBeLessThan(colW);
      expect(distLabel!.maxWidth).toBeGreaterThan(0);
      expect(distLabel!.maxWidth).toBeLessThan(colW);
    }
  });
});
