export interface ProcessedImageResult {
  workingBlob: Blob;
  thumbBlob: Blob;
  width: number;
  height: number;
  aspectRatio: number;
}

export const MAX_IMAGE_SOURCE_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_IMAGE_DIMENSION = 16_384; // 16K px max edge
export const MAX_IMAGE_PIXELS = 64_000_000; // 64 megapixels max decoded surface

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    ((bytes[offset + 1] << 16) >>> 0) +
    ((bytes[offset + 2] << 8) >>> 0) +
    bytes[offset + 3]
  );
}

/**
 * Fast, dependency-free header dimension parser for PNG, JPEG, and WebP.
 * Allows rejecting decompression bombs BEFORE calling `createImageBitmap`.
 */
export function inspectImageHeaderDimensions(
  bytes: Uint8Array
): { width: number; height: number } | null {
  // 1. PNG signature + IHDR chunk
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    return {
      width: readUint32BE(bytes, 16),
      height: readUint32BE(bytes, 20),
    };
  }

  // 2. WebP (RIFF....WEBP)
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === 'VP8X') {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { width, height };
    }
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      const width = 1 + (((b1 & 0x3f) << 8) | b0);
      const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      return { width, height };
    }
    if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = readUint16LE(bytes, 26) & 0x3fff;
      const height = readUint16LE(bytes, 28) & 0x3fff;
      return { width, height };
    }
  }

  // 3. JPEG (FF D8 ... SOF0..SOF15)
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 3 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      // Standalone markers without length
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        continue;
      }
      // SOS reached without SOF
      if (marker === 0xda || offset + 1 >= bytes.length) break;
      const segLen = readUint16BE(bytes, offset);
      if (segLen < 2 || offset + segLen > bytes.length) break;
      const isSof =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc;
      if (isSof && segLen >= 7) {
        const height = readUint16BE(bytes, offset + 3);
        const width = readUint16BE(bytes, offset + 5);
        return { width, height };
      }
      offset += segLen;
    }
  }

  return null;
}

export function assertSafeImageDimensions(width: number, height: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Image has invalid dimensions.');
  }
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    throw new Error(
      `Image dimensions (${width}×${height}) exceed the maximum supported size (${MAX_IMAGE_DIMENSION}px).`
    );
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new Error(
      `Image resolution (${width}×${height}) exceeds the maximum supported pixel limit (${MAX_IMAGE_PIXELS} pixels).`
    );
  }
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
  if (source.size > MAX_IMAGE_SOURCE_BYTES) {
    throw new Error(
      `Image file is too large (${Math.round(source.size / (1024 * 1024))} MB; limit is ${Math.round(MAX_IMAGE_SOURCE_BYTES / (1024 * 1024))} MB).`
    );
  }

  // Pre-validate dimensions from image headers before decoding into GPU/RAM
  const headerSlice = new Uint8Array(await source.slice(0, 65_536).arrayBuffer());
  const headerDims = inspectImageHeaderDimensions(headerSlice);
  if (headerDims) {
    assertSafeImageDimensions(headerDims.width, headerDims.height);
  }

  const bitmap = await createImageBitmap(source);
  try {
    assertSafeImageDimensions(bitmap.width, bitmap.height);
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
