# Triplapse — Technical Architecture & Implementation Reference

This document specifies the implemented architecture, data contracts, core algorithms, two-phase rendering pipeline, UI structure, build status, and verification strategy for **Triplapse v1 + Phase A (Trust & Correctness Sprint)**.

For product vision, API feasibility research, and quick-start instructions, see [`README.md`](./README.md).

---

## 1. Architectural Principles

1. **Single Deterministic Animation Source of Truth:** A pure function `computeFrameState(project, schedule, timeMs)` drives **both** the interactive studio preview and the WebCodecs MP4 export. What the user previews is frame-for-frame identical to the exported video.
2. **Photos + Manual Stop/Location Control (Zero External Export Friction):** Stops are auto-clustered directly from photo EXIF GPS or Google Takeout JSON sidecars, and users can freely define stops manually (via the Import Wizard or Studio `+ Add Stop` for photo-free origin/layover/return waypoints), drag/reposition map pins, and click-assign photos that lack EXIF metadata. Google Maps `Timeline.json` import was intentionally removed to keep the user flow simple.
3. **Pure Basemap WebGL + Perspective-Projected Canvas2D Overlays:** MapLibre GL v5 renders **only** the 3D tilted OpenFreeMap vector basemap (zero dynamic GeoJSON sources). Curved route polylines, glow trails, stop pins, labels, transport icons, photo-collage popups, date HUD, intro/outro cards, and OpenStreetMap attribution are all drawn onto a synchronized Canvas2D layer using `map.project([lng, lat])`. Eliminating per-frame GeoJSON worker updates keeps `map.areTilesLoaded() && map.loaded()` strictly coupled to basemap tile readiness.
4. **Two-Phase Local Tile Caching (Zero Blank Map Frames):** A custom MapLibre `tlcache://` protocol caches OpenFreeMap TileJSON, `.pbf` vector tiles, and font glyphs in RAM + Browser Cache Storage with retry backoff and `.slice(0)` transfer-safe buffers. Before encoding starts, Phase 1 pre-caches every camera pose along the trajectory; Phase 2 strictly gates every frame on full tile readiness and a 16×16 blank-frame pixel probe inside an in-viewport Live Render Monitor.
5. **Privacy-First & Memory Discipline:** User photos and EXIF metadata remain strictly inside the browser (`IndexedDB`). Imported photos are downscaled immediately to `≤1200px` working blobs (`≤320px` thumbnails), every `VideoFrame` is explicitly closed (`frame.close()`) in `finally`, and object URLs / `ImageBitmap`s are disposed on cleanup.

---

## 2. Repository & Directory Structure

```text
triplapse/
├── .github/workflows/
│   └── deploy-pages.yml                 # Automated static export + GitHub Pages deploy on push to main
├── AGENTS.md                            # Always-on agent instructions (docs sync, git branching/commits, verification)
├── README.md
├── IMPLEMENTATION_PLAN.md
├── next.config.ts                       # output: 'export', trailingSlash, optional NEXT_PUBLIC_BASE_PATH & NEXT_DIST_DIR
├── package.json
├── postcss.config.mjs                   # Tailwind CSS v4 PostCSS plugin
├── public/
│   ├── .nojekyll                        # Prevents GitHub Pages from stripping Next.js `_next/` assets
│   └── demo-trips/                      # Gitignored; auto-synced from mock-data/ by predev/prebuild
├── tsconfig.json
├── vitest.config.ts
├── scripts/
│   ├── generate-mock-data.py            # Pure-Python EXIF 2.3 injector + 4-trip ZIP & sidecar generator
│   └── sync-demo-assets.mjs             # Copies 37 canonical EXIF JPEGs into public/demo-trips/ before dev/build
├── mock-data/
│   ├── README.md
│   ├── expected-ground-truth.json       # Machine-readable assertions for all 4 trips (37 photos)
│   ├── quick-itinerary.txt
│   └── trips/
│       ├── japan-autumn/                # 13 EXIF photos, quick-itinerary, metadata (+ local ZIPs)
│       ├── italy-classic/               # 9 EXIF photos, quick-itinerary, metadata (+ local ZIPs)
│       ├── patagonia-roadtrip/          # 8 EXIF photos, quick-itinerary, metadata (+ local ZIPs)
│       └── rio-weekend/                 # 7 EXIF photos, quick-itinerary, metadata (+ local ZIPs)
├── personas/
│   ├── README.md                        # Coverage matrix & feedback guide for the 6 user personas (ages 18-49)
│   ├── 01-maya-chen-gen-z-storyteller.md
│   ├── 02-lucas-ferreira-budget-backpacker.md
│   ├── 03-priya-nair-weekend-explorer.md
│   ├── 04-hannah-lindqvist-privacy-first-parent.md
│   ├── 05-diego-morales-roadtrip-photographer.md
│   └── 06-claire-dubois-boutique-travel-advisor.md
├── src/
│   ├── app/
│   │   ├── favicon.ico                  # Multi-size (48×48, 32×32, 16×16) tilted-compass & plane app icon
│   │   ├── icon.svg                     # Scalable Warm Atlas brand emblem (tilted 3D compass + crossing airplane)
│   │   ├── globals.css                  # Tailwind v4 + MapLibre CSS + custom scrollbars
│   │   ├── layout.tsx                   # Fonts (Plus Jakarta Sans, Space Grotesk, JetBrains Mono) + I18nProvider
│   │   ├── page.tsx                     # Home: Import Wizard + Saved Local Trips & Portable Backup Restore
│   │   └── studio/
│   │       └── page.tsx                 # Static query-param Studio (/studio?id=<tripId>) inside Suspense
│   ├── types/
│   │   ├── trip.ts                      # TripProject, TripStop, RouteLeg, PhotoAsset, ExportResolutionSpec
│   │   └── render.ts                    # RenderSchedule, FrameState, ExportConfig/Progress/Diagnostics
│   ├── lib/
│   │   ├── i18n/
│   │   │   ├── types.ts                 # Locale ('en' | 'pt-BR' | 'es' | 'fr'), LOCALE_OPTIONS & Messages contract
│   │   │   ├── detect.ts                # Browser navigator.languages / Accept-Language resolution + localStorage override
│   │   │   ├── index.ts                 # getMessages(), getIntlLocale(), formatNumber()
│   │   │   └── locales/                 # Type-checked dictionaries: en.ts, pt-BR.ts, es.ts, fr.ts
│   │   ├── geo/
│   │   │   ├── math.ts                  # Haversine, bearing, lerpGeo, medianGeoPoint, polyline sampling/slicing
│   │   │   └── curve.ts                 # getVisualLegPath() — Bezier arc bow + opposing return loops + Chaikin smoothing
│   │   ├── ingestion/
│   │   │   ├── exif-reader.ts           # exifr extraction (DateTimeOriginal + OffsetTimeOriginal + GPS)
│   │   │   ├── zip-limits.ts            # Streaming bounded JSZip entry reader & ZipLimitError ceilings
│   │   │   ├── zip-importer.ts          # Bounded streaming jszip extraction + Takeout .supplemental-metadata.json pairing
│   │   │   ├── image-processor.ts       # Header dimension bomb guard + OffscreenCanvas / Canvas downscaling (≤1200px & ≤320px)
│   │   │   └── quick-itinerary.ts       # Multilingual (EN/PT-BR/ES/FR/DE/IT) itinerary parser + local-date bucketing helper
│   │   ├── intelligence/
│   │   │   ├── stop-clustering.ts       # Adaptive spatio-temporal EXIF stop clustering + date-based bucketing
│   │   │   ├── photo-curator.ts         # 15s burst deduplication + evenly spaced 2-4 photo selection
│   │   │   ├── route-builder.ts         # @turf/greatCircle geodesic arcs + distance transport mode inference
│   │   │   ├── geocoder.ts              # Photon city/proximity forward & city-first reverse geocoding + 32-place offline fallback
│   │   │   └── trip-assembler.ts        # Unified Photos + Manual Stops TripProject builder + formatSubtitle()
│   │   ├── utils/
│   │   │   └── trip-format.ts           # Canonical ISO calendar dates, distance formatting, NFD filename slug, unique stop counts
│   │   ├── map/
│   │   │   ├── styles.ts                # OpenFreeMap Clean Travel, Dark Neon, Warm Atlas style builders + high-opacity HUD palettes
│   │   │   └── tile-cache.ts            # tlcache:// MapLibre protocol (RAM + Cache Storage + retry + stats)
│   │   ├── animation/
│   │   │   ├── easing.ts                # Cubic, spring overshoot (easeOutBack), angle lerp helpers
│   │   │   ├── scheduler.ts             # Exact segment duration allocation (Auto 10s–75s / 15s / 30s / 60s + short waypoint beats)
│   │   │   └── frame-state.ts           # Pure deterministic computeFrameState(project, schedule, timeMs, locale?) + transit context
│   │   ├── renderer/
│   │   │   ├── canvas-overlay.ts        # projectFrameGeometry() + safe-zone-aware projected routes/collages/bus glyph/HUD
│   │   │   ├── collage-layouts.ts       # computeOverlayScale + polaroid-stack, editorial-grid, hero-strip, film-strip
│   │   │   ├── webcodecs-export.ts      # Tier 1 pipelined producer/consumer exporter (30/60fps) + single-paint tile gate
│   │   │   └── capabilities.ts          # WebCodecs H.264 profile probing (High@5.1 / 5.0 / 4.2 / Main / Baseline)
│   │   ├── storage/
│   │   │   ├── db.ts                    # IndexedDB wrapper via `idb` (trips & assets stores + atomic saveTripWithAssets)
│   │   │   └── project-io.ts            # Schema-validated, bounded `.triplapse.zip` backup export & import
│   │   └── demo/
│   │       └── sample-trip.ts           # 4-trip Demo catalog & real EXIF-pipeline loader
│   ├── workers/
│   │   └── frame-encoder.worker.ts      # Dedicated OffscreenCanvas compositor + WebCodecs H.264 + mp4-muxer worker
│   ├── store/
│   │   └── studio-store.ts              # Zustand studio store (50-entry Undo/Redo, photo ordering, auto-subtitle sync, 450ms IndexedDB save)
│   └── components/
│       ├── common/
│       │   ├── LanguageSwitcher.tsx     # Compact inline-SVG flag button + EN / PT-BR / ES / FR dropdown (localStorage)
│       │   ├── PlaceSearchInput.tsx     # Debounced Photon + offline place autocomplete
│       │   └── TriplapseLogo.tsx        # Custom inline-SVG brand logo (tilted 3D compass + plane; mark & badge variants)
│       ├── i18n/
│       │   └── I18nProvider.tsx         # Client browser-locale detection context + <html lang>/title sync
│       ├── import/
│       │   └── ImportWizard.tsx         # Photo/ZIP picker, Manual Stops & Quick Itinerary (todayIso + Start≤End clamp), 4-card Demo Gallery
│       └── studio/
│           ├── StageViewport.tsx        # ResizeObserver-synced MapLibre GL (tlcache://) + Canvas2D preview + Move Pin pan/zoom
│           ├── PlaybackBar.tsx          # Responsive play/pause, restart, stop-tick scrubber, exact duration, safe-zone toggle
│           ├── StopSidebar.tsx          # Reorderable stop cards, Collage Order, 4-photo notice, undo banner, km/mi legs, unplaced tray
│           ├── StylePanel.tsx           # Aspect ratio, map themes, duration presets, title/HUD toggles, NFD backup download
│           └── ExportModal.tsx          # 1080p/720p & 30/60fps selector, Phase 1 monitor, collapsed telemetry, NFD MP4 player
└── tests/
    └── unit/
        ├── trip-format.test.ts               # Canonical UTC ISO dates, clamping, km/mi formatting, NFD slugs, unique stops & backup allowlist
        ├── ingestion-and-intelligence.test.ts  # 37 EXIF photos, ZIPs, hemisphere dates, multilingual parsing, city/proximity geocoder
        ├── animation-engine.test.ts            # Exact presets, 35-stop cap, curves, transit HUD, non-negative leg clamping, geocoder & projection
        ├── canvas-overlay.test.ts              # 0-photo Outro, unique stop parity, Reels safe zones, bus glyph, Film Strip clearance, HUD opacity
        ├── studio-store.test.ts                # 50-entry Undo/Redo, photo limit/reordering, auto-subtitle sync & missing IndexedDB guard
        ├── i18n.test.ts                        # Browser locale detection, recursive 4-locale key/type parity, multilingual itinerary & dates
        └── security-hardening.test.ts          # Backup schema validation, theme/schedule guards, ZIP/image bomb ceilings, no-referrer fetches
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
export type LocationSource = 'exif' | 'takeout-sidecar' | 'stop-date' | 'manual' | 'none';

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
  startDateIso?: string;
  endDateIso?: string;
  allPhotoIds: string[];
  featuredPhotoIds: string[]; // 0..4 curated photos displayed in popup collage (0 = transit/home stop)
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
  pathSource: 'geodesic-arc';
  distanceKm: number;
}

export interface TripSettings {
  aspectRatio: AspectRatio;
  mapTheme: MapThemeId;
  durationPreset: DurationPreset;
  showIntro: boolean;
  showOutroStats: boolean;
  showTimelineHud: boolean;
  distanceUnit: 'km' | 'mi';
}

export interface TripProject {
  id: string;
  schemaVersion: 1;
  title: string;
  subtitle?: string;
  subtitleCustomized?: boolean;
  createdAtMs: number;
  updatedAtMs: number;
  photos: PhotoAsset[];
  stops: TripStop[];
  legs: RouteLeg[];
  unplacedPhotoIds: string[];
  settings: TripSettings;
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
  overallProgress: number; // 0..1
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
    phaseProgress: number; // 0..1
    overallStopProgress: number; // 0..1
  };
  introOpacity: number;
  outroState?: {
    opacity: number;
    revealProgress: number; // 0..1
    stats: { totalKm: number; days: number; stops: number; photos: number };
  };
  activeStopIndex: number;
  segmentType: CueSegment['type'];
  activeLegLabel?: string;
  fromStopName?: string;
  toStopName?: string;
}

export interface ExportStageTimingMs {
  mapPaintMs: number;
  blankProbeMs: number;
  compositeMs: number;
  encodeMuxMs: number;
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
  cachingMs: number;
  renderEncodeMs: number;
  renderFps: number;
  avgFrameMs: number;
  stageTimingMs: ExportStageTimingMs;
  pipelineMode: 'single-thread' | 'worker-pipeline';
}
```

---

## 4. Detailed Module Specifications

### 4.1 Data Ingestion (`src/lib/ingestion/`)

#### A. Local Files, Album ZIPs & Google Takeout (`exif-reader.ts`, `zip-limits.ts`, `zip-importer.ts`, `image-processor.ts`)
- **Accepted formats:** `.jpg`, `.jpeg`, `.png`, `.webp`, `.heic`, `.heif`, and `.zip`.
- **EXIF extraction (`exif-reader.ts`):** Uses `exifr.parse(input, { gps: true, exif: true, tiff: true, reviveValues: true })`. Explicitly applies `OffsetTimeOriginal` / `OffsetTimeDigitized` / `OffsetTime` (e.g. `+09:00`, `+02:00`, `-03:00`) when reconstructing UTC epoch ms from wall-clock `DateTimeOriginal`, and filters Null Island `(0, 0)` coordinates. Photos without EXIF safely return `{ takenAtMs: null, location: null }` (local files fall back to `file.lastModified` for `takenAtMs`).
- **Bounded streaming ZIP & Takeout pairing (`zip-limits.ts`, `zip-importer.ts`):** Unpacks with `jszip` via `streamPhotosFromZip()`, ignoring `__MACOSX/` and dotfiles, enforcing archive size (`512 MB`), entry count (`5,000`), photo count (`500`), per-entry (`256 KB` JSON / `50 MB` photo), and cumulative uncompressed (`512 MB`) decompression ceilings via streaming reads, and downscaling each photo one at a time in `ImportWizard` so large archives never buffer all full-resolution buffers in RAM. Pairs images with matching `<photo>.supplemental-metadata.json` or `<photo>.json` sidecars, falling back to `geoDataExif` → `geoData` and `photoTakenTime.timestamp` whenever embedded EXIF GPS is absent.
- **Image dimension guard & downscaling (`image-processor.ts`):** Enforces a `50 MB` file cap and parses JPEG/PNG/WebP header dimensions before decoding (`≤16,384px` per edge, `≤64 MP` total surface, re-verified on `ImageBitmap`), then uses `createImageBitmap` + `OffscreenCanvas` (with `<canvas>` fallback) to encode:
  - **Working blob:** `≤1200px` max edge (`image/webp` quality `0.85`, JPEG fallback).
  - **Thumbnail blob:** `≤320px` max edge (`quality 0.75`).

#### B. Manual Stops & Quick Itinerary Builder (`quick-itinerary.ts`, `trip-format.ts`, `ImportWizard.tsx`)
- Users can search and add cities/landmarks individually with date ranges or paste newline/comma-separated itineraries (`"Oct 10-12 Tokyo\n12-13 Out Ushuaia (voo)"`, `"19-21 Juin Rome"`, ISO ranges, or plain city lists).
- **Multilingual & structural parsing (`quick-itinerary.ts`):** Recognizes `EN`, `PT-BR`, `ES`, `FR`, `DE`, and `IT` month names/abbreviations and localized transport hints (`voo`, `trem`, `autocarro`, `avión`, `voiture`, etc.), resolves cross-year date ranges, rejects invalid calendar dates and out-of-range days, guards comma splitting so place qualifiers stay intact, and preserves non-transport parenthetical qualifiers such as `(Chile)`.
- **Canonical calendar dates (`trip-format.ts`) vs. solar photo bucketing (`quick-itinerary.ts`):** Stop UI inputs, subtitles, `FrameState`, and `canvas-overlay.ts` use canonical `startDateIso`/`endDateIso` (`parseIsoDateToUtcMs` at `12:00 UTC`, `getStopDateRangeIso`, `clampDateRangeIso`, `todayIso`), preventing `±1` day shifts in Eastern or Western hemispheres. `dateIsoToLocalRangeMs(startDateIso, endDateIso, lng)` remains scoped solely to `bucketPhotosIntoStopsByDate` (`stop-clustering.ts`) so timestamped GPS-less photos align to their local solar day.
- **`ImportWizard` Phase A fixes:** Uses `todayIso()` (no hardcoded `'2025-10-10'`), clamps `Start > End` via `clampDateRangeIso`, passes `cityOnly: true` and sequential neighbor `proximity` when parsing quick itineraries, displays `qs.region` in Step 2 stop rows, clears `quickText` on successful parse, keeps `placeSearchPlaceholder` compact (`≤32` chars across all 4 locales), and adds `min-w-0` on the quick-itinerary `<textarea>`.

#### C. Stateless Google Photos Picker Integration *(Phase 6 — Pending)*
- Deferred per v1 focus on core local generation. When enabled, Next.js Route Handlers under `src/app/api/google-photos/*` will implement OAuth 2.0 PKCE (`photospicker.mediaitems.readonly`), encrypted `HttpOnly` token cookies, Picker session creation/polling, and an allowlisted (`*.googleusercontent.com`) streaming image proxy feeding into `IndexedDB` and Manual Stops / Studio placement.

---

### 4.2 Trip Intelligence Engine (`src/lib/intelligence/`)

1. **Adaptive Spatio-Temporal Stop Clustering (`stop-clustering.ts`):**
   - Groups chronologically sorted geotagged photos with an adaptive radius `ε` scaled from overall bounding-box diagonal `D`:
     - International / intercity (`D > 100 km`): `ε = 18 km`
     - Regional (`20 km < D ≤ 100 km`): `ε = 3.5 km`
     - Single-city neighborhood trip (`D ≤ 20 km`): `ε = clamp(D * 0.22, 0.6, 1.8) km`
   - Preserves chronological order (revisiting an origin city later creates a distinct final stop) and computes median centroids resistant to outlier GPS spikes.
   - Any photo lacking GPS coordinates is returned in `unplacedPhotoIds` and surfaced in the Studio's **Unplaced Photos** tray for click-to-assign (`assignUnplacedPhoto` sets its `location` and `locationSource: 'manual'`).
   - `bucketPhotosIntoStopsByDate` handles Manual Stops / Quick Itinerary trips with an `18h` soft boundary fallback (undated or out-of-range photos remain in `unplacedPhotoIds`).
2. **Smart Photo Curation (`photo-curator.ts`):**
   - Deduplicates rapid burst shots taken `< 15s` apart.
   - Picks 2–4 evenly time-spaced photos per stop (up to 4 for multi-day stops with `≥ 6` unique shots) and assigns a suited default `CollageLayout`.
3. **Reverse & Forward Geocoding (`geocoder.ts`):**
   - Queries Photon (`photon.komoot.io`) with an in-memory cache and a built-in **32-place**, diacritic-insensitive offline fallback table (`WELL_KNOWN_PLACES` covering Japan, Italy, Patagonia, Chile & South America hubs, Rio landmarks, and major world cities with multilingual aliases).
   - **City filtering & proximity bias:** `searchPlaces` supports `cityOnly` (`&layer=city` + settlement-tier ranking with well-known/unfiltered fallback for landmarks) and `proximity` (`&lat=&lon=` + bounded `2500 km` proximity bonus + `+10_000` explicit region qualifier boost) so ambiguous names (e.g., `Bariloche`) resolve near neighboring stops.
   - **Locality-first reverse geocoding:** `reverseGeocode` filters administrative sub-unit labels via `isAdminSubunitName` (`Comuna`, `Ejido`, `County`, etc.) and prefers clean city/town/village/locality names.
4. **Curved Route Builder (`route-builder.ts`, `src/lib/geo/curve.ts`):**
   - Infers `TransportMode` via distance heuristics (`> 450 km` → `flight`, `> 120 km` → `train`, `> 5 km` → `car`, else `walk`) while honoring manual overrides.
   - Generates 64-point `@turf/greatCircle` geodesic arcs and applies graceful lateral Bezier curvature (`getVisualLegPath`), automatically flipping the bow direction on reverse return legs so round-trip flights form clean loops instead of stacking.

---

### 4.3 Deterministic Animation & Choreography (`src/lib/animation/`)

- **Scheduler (`scheduler.ts`):** Allocates contiguous segments (`intro`, `stop`, `leg`, `outro`) with zero 50 ms deadband, proportional re-weighting, and integer remainder absorption so `15` / `30` / `60` presets hit `15000` / `30000` / `60000 ms` exactly (`30s` renders `00:30` in `PlaybackBar`). `Auto` enforces an exact `10_000 ms` floor and proportional `75_000 ms` cap without `1 ms` segment starvation. Photo-free waypoints receive a crisp `1.15s` base beat (`minMs: 650`).
- **Frame State (`frame-state.ts`):**
  - Uses canonical UTC bounds (`getCanonicalStopUtcBounds`), `countUniqueStops`, and `Number.isFinite` / `Math.max(0, ...)` non-negative clamping (`rawTimeMs`, `totalDurationMs`, `createdAtMs`, `leg.distanceKm`).
  - **Intro:** Smooth push-in from full-trip overview to Stop 0 while fading the title card out cleanly over the final 35%.
  - **Stop:** Tilted 3D framing (`pitch: 46° → 52°`, subtle `-5° → +6°` bearing sweep). Stops with photos shift north so the pin sits below the collage (`enter` spring `easeOutBack`, `hold` 4.5% Ken Burns drift, `exit`); photo-free waypoints (e.g. Home departure/return or layovers) stay dead-centered at a wider regional zoom with no collage card.
  - **Travel Leg:** `easeInOutCubic` progression along smoothly curved legs (`getVisualLegPath`) with dynamic midpoint zoom-out scaled by `log10(distanceKm)` (floor zoom `2.0` for intercontinental sweeps), oriented `activeTransport` heading, and `activeLegLabel` (`"${fromStop.name} → ${toStop.name}"`), `fromStopName`, `toStopName` transit context.
  - **Outro:** Pulls out to padded full-trip overview with all routes illuminated and snappy stats count-up (`revealProgress` completes in the first 40% of the outro; deduplicates identical round-trip start/end cities in `STOPS` via `countUniqueStops` while summing full outbound + return distance).

---

### 4.4 Two-Phase MapLibre GL + Canvas2D + WebCodecs Pipeline (`src/lib/map/`, `src/lib/renderer/`)

#### A. OpenFreeMap Themes & Local Tile Cache (`styles.ts`, `tile-cache.ts`)
- **3 Curated Themes:** **Clean Travel** (`clean-light`, OpenFreeMap `bright`), **Dark Neon** (`dark-modern`, runtime-recolored OpenFreeMap `positron`), and **Warm Atlas** (`warm-vintage`, warm parchment/terracotta recolor), with offline fallback style JSON and high-opacity `hudBg` (`0.95` clean/dark, `0.96` warm) + `hudBorder` (`0.16`/`0.28`/`0.26`) to prevent map label bleed-through.
- **`tlcache://` Custom Protocol (`tile-cache.ts`):**
  - `transformOpenFreeMapRequest` rewrites OpenFreeMap TileJSON, `.pbf` vector tiles, and `.pbf` font glyphs to `tlcache://` (shared by both Studio preview and MP4 exporter).
  - Lookup order: in-memory RAM `Map` → deduplicated in-flight promise → persistent Browser Cache Storage API (`triplapse-map-tiles-v1`) → `fetch` with exponential backoff retry (`250ms`, `650ms`, `1400ms`).
  - Handles empty `204`/`404` ocean `.pbf` tiles cleanly as 0-byte tiles and returns `.slice(0).buffer` so worker transfers never detach cached RAM bytes.

#### B. Projected Canvas2D Overlay Renderer (`canvas-overlay.ts`, `collage-layouts.ts`)
- Scales overlays smoothly via `computeOverlayScale(width, height)` so 9:16 (`1.0x`), 1:1 (`~0.80x`), and 16:9 (`~0.76x`) all remain cleanly proportioned:
  1. **Projected 3D Curved Routes & Stop Pins:** Densifies curved leg paths (`≤35 km` sub-segments) and projects each vertex through `map.project([lng, lat])` to draw upcoming dashed legs, glowing revealed trails, solid route cores, and z-ordered pulsing stop pins (unvisited → visited → active).
  2. **Deduplicated Stop Labels & Vector Transport Badges:** Suppresses stacked labels on identical round-trip coordinates and draws OS-independent vector paths for airplane (rotated to route heading relative to camera bearing), train, car, distinct tall-coach `bus`, ferry, and walk.
  3. **4 Collage Layouts & Reels Safe-Zone / Sprocket Clearance (`collage-layouts.ts`):** `polaroid-stack`, `editorial-grid`, `hero-strip`, `film-strip` — all using `drawImageCover` math for distortion-free mixed aspect-ratio cropping. On vertical formats (`ratio <= 0.85`), `hudY = height * 0.11`, vertical `boxY = Math.max(height * 0.19, hudBottom + height * 0.025)` clears the Top HUD even during peak `enter` overshoot, Outro card (`cardX = 0.05w`, `cardW = 0.78w`, `cardY = min(0.62h, 0.8h - cardH)`) clears the right 15% Reels UI bar with `metricMaxW` clamping, and `film-strip` bottom padding (`stripPadTop = 36s`, `stripPadBottom = 64s`) keeps captions clear of sprocket holes.
  4. **Date Progress HUD, Intro Title Card, Outro Stats Card & Attribution:** Timeline HUD displays `frame.activeLegLabel` (`Origin → Destination`) during legs, Intro & Outro share `countUniqueStops` parity, `0`-photo trips render `0` photos/memories (`outro.stats.photos <= 0` guard), `distanceUnit` (`km`/`mi`) applies to Outro distance, and `© OpenStreetMap • Triplapse` attribution uses `0.90` background alpha.

#### C. Tier 1 Multithreaded Frame-Verified WebCodecs Exporter (`webcodecs-export.ts`, `frame-encoder.worker.ts`, `capabilities.ts`, `ExportModal.tsx`)
1. **H.264 Probe (`capabilities.ts`):** Probes `avc1.640033` (High@5.1 for 1080p60) → `avc1.640032` → `avc1.64002a` → `avc1.640028` → `avc1.4d002a` → `avc1.4d0028` → `avc1.420028` → `avc1.64001f` → `avc1.42001f` with even pixel dimensions and 1.4× bitrate scaling at 60 fps.
2. **In-Viewport Export Map + Multi-Worker Decoding (`ExportModal.tsx`, `tile-cache.ts`):** Calls `maplibregl.setWorkerCount(2..4)` (overriding MapLibre v5's Chrome/Linux default of `1` worker) and mounts the full-resolution (`pixelRatio: 1`) export `MapLibreMap` inside a CSS-scaled visible monitor box with `canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true }`, `fadeDuration: 0`, `maxTileCacheSize: 600`, `maxTileCacheZoomLevels: 14`, and `cancelPendingTileRequestsWhileZooming: false`. `ExportModal` renders a scrollable `max-h-[90dvh]` dialog, shows unified `Phase 1` badges during both `preparing` and `caching`, hides raw WebCodecs diagnostics (`framesVerified`, `tilesCached`, `blankFrames`, `[data-testid="export-benchmark-stats"]`) behind a collapsed-by-default `"Technical details"` toggle, and downloads `.mp4` files with `slugifyFilename`.
3. **Phase 1 (`caching`):** Steps dense camera waypoints every `300ms` (plus all segment boundaries & integer zoom crossings), strictly awaiting `waitForTilesStrictlyReady` until `tlcache://` has `inFlight === 0` and MapLibre reports `isStyleLoaded() && areTilesLoaded() && loaded()`.
4. **Phase 2 (`rendering` — Asynchronous 2-Stage Producer/Consumer Pipeline):**
   - **Main Thread Producer:** Pre-densifies curved legs once (`precomputeDenseVisualLegs`), executes a single verified WebGL paint per pose (`renderSingleVerifiedMapFrame` — resolving on the exact `'render'` event where `areTilesLoaded() && loaded()` is true, eliminating duplicate repaints and redundant 2nd `rAF` waits), runs the `16×16` blank-frame pixel probe (`inspectMapCanvasBlankness`) on frame 0, tile-wait frames, segment/stop transitions, integer zoom crossings, and a 1 Hz audit (retrying up to 2× synchronously if needed), extracts transferable `Float32Array` screen coordinates via `projectFrameGeometry()`, captures the WebGL canvas with `createImageBitmap()`, and transfers `[mapBitmap, ...buffers]` to the worker under a bounded credit window (`MAX_WORKER_IN_FLIGHT = 4`).
   - **Dedicated Worker Consumer (`src/workers/frame-encoder.worker.ts`):** Registers document `@font-face` rules via `FontFace` into `self.fonts`, composites `mapBitmap` + `drawFrameOverlay()` onto an `OffscreenCanvas(width, height)` in strict FIFO order, transfers throttled Live Render Monitor `previewBitmap` snapshots back on `ack`, encodes via WebCodecs `VideoEncoder` (`frame.close()` in `finally`, `encodeQueueSize < 6` backpressure), muxes into a `fastStart: 'in-memory'` H.264 `.mp4` via `mp4-muxer`, and transfers the final `ArrayBuffer` back. Automatically falls back to the main thread if `Worker` or `OffscreenCanvas` is unavailable.
   - **Diagnostics:** Returns `{ blob, diagnostics }` including `verifiedFrames / totalFrames`, `tilesCached`, `unverifiedFrames`, `pipelineMode`, `cachingMs`, `renderEncodeMs`, `renderFps`, `avgFrameMs`, and per-stage `stageTimingMs` (`mapPaintMs`, `blankProbeMs`, `compositeMs`, `encodeMuxMs`).

---

## 5. Local Storage, Studio UI & Safety (`src/lib/storage/`, `src/store/`, `src/components/studio/`, `src/app/`)

- **IndexedDB (`triplapse-db`, v1 — `db.ts`):**
  - `trips` store (`keyPath: 'id'`, index `'by-updated'`): stores `TripProject`.
  - `assets` store (`keyPath: 'id'`, index `'by-trip'`): stores `{ id, tripId, workingBlob, thumbBlob }`.
  - `saveTripWithAssets()` writes the `trips` record and all `assets` blobs in a single atomic `readwrite` transaction (used by `ImportWizard`, `importTripBackupZip`, and `createDemoTrip`) so failed or GPS-less imports never leave orphaned photo blobs in `IndexedDB`.
- **Zustand Store (`studio-store.ts`):** Debounces `saveTrip` writes by `450ms` (with stale-write sequence guards and `typeof indexedDB === 'undefined'` safety), maintains a 50-entry Undo/Redo stack (`past`/`future`, `undo`, `redo`, wired to header buttons + `Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`, `Ctrl+Y`), auto-syncs non-customized `subtitle` on stop/date/locale changes (`subtitleCustomized`), warns via `featuredLimitNotice` instead of silently overwriting photo #4, and supports `moveFeaturedPhoto` collage reordering.
- **Responsive Studio & Home Safety (`src/app/page.tsx`, `src/app/studio/page.tsx`, `StageViewport.tsx`, `StopSidebar.tsx`, `PlaybackBar.tsx`, `StylePanel.tsx`):**
  - **Home (`src/app/page.tsx`):** Displays `countUniqueStops` and `formatDistanceValue` (`km`/`mi`, clamping non-negative `leg.distanceKm`) on saved trip cards, and protects trip deletion with an accessible `role="dialog"` confirmation modal + inline `role="alert"` error banner (while preserving the existing 0-photo `<Compass />` empty-card layout).
  - **Studio (`src/app/studio/page.tsx`, `StageViewport.tsx`):** Single-tree layout adapts cleanly across phones (`<md`: `h-[47dvh] min-h-[280px]` stage + `Stops`/`Style` tabs), tablets (`md`: 2-row CSS grid), and desktops (`lg+`: 3-column flex) without unmounting MapLibre; `useLayoutEffect` + `ResizeObserver` keep `map.resize()` and Canvas2D projections synced across `16:9 ↔ 9:16` switches and mobile `00:00` renders; `Move Pin` enables MapLibre pan/zoom and hides blocking overlays until placement finishes or is cancelled.
  - **`StopSidebar.tsx` & `PlaybackBar.tsx`:** Canonical date inputs (`clampDateRangeIso`), `km`/`mi` leg distances, `Collage Order` reorder controls + `role="alert"` 4-photo notice, inline stop-delete `Undo` banner, accessible `alt`/`title`/`aria-label`/`aria-disabled` + select-stop `role="status"` feedback on `Unplaced Photos`, and a 2-row responsive `PlaybackBar` scrubber (`[0, 100]` clamped stop ticks, rounded `00:30` duration).
- **Portable Backups (`project-io.ts`, `StylePanel.tsx`):** Exports `.triplapse.zip` backups using `slugifyFilename(project.title, 'trip')` NFD normalization and restores `project.json` + photo blobs after `zip-limits.ts` ceiling checks and `validateAndSanitizeBackupProject` allowlist validation (preserving `startDateIso`, `endDateIso`, and `subtitleCustomized`). Restore lives in the Home screen's bottom Saved Trips / Backup Restore area (and `.triplapse.zip` files dropped in Step 1 auto-restore) so first-time mobile users land directly on photo upload rather than backup import.
- **Browser Security Policies (`layout.tsx`, `geocoder.ts`, `styles.ts`, `tile-cache.ts`):** Sets `<meta name="referrer" content="no-referrer">` and a static-export-compatible `<meta http-equiv="Content-Security-Policy">` restricting `connect-src` to `'self'`, `https://tiles.openfreemap.org`, and `https://photon.komoot.io` (plus `blob:`/`data:`), `object-src 'none'`, `base-uri 'self'`, and `form-action 'none'`. All external `fetch()` calls pass `referrerPolicy: 'no-referrer'` and `credentials: 'omit'` with explicit `AbortController` timeouts.

---

## 6. Implementation Status by Phase

| Phase | Scope | Status |
|---|---|---|
| **Mock Data Suite** | 4 complete mock trips (Japan, Italy, Patagonia, Rio — 37 EXIF JPEGs, Album/Takeout ZIPs, Quick Itineraries, lossless generator) | ✅ Completed |
| **Phase 1** | Next.js 16 / TypeScript / Tailwind v4 scaffolding, core types, `IndexedDB` persistence, Zustand store, 4-trip Demo Gallery | ✅ Completed |
| **Phase 2** | OpenFreeMap 3D vector themes, deterministic animation engine, projected Canvas2D curved routes/pins, 4 collage layouts, HUD & Studio preview | ✅ Completed |
| **Phase 3** | Option 2 Two-Phase Local Tile Cache (`tlcache://`), strict per-frame tile gate + blank-frame guard, Live Render Monitor, WebCodecs H.264 `.mp4` exporter (30/60 fps) | ✅ Completed |
| **Phase 4** | EXIF reader, Album/Takeout ZIP importer, adaptive EXIF stop clustering, burst deduplication, curved route builder, Photon + accent-free offline geocoder | ✅ Completed |
| **Phase 5** | Streamlined Import Wizard (Photos/ZIP + Manual Stops & Quick Itinerary), Stop-by-Stop Studio Editor (`StopSidebar` with photo-free Start/After/End/Round-trip stops, pin picking, unplaced tray, `StylePanel`, `.triplapse.zip` backup) | ✅ Completed |
| **Phase A** | **Trust & Correctness Sprint:** Responsive phone/tablet/desktop Studio + `ResizeObserver` projection sync, canonical hemisphere-safe calendar dates, multilingual parsing & city/proximity geocoding + city-first reverse-geocoding, `Move Pin` pan/zoom, 50-entry Undo/Redo & Home delete confirmation, photo reordering & 4-photo notice, `0`-photo & round-trip counts, Reels safe-zone & Film Strip clearance, distinct `bus` glyph, `Origin → Destination` HUD & high-opacity pills, exact `15s/30s/60s` duration presets, `km`/`mi` parity, collapsed `ExportModal` telemetry & unified Phase 1 badge, NFD filename slugs, and 65 unit tests | ✅ Completed |
| **Phase 6** | Stateless Google Photos Picker OAuth2 PKCE + allowlisted image-streaming proxy (`/api/google-photos/*`) | ⏳ Deferred / Next |

---

## 7. Key Technical Risks & Mitigations

| Risk | Mitigation Implemented |
|---|---|
| **Blank/unrendered map frames during MP4 export** | Solved via Option 2: `tlcache://` RAM + Cache Storage pre-pass, projected Canvas2D routes (no GeoJSON worker interference), `maxTileCacheSize: 600`, in-viewport Live Render Monitor, strict `areTilesLoaded() && loaded()` gate, and 16×16 blank-frame retry probe. |
| **Photos without EXIF GPS or timestamps** | Never rejected; bucketed via Manual Stops dates when timestamps exist, or routed into the Studio's accessible **Unplaced Photos** tray for one-click manual assignment to any stop (with clear select-stop guidance). |
| **WebCodecs H.264 profile compatibility** | Probes High@5.1 → High@5.0 → High@4.2 → High@4.0 → Main → Baseline profiles automatically; offers 720p Fast Export & 30/60 fps presets with clear capability diagnostics tucked behind `"Technical details"`. |
| **Memory exhaustion during 1080p export** | Downscales photos to `≤1200px` on import, closes every `VideoFrame` in `finally`, copies cached tile buffers safely (`.slice(0)`), and throttles when `encodeQueueSize >= 6`. |
| **Hemisphere ±1 day shift & timezone drift on date-only itineraries** | `src/lib/utils/trip-format.ts` (`parseIsoDateToUtcMs`, `getStopDateRangeIso`, `clampDateRangeIso`) anchors canonical `startDateIso`/`endDateIso` at `12:00 UTC` without longitude shifts for UI, subtitles, and overlays, while `dateIsoToLocalRangeMs()` stays scoped to `bucketPhotosIntoStopsByDate` photo alignment (`+09:00` JST verified). |
| **Studio viewport resize / WebGL-Canvas desync** | Single-tree `<md`/`md`/`lg+` layout keeps `MapLibreMap` mounted; `useLayoutEffect` + `ResizeObserver` trigger `map.resize()` and redraw projected Canvas2D overlays on `'render'`/`'move'`/`'resize'` without `transition-all` dimension lag. |
| **Ambiguous city geocoding & admin sub-unit reverse-geocoding** | `searchPlaces` applies `cityOnly` (`&layer=city` + settlement-tier ranking) and neighbor `proximity` bias (`&lat=&lon=` + bounded `2500 km` score + `+10_000` explicit region boost); `reverseGeocode` filters `Comuna`/`Ejido`/`County` sub-units via `isAdminSubunitName`. |
| **Single-city vs. intercity stop clustering** | Adaptive radius scales continuously from `18 km` (international) to `3.5 km` (regional) down to `0.6–1.8 km` (intra-city neighborhoods, verified on Rio's 7 km coastal footprint). |
| **MapLibre GL v5 `preserveDrawingBuffer` API change** | Configured via v5 `canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true }`. |
| **Social UI overlapping collages/HUD & Film Strip sprockets** | Enforced Reels `9:16` safe-zone bounds (`hudY = 0.11h`, vertical `boxY` clearance above HUD + peak overshoot, Outro `0.05w`/`0.78w`), Film Strip bottom sprocket padding, high-opacity `hudBg` (`0.95`/`0.96`), and interactive Safe Zones overlay toggle in the Studio. |

---

## 8. Verification Summary

1. **Automated Unit & Integration Tests (`npm test` — Vitest 5.1.2, 65/65 passing across 7 test files):**
   - `tests/unit/trip-format.test.ts` (`8` tests): Validates `parseIsoDateToUtcMs`, `todayIso`, `addDaysIso`, `getStopDateRangeIso`, `clampDateRangeIso`, `formatDistanceValue`, `slugifyFilename` (NFD + non-NFD Latin transliteration), `countUniqueStops`, and `validateAndSanitizeBackupProject` Phase A field allowlisting.
   - `tests/unit/ingestion-and-intelligence.test.ts` (`13` tests): Validates all 37 EXIF photos across `N/S/E/W` hemispheres and `+09:00`/`+02:00`/`-03:00` timezones, GPS-less routing to `unplacedPhotoIds`, Album & Takeout ZIP unpacking, pure EXIF adaptive stop clustering across all 4 trips, hemisphere calendar dates, multilingual quick-itinerary parsing (`EN/PT-BR/ES/FR/DE/IT`, cross-year/invalid dates, `(Chile)` preservation), `cityOnly` + `proximity` geocoding, and `isAdminSubunitName` reverse-geocoding.
   - `tests/unit/animation-engine.test.ts` (`15` tests): Validates segment contiguity, exact `15s`/`30s`/`60s` presets & 35-stop `auto` cap / `10s` floor, 30fps `FrameState` continuity, `Origin → Destination` leg HUD context, canonical UTC calendar dates, `NaN`/non-finite and negative `leg.distanceKm` clamping, curved route geometry & opposing round-trip arcs, aspect-aware scaling & 60fps bitrates, photo-free waypoint framing/deduplication, offline geocoding, and `precomputeDenseVisualLegs` / `projectFrameGeometry`.
   - `tests/unit/canvas-overlay.test.ts` (`7` tests): Validates `0`-photo Outro rendering, Intro/Outro `countUniqueStops` parity, Reels `9:16` safe zones (Top HUD, vertical collage clearance, Outro right-bar clearance), `Origin → Destination` Timeline HUD, distinct `bus` coach glyph, Film Strip bottom sprocket clearance, high-opacity HUD/attribution surfaces, and Outro metric `maxWidth`.
   - `tests/unit/studio-store.test.ts` (`8` tests): Validates 50-entry Undo/Redo with selection & `currentTimeMs` clamping, `setProject` & missing `indexedDB` safety, canonical `addStop` dates, `4`-photo limit notice without overwriting #4, `moveFeaturedPhoto` reordering, and `subtitleCustomized` auto-sync / clear / locale undo.
   - `tests/unit/i18n.test.ts` (`8` tests): Validates browser language matching (`en`, `pt-BR`, `es`, `fr`), preference ordering, `Accept-Language` `q`-weight parsing, recursive 4-locale key/value-type parity, compact `placeSearchPlaceholder` (`≤32` chars) & `km`/`mi` Home card formatting, multilingual quick-itinerary parsing, and localized default trip titles & collage dates.
   - `tests/unit/security-hardening.test.ts` (`6` tests): Validates strict `.triplapse.zip` backup schema sanitization & rejection of traversal IDs/invalid coordinates/oversized paths, `MAP_THEMES` own-property guards & render schedule duration clamping, streaming ZIP bomb & entry/archive limit enforcement, JPEG/PNG image dimension bomb guards, and `no-referrer` / `credentials: 'omit'` enforcement on external fetches.
2. **Typecheck & Isolated Production Build (`npm run typecheck` & `NEXT_DIST_DIR=.next-verify npm run build && rm -rf .next-verify && git checkout -- tsconfig.json`):** Passes cleanly with zero TypeScript errors and builds static pages (`/`, `/_not-found`, `/icon.svg`, `/studio`) cleanly.
3. **Live Browser 1080p 60 fps Benchmark & End-to-End Verification:**
   - **Autumn in Japan 2025 (15s · 1080×1920 @ 60 fps · 900 frames · ~16.6 MB):**
     - **Baseline (`single-thread`):** Phase 2 `130.31s` (`6.9 fps`, `144.8 ms/frame`; `map 115.4s / probe 9.2s / overlay 1.5s / encode 0.1s`), `2m 41s` total, `900/900` verified, `0` blank frames.
     - **Tier 1 (`worker-pipeline`, production default):** Phase 2 **`50.81s`** (**`17.7 fps`**, `56.5 ms/frame`; `map 43.8s / probe 1.8s / overlay 0.8s / encode 15.3s` overlapped off-thread), `1m 19s` total, `900/900` verified, `0` blank frames (**2.56× faster Phase 2**).
       - **Tier 3 Prototype (`sharded-worker-pipeline (2x)` — evaluated & rejected for single-GPU browsers):** Phase 2 `76.64s` (`11.7 fps`, `85.2 ms/frame`; cumulative `map 137.0s / probe 3.3s / overlay 0.8s / encode 26.9s`), `1m 46s` total, `900/900` verified, `0` blank frames (**51% slower than Tier 1**). Although GOP-aligned `mp4-muxer` `addVideoChunkRaw()` concatenation produced seamless video across the 8.0s shard seam, running two `1080×1920` WebGL `MapLibreMap` contexts + two H.264 encoders simultaneously on one browser GPU caused context-switch thrashing and encoder contention. Reverted to **Tier 1 (`K = 1`)** as the fastest client-side pipeline.
   - **Static GitHub Pages Subpath Verification (`http://localhost:3011/triplapse/`):** Built with `NEXT_PUBLIC_BASE_PATH=/triplapse npm run build` (`12 MB` `out/`), verified home page + 4 static demo covers, Rio demo launch to `/triplapse/studio/?id=...`, HTTP 200 hard refresh restoring from `IndexedDB`, bundled Web Worker loading under `/triplapse/_next/static/chunks/`, and 720×1280 @ 30fps `worker-pipeline` export (`547/547` verified, `0` blank frames, `16.11s` / `34 fps`, `0` console/network errors).
