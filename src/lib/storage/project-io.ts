import JSZip from 'jszip';
import { DEFAULT_LOCALE, getMessages, type Locale } from '@/lib/i18n';
import { processImageInBrowser } from '@/lib/ingestion/image-processor';
import type { TripProject } from '@/types/trip';
import { getAllTripAssets, saveTripWithAssets, type StoredAssetRecord } from './db';

/**
 * Export a TripProject + all downscaled photo blobs into a portable `.triplapse.zip` backup file.
 */
export async function exportTripBackupZip(trip: TripProject): Promise<Blob> {
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(trip, null, 2));

  const assets = await getAllTripAssets(trip.id);
  const folder = zip.folder('photos');
  for (const asset of assets) {
    const ext = asset.workingBlob.type.includes('webp') ? 'webp' : 'jpg';
    folder?.file(`${asset.id}.${ext}`, asset.workingBlob);
  }

  return zip.generateAsync({ type: 'blob' });
}

/**
 * Import a `.triplapse.zip` backup file into IndexedDB under a fresh unique trip ID.
 */
export async function importTripBackupZip(
  file: File | Blob,
  locale: Locale = DEFAULT_LOCALE
): Promise<TripProject> {
  const t = getMessages(locale);
  const zip = await JSZip.loadAsync(file);
  const projectFile = zip.file('project.json');
  if (!projectFile) {
    throw new Error(t.importWizard.errorInvalidBackupFile);
  }

  const parsed = JSON.parse(await projectFile.async('text')) as TripProject;
  if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.stops)) {
    throw new Error(t.importWizard.errorUnsupportedBackup);
  }

  const newTripId = `trip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const idMap = new Map<string, string>();

  const photos = parsed.photos.map((p, idx) => {
    const newId = `${newTripId}-p${idx + 1}`;
    idMap.set(p.id, newId);
    return { ...p, id: newId, tripId: newTripId };
  });

  // Restore photo blobs from archive in memory before committing atomically
  const assetRecords: StoredAssetRecord[] = [];
  const photoEntries = zip.folder('photos');
  if (photoEntries) {
    for (const [oldId, newId] of idMap.entries()) {
      const entry =
        zip.file(`photos/${oldId}.webp`) ??
        zip.file(`photos/${oldId}.jpg`) ??
        zip.file(`photos/${oldId}.jpeg`);
      if (!entry) continue;
      const blob = await entry.async('blob');
      const processed = await processImageInBrowser(blob);
      assetRecords.push({
        id: newId,
        tripId: newTripId,
        workingBlob: processed.workingBlob,
        thumbBlob: processed.thumbBlob,
      });
    }
  }

  const restored: TripProject = {
    ...parsed,
    id: newTripId,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
    photos,
    stops: parsed.stops.map((s) => ({
      ...s,
      allPhotoIds: s.allPhotoIds.map((id) => idMap.get(id) ?? id),
      featuredPhotoIds: s.featuredPhotoIds.map((id) => idMap.get(id) ?? id),
    })),
    unplacedPhotoIds: parsed.unplacedPhotoIds.map((id) => idMap.get(id) ?? id),
  };

  await saveTripWithAssets(restored, assetRecords);
  return restored;
}
