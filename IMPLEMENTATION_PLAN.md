# Travel Ticks — Full Implementation Plan

This document specifies the complete technical architecture, data contracts, core algorithms, rendering pipeline, UI design, phased milestones, and verification strategy for **Travel Ticks v1**.

For product background, API feasibility research, and architectural decision rationales, see [`README.md`](./README.md).

---

## 1. Architectural Principles

1. **Single Deterministic Animation Source of Truth:** A pure function `computeFrameState(project, timeMs)` drives **both** the interactive studio preview and the offline WebCodecs MP4 export. What the user previews is frame-for-frame identical to the exported video.
2. **Perspective-Accurate Map + Crisp Canvas2D Overlays:** Route polylines and stop markers are rendered natively inside MapLibre GL's WebGL layers so they obey 3D pitch/bearing perspective cleanly. Floating photo-collage popups, timeline HUD, transport icons, intro/outro cards, and attribution watermarks are rendered onto a synchronized Canvas2D layer for sharp 1080p typography and smooth spring animations — without fragile DOM-to-Canvas hacks (`html2canvas`).
3. **Privacy-First & Zero Server Storage:** User photos, EXIF data, and `Timeline.json` files stay strictly in the browser (`IndexedDB`). The Next.js backend exists solely as a stateless OAuth + image-streaming proxy for the Google Photos Picker API.
4. **Memory Discipline:** Imported photos are downscaled immediately to `≤1200px` working blobs (`≤320px` editor thumbnails). Every `VideoFrame` is explicitly closed (`frame.close()`) immediately after queuing into `VideoEncoder`, and object URLs are revoked on unmount.

---

## 2. Repository & Directory Structure

```text
travel_ticks/
├── README.md
├── IMPLEMENTATION_PLAN.md
├── next.config.ts
├── package.json
├── tsconfig.json
├── tailwind.config.ts
├── .env.example                     # GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET, NEXT_PUBLIC_APP_URL
├── public/
│   ├── demo/                        # Curated CC0/bundled sample trip photos + sample itinerary
│   └── icons/                       # Vector transport icons (plane, train, car, walk, boat, bus)
├── src/
│   ├── app/
│   │   ├── layout.tsx               # App shell, fonts, metadata
│   │   ├── page.tsx                 # Landing / My Trips + Import Wizard entry
│   │   ├── studio/[tripId]/
│   │   │   └── page.tsx             # Main Stop-by-Stop Studio + Preview + Export
│   │   └── api/
│   │       └── google-photos/
│   │           ├── auth/
│   │           │   ├── start/route.ts      # Initiates OAuth2 PKCE flow
│   │           │   ├── callback/route.ts   # Exchanges code → encrypted HttpOnly cookie
│   │           │   └── status/route.ts     # Checks connection state / logout (DELETE)
│   │           ├── sessions/
│   │           │   ├── route.ts            # POST: create Picker session (returns pickerUri)
│   │           │   └── [sessionId]/
│   │           │       ├── route.ts        # GET: poll session status (mediaItemsSet)
│   │           │       └── items/route.ts  # GET: paginated PickedMediaItem list
│   │           └── proxy/
│   │               └── route.ts            # GET: stateless allowlisted image byte streamer
│   ├── types/
│   │   ├── trip.ts                  # TripProject, TripStop, RouteLeg, PhotoAsset, Settings
│   │   ├── timeline.ts              # Normalized Google Maps Timeline records & detected trips
│   │   └── render.ts                # RenderSchedule, FrameState, ExportConfig, ExportProgress
│   ├── lib/
│   │   ├── ingestion/
│   │   │   ├── exif-reader.ts       # exifr extraction (DateTimeOriginal, GPS, orientation)
│   │   │   ├── zip-importer.ts      # jszip extraction + Google Takeout .json sidecar pairing
│   │   │   ├── image-processor.ts   # HEIC fallback + OffscreenCanvas downscaling (1200px / 320px)
│   │   │   ├── timeline-parser.ts   # Android (semanticSegments) & iOS (array) Timeline.json parser
│   │   │   ├── trip-detector.ts     # Home estimation + excursion clustering from Timeline.json
│   │   │   ├── quick-itinerary.ts   # Freeform text itinerary parser ("Oct 10-13 Rome, ...")
│   │   │   └── google-photos.ts     # Client helper for Picker popup, polling, and blob hydration
│   │   ├── intelligence/
│   │   │   ├── timestamp-matcher.ts # Binary-search photo createTime ↔ Timeline GPS correlation
│   │   │   ├── stop-clustering.ts   # Adaptive spatio-temporal DBSCAN stop grouping
│   │   │   ├── photo-curator.ts     # Auto-picks 2-4 well-spaced photos per stop
│   │   │   ├── route-builder.ts     # Douglas-Peucker simplification, great-circle arcs, mode inference
│   │   │   ├── geocoder.ts          # Throttled Photon/Nominatim forward & reverse geocoding + cache
│   │   │   └── trip-assembler.ts    # Orchestrates all sources into a normalized TripProject
│   │   ├── map/
│   │   │   ├── styles.ts            # OpenFreeMap Light, Dark Modern, Warm Vintage style builders
│   │   │   └── layers.ts            # GeoJSON route layers, glow halo, dashed upcoming path, stop pins
│   │   ├── animation/
│   │   │   ├── easing.ts            # Cubic/quintic easing, spring overshoot for popup cards
│   │   │   ├── scheduler.ts         # Allocates ms segments across intro/legs/stops/outro
│   │   │   └── frame-state.ts       # Pure computeFrameState(project, timeMs)
│   │   ├── renderer/
│   │   │   ├── canvas-overlay.ts    # Draws collages, HUD timeline, transport icon, intro/outro, OSM credit
│   │   │   ├── collage-layouts.ts   # polaroid-stack, editorial-grid, hero-strip, film-strip
│   │   │   ├── webcodecs-export.ts  # Offscreen MapLibre stepper + VideoEncoder + mp4-muxer
│   │   │   └── capabilities.ts      # WebCodecs H.264 profile probing & browser diagnostics
│   │   ├── storage/
│   │   │   ├── db.ts                # IndexedDB schema via `idb` (trips, assets, geocodeCache)
│   │   │   └── project-io.ts        # `.trip.json` export & import serializer
│   │   └── demo/
│   │       └── sample-trip.ts       # Prebuilt sample trip loader for instant zero-upload testing
│   ├── store/
│   │   └── studio-store.ts          # Zustand store (active trip, playback clock, dirty/save status)
│   └── components/
│       ├── import/
│       │   ├── ImportWizard.tsx     # 4-path unified import flow + Demo button
│       │   ├── TimelineGuide.tsx    # Android / iOS visual 3-step export walkthrough
│       │   ├── DetectedTripsModal.tsx # Pick a trip auto-detected from Timeline.json
│       │   ├── GooglePhotosConnect.tsx # Launch Picker session + live selection polling
│       │   └── QuickItineraryForm.tsx  # Paste text or search stops + date ranges
│       ├── studio/
│       │   ├── StudioShell.tsx      # Responsive 3-pane studio layout
│       │   ├── StageViewport.tsx    # Synchronized MapLibre GL + Canvas2D preview + safe-zone toggle
│       │   ├── PlaybackBar.tsx      # Play/pause, scrubber with stop ticks, timecode
│       │   ├── StopSidebar.tsx      # Drag-to-reorder stop list, add/merge/delete stops
│       │   ├── StopInspector.tsx    # Edit name/dates, pick 2-4 collage photos, layout, transport
│       │   ├── UnplacedTray.tsx     # Photos missing GPS/date match for 1-click stop assignment
│       │   ├── StylePanel.tsx       # Map theme, aspect ratio, duration preset, intro/outro text
│       │   └── ExportModal.tsx      # 1080p/720p selector, live progress, ETA, cancel, download
│       └── common/
│           └── PlaceSearchInput.tsx # Debounced Photon place autocomplete
└── tests/
    ├── unit/
    │   ├── timeline-parser.test.ts
    │   ├── timestamp-matcher.test.ts
    │   ├── stop-clustering.test.ts
    │   ├── quick-itinerary.test.ts
    │   └── frame-state.test.ts
    ├── fixtures/                    # Synthetic Android & iOS Timeline.json, mock EXIF & Picker JSON
    └── e2e/
        └── studio-export.spec.ts    # Playwright end-to-end demo load, edit, and MP4 export check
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

export interface PhotoAsset {
  id: string;
  tripId: string;
  filename: string;
  source: 'local' | 'zip' | 'google-photos-picker' | 'demo';
  takenAtMs: number | null;        // Original EXIF or Picker createTime (UTC ms)
  location: GeoPoint | null;
  locationSource: 'exif' | 'takeout-sidecar' | 'timeline-exact' | 'timeline-interpolated' | 'stop-date' | 'manual' | 'none';
  locationConfidence: number;      // 0..1
  width: number;                   // Working blob dimensions (≤1200px max edge)
  height: number;
  aspectRatio: number;
  caption?: string;
}

export interface TripStop {
  id: string;
  order: number;
  name: string;                    // e.g. "Kyoto" or "Fushimi Inari"
  region?: string;                 // e.g. "Japan"
  center: GeoPoint;
  startMs: number;
  endMs: number;
  allPhotoIds: string[];           // All photos associated with this stop
  featuredPhotoIds: string[];      // 2-4 curated photos shown in the collage popup
  collageLayout: CollageLayout;
  customZoom?: number;             // Optional override (default auto-calculated)
  holdDurationMs?: number;         // Optional override
}

export interface RouteLeg {
  id: string;
  fromStopId: string;
  toStopId: string;
  transportMode: TransportMode;
  path: GeoPoint[];                // Simplified Timeline GPS track OR generated geodesic curve
  pathSource: 'timeline-gps' | 'geodesic-arc';
  distanceKm: number;
}

export interface TripProject {
  id: string;
  schemaVersion: 1;
  title: string;                   // Intro title card (e.g. "Autumn in Japan")
  subtitle?: string;               // e.g. "Oct 10 – Oct 19, 2025"
  createdAtMs: number;
  updatedAtMs: number;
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

### 3.2 Deterministic Render Schedule (`src/types/render.ts`)

```ts
export type CueSegment =
  | { type: 'intro'; startMs: number; endMs: number }
  | { type: 'stop'; stopIndex: number; stopId: string; startMs: number; endMs: number }
  | { type: 'leg'; legIndex: number; legId: string; startMs: number; endMs: number }
  | { type: 'outro'; startMs: number; endMs: number };

export interface FrameState {
  timeMs: number;
  totalDurationMs: number;
  overallProgress: number;         // 0..1
  currentDateMs: number;
  camera: {
    center: [number, number];      // [lng, lat]
    zoom: number;
    pitch: number;                 // 0..60 degrees
    bearing: number;               // -180..180 degrees
  };
  revealedLegs: Array<{
    legId: string;
    progress: number;              // 0..1
  }>;
  activeTransport?: {
    mode: TransportMode;
    position: [number, number];
    bearingDeg: number;
  };
  activeCollage?: {
    stopId: string;
    stopName: string;
    region?: string;
    dateLabel: string;
    layout: CollageLayout;
    photoIds: string[];
    phase: 'enter' | 'hold' | 'exit';
    phaseProgress: number;         // 0..1
  };
  introOpacity: number;
  outroState?: {
    opacity: number;
    stats: { totalKm: number; days: number; stops: number; photos: number };
  };
  activeStopIndex: number;
}
```

---

## 4. Detailed Module Specifications

### 4.1 Multi-Source Data Ingestion (`src/lib/ingestion/`)

#### A. Local Files, Album ZIPs & Google Takeout (`exif-reader.ts`, `zip-importer.ts`, `image-processor.ts`)
- **Accepted formats:** `.jpg`, `.jpeg`, `.png`, `.webp`, `.heic`, `.heif`, and `.zip`.
- **ZIP processing:** Stream entries with `jszip`. Ignore `__MACOSX` and hidden files. Pair any image entry with matching Google Takeout sidecar files (`<filename>.json` or `<filename>.supplemental-metadata.json`).
- **EXIF extraction:** Use `exifr.parse(file, { gps: true, exif: true })` to extract `DateTimeOriginal` (fallback: `CreateDate` → file `lastModified` flagged low-confidence) and `latitude`/`longitude`. Filter invalid `(0, 0)` coordinates.
- **Takeout sidecar merge:** If embedded EXIF GPS is absent, read `geoDataExif` (fallback: `geoData`) and `photoTakenTime.timestamp` from the paired `.json` sidecar.
- **Image downscaling pipeline:**
  - If HEIC/HEIF and native `createImageBitmap` throws, convert via lazy-loaded `heic2any`.
  - Respect EXIF orientation automatically via `createImageBitmap`.
  - Draw to `OffscreenCanvas` to produce:
    - **Working blob:** Max dimension `1200px`, `image/webp` (fallback `image/jpeg`), quality `0.85` (~120–250 KB each).
    - **Thumbnail blob:** Max dimension `320px`, quality `0.75` (~15–30 KB each) for snappy studio sidebar rendering.
  - Store both blobs in `IndexedDB` (`assets` store) immediately; discard original multi-megabyte file buffers to keep tab RAM well under 150 MB.

#### B. Google Maps `Timeline.json` Parser (`timeline-parser.ts`, `trip-detector.ts`)
Support both documented on-device export structures automatically by schema sniffing:

1. **Android `Timeline.json`** (root object with `semanticSegments[]`, optional `userLocationProfile`):
   - `segment.visit`: extract `startTime`, `endTime`, `visit.topCandidate.placeLocation.latLng` (parse `"35.6762°, 139.6503°"` stripping `°`), `semanticType`.
   - `segment.activity`: extract `start`, `end` coordinates, `distanceMeters`, `topCandidate.type` (map to `TransportMode`).
   - `segment.timelinePath[]`: extract `{ point, time }` tuples along the path.
2. **iOS `location-history.json`** (top-level JSON array of segment objects):
   - Parse `"geo:35.6762,139.6503"` strings from `visit.topCandidate.placeLocation`, `activity.start/end`, and `timelinePath[].point`.
   - Normalize timestamps (`startTime`, `endTime`) into UTC epoch ms and sort chronologically.
3. **Auto-Trip Detection (`trip-detector.ts`):**
   - **Home estimation:** Use `userLocationProfile.frequentPlaces` (`HOME`) if present; otherwise bin all visits onto a `0.1°` (~11 km) spatial grid weighted by overnight duration (`22:00–06:00`) and select the top bin as home.
   - **Trip segmentation:** Scan chronological visits where Haversine distance from home `> 50 km`. Group consecutive away-from-home visits separated by `< 36 hours` into candidate `DetectedTrip` cards (computing start/end dates, farthest city, visit count, estimated distance).
   - **Fallback:** Always provide a manual **Date Range Picker** over the imported `Timeline.json` (handling trips near home or day trips).
   - Once the user selects a trip/date range, slice only that window and discard the rest of the multi-year file from memory.

#### C. Stateless Google Photos Picker Integration (`src/app/api/google-photos/**`, `src/lib/ingestion/google-photos.ts`)
- **Security & Zero Persistence:**
  - Use **OAuth 2.0 Authorization Code Flow with PKCE** requesting strictly `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`.
  - Encrypt the returned short-lived `access_token` using AES-256-GCM (key derived from `SESSION_SECRET`) inside an `HttpOnly`, `Secure`, `SameSite=Lax` cookie (`maxAge: 3500`). Never write tokens or media URLs to disk or a database.
- **Picking Workflow:**
  1. Client calls `POST /api/google-photos/sessions` (passing `maxItemCount: 200` default, configurable up to 500 for performance).
  2. Server calls `https://photospicker.googleapis.com/v1/sessions` and returns `{ sessionId, pickerUri, pollingConfig }`.
  3. Client opens `pickerUri` in a popup/new tab (plus shows a hint banner with the selected trip dates if a `Timeline.json` trip was already chosen, e.g., *"Search or select photos from Oct 10 – Oct 19"*).
  4. Client polls `GET /api/google-photos/sessions/[sessionId]` honoring Google's `pollingConfig.pollInterval` until `mediaItemsSet === true`.
  5. Client fetches `GET /api/google-photos/sessions/[sessionId]/items`, filters `type === 'PHOTO'` (showing a friendly info toast if any video items were skipped in v1).
  6. Client hydrates each photo immediately via `GET /api/google-photos/proxy?url=<encodedBaseUrl>&w=1200&h=1200`:
     - Server validates `url` starts with `https://` and hostname ends with `.googleusercontent.com` (preventing SSRF!).
     - Server appends `=w1200-h1200` and fetches with `Authorization: Bearer <decryptedCookieToken>`.
     - Streams image bytes back with `Content-Type` preserved and `Cache-Control: private, no-store`.
  7. Client downscales and persists blobs in `IndexedDB` immediately so the 60-minute Google `baseUrl` expiry never breaks an open project.

#### D. Quick Stop & Date Builder (`quick-itinerary.ts`)
- Supports two input modes:
  1. **Paste text parser:** Parses lines/comma-separated segments such as `"Oct 10-13 Rome, Oct 13-15 Florence (train), Oct 15-18 Venice"` or `"2025-05-01 to 2025-05-04 Lisbon"`. Extracts dates, place names, and optional transport keywords, then geocodes each stop via `geocoder.ts`.
  2. **Interactive Stop Rows:** Add stop rows via Photon place autocomplete (`PlaceSearchInput`) + date range + transport dropdown.

---

### 4.2 Trip Intelligence Engine (`src/lib/intelligence/`)

1. **Photo Timestamp ↔ Timeline GPS Matcher (`timestamp-matcher.ts`):**
   - For any photo with `takenAtMs` and `location === null`:
     - **Exact Visit Match (`confidence: 0.95`):** Binary search visits for `visit.startMs <= takenAtMs <= visit.endMs` → assign visit center.
     - **Path Interpolation (`confidence: 0.85`):** Binary search sorted `timelinePath` points for bracketing timestamps `t0 <= takenAtMs <= t1`. If `t1 - t0 <= 30 min`, linearly interpolate `(lat, lng)`.
     - **Nearest Proximity Match (`confidence: 0.55`):** If closest visit/point is within `±3 hours`, assign its coordinates and mark `locationSource: 'timeline-interpolated'` so the user sees a soft badge in the editor.
     - Otherwise leave unplaced (`unplacedPhotoIds`) or fall back to Stop Date Bucketing if manual stops exist.
2. **Adaptive Spatio-Temporal Stop Clustering (`stop-clustering.ts`):**
   - Compute overall bounding box diagonal `D` of all geotagged photos & Timeline visits:
     - Intercity / international trip (`D > 100 km`): clustering radius `ε = 15 km` (groups all photos in Rome into one "Rome" stop).
     - Regional trip (`15 km < D <= 100 km`): `ε = 3 km`.
     - City / walking trip (`D <= 15 km`): `ε = 0.4 km` (highlights individual neighborhoods/landmarks!).
   - Cluster chronologically ordered items: start a new stop whenever spatial distance from the current cluster centroid exceeds `ε` (so returning to an origin city on Day 10 creates a distinct final stop rather than scrambling chronology!).
   - Compute stop centroid (median lat/lng to resist outlier GPS jumps), `startMs`, `endMs`.
3. **Smart Photo Curation (`photo-curator.ts`):**
   - Target `3` featured photos per stop (min `1` if stop has 1 photo, max `4` if stop spans `> 2 days` and has `≥ 6` photos).
   - Deduplicate burst shots taken `< 15s` apart.
   - Select evenly spaced indices across the stop's chronological span so the collage tells a morning-to-evening mini-story.
   - Default collage layout chosen by featured photo count: `1` → `polaroid-stack`, `2` → `editorial-grid`, `3` → `hero-strip`, `4` → `polaroid-stack` or `editorial-grid`.
4. **Reverse Geocoding (`geocoder.ts`):**
   - Query Photon (`https://photon.komoot.io/reverse?lat=...&lon=...`) sequentially with a polite throttle (`1 req / 350ms`) and cache results in `IndexedDB` (`geocodeCache` keyed by `${lat.toFixed(2)},${lng.toFixed(2)}`).
   - Formatting rule: for intercity trips prefer `city || town || county` + `country`; for intra-city trips prefer `name || district || suburb` + `city`.
   - Graceful offline/rate-limit fallback: `"Stop 1"`, `"Stop 2"` editable immediately by the user.
5. **Route Builder (`route-builder.ts`):**
   - Between Stop `i` and Stop `i+1`:
     - If Timeline GPS points exist between `stop[i].endMs` and `stop[i+1].startMs`, extract that slice and simplify with `@turf/simplify` (tolerance scaled by distance, capping at ≤ 120 vertices per leg for buttery-smooth GPU updates).
     - If no Timeline points exist (or leg is a flight `> 250 km`), generate a 64-point great-circle arc (`@turf/greatCircle`) with subtle visual curvature.
   - Transport mode inference:
     - Priority 1: Dominant Timeline `activity.topCandidate.type` during the leg.
     - Priority 2: Distance heuristic (`> 450 km` → `flight`, `120–450 km` → `train`, `5–120 km` → `car`, `< 5 km` → `walk`). Always 1-click editable.

---

### 4.3 Deterministic Animation & Choreography (`src/lib/animation/`)

#### A. Segment Time Allocation (`scheduler.ts`)
Given `N` stops and `N - 1` legs:
- **Auto duration:** `Intro (1.8s) + Σ Stop Holds (2.8s each) + Σ Legs (1.6s–2.4s log-scaled by distance) + Outro (2.6s)`, clamped to `12s–75s`.
- **Fixed presets (`15s` / `30s` / `60s`):** Proportionally scale segment durations while honoring minimums (Intro `≥ 1.0s`, Stop `≥ 1.4s`, Leg `≥ 0.8s`, Outro `≥ 1.8s`). If a trip has too many stops for `15s`, show a subtle UI hint suggesting `30s` or merging stops.

#### B. Frame State Calculation (`frame-state.ts`)
Pure function `computeFrameState(project, schedule, timeMs) -> FrameState`:
- **Intro segment:** Camera starts over Stop 0 (or full trip overview zoomed slightly out) with slow push-in zoom and `introOpacity` fading cleanly out over the final 350ms.
- **Stop segment:**
  - Camera smoothly settles onto `stop.center` at stop-appropriate zoom (`11–13` for city stops, `14.5` for neighborhood stops), `pitch: 45°`, with subtle cinematic bearing sweep (`-6°` to `+6°` across the hold).
  - **Vertical camera offset for collage framing:** Center the stop pin slightly below vertical center (around 62% down the frame in 9:16) so the photo collage pops cleanly into the upper-middle safe zone without covering the pin or colliding with the bottom Reels/TikTok caption area!
  - Collage sub-phases: `enter` (0–420ms, spring overshoot scale `0.7 → 1.0` + staggered photo fan-out), `hold` (subtle 1.5% slow Ken Burns drift on cards), `exit` (last 320ms, smooth scale-down + fade).
- **Travel Leg segment:**
  - Progress `p = easeInOutCubic(localProgress)`.
  - Camera interpolates along the route path at progress `p` (looking slightly ahead along the path), zooming out dynamically at `p = 0.5` proportional to `log10(leg.distanceKm)` (so a 2,000 km flight gracefully pulls back to globe/continental view and dives cleanly back down into the arrival city!).
  - `revealedLegs` updates the active leg's drawn polyline to progress `p`; `activeTransport` places the oriented transport icon at the leading tip.
- **Outro segment:**
  - Camera eases out to the padded bounding box of the entire trip (`pitch: 25°`, `bearing: 0°`) with all route legs fully illuminated, fading in a frosted trip summary card (`Total Distance`, `Days`, `Stops`, `Photos`).

---

### 4.4 MapLibre GL + Canvas2D + WebCodecs Pipeline (`src/lib/map/`, `src/lib/renderer/`)

#### A. Custom OpenFreeMap Vector Themes (`src/lib/map/styles.ts`)
All 3 themes use OpenFreeMap's free, CORS-enabled OpenMapTiles endpoint (`https://tiles.openfreemap.org/planet`) with bespoke MapLibre Style JSONs (no paid keys, lightweight ~20–80 KB vector tiles):
1. **`clean-light`:** Crisp bright paper-white land, soft sky-blue water, muted road hierarchy, warm coral route line (`#FF5A5F`).
2. **`dark-modern`:** Deep slate-navy land (`#0F172A`), obsidian oceans (`#070B14`), subtle cyan/amber glowing route line (`#38BDF8`), high-contrast white labels.
3. **`warm-vintage`:** Cream parchment terrain (`#F4ECD8`), muted teal oceans (`#B8D0D4`), terracotta route line (`#C85A32`), classic travel-atlas styling.

MapLibre instance configuration (critical for video rendering):
```ts
new maplibregl.Map({
  container,
  style: buildStyle(themeId),
  preserveDrawingBuffer: true,   // Required to read WebGL frame into Canvas2D / VideoFrame
  fadeDuration: 0,               // Eliminates non-deterministic label fade artifacts between stepped frames
  interactive: false,            // Disabled on export instance (enabled in preview when paused)
  attributionControl: false,     // Drawn cleanly on Canvas2D so attribution is baked into every exported MP4
  projection: 'mercator',        // With optional globe switch on ultra-long intercontinental zoom-outs
});
```

#### B. MapLibre WebGL Layers (`src/lib/map/layers.ts`)
- `route-upcoming` (dashed subtle preview line)
- `route-completed-glow` (wide semi-transparent glow underneath active path)
- `route-completed` (crisp solid animated route line sliced to `revealedLegs` progress)
- `stop-pins` (circle + outer halo + active stop pulse ring)

#### C. Canvas2D Overlay Renderer (`canvas-overlay.ts`, `collage-layouts.ts`)
Renders at exact output resolution (e.g., `1080×1920`, scaled via `canvasWidth / 1080` so visual proportions stay identical across 720p, 1080p, 1:1, and 16:9):
- **Timeline HUD (top safe area, below status bar):** Glassmorphic pill showing formatted live date (`OCT 14, 2025`), active stop label (`Kyoto, Japan`), and a segmented progress bar with dots for each stop.
- **Collage Popup Layouts (`collage-layouts.ts`):**
  - `polaroid-stack`: 1–4 photos with crisp white Polaroid frames, subtle alternating tilt angles (`-6°`, `+4°`, `-2°`), soft drop shadows, staggered spring entry, and handwritten/clean stop caption strip.
  - `editorial-grid`: Clean rounded-corner (`24px`) bento grid with 12px gaps and white border accents.
  - `hero-strip`: Large top hero photo (`16:10`) + 2–3 square thumbnails neatly aligned underneath.
  - `film-strip`: Dark cinematic frame border with subtle sprocket accents and sequential horizontal/vertical photo frames.
  - All images cropped cleanly with `object-fit: cover` math (`drawImageCover`) so mixed portrait/landscape shots never stretch or distort.
- **Transport Badge:** Projected via `map.project(activeTransport.position)` onto screen coordinates, drawn as a crisp circular pill with rotated airplane/train/car/walk vector icon.
- **Intro & Outro Cards:** Bold typography with subtle backdrop vignette and animated stats counters.
- **Attribution Watermark:** Unobtrusive `© OpenStreetMap` pill in bottom-left safe area (honoring OpenStreetMap/OpenFreeMap licensing cleanly).

#### D. Deterministic WebCodecs H.264 MP4 Exporter (`webcodecs-export.ts`)
Step-by-step export flow:
1. **Capability Probe (`capabilities.ts`):** Verify `typeof VideoEncoder !== 'undefined'`. Probe H.264 profiles in descending quality order (`avc1.640028` High@4.0 → `avc1.4d0028` Main@4.0 → `avc1.42001f` Baseline@3.1) for the target resolution (`1080×1920` or `720×1280` for 9:16; `1080×1080` for 1:1; `1920×1080` for 16:9).
2. **Pre-load ImageBitmaps:** Decode all featured stop photo blobs from `IndexedDB` into `ImageBitmap` objects once before the render loop starts.
3. **Create Hidden Offscreen Export Map:** Mount a hidden `<div>` sized to exact output pixels (`pixelRatio: 1`), wait for style load.
4. **Initialize `mp4-muxer` + `VideoEncoder`:**
   - `Muxer` with `ArrayBufferTarget`, `fastStart: 'in-memory'` (moves `moov` atom to front for instant streaming playback on Instagram/TikTok/WhatsApp!), video codec `'avc'`.
   - `VideoEncoder` configured at `framerate: 30`, bitrate `7_000_000` (1080p) or `3_500_000` (720p), `avc: { format: 'avc' }`.
5. **Deterministic Frame Loop (`i = 0 .. totalFrames - 1`):**
   - Check `abortSignal` (user cancel).
   - Compute `frameState = computeFrameState(project, schedule, (i * 1000) / 30)`.
   - Apply camera (`map.jumpTo(...)`) and update GeoJSON sources (`route-completed`, `stop-pins`).
   - **Smart Map Sync (`waitForExportFrame`):**
     - Trigger `map.triggerRepaint()` and await `render` event.
     - If `!map.areTilesLoaded()`, wait for `idle` (with a 4-second safety timeout per frame so a flaky network tile never hangs the export!).
   - Composite onto a dedicated export `<canvas>`:
     - `ctx.drawImage(map.getCanvas(), 0, 0, width, height)`
     - `drawOverlay(ctx, width, height, frameState, map, bitmaps, project)`
   - Create `VideoFrame`:
     ```ts
     const timestampUs = Math.round((i * 1_000_000) / fps);
     const durationUs = Math.round(1_000_000 / fps);
     const frame = new VideoFrame(exportCanvas, { timestamp: timestampUs, duration: durationUs });
     encoder.encode(frame, { keyFrame: i % 60 === 0 });
     frame.close(); // Mandatory: prevents GPU/RAM exhaustion
     ```
   - **Backpressure:** If `encoder.encodeQueueSize >= 6`, yield with `await new Promise(r => setTimeout(r, 15))` until queue drains.
   - Update UI progress bar (`frame / totalFrames`, elapsed time, estimated remaining seconds).
6. **Finalize & Cleanup:**
   - `await encoder.flush()`, `encoder.close()`, `muxer.finalize()`.
   - Release all `ImageBitmap`s (`bmp.close()`), destroy export MapLibre instance (`exportMap.remove()`).
   - Create `new Blob([muxer.target.buffer], { type: 'video/mp4' })` and trigger download + display preview `<video>` in the completion modal.

---

## 5. Local Storage & Backup (`src/lib/storage/`)

- **IndexedDB (`travel-ticks-db`, v1):**
  - `trips` store (keyPath: `id`): stores `TripProject` metadata JSON.
  - `assets` store (keyPath: `id`, index `byTripId`): stores `{ id, tripId, workingBlob, thumbBlob, metadata }`.
  - `geocodeCache` store (keyPath: `key`): caches reverse/forward geocoding results (`ttl: 30 days`).
- **Auto-save:** Zustand middleware debounces `TripProject` writes by `500ms`.
- **`.trip.json` Export/Import:** Serializes `TripProject` + base64-encoded working blobs (or ZIP bundle `.travelticks.zip`) so users can back up or move a project between devices without needing cloud accounts.

---

## 6. Studio UX & Interface Plan (`src/components/`)

1. **Home / Import View (`/`):**
   - Saved local trips grid (thumbnail, title, stops/photos count, delete/duplicate/export backup).
   - **"New Trip" Import Wizard** with 4 clear entry cards + combinable flow:
     - *Upload Photos / Album ZIP* (drag & drop zone)
     - *Import Google Maps `Timeline.json`* (auto-detects Android/iOS instructions + opens `DetectedTripsModal`)
     - *Connect Google Photos Picker* (launches official picker + hints dates if Timeline was loaded)
     - *Quick Stop & Date Builder* (paste text itinerary or add cities manually)
   - Prominent **"Try Demo Trip"** button (loads a curated 4-stop sample trip immediately with zero uploads).
2. **Studio View (`/studio/[tripId]`):**
   - **Top Bar:** Editable trip title, saved indicator, Aspect Ratio switcher (`9:16` | `1:1` | `16:9`), Duration preset (`Auto` | `15s` | `30s` | `60s`), and primary **Export MP4** button.
   - **Left Panel — Stop-by-Stop Editor:**
     - Drag-and-drop reorderable stop cards (stop index, name, dates, featured photo mini-strip, transport mode pill between consecutive stops).
     - Expanding a stop opens `StopInspector`: rename place / adjust pin on map, edit date range, pick 2–4 featured photos from the stop's photo grid, choose `CollageLayout`, or split/merge/delete stop.
     - Collapsible `UnplacedTray` (if any photos lacked GPS/date match) allowing 1-click assignment to any stop.
   - **Center Stage — Interactive Preview:**
     - Exact-aspect-ratio viewport combining live MapLibre GL + synced Canvas2D overlay.
     - Optional **Social Safe-Zone Overlay** toggle (ghost outlines of Reels/TikTok right-side buttons & bottom caption zone so users verify nothing is obscured).
     - Playback bar with Play/Pause, scrubbing slider marked with stop ticks, and live timecode.
   - **Right Panel (or compact drawer on smaller screens) — Look & Framing:**
     - Visual selector for **Clean Light**, **Dark Modern**, and **Warm Vintage** themes.
     - Toggle switches for Intro Title Card, Outro Trip Stats (`km`/`mi`), and Timeline HUD; editable intro title/subtitle.
   - **Export Modal:**
     - Resolution selector (**1080p HD** recommended / **720p Fast** for mobile or older laptops), estimated file size, live frame progress bar + ETA, Cancel button, and instant in-modal `<video>` review + Download `.mp4` button upon completion.

---

## 7. Phased Implementation Roadmap

### Phase 1 — Scaffolding, Types, Local Storage & Demo Trip
- Initialize Next.js (App Router, TypeScript, Tailwind CSS), install core dependencies (`maplibre-gl`, `@turf/turf`, `zustand`, `idb`, `exifr`, `jszip`, `mp4-muxer`, `lucide-react`, `vitest`).
- Implement `src/types/*`, IndexedDB wrapper (`db.ts`), Zustand studio store (`studio-store.ts`), and bundled sample demo trip (`sample-trip.ts`).
- **Exit Criteria:** App boots cleanly, demo trip loads into IndexedDB, survives reload, and type-checks cleanly.

### Phase 2 — 3D Map Engine, Deterministic Choreography & Canvas2D Collage Preview
- Build the 3 OpenFreeMap vector themes (`styles.ts`) and WebGL route/pin layers (`layers.ts`).
- Implement `scheduler.ts`, `easing.ts`, and pure `computeFrameState` (`frame-state.ts`).
- Implement Canvas2D overlay (`canvas-overlay.ts`) with all 4 `CollageLayout` styles, timeline HUD, transport icon projection, intro/outro cards, and `© OpenStreetMap` credit.
- Wire `StageViewport` + `PlaybackBar` using `requestAnimationFrame` driven by `computeFrameState`.
- **Exit Criteria:** Demo trip plays smoothly at 30/60fps in 9:16, 1:1, and 16:9 with animated route, tilted 3D camera fly-through, photo-collage popups, and scrubbing.

### Phase 3 — Client-Side WebCodecs H.264 MP4 Exporter
- Implement capability probing (`capabilities.ts`) and deterministic frame-by-frame exporter (`webcodecs-export.ts`) using offscreen MapLibre + Canvas2D composite + `VideoEncoder` + `mp4-muxer`.
- Build `ExportModal` with 1080p/720p presets, progress/ETA, cancellation, and post-export playback/download.
- **Exit Criteria:** Exporting the demo trip produces a valid, fast-start H.264 `.mp4` that plays smoothly in Chrome, Safari, Firefox, and mobile video players with zero memory leak across repeated exports.

### Phase 4 — Multi-Source Ingestion & Trip Intelligence Engine
- Implement local/ZIP/Takeout EXIF importer (`exif-reader.ts`, `zip-importer.ts`, `image-processor.ts`).
- Implement Android & iOS `Timeline.json` parser (`timeline-parser.ts`) + auto-trip detector (`trip-detector.ts`).
- Implement timestamp-to-GPS matcher (`timestamp-matcher.ts`), adaptive spatio-temporal clustering (`stop-clustering.ts`), smart photo curation (`photo-curator.ts`), route builder (`route-builder.ts`), and cached Photon geocoder (`geocoder.ts`).
- Write comprehensive Vitest unit tests against synthetic Android/iOS Timeline and EXIF fixtures.
- **Exit Criteria:** Dropping either a geotagged album ZIP or a `Timeline.json` + photos automatically generates a clean, named, routed `TripProject`.

### Phase 5 — Stop-by-Stop Studio Editor, Quick Builder & Import Wizard
- Build the full `ImportWizard` (including `TimelineGuide`, `DetectedTripsModal`, and `QuickItineraryForm`).
- Build `StopSidebar`, `StopInspector` (drag reorder, photo picker, layout switcher, transport icons, map pin click-to-adjust), `UnplacedTray`, `StylePanel`, and `.trip.json` backup export/import.
- **Exit Criteria:** Users can create a trip via any non-OAuth path, edit every aspect cleanly, and export a polished MP4.

### Phase 6 — Stateless Google Photos Picker Integration & End-to-End Verification
- Implement Next.js `/api/google-photos/*` stateless OAuth2 PKCE routes, session creation/polling routes, and allowlisted image-streaming proxy.
- Connect `GooglePhotosConnect` UI inside the Import Wizard and Studio ("Add More Photos"), pairing picked `createTime` timestamps automatically with imported `Timeline.json` or stop date ranges.
- Document Google Cloud Console OAuth setup steps in `.env.example` / setup docs.
- Run Playwright end-to-end verification across demo load, stop editing, and MP4 export validation.
- **Exit Criteria:** Full end-to-end workflow verified, including Google Photos Picker session flow (with mocked automated tests + manual live Google account verification guide).

---

## 8. Key Technical Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| **WebCodecs H.264 profile incompatibility on older browsers/devices** | Export fails to initialize encoder | Probe High → Main → Baseline H.264 profiles automatically; offer 720p preset; show clear browser guidance if WebCodecs is missing. |
| **Memory spike during 1080p export (30s = 900 frames)** | Tab crash on 8 GB laptops or phones | Downscale all photos to `≤1200px` on import, call `frame.close()` immediately on every `VideoFrame`, throttle when `encodeQueueSize >= 6`, and provide a 720p Fast Export mode. |
| **Map tile stall during deterministic frame stepping** | Export hangs waiting on a slow tile | Check `map.areTilesLoaded()` before awaiting `idle`, and cap per-frame tile wait with a 4s fallback timeout so export always completes. |
| **Google Photos Picker 60-min `baseUrl` expiry & CORS tainting** | Broken images or tainted canvas | Stream bytes through same-origin `/api/google-photos/proxy` immediately after picking and persist downscaled blobs into `IndexedDB`. |
| **Google Photos OAuth app verification wait time for public launch** | Public users see unverified app warning before Google approves | App works 100% end-to-end via Album ZIP, Local Upload, Timeline JSON, and Quick Builder without OAuth; Google Cloud test-user mode works immediately during development while verification is reviewed. |
| **Google Maps `Timeline.json` schema variations (Android vs iOS)** | Parser crashes on unexpected fields | Defensive schema parsing with Zod/type-guards, support both `"lat°, lng°"` and `"geo:lat,lng"` formats, skip malformed segments gracefully with summary stats. |
| **Social platform UI overlapping captions/HUD** | Reels/TikTok buttons cover timeline or collage | Built-in Reels/TikTok safe-zone margins baked into default HUD/collage coordinates + optional visual safe-zone overlay toggle in preview. |
| **HEIC photos uploaded from iPhones on Chrome/Firefox** | Browser fails to decode native HEIC | Lazy-load `heic2any` fallback only when `createImageBitmap` fails on `.heic`/`.heif` MIME/extension. |

---

## 9. Verification & Testing Strategy

1. **Unit Tests (Vitest):**
   - Android & iOS `Timeline.json` parsing (edge cases: degree strings, `geo:` URIs, missing fields, multi-year files, home detection).
   - Timestamp-to-GPS correlation (exact visit match, linear interpolation, out-of-window fallback).
   - Adaptive spatio-temporal stop clustering (multi-country vs. single-city trips, round-trip return to start city).
   - Quick itinerary text parser (`"Oct 10-13 Rome, Oct 14-16 Florence (train)"`).
   - Deterministic `computeFrameState` continuity (no NaN coordinates, monotonic progress `0 → 1`, bounded pitch/zoom, proper intro/outro transitions).
2. **API Route Tests:**
   - SSRF protection on `/api/google-photos/proxy` (rejects non-`googleusercontent.com` URLs, rejects missing cookie).
   - Session creation, polling, and pagination against mocked Google Photos Picker API responses.
3. **End-to-End Verification (Playwright):**
   - Load Demo Trip → verify MapLibre canvas & Canvas2D overlay render non-blank pixels → edit stop name & reorder stops → verify persistence across page reload (`IndexedDB`) → trigger MP4 export → assert generated `.mp4` blob starts with valid ISO BMFF `ftyp` header and plays cleanly in `<video>` element.
4. **Manual Device Smoke Checks:**
   - Test exported `.mp4` uploads/previews on desktop Chrome/Safari/Firefox and mobile Android/iOS (confirming H.264 `fastStart` playback and clean 9:16 safe-zone framing).
