import type { CollageLayout, PhotoAsset } from '@/types/trip';

export interface PhotoCurationResult {
  uniquePhotoIds: string[];
  featuredPhotoIds: string[];
  recommendedLayout: CollageLayout;
}

/**
 * Deduplicate rapid burst shots (< `burstWindowMs` apart) and pick 2-4 evenly spaced
 * standout photos for a stop's popup collage.
 */
export function curateStopPhotos(
  stopPhotos: PhotoAsset[],
  stopDurationMs: number,
  options?: { burstWindowMs?: number; maxFeatured?: number }
): PhotoCurationResult {
  const burstWindowMs = options?.burstWindowMs ?? 15_000;
  const maxFeatured = options?.maxFeatured ?? 4;

  if (stopPhotos.length === 0) {
    return {
      uniquePhotoIds: [],
      featuredPhotoIds: [],
      recommendedLayout: 'polaroid-stack',
    };
  }

  const sorted = [...stopPhotos].sort((a, b) => (a.takenAtMs ?? 0) - (b.takenAtMs ?? 0));

  // 1. Burst-shot deduplication: skip shots taken within 15 seconds of the previous kept shot
  const deduped: PhotoAsset[] = [];
  for (const photo of sorted) {
    const prev = deduped[deduped.length - 1];
    if (
      prev &&
      prev.takenAtMs !== null &&
      photo.takenAtMs !== null &&
      Math.abs(photo.takenAtMs - prev.takenAtMs) < burstWindowMs
    ) {
      continue;
    }
    deduped.push(photo);
  }

  // 2. Target 3 photos normally; up to 4 for multi-day stops with >= 6 unique shots
  const desiredCount = Math.min(
    maxFeatured,
    deduped.length,
    stopDurationMs > 2 * 86_400_000 && deduped.length >= 6 ? 4 : 3
  );

  // 3. Pick evenly spaced indices across the stop's chronological arc
  const featured: PhotoAsset[] = [];
  if (deduped.length <= desiredCount) {
    featured.push(...deduped);
  } else if (desiredCount === 1) {
    featured.push(deduped[0]);
  } else {
    const usedIndices = new Set<number>();
    for (let i = 0; i < desiredCount; i++) {
      const idx = Math.round((i * (deduped.length - 1)) / (desiredCount - 1));
      if (!usedIndices.has(idx)) {
        usedIndices.add(idx);
        featured.push(deduped[idx]);
      }
    }
  }

  // 4. Pick a crisp default collage layout suited to the photo count
  let recommendedLayout: CollageLayout = 'polaroid-stack';
  if (featured.length === 2) recommendedLayout = 'editorial-grid';
  else if (featured.length === 3) recommendedLayout = 'hero-strip';
  else if (featured.length >= 4) recommendedLayout = 'polaroid-stack';

  return {
    uniquePhotoIds: deduped.map((p) => p.id),
    featuredPhotoIds: featured.map((p) => p.id),
    recommendedLayout,
  };
}
