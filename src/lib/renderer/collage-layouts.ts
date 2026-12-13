import { clamp01, easeInCubic, easeOutBack, lerp } from '@/lib/animation/easing';
import type { MapThemePalette } from '@/lib/map/styles';
import type { ActiveCollageState } from '@/types/render';

export type Canvas2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type LoadedBitmapMap = Map<string, ImageBitmap | HTMLImageElement>;

/**
 * Aspect-aware UI design scale unit.
 * Uses `min(width, height) / 1080` with balanced tuning for 1:1 and 16:9 so overlays
 * never blow up on widescreen or crowd square frames.
 */
export function computeOverlayScale(width: number, height: number): number {
  const base = Math.min(width, height) / 1080;
  const ratio = width / Math.max(1, height);
  if (ratio > 1.25) {
    // 16:9 landscape
    return base * 0.72;
  }
  if (ratio > 0.85) {
    // 1:1 square
    return base * 0.78;
  }
  // 9:16 vertical
  return base;
}

export function drawRoundedRectPath(
  ctx: Canvas2DContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Draw an image with `object-fit: cover` framing + optional subtle Ken Burns zoom.
 */
export function drawImageCover(
  ctx: Canvas2DContext,
  img: ImageBitmap | HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  kenBurnsScale = 1
): void {
  const iw = 'naturalWidth' in img ? img.naturalWidth : img.width;
  const ih = 'naturalHeight' in img ? img.naturalHeight : img.height;
  if (!iw || !ih) return;

  const targetRatio = dw / dh;
  const imgRatio = iw / ih;

  let sx = 0;
  let sy = 0;
  let sw = iw;
  let sh = ih;

  if (imgRatio > targetRatio) {
    sw = ih * targetRatio;
    sx = (iw - sw) / 2;
  } else {
    sh = iw / targetRatio;
    sy = (ih - sh) / 2;
  }

  // Apply subtle zoom crop
  if (kenBurnsScale > 1) {
    const newSw = sw / kenBurnsScale;
    const newSh = sh / kenBurnsScale;
    sx += (sw - newSw) / 2;
    sy += (sh - newSh) / 2;
    sw = newSw;
    sh = newSh;
  }

  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

interface CardSlot {
  x: number;
  y: number;
  w: number;
  h: number;
  angleDeg: number;
  staggerIdx: number;
}

function getPolaroidSlots(count: number, cx: number, cy: number, boxW: number, boxH: number): CardSlot[] {
  if (count === 1) {
    const w = boxW * 0.72;
    const h = Math.min(boxH * 0.88, w * 1.15);
    return [{ x: cx - w / 2, y: cy - h / 2, w, h, angleDeg: -2, staggerIdx: 0 }];
  }
  if (count === 2) {
    const w = boxW * 0.54;
    const h = Math.min(boxH * 0.78, w * 1.18);
    return [
      { x: cx - boxW * 0.48, y: cy - h * 0.48, w, h, angleDeg: -6.5, staggerIdx: 0 },
      { x: cx - boxW * 0.04, y: cy - h * 0.42, w, h, angleDeg: 5.5, staggerIdx: 1 },
    ];
  }
  if (count === 3) {
    const w = boxW * 0.47;
    const h = Math.min(boxH * 0.64, w * 1.15);
    return [
      { x: cx - boxW * 0.48, y: cy - h * 0.62, w, h, angleDeg: -7, staggerIdx: 0 },
      { x: cx + boxW * 0.02, y: cy - h * 0.56, w, h, angleDeg: 6.5, staggerIdx: 1 },
      { x: cx - w * 0.5, y: cy - h * 0.12, w: w * 1.04, h: h * 1.04, angleDeg: -1.5, staggerIdx: 2 },
    ];
  }
  // 4 photos: 2x2 overlapping playful Polaroid cluster
  const w = boxW * 0.46;
  const h = Math.min(boxH * 0.52, w * 1.12);
  return [
    { x: cx - boxW * 0.48, y: cy - boxH * 0.46, w, h, angleDeg: -6, staggerIdx: 0 },
    { x: cx + boxW * 0.02, y: cy - boxH * 0.43, w, h, angleDeg: 5, staggerIdx: 1 },
    { x: cx - boxW * 0.44, y: cy - boxH * 0.02, w, h, angleDeg: 4, staggerIdx: 2 },
    { x: cx + boxW * 0.01, y: cy - boxH * 0.05, w, h, angleDeg: -5, staggerIdx: 3 },
  ];
}

function getEditorialSlots(count: number, x: number, y: number, w: number, h: number, gap: number): CardSlot[] {
  if (count === 1) {
    return [{ x, y, w, h, angleDeg: 0, staggerIdx: 0 }];
  }
  if (count === 2) {
    const colW = (w - gap) / 2;
    return [
      { x, y, w: colW, h, angleDeg: 0, staggerIdx: 0 },
      { x: x + colW + gap, y, w: colW, h, angleDeg: 0, staggerIdx: 1 },
    ];
  }
  if (count === 3) {
    const leftW = w * 0.56 - gap / 2;
    const rightW = w - leftW - gap;
    const rightH = (h - gap) / 2;
    return [
      { x, y, w: leftW, h, angleDeg: 0, staggerIdx: 0 },
      { x: x + leftW + gap, y, w: rightW, h: rightH, angleDeg: 0, staggerIdx: 1 },
      { x: x + leftW + gap, y: y + rightH + gap, w: rightW, h: rightH, angleDeg: 0, staggerIdx: 2 },
    ];
  }
  const cw = (w - gap) / 2;
  const ch = (h - gap) / 2;
  return [
    { x, y, w: cw, h: ch, angleDeg: 0, staggerIdx: 0 },
    { x: x + cw + gap, y, w: cw, h: ch, angleDeg: 0, staggerIdx: 1 },
    { x, y: y + ch + gap, w: cw, h: ch, angleDeg: 0, staggerIdx: 2 },
    { x: x + cw + gap, y: y + ch + gap, w: cw, h: ch, angleDeg: 0, staggerIdx: 3 },
  ];
}

function getHeroStripSlots(count: number, x: number, y: number, w: number, h: number, gap: number): CardSlot[] {
  if (count <= 1) {
    return [{ x, y, w, h, angleDeg: 0, staggerIdx: 0 }];
  }
  const heroH = h * 0.62 - gap / 2;
  const thumbH = h - heroH - gap;
  const thumbCount = count - 1;
  const thumbW = (w - gap * (thumbCount - 1)) / thumbCount;

  const slots: CardSlot[] = [{ x, y, w, h: heroH, angleDeg: 0, staggerIdx: 0 }];
  for (let i = 0; i < thumbCount; i++) {
    slots.push({
      x: x + i * (thumbW + gap),
      y: y + heroH + gap,
      w: thumbW,
      h: thumbH,
      angleDeg: 0,
      staggerIdx: i + 1,
    });
  }
  return slots;
}

/**
 * Draw the active Stop Photo Collage popup using the selected CollageLayout.
 */
export function drawActiveCollage(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  collage: ActiveCollageState,
  bitmaps: LoadedBitmapMap,
  palette: MapThemePalette,
  pinScreenPos?: { x: number; y: number }
): void {
  const photos = collage.photoIds
    .map((id) => bitmaps.get(id))
    .filter((img): img is ImageBitmap | HTMLImageElement => Boolean(img))
    .slice(0, 4);

  if (photos.length === 0) return;

  const ratio = width / Math.max(1, height);
  const isVertical = ratio <= 0.85;
  const isSquare = ratio > 0.85 && ratio <= 1.25;
  const s = computeOverlayScale(width, height);

  // Global entrance/exit opacity & vertical motion
  const globalAlpha =
    collage.phase === 'enter'
      ? clamp01(collage.phaseProgress * 1.4)
      : collage.phase === 'exit'
        ? 1 - easeInCubic(collage.phaseProgress)
        : 1;

  const globalExitScale = collage.phase === 'exit' ? lerp(1, 0.88, easeInCubic(collage.phaseProgress)) : 1;
  const kenBurns = 1 + collage.overallStopProgress * 0.045;

  // Compute balanced collage stage box per aspect ratio so the 3D map breathes around it
  const boxW = isVertical
    ? width * 0.84
    : isSquare
      ? width * 0.56
      : Math.min(width * 0.34, height * 0.58);
  const boxH = isVertical
    ? height * 0.40
    : isSquare
      ? height * 0.42
      : height * 0.46;
  const boxX = (width - boxW) / 2;
  // Keep vertical collages clear of Top HUD (hudY = 0.11 * height, hudH = 96 * s) even during enter spring overshoot
  const hudBottom = height * 0.11 + 96 * s;
  const boxY = isVertical
    ? Math.max(height * 0.19, hudBottom + height * 0.025)
    : isSquare
      ? height * 0.17
      : height * 0.18;
  const cx = boxX + boxW / 2;
  const cy = boxY + boxH / 2;

  ctx.save();
  ctx.globalAlpha = globalAlpha;

  // Subtle leader line connecting collage base down toward the map pin
  if (pinScreenPos && pinScreenPos.y > boxY + boxH - 20 * s && pinScreenPos.y < height * 0.85) {
    ctx.save();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3 * s;
    ctx.globalAlpha = globalAlpha * 0.65;
    ctx.setLineDash([7 * s, 7 * s]);
    ctx.beginPath();
    ctx.moveTo(cx, boxY + boxH + 14 * s);
    ctx.lineTo(pinScreenPos.x, pinScreenPos.y - 12 * s);
    ctx.stroke();
    ctx.restore();
  }

  // Apply gentle center scale on exit
  ctx.translate(cx, cy);
  ctx.scale(globalExitScale, globalExitScale);
  ctx.translate(-cx, -cy);

  // --- LAYOUT 1: POLAROID STACK ---
  if (collage.layout === 'polaroid-stack') {
    const slots = getPolaroidSlots(photos.length, cx, cy, boxW, boxH);
    const pad = 14 * s;
    const chin = 44 * s;

    slots.forEach((slot, idx) => {
      const img = photos[idx];
      if (!img) return;
      const stagger = clamp01((collage.phaseProgress - idx * 0.12) / Math.max(0.25, 1 - idx * 0.12));
      const popScale = collage.phase === 'enter' ? easeOutBack(stagger, 1.4) : 1;
      const slideY = collage.phase === 'enter' ? lerp(48 * s, 0, clamp01(stagger * 1.25)) : 0;

      const cardCx = slot.x + slot.w / 2;
      const cardCy = slot.y + slot.h / 2 + slideY;

      ctx.save();
      ctx.translate(cardCx, cardCy);
      ctx.rotate((slot.angleDeg * Math.PI) / 180);
      ctx.scale(popScale, popScale);

      // Tactile card shadow
      ctx.shadowColor = 'rgba(0, 0, 0, 0.34)';
      ctx.shadowBlur = 28 * s;
      ctx.shadowOffsetY = 14 * s;

      drawRoundedRectPath(ctx, -slot.w / 2, -slot.h / 2, slot.w, slot.h, 10 * s);
      ctx.fillStyle = '#fcfbf8';
      ctx.fill();

      // Clear shadow before drawing photo inside frame
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      const imgX = -slot.w / 2 + pad;
      const imgY = -slot.h / 2 + pad;
      const imgW = slot.w - pad * 2;
      const imgH = slot.h - pad - chin;

      ctx.save();
      drawRoundedRectPath(ctx, imgX, imgY, imgW, imgH, 4 * s);
      ctx.clip();
      drawImageCover(ctx, img, imgX, imgY, imgW, imgH, kenBurns);
      ctx.restore();

      // Subtle Polaroid caption on top card
      if (idx === slots.length - 1) {
        ctx.fillStyle = '#334155';
        ctx.font = `600 ${Math.round(20 * s)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          `${collage.stopName} · ${collage.dateLabel}`,
          0,
          slot.h / 2 - chin / 2 + 2 * s,
          slot.w - pad * 2
        );
      }
      ctx.restore();
    });

    ctx.restore();
    return;
  }

  // --- LAYOUT 4: FILM STRIP ---
  if (collage.layout === 'film-strip') {
    const enterScale = collage.phase === 'enter' ? easeOutBack(collage.phaseProgress, 1.15) : 1;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(enterScale, enterScale);
    ctx.translate(-cx, -cy);

    const stripPadX = 24 * s;
    const stripPadTop = 36 * s;
    const stripPadBottom = 64 * s;
    const gap = 14 * s;

    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 32 * s;
    ctx.shadowOffsetY = 16 * s;
    drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 18 * s);
    ctx.fillStyle = '#111318';
    ctx.fill();
    ctx.shadowColor = 'transparent';

    // Film sprocket holes along top & bottom edges
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    const holeW = 16 * s;
    const holeH = 11 * s;
    const holeStep = 34 * s;
    for (let hx = boxX + 20 * s; hx < boxX + boxW - 24 * s; hx += holeStep) {
      drawRoundedRectPath(ctx, hx, boxY + 14 * s, holeW, holeH, 3 * s);
      ctx.fill();
      drawRoundedRectPath(ctx, hx, boxY + boxH - 23 * s, holeW, holeH, 3 * s);
      ctx.fill();
    }

    const innerX = boxX + stripPadX;
    const innerY = boxY + stripPadTop;
    const innerW = boxW - stripPadX * 2;
    const innerH = boxH - stripPadTop - stripPadBottom;
    const slots = getEditorialSlots(photos.length, innerX, innerY, innerW, innerH, gap);

    slots.forEach((slot, idx) => {
      const img = photos[idx];
      if (!img) return;
      ctx.save();
      drawRoundedRectPath(ctx, slot.x, slot.y, slot.w, slot.h, 8 * s);
      ctx.clip();
      drawImageCover(ctx, img, slot.x, slot.y, slot.w, slot.h, kenBurns);
      ctx.restore();

      // Analog frame stamp
      ctx.fillStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.font = `700 ${Math.round(14 * s)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`0${idx + 1}A`, slot.x + 10 * s, slot.y + slot.h - 8 * s);
    });

    // Bottom caption pill
    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${Math.round(16 * s)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `${collage.stopName.toUpperCase()} // ${collage.dateLabel.toUpperCase()}`,
      boxX + boxW - stripPadX,
      boxY + boxH - 43.5 * s,
      innerW
    );

    ctx.restore();
    ctx.restore();
    return;
  }

  // --- LAYOUTS 2 & 3: EDITORIAL GRID & HERO STRIP ---
  const enterScale = collage.phase === 'enter' ? easeOutBack(collage.phaseProgress, 1.2) : 1;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(enterScale, enterScale);
  ctx.translate(-cx, -cy);

  const framePad = 16 * s;
  const headerH = 56 * s;
  const gap = 12 * s;

  // Frosted modern card shell
  ctx.shadowColor = 'rgba(0, 0, 0, 0.30)';
  ctx.shadowBlur = 34 * s;
  ctx.shadowOffsetY = 16 * s;
  drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 28 * s);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.shadowColor = 'transparent';

  // Header strip inside card
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(boxX + framePad + 12 * s, boxY + headerH / 2 + 4 * s, 6 * s, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = palette.cardText;
  ctx.font = `700 ${Math.round(25 * s)}px "Space Grotesk", system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    collage.stopName,
    boxX + framePad + 28 * s,
    boxY + headerH / 2 + 4 * s,
    boxW * 0.55
  );

  ctx.fillStyle = palette.hudSubtext;
  ctx.font = `600 ${Math.round(18 * s)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.textAlign = 'right';
  ctx.fillText(collage.dateLabel, boxX + boxW - framePad - 4 * s, boxY + headerH / 2 + 4 * s);

  const innerX = boxX + framePad;
  const innerY = boxY + headerH + 6 * s;
  const innerW = boxW - framePad * 2;
  const innerH = boxH - headerH - framePad - 6 * s;

  const slots =
    collage.layout === 'hero-strip'
      ? getHeroStripSlots(photos.length, innerX, innerY, innerW, innerH, gap)
      : getEditorialSlots(photos.length, innerX, innerY, innerW, innerH, gap);

  slots.forEach((slot, idx) => {
    const img = photos[idx];
    if (!img) return;
    ctx.save();
    drawRoundedRectPath(ctx, slot.x, slot.y, slot.w, slot.h, 16 * s);
    ctx.clip();
    drawImageCover(ctx, img, slot.x, slot.y, slot.w, slot.h, kenBurns);
    ctx.restore();
  });

  ctx.restore();
  ctx.restore();
}
