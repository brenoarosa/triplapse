import maplibregl, { type RequestParameters, type ResourceType } from 'maplibre-gl';

const PROTOCOL_NAME = 'tlcache';
const CACHE_STORAGE_NAME = 'triplapse-map-tiles-v1';
const CACHED_HOST_PREFIX = 'https://tiles.openfreemap.org/';

interface CachedEntry {
  bytes: Uint8Array;
  contentType: string;
  cacheControl?: string;
  expires?: string;
}

const memoryCache = new Map<string, CachedEntry>();
const inflightRequests = new Map<string, Promise<CachedEntry>>();

let protocolRegistered = false;
let networkFetches = 0;
let cacheHits = 0;
let failedRequests = 0;
let activeCount = 0;

export interface TileCacheStats {
  cachedEntries: number;
  networkFetches: number;
  cacheHits: number;
  failedRequests: number;
  inFlight: number;
}

export function getTileCacheStats(): TileCacheStats {
  return {
    cachedEntries: memoryCache.size,
    networkFetches,
    cacheHits,
    failedRequests,
    inFlight: activeCount,
  };
}

export function resetTileCacheRunCounters(): void {
  networkFetches = 0;
  cacheHits = 0;
  failedRequests = 0;
}

async function openBrowserCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  try {
    return await caches.open(CACHE_STORAGE_NAME);
  } catch {
    return null;
  }
}

async function fetchWithRetry(url: string, signal?: AbortSignal): Promise<CachedEntry> {
  const backoffMs = [250, 650, 1400];
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= backoffMs.length; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Tile fetch aborted', 'AbortError');
    }
    try {
      const res = await fetch(url, {
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal,
      });

      // Empty ocean / out-of-bounds vector tiles can return 204 or 404 — cache as 0-byte empty tile
      if (res.status === 204 || (res.status === 404 && url.endsWith('.pbf'))) {
        return {
          bytes: new Uint8Array(0),
          contentType: 'application/x-protobuf',
        };
      }

      if (res.ok) {
        const buf = await res.arrayBuffer();
        const entry: CachedEntry = {
          bytes: new Uint8Array(buf),
          contentType: res.headers.get('content-type') ?? 'application/octet-stream',
          cacheControl: res.headers.get('cache-control') ?? undefined,
          expires: res.headers.get('expires') ?? undefined,
        };

        // Persist into Cache Storage API asynchronously for repeat exports across reloads
        const cache = await openBrowserCache();
        if (cache) {
          cache
            .put(
              url,
              new Response(entry.bytes.slice(0), {
                status: 200,
                headers: { 'Content-Type': entry.contentType },
              })
            )
            .catch(() => {
              // Ignore quota or opaque cache errors
            });
        }

        return entry;
      }

      // Retry transient 429 / 5xx errors
      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`HTTP ${res.status} fetching ${url}`);
      } else {
        throw new Error(`HTTP ${res.status} fetching ${url}`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastError = err;
    }

    if (attempt < backoffMs.length) {
      await new Promise((r) => setTimeout(r, backoffMs[attempt]));
    }
  }

  failedRequests++;
  throw lastError instanceof Error ? lastError : new Error(`Failed to fetch tile: ${url}`);
}

async function resolveCachedEntry(httpsUrl: string, signal?: AbortSignal): Promise<CachedEntry> {
  // 1. Instant RAM hit
  const mem = memoryCache.get(httpsUrl);
  if (mem) {
    cacheHits++;
    return mem;
  }

  // 2. Deduplicate concurrent requests for the same tile
  const existing = inflightRequests.get(httpsUrl);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    activeCount++;
    try {
      // 3. Check persistent Browser Cache Storage API
      const cache = await openBrowserCache();
      if (cache) {
        const cachedResp = await cache.match(httpsUrl);
        if (cachedResp) {
          const buf = await cachedResp.arrayBuffer();
          const entry: CachedEntry = {
            bytes: new Uint8Array(buf),
            contentType: cachedResp.headers.get('content-type') ?? 'application/octet-stream',
          };
          memoryCache.set(httpsUrl, entry);
          cacheHits++;
          return entry;
        }
      }

      // 4. Fetch from network with automatic retries
      const fetched = await fetchWithRetry(httpsUrl, signal);
      memoryCache.set(httpsUrl, fetched);
      networkFetches++;
      return fetched;
    } finally {
      activeCount = Math.max(0, activeCount - 1);
      inflightRequests.delete(httpsUrl);
    }
  })();

  inflightRequests.set(httpsUrl, promise);
  return promise;
}

/**
 * Register MapLibre GL's `tlcache://` protocol once per browser session.
 * All returned ArrayBuffers are freshly copied (`.slice(0)`) so transferring them to
 * MapLibre's Web Worker never detaches our cached bytes in RAM.
 */
export function ensureTileCacheProtocol(): void {
  if (protocolRegistered || typeof window === 'undefined') return;
  protocolRegistered = true;

  // MapLibre GL v5 defaults to 1 worker on Chrome/Linux; unlock 2..4 parallel vector-tile decode workers
  try {
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    const targetWorkers = Math.max(2, Math.min(4, Math.floor(cores / 2)));
    if (typeof maplibregl.setWorkerCount === 'function') {
      maplibregl.setWorkerCount(targetWorkers);
    }
  } catch {
    // Ignore if worker pool was already initialized
  }

  maplibregl.addProtocol(PROTOCOL_NAME, async (params, abortController) => {
    const httpsUrl = params.url.replace(/^tlcache:\/\//, 'https://');
    const entry = await resolveCachedEntry(httpsUrl, abortController.signal);

    if (params.type === 'json') {
      const text = new TextDecoder().decode(entry.bytes);
      return {
        data: JSON.parse(text),
        cacheControl: entry.cacheControl,
        expires: entry.expires,
      };
    }

    if (params.type === 'string') {
      return {
        data: new TextDecoder().decode(entry.bytes),
        cacheControl: entry.cacheControl,
        expires: entry.expires,
      };
    }

    // Default (`arrayBuffer`): copy buffer so MapLibre worker transfer never detaches memoryCache!
    return {
      data: entry.bytes.slice(0).buffer,
      cacheControl: entry.cacheControl,
      expires: entry.expires,
    };
  });
}

/**
 * MapLibre `transformRequest` callback that routes OpenFreeMap TileJSON, vector tiles,
 * and font glyphs through `tlcache://` while leaving sprite images on native HTTPS decoding.
 */
export function transformOpenFreeMapRequest(
  url: string,
  resourceType?: ResourceType
): RequestParameters {
  if (
    url.startsWith(CACHED_HOST_PREFIX) &&
    resourceType !== 'SpriteImage' &&
    resourceType !== 'Image'
  ) {
    return { url: url.replace(/^https:\/\//, `${PROTOCOL_NAME}://`) };
  }
  return { url };
}

/**
 * Wait until all active `tlcache://` network downloads settle (with safety timeout).
 */
export async function waitForTileCacheIdle(timeoutMs = 10_000): Promise<void> {
  const start = performance.now();
  while (activeCount > 0 && performance.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 25));
  }
}
