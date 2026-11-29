export interface ProcessedImageResult {
  workingBlob: Blob;
  thumbBlob: Blob;
  width: number;
  height: number;
  aspectRatio: number;
}

async function encodeScaledCanvas(
  bitmap: ImageBitmap,
  maxEdge: number,
  quality: number
): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable on OffscreenCanvas');
    ctx.drawImage(bitmap, 0, 0, width, height);
    try {
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
      if (blob.size > 0) return { blob, width, height };
    } catch {
      // Fallback to JPEG below
    }
    const jpegBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    return { blob: jpegBlob, width, height };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable on HTMLCanvasElement');
  ctx.drawImage(bitmap, 0, 0, width, height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode scaled photo blob'))),
      'image/jpeg',
      quality
    );
  });
  return { blob, width, height };
}

/**
 * Downscale a raw photo File/Blob in the browser into:
 *  - workingBlob: ≤1200px max edge for crisp 1080p collages (~150-250 KB)
 *  - thumbBlob:   ≤320px max edge for snappy sidebar thumbnails (~15-30 KB)
 */
export async function processImageInBrowser(source: Blob): Promise<ProcessedImageResult> {
  const bitmap = await createImageBitmap(source);
  try {
    const working = await encodeScaledCanvas(bitmap, 1200, 0.85);
    const thumb = await encodeScaledCanvas(bitmap, 320, 0.75);
    return {
      workingBlob: working.blob,
      thumbBlob: thumb.blob,
      width: working.width,
      height: working.height,
      aspectRatio: working.width / working.height,
    };
  } finally {
    bitmap.close();
  }
}
