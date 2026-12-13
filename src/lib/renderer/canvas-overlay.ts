import type { Map as MapLibreMap } from 'maplibre-gl';
import { getVisualLegPath } from '@/lib/geo/curve';
import { haversineKm, lerpGeo, slicePolyline } from '@/lib/geo/math';
import {
  DEFAULT_LOCALE,
  formatNumber,
  getIntlLocale,
  getMessages,
  type Locale,
} from '@/lib/i18n';
import { getMapThemePalette, type MapThemePalette } from '@/lib/map/styles';
import { countUniqueStops } from '@/lib/utils/trip-format';
import type { FrameState } from '@/types/render';
import type { GeoPoint, TransportMode, TripProject } from '@/types/trip';
import {
  computeOverlayScale,
  drawActiveCollage,
  drawRoundedRectPath,
  type Canvas2DContext,
  type LoadedBitmapMap,
} from './collage-layouts';

export interface ProjectedFrameGeometry {
  /** Interleaved screen coordinates [x0, y0, x1, y1, ...]; NaN marks a horizon break */
  upcomingLegs: Float32Array[];
  /** Interleaved screen coordinates for revealed/completed route legs */
  revealedLegs: Float32Array[];
  /** Projected stop screen positions indexed identically to project.stops */
  stopPoints: Array<{ x: number; y: number } | null>;
  transportPoint?: { x: number; y: number };
  activeCollagePin?: { x: number; y: number };
}

function isProjectedGeometry(
  source: MapLibreMap | ProjectedFrameGeometry | null
): source is ProjectedFrameGeometry {
  return source !== null && 'upcomingLegs' in source && Array.isArray(source.upcomingLegs);
}

function formatHudDate(ms: number, locale: Locale): string {
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return new Intl.DateTimeFormat(getIntlLocale(locale), {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(safeMs))
    .toUpperCase();
}

/**
 * Densify any sparse geographic path so perspective projection over a tilted 3D camera
 * stays silky-smooth without straight-line chord artifacts.
 */
function densifyGeoPath(path: GeoPoint[], maxSegmentKm = 35): GeoPoint[] {
  if (path.length < 2) return path;
  const out: GeoPoint[] = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const dist = haversineKm(a, b);
    if (dist > maxSegmentKm) {
      const steps = Math.min(24, Math.ceil(dist / maxSegmentKm));
      for (let k = 1; k < steps; k++) {
        out.push(lerpGeo(a, b, k / steps));
      }
    }
    out.push(b);
  }
  return out;
}

/**
 * Pre-densify all visual curved legs once before rendering a sequence of frames.
 */
export function precomputeDenseVisualLegs(project: TripProject): GeoPoint[][] {
  return project.legs.map((leg) => densifyGeoPath(getVisualLegPath(leg, project.legs)));
}

function projectDensePathToBuffer(
  map: MapLibreMap,
  dense: GeoPoint[],
  width: number,
  height: number
): Float32Array {
  if (dense.length < 2) return new Float32Array(0);
  const maxBound = Math.max(width, height) * 4;
  const coords = new Float32Array(dense.length * 2);
  for (let i = 0; i < dense.length; i++) {
    const p = dense[i];
    const pt = map.project([p.lng, p.lat]);
    const valid =
      Number.isFinite(pt.x) &&
      Number.isFinite(pt.y) &&
      Math.abs(pt.x) < maxBound &&
      Math.abs(pt.y) < maxBound;
    coords[i * 2] = valid ? pt.x : Number.NaN;
    coords[i * 2 + 1] = valid ? pt.y : Number.NaN;
  }
  return coords;
}

/**
 * Project all dynamic map-anchored geometry for a single frame on the main thread
 * so Canvas2D compositing and WebCodecs encoding can run completely off-thread in a Worker.
 */
export function projectFrameGeometry(
  map: MapLibreMap,
  width: number,
  height: number,
  project: TripProject,
  frame: FrameState,
  precomputedDenseLegs?: GeoPoint[][]
): ProjectedFrameGeometry {
  const denseLegs = precomputedDenseLegs ?? precomputeDenseVisualLegs(project);
  const upcomingLegs: Float32Array[] = [];
  const revealedLegs: Float32Array[] = [];
  const progressByLeg = new Map(frame.revealedLegs.map((r) => [r.legId, r.progress]));

  for (let i = 0; i < project.legs.length; i++) {
    const leg = project.legs[i];
    const dense = denseLegs[i] ?? [];
    upcomingLegs.push(projectDensePathToBuffer(map, dense, width, height));

    const progress = progressByLeg.get(leg.id) ?? 0;
    if (progress > 0.001 && dense.length >= 2) {
      const sliced = progress >= 0.999 ? dense : slicePolyline(dense, progress);
      if (sliced.length >= 2) {
        revealedLegs.push(projectDensePathToBuffer(map, sliced, width, height));
      }
    }
  }

  const stopPoints: Array<{ x: number; y: number } | null> = project.stops.map((stop) => {
    const pt = map.project([stop.center.lng, stop.center.lat]);
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
    return { x: pt.x, y: pt.y };
  });

  let transportPoint: { x: number; y: number } | undefined;
  if (frame.activeTransport) {
    const pt = map.project(frame.activeTransport.position);
    if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
      transportPoint = { x: pt.x, y: pt.y };
    }
  }

  let activeCollagePin: { x: number; y: number } | undefined;
  if (frame.activeCollage) {
    const pin = stopPoints[frame.activeStopIndex];
    if (pin) activeCollagePin = pin;
  }

  return {
    upcomingLegs,
    revealedLegs,
    stopPoints,
    transportPoint,
    activeCollagePin,
  };
}

/**
 * Trace a pre-projected screen coordinate Float32Array ([x0, y0, ...]) into Canvas2D.
 */
function traceProjectedBuffer(ctx: Canvas2DContext, coords: Float32Array): boolean {
  if (coords.length < 4) return false;
  ctx.beginPath();
  let penDown = false;
  let drewAny = false;

  for (let i = 0; i < coords.length; i += 2) {
    const x = coords[i];
    const y = coords[i + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      penDown = false;
      continue;
    }
    if (!penDown) {
      ctx.moveTo(x, y);
      penDown = true;
    } else {
      ctx.lineTo(x, y);
      drewAny = true;
    }
  }
  return drewAny;
}

/**
 * Draw upcoming dashed itinerary legs, glowing revealed route lines, and stop pins
 * directly on Canvas2D using pre-projected screen geometry.
 * Eliminates all per-frame GeoJSON worker updates so MapLibre's `areTilesLoaded()`
 * strictly tracks basemap vector tiles with zero stalls.
 */
function drawProjectedRoutesAndPins(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  project: TripProject,
  frame: FrameState,
  projected: ProjectedFrameGeometry,
  palette: MapThemePalette
): void {
  const s = computeOverlayScale(width, height);

  // 1. Upcoming dashed curved route lines
  ctx.save();
  ctx.strokeStyle = palette.routeUpcoming;
  ctx.lineWidth = Math.max(2, 4 * s);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([10 * s, 10 * s]);
  for (const coords of projected.upcomingLegs) {
    if (traceProjectedBuffer(ctx, coords)) {
      ctx.stroke();
    }
  }
  ctx.restore();

  // 2. Revealed / completed animated curved route lines (glow + solid core)
  for (const coords of projected.revealedLegs) {
    if (coords.length < 4) continue;

    // Outer soft glow
    ctx.save();
    ctx.strokeStyle = palette.routeGlow;
    ctx.lineWidth = Math.max(6, 15 * s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (traceProjectedBuffer(ctx, coords)) {
      ctx.stroke();
    }
    ctx.restore();

    // Crisp solid route trail
    ctx.save();
    ctx.strokeStyle = palette.routePrimary;
    ctx.lineWidth = Math.max(2.5, 5.5 * s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (traceProjectedBuffer(ctx, coords)) {
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Stop pins (draw unvisited -> visited -> active last so shared round-trip pins never mask active halo)
  const pulse = 0.5 + 0.5 * Math.sin((frame.timeMs / 450) * Math.PI);
  const pinOrder = project.stops
    .map((_, i) => ({
      i,
      visited: i <= frame.activeStopIndex || frame.segmentType === 'outro',
      isActive: i === frame.activeStopIndex && frame.segmentType === 'stop',
    }))
    .sort((a, b) => {
      const rankA = a.isActive ? 2 : a.visited ? 1 : 0;
      const rankB = b.isActive ? 2 : b.visited ? 1 : 0;
      return rankA - rankB || a.i - b.i;
    });

  for (const { i, visited, isActive } of pinOrder) {
    const pt = projected.stopPoints[i];
    if (!pt || pt.x < -80 || pt.x > width + 80 || pt.y < -80 || pt.y > height + 80) continue;

    ctx.save();
    if (isActive) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, (18 + pulse * 6) * s, 0, Math.PI * 2);
      ctx.fillStyle = palette.routeGlow;
      ctx.globalAlpha = 0.55 - pulse * 0.2;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, (isActive ? 10 : 7.5) * s, 0, Math.PI * 2);
    ctx.fillStyle = visited ? palette.pinFill : palette.pinStroke;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 8 * s;
    ctx.fill();
    ctx.shadowColor = 'transparent';

    ctx.strokeStyle = palette.pinStroke;
    ctx.lineWidth = 3.5 * s;
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Draw crisp OS-independent vector transport icons (no blurry/missing emoji fonts!).
 */
function drawTransportGlyph(
  ctx: Canvas2DContext,
  mode: TransportMode,
  radius: number,
  color: string
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = radius * 0.16;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const r = radius * 0.56;

  if (mode === 'flight') {
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.15);
    ctx.lineTo(r * 0.22, -r * 0.25);
    ctx.lineTo(r * 1.05, r * 0.18);
    ctx.lineTo(r * 1.05, r * 0.42);
    ctx.lineTo(r * 0.22, r * 0.22);
    ctx.lineTo(r * 0.2, r * 0.78);
    ctx.lineTo(r * 0.52, r * 1.0);
    ctx.lineTo(r * 0.52, r * 1.12);
    ctx.lineTo(0, r * 0.96);
    ctx.lineTo(-r * 0.52, r * 1.12);
    ctx.lineTo(-r * 0.52, r * 1.0);
    ctx.lineTo(-r * 0.2, r * 0.78);
    ctx.lineTo(-r * 0.22, r * 0.22);
    ctx.lineTo(-r * 1.05, r * 0.42);
    ctx.lineTo(-r * 1.05, r * 0.18);
    ctx.lineTo(-r * 0.22, -r * 0.25);
    ctx.closePath();
    ctx.fill();
  } else if (mode === 'train') {
    drawRoundedRectPath(ctx, -r * 0.65, -r * 0.85, r * 1.3, r * 1.4, r * 0.32);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.58, -r * 0.1);
    ctx.lineTo(r * 0.58, -r * 0.1);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-r * 0.28, r * 0.24, r * 0.12, 0, Math.PI * 2);
    ctx.arc(r * 0.28, r * 0.24, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-r * 0.45, r * 0.58);
    ctx.lineTo(-r * 0.72, r * 0.95);
    ctx.moveTo(r * 0.45, r * 0.58);
    ctx.lineTo(r * 0.72, r * 0.95);
    ctx.stroke();
  } else if (mode === 'car') {
    drawRoundedRectPath(ctx, -r * 0.85, -r * 0.25, r * 1.7, r * 0.72, r * 0.22);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.58, -r * 0.25);
    ctx.lineTo(-r * 0.36, -r * 0.72);
    ctx.lineTo(r * 0.36, -r * 0.72);
    ctx.lineTo(r * 0.58, -r * 0.25);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-r * 0.45, r * 0.58, r * 0.18, 0, Math.PI * 2);
    ctx.arc(r * 0.45, r * 0.58, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
  } else if (mode === 'bus') {
    drawRoundedRectPath(ctx, -r * 0.9, -r * 0.62, r * 1.8, r * 1.04, r * 0.22);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.84, -r * 0.02);
    ctx.lineTo(r * 0.84, -r * 0.02);
    ctx.moveTo(-r * 0.25, -r * 0.56);
    ctx.lineTo(-r * 0.25, -r * 0.02);
    ctx.moveTo(r * 0.3, -r * 0.56);
    ctx.lineTo(r * 0.3, -r * 0.02);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-r * 0.52, r * 0.58, r * 0.19, 0, Math.PI * 2);
    ctx.arc(r * 0.52, r * 0.58, r * 0.19, 0, Math.PI * 2);
    ctx.fill();
  } else if (mode === 'ferry') {
    ctx.beginPath();
    ctx.moveTo(-r * 0.85, r * 0.15);
    ctx.lineTo(r * 0.85, r * 0.15);
    ctx.lineTo(r * 0.58, r * 0.72);
    ctx.lineTo(-r * 0.58, r * 0.72);
    ctx.closePath();
    ctx.stroke();
    drawRoundedRectPath(ctx, -r * 0.45, -r * 0.55, r * 0.9, r * 0.7, r * 0.12);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(0, -r * 0.58, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.25);
    ctx.lineTo(0, r * 0.25);
    ctx.lineTo(-r * 0.42, r * 0.88);
    ctx.moveTo(0, r * 0.25);
    ctx.lineTo(r * 0.42, r * 0.88);
    ctx.moveTo(-r * 0.42, -r * 0.02);
    ctx.lineTo(r * 0.42, -r * 0.02);
    ctx.stroke();
  }

  ctx.restore();
}

function drawTimelineHud(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  project: TripProject,
  frame: FrameState,
  palette: MapThemePalette,
  locale: Locale
): void {
  const s = computeOverlayScale(width, height);
  const ratio = width / Math.max(1, height);
  const isVertical = ratio <= 0.85;
  const isSquare = ratio > 0.85 && ratio <= 1.25;

  const hudW = isVertical
    ? width * 0.84
    : isSquare
      ? width * 0.72
      : Math.min(width * 0.42, 760 * s);
  const hudH = 96 * s;
  const hudX = (width - hudW) / 2;
  const hudY = isVertical ? height * 0.11 : 24 * s;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.22)';
  ctx.shadowBlur = 24 * s;
  ctx.shadowOffsetY = 8 * s;
  drawRoundedRectPath(ctx, hudX, hudY, hudW, hudH, 24 * s);
  ctx.fillStyle = palette.hudBg;
  ctx.fill();
  ctx.shadowColor = 'transparent';

  ctx.strokeStyle = palette.hudBorder;
  ctx.lineWidth = 1.5 * s;
  ctx.stroke();

  const activeStop = project.stops[Math.max(0, frame.activeStopIndex)];
  const padX = 28 * s;
  const dateText = formatHudDate(frame.currentDateMs, locale);
  const dateFont = `700 ${Math.round(20 * s)}px "JetBrains Mono", monospace`;
  ctx.font = dateFont;
  const dateW = ctx.measureText(dateText).width;
  const titleMaxW = Math.max(hudW * 0.48, hudW - padX * 2 - dateW - 18 * s);

  let legLabel: string | undefined;
  if (frame.segmentType === 'leg') {
    if (frame.activeLegLabel) {
      legLabel = frame.activeLegLabel;
    } else {
      const leg = project.legs[frame.activeStopIndex];
      const fromStop =
        (leg ? project.stops.find((st) => st.id === leg.fromStopId) : undefined) ??
        project.stops[frame.activeStopIndex];
      const toStop =
        (leg ? project.stops.find((st) => st.id === leg.toStopId) : undefined) ??
        project.stops[frame.activeStopIndex + 1];
      if (fromStop && toStop) {
        legLabel = `${fromStop.name} → ${toStop.name}`;
      }
    }
  }

  ctx.fillStyle = palette.hudText;
  ctx.font = `700 ${Math.round(26 * s)}px "Space Grotesk", system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const stopTitle = legLabel
    ? legLabel
    : activeStop
      ? activeStop.region
        ? `${activeStop.name}, ${activeStop.region}`
        : activeStop.name
      : project.title;
  ctx.fillText(stopTitle, hudX + padX, hudY + 34 * s, titleMaxW);

  ctx.fillStyle = palette.accent;
  ctx.font = dateFont;
  ctx.textAlign = 'right';
  ctx.fillText(dateText, hudX + hudW - padX, hudY + 34 * s);

  const barX = hudX + padX;
  const barY = hudY + 68 * s;
  const barW = hudW - padX * 2;
  const barH = 8 * s;

  drawRoundedRectPath(ctx, barX, barY - barH / 2, barW, barH, barH / 2);
  ctx.fillStyle = palette.hudBorder;
  ctx.fill();

  const fillW = Math.max(barH, barW * frame.overallProgress);
  drawRoundedRectPath(ctx, barX, barY - barH / 2, fillW, barH, barH / 2);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  const count = project.stops.length;
  for (let i = 0; i < count; i++) {
    const frac = count === 1 ? 0.5 : i / (count - 1);
    const dotX = barX + barW * frac;
    const reached = i <= frame.activeStopIndex;
    ctx.beginPath();
    ctx.arc(dotX, barY, (reached ? 7 : 5) * s, 0, Math.PI * 2);
    ctx.fillStyle = reached ? palette.accent : palette.cardBg;
    ctx.fill();
    ctx.strokeStyle = palette.cardBg;
    ctx.lineWidth = 2.5 * s;
    ctx.stroke();
  }

  ctx.restore();
}

function drawIntroCard(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  project: TripProject,
  opacity: number,
  palette: MapThemePalette,
  locale: Locale
): void {
  if (opacity <= 0.01) return;
  const s = computeOverlayScale(width, height);
  const t = getMessages(locale);

  ctx.save();
  ctx.globalAlpha = opacity;

  const grad = ctx.createRadialGradient(
    width / 2,
    height / 2,
    width * 0.08,
    width / 2,
    height / 2,
    Math.max(width, height) * 0.6
  );
  grad.addColorStop(0, 'rgba(9, 13, 22, 0.58)');
  grad.addColorStop(1, 'rgba(9, 13, 22, 0.15)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  const pillText = t.videoOverlay.introPill(countUniqueStops(project.stops), project.photos.length);
  ctx.font = `700 ${Math.round(22 * s)}px "JetBrains Mono", monospace`;
  const pillW = ctx.measureText(pillText).width + 48 * s;
  const pillH = 48 * s;
  drawRoundedRectPath(ctx, (width - pillW) / 2, height * 0.42 - pillH - 22 * s, pillW, pillH, 24 * s);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, width / 2, height * 0.42 - pillH / 2 - 22 * s);

  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 24 * s;
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${Math.round(74 * s)}px "Space Grotesk", system-ui, sans-serif`;
  ctx.fillText(project.title, width / 2, height * 0.46, width * 0.86);

  if (project.subtitle) {
    ctx.font = `600 ${Math.round(30 * s)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
    ctx.fillText(project.subtitle, width / 2, height * 0.46 + 68 * s, width * 0.8);
  }

  ctx.restore();
}

function drawOutroStatsCard(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  project: TripProject,
  frame: FrameState,
  palette: MapThemePalette,
  locale: Locale
): void {
  const outro = frame.outroState;
  if (!outro || outro.opacity <= 0.01) return;
  const t = getMessages(locale);

  const s = computeOverlayScale(width, height);
  const ratio = width / Math.max(1, height);
  const isVertical = ratio <= 0.85;
  const isSquare = ratio > 0.85 && ratio <= 1.25;
  const cardW = isVertical
    ? width * 0.78
    : isSquare
      ? width * 0.68
      : Math.min(width * 0.42, 740 * s);
  const cardH = 250 * s;
  const cardX = isVertical ? width * 0.05 : (width - cardW) / 2;
  const cardY = isVertical ? Math.min(height * 0.62, height * 0.8 - cardH) : height - cardH - 72 * s;
  const cardCx = cardX + cardW / 2;

  ctx.save();
  ctx.globalAlpha = outro.opacity;

  ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
  ctx.shadowBlur = 32 * s;
  ctx.shadowOffsetY = 12 * s;
  drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 30 * s);
  ctx.fillStyle = palette.hudBg;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = palette.hudBorder;
  ctx.lineWidth = 2 * s;
  ctx.stroke();

  ctx.fillStyle = palette.hudText;
  ctx.font = `800 ${Math.round(34 * s)}px "Space Grotesk", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(project.title, cardCx, cardY + 52 * s, cardW - 48 * s);

  if (project.subtitle) {
    ctx.fillStyle = palette.hudSubtext;
    ctx.font = `600 ${Math.round(20 * s)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillText(project.subtitle, cardCx, cardY + 90 * s, cardW - 48 * s);
  }

  const distVal =
    project.settings.distanceUnit === 'mi'
      ? Math.round(outro.stats.totalKm * 0.621371)
      : outro.stats.totalKm;
  const distUnit = project.settings.distanceUnit.toUpperCase();
  const countUp = outro.revealProgress;

  const metrics = [
    { value: formatNumber(Math.round(distVal * countUp), locale), label: distUnit },
    { value: `${Math.max(1, Math.round(outro.stats.days * countUp))}`, label: t.videoOverlay.statDays },
    { value: `${Math.max(1, Math.round(outro.stats.stops * countUp))}`, label: t.videoOverlay.statStops },
    {
      value: outro.stats.photos <= 0 ? '0' : `${Math.max(1, Math.round(outro.stats.photos * countUp))}`,
      label: t.videoOverlay.statPhotos,
    },
  ];

  const colW = (cardW - 48 * s) / 4;
  const metricMaxW = Math.max(1, colW - 6 * s);
  metrics.forEach((m, idx) => {
    const mx = cardX + 24 * s + colW * idx + colW / 2;
    ctx.fillStyle = palette.accent;
    ctx.font = `800 ${Math.round(44 * s)}px "Space Grotesk", system-ui, sans-serif`;
    ctx.fillText(m.value, mx, cardY + 168 * s, metricMaxW);

    ctx.fillStyle = palette.hudSubtext;
    ctx.font = `700 ${Math.round(16 * s)}px "JetBrains Mono", monospace`;
    ctx.fillText(m.label, mx, cardY + 212 * s, metricMaxW);
  });

  ctx.restore();
}

function drawAttribution(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  palette: MapThemePalette
): void {
  const s = computeOverlayScale(width, height);
  const text = '© OpenStreetMap  •  Triplapse';
  ctx.save();
  ctx.font = `600 ${Math.round(17 * s)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const tw = ctx.measureText(text).width;
  const padX = 16 * s;
  const pillW = tw + padX * 2;
  const pillH = 34 * s;
  const x = 28 * s;
  const y = height - pillH - 28 * s;

  drawRoundedRectPath(ctx, x, y, pillW, pillH, 17 * s);
  ctx.fillStyle = palette.hudBg;
  ctx.globalAlpha = 0.9;
  ctx.fill();

  ctx.globalAlpha = 0.9;
  ctx.fillStyle = palette.hudText;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX, y + pillH / 2);
  ctx.restore();
}

/**
 * Draw the complete synchronized Canvas2D overlay (projected 3D routes, stop pins & labels,
 * transport badge, Stop Photo Collage, Timeline HUD, Intro/Outro cards, and attribution).
 * Used identically for both live preview AND deterministic WebCodecs MP4 export.
 */
export function drawFrameOverlay(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  project: TripProject,
  frame: FrameState,
  mapOrProjected: MapLibreMap | ProjectedFrameGeometry | null,
  bitmaps: LoadedBitmapMap,
  options?: { clearFirst?: boolean; locale?: Locale }
): void {
  if (options?.clearFirst) {
    ctx.clearRect(0, 0, width, height);
  }

  const locale = options?.locale ?? DEFAULT_LOCALE;
  const palette = getMapThemePalette(project.settings.mapTheme);
  const s = computeOverlayScale(width, height);
  const projected =
    mapOrProjected === null
      ? null
      : isProjectedGeometry(mapOrProjected)
        ? mapOrProjected
        : projectFrameGeometry(mapOrProjected, width, height, project, frame);

  // 1. Projected 3D route polylines & stop pins (pure Canvas2D — zero MapLibre GeoJSON stalls)
  if (projected) {
    drawProjectedRoutesAndPins(ctx, width, height, project, frame, projected, palette);
  }

  // 2. Projected Stop Labels on the map (for visited stops; deduplicate overlapping round-trip pins)
  if (projected) {
    ctx.save();
    const drawnLabels: Array<{ x: number; y: number }> = [];
    // Draw active stop label first so it always wins if start & return share the same city
    const indices: number[] = [];
    for (let i = 0; i < project.stops.length; i++) {
      if (i > frame.activeStopIndex && frame.segmentType !== 'outro') continue;
      if (i === frame.activeStopIndex) indices.unshift(i);
      else indices.push(i);
    }

    for (const i of indices) {
      const stop = project.stops[i];
      const pt = projected.stopPoints[i];
      if (!pt || pt.x < -60 || pt.x > width + 60 || pt.y < -40 || pt.y > height + 40) continue;

      // Skip if another label was already drawn right on top of this screen point (e.g., same start & return city)
      if (drawnLabels.some((d) => Math.hypot(d.x - pt.x, d.y - pt.y) < 36 * s)) {
        continue;
      }
      drawnLabels.push({ x: pt.x, y: pt.y });

      const isCurrent = i === frame.activeStopIndex && frame.segmentType === 'stop';
      ctx.font = `${isCurrent ? 700 : 600} ${Math.round((isCurrent ? 23 : 19) * s)}px "Space Grotesk", system-ui, sans-serif`;
      const label = stop.name;
      const tw = ctx.measureText(label).width;
      const pillW = tw + 24 * s;
      const pillH = 34 * s;
      const px = pt.x - pillW / 2;
      const py = pt.y + 18 * s;

      drawRoundedRectPath(ctx, px, py, pillW, pillH, 17 * s);
      ctx.fillStyle = isCurrent ? palette.accent : palette.hudBg;
      ctx.shadowColor = 'rgba(0,0,0,0.22)';
      ctx.shadowBlur = 10 * s;
      ctx.fill();
      ctx.shadowColor = 'transparent';

      ctx.fillStyle = isCurrent ? '#ffffff' : palette.hudText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pt.x, py + pillH / 2 + 1 * s);
    }
    ctx.restore();
  }

  // 3. Active Transport Badge projected cleanly onto route tip
  if (frame.activeTransport && projected?.transportPoint) {
    const pt = projected.transportPoint;
    const radius = 26 * s;
    ctx.save();
    ctx.translate(pt.x, pt.y);

    ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
    ctx.shadowBlur = 16 * s;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();
    ctx.shadowColor = 'transparent';

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3.5 * s;
    ctx.stroke();

    if (frame.activeTransport.mode === 'flight') {
      const relativeHeading = frame.activeTransport.bearingDeg - frame.camera.bearing;
      ctx.rotate((relativeHeading * Math.PI) / 180);
    }

    drawTransportGlyph(ctx, frame.activeTransport.mode, radius, '#ffffff');
    ctx.restore();
  }

  // 4. Active Stop Collage Popup
  if (frame.activeCollage) {
    drawActiveCollage(
      ctx,
      width,
      height,
      frame.activeCollage,
      bitmaps,
      palette,
      projected?.activeCollagePin
    );
  }

  // 5. Top Timeline HUD
  if (project.settings.showTimelineHud && frame.introOpacity < 0.85) {
    ctx.save();
    ctx.globalAlpha = 1 - frame.introOpacity;
    drawTimelineHud(ctx, width, height, project, frame, palette, locale);
    ctx.restore();
  }

  // 6. Intro Title Card
  if (project.settings.showIntro && frame.introOpacity > 0.01) {
    drawIntroCard(ctx, width, height, project, frame.introOpacity, palette, locale);
  }

  // 7. Outro Trip Stats Card
  if (project.settings.showOutroStats && frame.outroState) {
    drawOutroStatsCard(ctx, width, height, project, frame, palette, locale);
  }

  // 8. Attribution Watermark
  drawAttribution(ctx, width, height, palette);
}
