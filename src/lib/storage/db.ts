import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { TripProject } from '@/types/trip';

export interface StoredAssetRecord {
  id: string;
  tripId: string;
  workingBlob: Blob;
  thumbBlob: Blob;
}

interface TriplapseDB extends DBSchema {
  trips: {
    key: string;
    value: TripProject;
    indexes: { 'by-updated': number };
  };
  assets: {
    key: string;
    value: StoredAssetRecord;
    indexes: { 'by-trip': string };
  };
}

const DB_NAME = 'triplapse-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<TriplapseDB>> | null = null;

function getDb(): Promise<IDBPDatabase<TriplapseDB>> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment'));
  }
  if (!dbPromise) {
    dbPromise = openDB<TriplapseDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('trips')) {
          const tripStore = db.createObjectStore('trips', { keyPath: 'id' });
          tripStore.createIndex('by-updated', 'updatedAtMs');
        }
        if (!db.objectStoreNames.contains('assets')) {
          const assetStore = db.createObjectStore('assets', { keyPath: 'id' });
          assetStore.createIndex('by-trip', 'tripId');
        }
      },
    });
  }
  return dbPromise;
}

export async function saveTrip(trip: TripProject): Promise<void> {
  const db = await getDb();
  await db.put('trips', { ...trip, updatedAtMs: Date.now() });
}

/**
 * Atomically persist a TripProject together with all of its photo blobs in a
 * single IndexedDB readwrite transaction so failed or cancelled imports never
 * leave orphaned photo blobs behind.
 */
export async function saveTripWithAssets(
  trip: TripProject,
  assets: StoredAssetRecord[]
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['trips', 'assets'], 'readwrite');
  await tx.objectStore('trips').put({ ...trip, updatedAtMs: Date.now() });
  const assetStore = tx.objectStore('assets');
  for (const record of assets) {
    await assetStore.put(record);
  }
  await tx.done;
}

export async function getTrip(tripId: string): Promise<TripProject | undefined> {
  const db = await getDb();
  return db.get('trips', tripId);
}

export async function listTrips(): Promise<TripProject[]> {
  const db = await getDb();
  const all = await db.getAll('trips');
  return all.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

export async function deleteTrip(tripId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['trips', 'assets'], 'readwrite');
  await tx.objectStore('trips').delete(tripId);
  const assetIndex = tx.objectStore('assets').index('by-trip');
  const keys = await assetIndex.getAllKeys(tripId);
  for (const key of keys) {
    await tx.objectStore('assets').delete(key);
  }
  await tx.done;
}

export async function saveAssetBlob(record: StoredAssetRecord): Promise<void> {
  const db = await getDb();
  await db.put('assets', record);
}

export async function getAssetWorkingBlob(photoId: string): Promise<Blob | null> {
  const db = await getDb();
  const rec = await db.get('assets', photoId);
  return rec?.workingBlob ?? null;
}

export async function getAssetThumbBlob(photoId: string): Promise<Blob | null> {
  const db = await getDb();
  const rec = await db.get('assets', photoId);
  return rec?.thumbBlob ?? null;
}

export async function getAllTripAssets(tripId: string): Promise<StoredAssetRecord[]> {
  const db = await getDb();
  return db.getAllFromIndex('assets', 'by-trip', tripId);
}
