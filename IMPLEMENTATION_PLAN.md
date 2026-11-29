# Travel Ticks — Technical Architecture & Implementation Reference

This document specifies the implemented architecture, data contracts, core algorithms, two-phase rendering pipeline, UI structure, build status, and verification strategy for **Travel Ticks v1**.

For product vision, API feasibility research, and quick-start instructions, see [`README.md`](./README.md).

---

## 1. Architectural Principles

1. **Single Deterministic Animation Source of Truth:** A pure function `computeFrameState(project, schedule, timeMs)` drives **both** the interactive studio preview and the WebCodecs MP4 export. What the user previews is frame-for-frame identical to the exported video.
2. **Pure Basemap WebGL + Perspective-Projected Canvas2D Overlays:** MapLibre GL v5 renders **only** the 3D tilted OpenFreeMap vector basemap (zero dynamic GeoJSON sources). Route polylines, glow trails, stop pins, labels, transport icons, photo-collage popups, timeline HUD, intro/outro cards, and OpenStreetMap attribution are all drawn onto a synchronized Canvas2D layer using `map.project([lng, lat])`. Eliminating per-frame GeoJSON worker updates keeps `map.areTilesLoaded() && map.loaded()` strictly coupled to basemap tile readiness.
3. **Two-Phase Local Tile Caching (Zero Blank Map Frames):** A custom MapLibre `ttcache://` protocol caches OpenFreeMap TileJSON, `.pbf` vector tiles, and font glyphs in RAM + Browser Cache Storage with retry backoff and `.slice(0)` transfer-safe buffers. Before encoding starts, Phase 1 pre-caches every camera pose along the trajectory; Phase 2 strictly gates every frame on full tile readiness and a 16×16 blank-frame pixel probe inside an in-viewport Live Render Monitor.
4. **Privacy-First & Zero Server Storage:** User photos, EXIF metadata, and `Timeline.json` files remain strictly inside the browser (`IndexedDB`).
5. **Memory Discipline:** Imported photos are downscaled immediately to `≤1200px` working blobs (`≤320px` thumbnails). Every `VideoFrame` is explicitly closed (`frame.close()`) immediately after `encoder.encode()`, and object URLs / `ImageBitmap`s are disposed on cleanup.

---

## 2. Repository & Directory Structure

```text
travel_ticks/
├── README.md
├── IMPLEMENTATION_PLAN.md
├── next.config.ts                       # Supports optional NEXT_DIST_DIR for isolated builds
├── package.json
├── postcss.config.mjs                   # Tailwind CSS v4 PostCSS plugin
├── tsconfig.json
├── vitest.config.ts
├── scripts/
│   └── generate-mock-data.py            # Pure-Python EXIF 2.3 injector + 4-trip & master timeline generator
├── mock-data/
│   ├── README.md
│   ├── expected-ground-truth.json       # Machine-readable assertions for all 4 trips (37 photos)
│   ├── quick-itinerary.txt
│   ├── timelines/
│   │   ├── timeline-android.json        # Combined 2025 master Android Timeline (Home + 4 Trips)
│   │   └── timeline-ios.json            # Combined 2025 master iOS Timeline (Home + 4 Trips)
│   └── trips/
│       ├── japan-autumn/                # 13 EXIF photos, timelines, quick-itinerary, metadata (+ local ZIPs)
│       ├── italy-classic/               # 9 EXIF photos, timelines, quick-itinerary, metadata (+ local ZIPs)
│       ├── patagonia-roadtrip/          # 8 EXIF photos, timelines, quick-itinerary, metadata (+ local ZIPs)
│       └── rio-weekend/                 # 7 EXIF photos, timelines, quick-itinerary, metadata (+ local ZIPs)
├── src/
│   ├── app/
│   │   ├── globals.css                  # Tailwind v4 + MapLibre CSS + custom scrollbars
│   │   ├── layout.tsx                   # Fonts (Plus Jakarta Sans, Space Grotesk, JetBrains Mono)
│   │   ├── page.tsx                     # Home: Saved Local Trips + Import Wizard
│   │   ├── studio/[tripId]/
│   │   │   └── page.tsx                 # Main 3-pane Stop-by-Stop Studio + Preview + Export
│   │   └── api/
│   │       ├── demo/
│   │       │   ├── photos/[filename]/route.ts          # Legacy Japan demo photo endpoint
│   │       │   ├── timeline/route.ts                   # Master Android timeline endpoint
│   │       │   └── trips/[slug]/
│   │       │       ├── photos/[filename]/route.ts      # Allowlisted per-trip photo streamer
│   │       │       └── timeline/route.ts               # Allowlisted per-trip timeline streamer
│   │       └── google-photos/                          # [Phase 6 — Pending] Stateless Picker OAuth & proxy
│   ├── types/
│   │   ├── trip.ts                      # TripProject, TripStop, RouteLeg, PhotoAsset, ExportResolutionSpec
│   │   ├── timeline.ts                  # NormalizedTimeline, TimelineVisit/Activity/PathPoint, DetectedTrip
│   │   └── render.ts                    # RenderSchedule, FrameState, ExportConfig/Progress/Diagnostics
│   ├── lib/
│   │   ├── geo/
│   │   │   ├── math.ts                  # Haversine, bearing, lerpGeo, medianGeoPoint, polyline sampling/slicing
│   │   │   └── curve.ts                 # getVisualLegPath() — Bezier arc bow + Chaikin route smoothing
│   │   ├── ingestion/
│   │   │   ├── exif-reader.ts           # exifr extraction (DateTimeOriginal + OffsetTimeOriginal + GPS)
│   │   │   ├── zip-importer.ts          # jszip extraction + Takeout .supplemental-metadata.json pairing
│   │   │   ├── image-processor.ts       # OffscreenCanvas / Canvas downscaling (≤1200px & ≤320px)
│   │   │   ├── timeline-parser.ts       # Android (semanticSegments) & iOS (array/geo:) parser + slicer
│   │   │   ├── trip-detector.ts         # Home estimation + multi-trip excursion auto-detection
│   │   │   └── quick-itinerary.ts       # Freeform text parser + destination-longitude day range helper
│   │   ├── intelligence/
│   │   │   ├── timestamp-matcher.ts     # Binary-search exact visit / path interpolation / nearest GPS matcher
│   │   │   ├── stop-clustering.ts       # Adaptive spatio-temporal stop clustering + date-based bucketing
│   │   │   ├── photo-curator.ts         # 15s burst deduplication + evenly spaced 2-4 photo selection
│   │   │   ├── route-builder.ts         # @turf/simplify GPS polylines, @turf/greatCircle arcs, mode inference
│   │   │   ├── geocoder.ts              # Photon forward/reverse geocoding + memory cache + 26-place offline table
│   │   │   └── trip-assembler.ts        # Unified multi-source TripProject builder
│   │   ├── map/
│   │   │   ├── styles.ts                # OpenFreeMap Clean Travel, Dark Neon, Warm Atlas style builders
│   │   │   └── tile-cache.ts            # ttcache:// MapLibre protocol (RAM + Cache Storage + retry + stats)
│   │   ├── animation/
│   │   │   ├── easing.ts                # Cubic, spring overshoot (easeOutBack), angle lerp helpers
│   │   │   ├── scheduler.ts             # Segment duration allocation (Auto / 15s / 30s / 60s)
│   │   │   └── frame-state.ts           # Pure deterministic computeFrameState(project, schedule, timeMs)
│   │   ├── renderer/
│   │   │   ├── canvas-overlay.ts        # Projected 3D routes/pins, transport glyphs, collages, HUD, intro/outro
│   │   │   ├── collage-layouts.ts       # polaroid-stack, editorial-grid, hero-strip, film-strip
│   │   │   ├── webcodecs-export.ts      # Two-phase local-cache exporter + blank-frame guard + mp4-muxer
│   │   │   └── capabilities.ts          # WebCodecs H.264 profile probing (High/Main/Baseline)
│   │   ├── storage/
│   │   │   ├── db.ts                    # IndexedDB wrapper via `idb` (trips & assets stores)
│   │   │   └── project-io.ts            # Portable `.travelticks.zip` backup export & import
│   │   └── demo/
│   │       └── sample-trip.ts           # 4-trip Demo catalog & real-pipeline loader
│   ├── store/
│   │   └── studio-store.ts              # Zustand studio store with 450ms debounced IndexedDB auto-save
│   └── components/
│       ├── common/
│       │   └── PlaceSearchInput.tsx     # Debounced Photon + offline place autocomplete
│       ├── import/
│       │   ├── ImportWizard.tsx         # 4-card Demo Gallery, Photo/ZIP dropzone, Timeline detector, Quick Builder
│       │   └── TimelineGuide.tsx        # Collapsible Android / iOS 3-tap export guide
│       └── studio/
│           ├── StageViewport.tsx        # Synchronized MapLibre GL (ttcache://) + Canvas2D preview + safe zones
│           ├── PlaybackBar.tsx          # Play/pause, restart, stop-tick scrubber, safe-zone toggle
│           ├── StopSidebar.tsx          # Reorderable stop cards, inline inspector, transport pills, unplaced tray
│           ├── StylePanel.tsx           # Aspect ratio, map themes, duration presets, title/HUD toggles, backup
│           └── ExportModal.tsx          # 1080p/720p selector, in-viewport Live Render Monitor, diagnostics, MP4 player
└── tests/
    └── unit/
        ├── ingestion-and-intelligence.test.ts  # Full validation across all 4 trips (37 EXIF photos + timelines)
        └── animation-engine.test.ts            # Schedule contiguity, duration presets, 30fps continuity
```

---

## 3. Core Data Models (`src/types/`)

### 3.1 `TripProject` & Related Types (`src/types/trip.ts`)

```ts
export type AspectRatio = '9:16' | '1:1' | '16:9';
export type MapThemeId = 'clean-light' | 'dark-modern' | 'warm-vintage';
export type DurationPreset = 'auto' | 15 | 30 | 60;
export type TransportMode = 'flight' | 'train' | 'car' | 'walk' | 'ferry' | 'bus';
export type CollageLayout = 'polaroid-stack' | 'editorial-grid' | 'hero-strip' | 'film-strip';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export type PhotoSource = 'local' | 'zip' | 'takeout' | 'demo';
export type LocationSource =
  | 'exif'
  | 'takeout-sidecar'
  | 'timeline-exact'
  | 'timeline-interpolated'
  | 'timeline-nearest'
  | 'stop-date'
  | 'manual'
  | 'none';

export interface PhotoAsset {
  id: string;
  tripId: string;
  filename: string;
  source: PhotoSource;
  takenAtMs: number | null;
  location: GeoPoint | null;
  locationSource: LocationSource;
  locationConfidence: number; // 0..1
  width: number;              // Working blob dimensions (≤1200px max edge)
  height: number;
  aspectRatio: number;
  caption?: string;
}

export interface TripStop {
  id: string;
  order: number;
  name: string;
  region?: string;
  center: GeoPoint;
  startMs: number;
  endMs: number;
  allPhotoIds: string[];
  featuredPhotoIds: string[]; // 0..4 curated photos displayed in popup collage (0 = photo-free waypoint)
  collageLayout: CollageLayout;
  customZoom?: number;
  holdDurationMs?: number;
}

export interface RouteLeg {
  id: string;
  fromStopId: string;
  toStopId: string;
  transportMode: TransportMode;
  path: GeoPoint[];
  pathSource: 'timeline-gps' | 'geodesic-arc';
  distanceKm: number;
}

export interface TripProject {
  id: string;
  schemaVersion: 1;
  title: string;
  subtitle?: string;
  createdAtMs: number;
  updatedAtMs: number;
  photos: PhotoAsset[];
  stops: TripStop[];
  legs: RouteLeg[];
  unplacedPhotoIds: string[];
  settings: {
    aspectRatio: AspectRatio;
    mapTheme: MapThemeId;
    durationPreset: DurationPreset;
    showIntro: boolean;
    showOutroStats: boolean;
    showTimelineHud: boolean;
    distanceUnit: 'km' | 'mi';
  };
}
```

### 3.2 Deterministic Render & Export Contracts (`src/types/render.ts`)

```ts
export type CueSegment =
  | { type: 'intro'; startMs: number; endMs: number }
  | { type: 'stop'; stopIndex: number; stopId: string; startMs: number; endMs: number }
  | { type: 'leg'; legIndex: number; legId: string; startMs: number; endMs: number }
  | { type: 'outro'; startMs: number; endMs: number };

export interface FrameState {
  timeMs: number;
  totalDurationMs: number;
  overallProgress: number;
  currentDateMs: number;
  camera: {
    center: [number, number]; // [lng, lat]
    zoom: number;
    pitch: number;
    bearing: number;
  };
  revealedLegs: Array<{ legId: string; progress: number }>;
  activeTransport?: { mode: TransportMode; position: [number, number]; bearingDeg: number };
  activeCollage?: {
    stopId: string;
    stopName: string;
    region?: string;
    dateLabel: string;
    layout: CollageLayout;
    photoIds: string[];
    phase: 'enter' | 'hold' | 'exit';
    phaseProgress: number;
    overallStopProgress: number;
  };
  introOpacity: number;
  outroState?: {
    opacity: number;
    revealProgress: number;
    stats: { totalKm: number; days: number; stops: number; photos: number };
  };
  activeStopIndex: number;
  segmentType: CueSegment['type'];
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
}
```

---

## 4. Detailed Module Specifications

### 4.1 Multi-Source Data Ingestion (`src/lib/ingestion/`)

#### A. Local Files, Album ZIPs & Google Takeout (`exif-reader.ts`, `zip-importer.ts`, `image-processor.ts`)
- **Accepted formats:** `.jpg`, `.jpeg`, `.png`, `.webp`, `.heic`, `.heif`, and `.zip`.
- **EXIF extraction (`exif-reader.ts`):** Uses `exifr.parse(input, { gps: true, exif: true, tiff: true, reviveValues: true })`. Explicitly applies `OffsetTimeOriginal` / `OffsetTimeDigitized` / `OffsetTime` (e.g. `+09:00`, `+02:00`, `-03:00`) when reconstructing UTC epoch ms from wall-clock `DateTimeOriginal`, and filters Null Island `(0, 0)` coordinates.
- **ZIP & Takeout pairing (`zip-importer.ts`):** Unpacks with `jszip`, ignoring `__MACOSX/` and dotfiles. Pairs images with matching `<photo>.supplemental-metadata.json` or `<photo>.json` sidecars, falling back to `geoDataExif` → `geoData` and `photoTakenTime.timestamp` whenever embedded EXIF GPS is absent.
- **Image downscaling (`image-processor.ts`):** Uses `createImageBitmap` + `OffscreenCanvas` (with `<canvas>` fallback) to encode:
  - **Working blob:** `≤1200px` max edge (`image/webp` quality `0.85`, JPEG fallback).
  - **Thumbnail blob:** `≤320px` max edge (`quality 0.75`).

#### B. Google Maps `Timeline.json` Parser (`timeline-parser.ts`, `trip-detector.ts`)
- **Android (`semanticSegments[]` + `userLocationProfile`):** Parses `"35.6595°, 139.7004°"` degree strings, `visit`, `activity`, `timelinePath[].time`, and `frequentPlaces[label=HOME]`.
- **iOS (top-level array):** Parses `"geo:35.6595,139.7004"` URIs, stringified numeric probabilities/distances, and `timelinePath[].durationMinutesOffsetFromStartTime`.
- **Home estimation & Multi-Trip Auto-Detection (`trip-detector.ts`):**
  - Prefers declared `HOME` → `INFERRED_HOME` visits → highest cumulative dwell `0.1°` grid bin.
  - Groups contiguous away-from-home visits (`> 50 km` from home, gap `< 48h`, split whenever the user returns home between trips) into sorted `DetectedTrip[]` cards.
  - `sliceTimeline(timeline, startMs, endMs)` trims multi-year timelines to the selected trip window (±6h padding).

#### C. Quick Stop & Date Builder (`quick-itinerary.ts`)
- Parses newline/comma-separated freeform itineraries (`"Oct 10-12 Tokyo\nOct 13-14 Hakone (train)"`, ISO ranges, or plain city lists).
- `dateIsoToLocalRangeMs(startDateIso, endDateIso, lng)` aligns date-only bounds to the destination's approximate local solar UTC offset (`Math.round(lng / 15)` hours) so early-morning photos in e.g. Japan (`+09:00`) bucket cleanly onto their local calendar day rather than the prior UTC date.

#### D. Stateless Google Photos Picker Integration *(Phase 6 — Pending)*
- Deferred per v1 focus on core local generation. When enabled, Next.js Route Handlers under `src/app/api/google-photos/*` will implement OAuth 2.0 PKCE (`photospicker.mediaitems.readonly`), encrypted `HttpOnly` token cookies, Picker session creation/polling, and an allowlisted (`*.googleusercontent.com`) streaming image proxy feeding directly into `IndexedDB` and `timestamp-matcher.ts`.

---

### 4.2 Trip Intelligence Engine (`src/lib/intelligence/`)

1. **Photo Timestamp ↔ Timeline GPS Matcher (`timestamp-matcher.ts`):**
   - Binary-searches sorted Timeline visits for exact containment (`timeline-exact`, confidence `0.95`).
   - Binary-searches `pathPoints` for bracketing points within `45 min` and linearly interpolates `(lat, lng)` (`timeline-interpolated`, confidence `0.85`).
   - Falls back to nearest visit/path point within `±3 hours` (`timeline-nearest`, confidence `0.55`).
2. **Adaptive Spatio-Temporal Stop Clustering (`stop-clustering.ts`):**
   - Scales clustering radius `ε` automatically from overall bounding-box diagonal `D`:
     - International / intercity (`D > 100 km`): `ε = 18 km`
     - Regional (`20 km < D ≤ 100 km`): `ε = 3.5 km`
     - Single-city neighborhood trip (`D ≤ 20 km`): `ε = clamp(D * 0.22, 0.6, 1.8) km`
   - Preserves chronological order (revisiting an origin city later creates a distinct final stop) and computes median centroids resistant to outlier GPS spikes.
   - `bucketPhotosIntoStopsByDate` handles manual Quick Stop/Date trips with an 18h soft boundary fallback.
3. **Smart Photo Curation (`photo-curator.ts`):**
   - Deduplicates rapid burst shots taken `< 15s` apart.
   - Picks 2–4 evenly time-spaced photos per stop (up to 4 for multi-day stops with `≥ 6` unique shots) and assigns a suited default `CollageLayout`.
4. **Reverse & Forward Geocoding (`geocoder.ts`):**
   - Queries Photon (`photon.komoot.io`) with an in-memory cache and a built-in 26-place offline fallback table (Japan, Italy, Patagonia, Rio landmarks, and major world cities) for instant offline resolution and deterministic unit tests.
5. **Route Builder (`route-builder.ts`):**
   - Infers `TransportMode` from dominant Timeline `activity` in the inter-stop transition window, falling back to distance heuristics (`> 450 km` → `flight`, `> 120 km` → `train`, `> 5 km` → `car`, else `walk`).
   - Simplifies terrestrial Timeline GPS polylines via `@turf/simplify` (≤ 120 vertices/leg) or generates 64-point `@turf/greatCircle` arcs for flights and photo-only trips.

---

### 4.3 Deterministic Animation & Choreography (`src/lib/animation/`)

- **Scheduler (`scheduler.ts`):** Allocates contiguous segments (`intro`, `stop`, `leg`, `outro`) honoring `Auto` (`10s–75s` clamped, legs log-scaled by distance) or exact `15s` / `30s` / `60s` presets.
- **Frame State (`frame-state.ts`):**
  - **Intro:** Smooth push-in from full-trip overview to Stop 0 while fading the title card out cleanly over the final 35%.
  - **Stop:** Tilted 3D framing (`pitch: 46° → 52°`, subtle `-5° → +6°` bearing sweep). Stops with photos shift north so the pin sits below the collage (`enter` spring `easeOutBack`, `hold` 4.5% Ken Burns drift, `exit`); photo-free waypoints (e.g. Home departure/return or layovers) play a crisp `1.15s` centered regional camera beat with no collage card.
  - **Travel Leg:** `easeInOutCubic` progression along smoothly curved legs (`getVisualLegPath` — quadratic Bezier bows for geodesic legs with opposing arcs for round-trip return legs, and Chaikin spline smoothing for GPS tracks) with dynamic midpoint zoom-out scaled by `log10(distanceKm)` and oriented `activeTransport` heading.
  - **Outro:** Pulls out to padded full-trip overview with all routes illuminated and snappy stats count-up (`revealProgress` completes in the first 40% of the outro so exact final totals remain clearly legible).

---

### 4.4 Two-Phase MapLibre GL + Canvas2D + WebCodecs Pipeline (`src/lib/map/`, `src/lib/renderer/`)

#### A. OpenFreeMap Themes & Local Tile Cache (`styles.ts`, `tile-cache.ts`)
- **3 Curated Themes:** **Clean Travel** (`clean-light`, OpenFreeMap `bright`), **Dark Neon** (`dark-modern`, runtime-recolored OpenFreeMap `positron`), and **Warm Atlas** (`warm-vintage`, warm parchment/terracotta recolor), with offline fallback style JSON.
- **`ttcache://` Custom Protocol (`tile-cache.ts`):**
  - `transformOpenFreeMapRequest` rewrites OpenFreeMap TileJSON, `.pbf` vector tiles, and `.pbf` font glyphs to `ttcache://` (shared by both Studio preview and MP4 exporter).
  - Lookup order: in-memory RAM `Map` → deduplicated in-flight promise → persistent Browser Cache Storage API (`travel-ticks-map-tiles-v1`) → `fetch` with exponential backoff retry (`250ms`, `650ms`, `1400ms`).
  - Handles empty `204`/`404` ocean `.pbf` tiles cleanly as 0-byte tiles and returns `.slice(0).buffer` so worker transfers never detach cached RAM bytes.

#### B. Projected Canvas2D Overlay Renderer (`canvas-overlay.ts`, `collage-layouts.ts`)
- Renders at full output resolution scaled by `width / 1080`:
  1. **Projected 3D Routes & Stop Pins:** Densifies paths (`≤35 km` sub-segments) and projects each vertex through `map.project([lng, lat])` to draw upcoming dashed legs, glowing revealed trails, solid route cores, and pulsing stop pins — zero MapLibre GeoJSON sources required.
  2. **Stop Labels & Vector Transport Badges:** OS-independent vector paths for airplane (rotated to route heading relative to camera bearing), train, car/bus, ferry, and walk.
  3. **4 Collage Layouts (`collage-layouts.ts`):** `polaroid-stack`, `editorial-grid`, `hero-strip`, `film-strip` — all using `drawImageCover` math for distortion-free mixed aspect-ratio cropping.
  4. **Timeline HUD, Intro Title Card, Outro Stats Card & `© OpenStreetMap • Travel Ticks` attribution.**

#### C. Two-Phase Frame-Verified WebCodecs Exporter (`webcodecs-export.ts`, `capabilities.ts`)
1. **H.264 Probe (`capabilities.ts`):** Probes `avc1.640032` → `avc1.640028` → `avc1.4d002a` → `avc1.4d0028` → `avc1.420028` → `avc1.64001f` → `avc1.42001f` with even pixel dimensions.
2. **In-Viewport Export Map + Live Render Monitor (`ExportModal.tsx`):** Mounts the full-resolution (`pixelRatio: 1`) export `MapLibreMap` inside a CSS-scaled visible monitor box inside `ExportModal` (preventing Chromium off-viewport WebGL throttling) with `canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true }`, `fadeDuration: 0`, `maxTileCacheSize: 600`, `maxTileCacheZoomLevels: 14`, and `cancelPendingTileRequestsWhileZooming: false`.
3. **Phase 1 (`caching`):** Steps dense camera waypoints every `300ms` (plus all segment boundaries & integer zoom crossings), strictly awaiting `waitForTilesStrictlyReady` until `ttcache://` has `inFlight === 0` and MapLibre reports `isStyleLoaded() && areTilesLoaded() && loaded()`.
4. **Phase 2 (`rendering`):** For each frame `0 .. totalFrames - 1`:
   - Calls `exportMap.jumpTo(...)`, awaits `waitForTilesStrictlyReady` + `waitForFreshWebGLFrame` (`render` + `requestAnimationFrame`).
   - Runs a `<0.1ms` `16×16` pixel probe (`inspectMapCanvasBlankness`) to retry up to 2× if a buffer is transparent or flat while settling.
   - Composites `exportMap.getCanvas()` + `drawFrameOverlay(...)`, mirrors onto the Live Render Monitor canvas, encodes via `VideoEncoder` (`frame.close()` in `finally`), enforces `encodeQueueSize < 6` backpressure, and muxes into a `fastStart: 'in-memory'` H.264 `.mp4` via `mp4-muxer`.
   - Returns `{ blob, diagnostics }` showing exact `verifiedFrames / totalFrames`, `tilesCached`, `unverifiedFrames`, and elapsed time.

---

## 5. Local Storage & Portable Backups (`src/lib/storage/`)

- **IndexedDB (`travel-ticks-db`, v1 — `db.ts`):**
  - `trips` store (`keyPath: 'id'`, index `'by-updated'`): stores `TripProject`.
  - `assets` store (`keyPath: 'id'`, index `'by-trip'`): stores `{ id, tripId, workingBlob, thumbBlob }`.
- **Auto-save (`studio-store.ts`):** Zustand debounces `saveTrip` writes by `450ms`.
- **Portable Backups (`project-io.ts`):** Exports and restores `.travelticks.zip` containing `project.json` + all downscaled photo blobs under `photos/`.

---

## 6. Implementation Status by Phase

| Phase | Scope | Status |
|---|---|---|
| **Mock Data Suite** | 4 complete mock trips (Japan, Italy, Patagonia, Rio — 37 EXIF JPEGs, Android/iOS master & per-trip timelines, Album/Takeout ZIPs, lossless generator) | ✅ Completed |
| **Phase 1** | Next.js 15 / TypeScript / Tailwind v4 scaffolding, core types, `IndexedDB` persistence, Zustand store, 4-trip Demo Gallery | ✅ Completed |
| **Phase 2** | OpenFreeMap 3D vector themes, deterministic animation engine, projected Canvas2D routes/pins, 4 collage layouts, HUD & Studio preview | ✅ Completed |
| **Phase 3** | Option 2 Two-Phase Local Tile Cache (`ttcache://`), strict per-frame tile gate + blank-frame guard, Live Render Monitor, WebCodecs H.264 `.mp4` exporter | ✅ Completed |
| **Phase 4** | EXIF reader, Album/Takeout ZIP importer, Android & iOS `Timeline.json` parser, multi-trip auto-detector, timestamp matcher, adaptive stop clustering, burst deduplication, route builder, Photon + offline geocoder | ✅ Completed |
| **Phase 5** | Full Import Wizard (`TimelineGuide`, detected trip selector, Quick Stop/Date Builder), Stop-by-Stop Studio Editor (`StopSidebar`, pin picking, unplaced tray, `StylePanel`, `.travelticks.zip` backup) | ✅ Completed |
| **Phase 6** | Stateless Google Photos Picker OAuth2 PKCE + allowlisted image-streaming proxy (`/api/google-photos/*`) | ⏳ Deferred / Next |

---

## 7. Key Technical Risks & Mitigations

| Risk | Mitigation Implemented |
|---|---|
| **Blank/unrendered map frames during MP4 export** | Solved via Option 2: `ttcache://` RAM + Cache Storage pre-pass, projected Canvas2D routes (no GeoJSON worker interference), `maxTileCacheSize: 600`, in-viewport Live Render Monitor, strict `areTilesLoaded() && loaded()` gate, and 16×16 blank-frame retry probe. |
| **WebCodecs H.264 profile compatibility** | Probes High@5.0 → High@4.0 → Main → Baseline profiles automatically; offers 720p Fast Export preset and clear capability diagnostics. |
| **Memory exhaustion during 1080p export** | Downscales photos to `≤1200px` on import, closes every `VideoFrame` in `finally`, copies cached tile buffers safely (`.slice(0)`), and throttles when `encodeQueueSize >= 6`. |
| **Destination timezone drift on date-only itineraries** | `dateIsoToLocalRangeMs()` aligns date ranges to destination longitude (`Math.round(lng / 15)` UTC offset), verified against `+09:00` JST morning photos. |
| **Single-city vs. intercity stop clustering** | Adaptive radius scales continuously from `18 km` (international) to `3.5 km` (regional) down to `0.6–1.8 km` (intra-city neighborhoods, verified on Rio's 7 km coastal footprint). |
| **MapLibre GL v5 `preserveDrawingBuffer` API change** | Configured via v5 `canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true }`. |
| **Social UI overlapping collages/HUD** | Reels/TikTok safe-zone margins baked into default HUD/collage framing + interactive Safe Zones overlay toggle in the Studio. |

---

## 8. Verification Summary

1. **Automated Unit & Integration Tests (`npm test` — Vitest, 10/10 passing):**
   - `tests/unit/ingestion-and-intelligence.test.ts`: Validates all 37 EXIF photos across `N/S/E/W` hemispheres and `+09:00`/`+02:00`/`-03:00` timezones, Album & Takeout ZIP unpacking, Android/iOS master `Timeline.json` parity, São Paulo home estimation, 4-trip auto-detection, exact + linear `timelinePath` GPS matching, Kyoto burst deduplication, Italy/Patagonia/Rio assembly, and timezone-aware Quick Itinerary bucketing.
   - `tests/unit/animation-engine.test.ts`: Validates segment contiguity, `15s`/`30s`/`60s` preset accuracy, and finite monotonic 30fps `FrameState` continuity.
2. **Typecheck & Production Build (`npm run typecheck && npm run build`):** Passes cleanly with zero TypeScript or lint errors.
3. **Live Browser End-to-End Verification:**
   - Verified 4-trip Demo Gallery, Studio editing, Clean Travel & Dark Neon themes, Outro stats accuracy, and full 720×1280 H.264 `.mp4` exports on both **Autumn in Japan** (`6.1 MB`) and **Patagonia & Andes Explorer** (`5.8 MB`, **`450/450 frames map-verified · 295 tiles cached · 0 blank frames · 55s`**, 0 console errors), visually confirming rendered 3D map tiles across early stops, mid-flight zoom-out legs, and final stops.
