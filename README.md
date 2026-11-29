# Travel Ticks

**Turn your trip photos and travel history into shareable, animated 3D map-itinerary short videos for social media.**

Travel Ticks is a privacy-first web application that transforms raw travel photos and location timelines into smooth, vertical short-form videos (Instagram Reels, TikTok, YouTube Shorts, WhatsApp, and widescreen/square exports). It animates a tilted 3D vector map along your travel itinerary, tracks dates on a live timeline HUD, pops up curated photo-collage cards at each stop, and finishes with a zoomed-out summary of your entire journey — rendered 100% locally in your browser to crisp H.264 `.mp4`.

> **Project Status:** **Core v1 implemented & verified** (Phases 1–5 + Option 2 zero-blank-frame renderer + 4 built-in mock trips). Phase 6 (Google Photos Picker OAuth integration) is intentionally deferred until core workflows are finalized. See [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md) for the complete technical specification.

---

## Table of Contents

1. [Quick Start](#quick-start)
2. [Core Concept & User Experience](#core-concept--user-experience)
3. [API & Platform Feasibility Research (2025–2026)](#api--platform-feasibility-research-20252026)
4. [Architecture & Product Decision Log](#architecture--product-decision-log)
5. [System Architecture](#system-architecture)
6. [Data Size, Performance & Privacy Profile](#data-size-performance--privacy-profile)
7. [Tech Stack](#tech-stack)
8. [Scope: Implemented v1 vs. Next / v2+](#scope-implemented-v1-vs-next--v2)

---

## Quick Start

**Requirements:** Node.js LTS (developed on Node v22+/v26 via NVM) and Python 3.11 + ImageMagick (`convert`) only if regenerating derived mock ZIPs.

```bash
# 1. Install dependencies
npm install

# 2. (Optional) Regenerate gitignored derived mock fixtures (album.zip, takeout.zip, photos-no-gps)
npm run mock:generate

# 3. Start the local dev server
npm run dev
```

Open `http://localhost:3000` and click any of the **4 Instant Example Trips** (`Autumn in Japan 2025`, `Summer in Italy 2025`, `Patagonia & Andes Explorer`, `Rio de Janeiro Weekend`) — or drag-and-drop fixtures from [`mock-data/`](./mock-data/README.md).

### Useful Scripts

```bash
npm test             # Run Vitest unit suite (all 4 trips, 37 EXIF photos, timelines, animation math)
npm run typecheck    # Strict TypeScript check (tsc --noEmit)
npm run build        # Optimized Next.js production build
npm run start        # Serve production build
npm run mock:generate # Losslessly rebuild derived ZIPs & GPS-stripped fixtures in mock-data/
```

---

## Core Concept & User Experience

Creating a polished travel recap video usually takes hours of manual keyframing in desktop video editors. Travel Ticks automates the tedious 90% while keeping focused, high-leverage controls in the user's hands:

1. **Flexible, Low-Friction Trip Import (Local-First Core v1)**
   - **4 Built-in Example Trips:** Launch Japan, Italy, Patagonia, or Rio de Janeiro straight into the Studio in one click (running the real EXIF + Timeline + clustering pipeline).
   - **Local Photos, Album ZIP & Takeout ZIP Upload:** Drag-and-drop local JPEGs/PNGs/WebPs/HEICs, a Google Photos web *"Download all"* album `.zip` (embedded EXIF GPS + timestamps), or a Google Takeout `.zip` (automatically pairs `.supplemental-metadata.json` / `.json` sidecars).
   - **Guided Google Maps `Timeline.json` Import:** Drop an exported Timeline JSON from Android or iOS (with an interactive 3-step visual guide). Parsed 100% locally in the browser to **auto-detect multiple trips away from home**, extract exact routes/visits, and **recover GPS coordinates for GPS-stripped photos via timestamp matching** (exact visit match + linear `timelinePath` interpolation).
   - **Quick Stop & Date Builder (Fallback):** Paste a plain-text itinerary (e.g., `"Oct 10-12 Tokyo\nOct 13-14 Hakone (train)..."`) or search stops via autocomplete — photos without GPS are bucketed onto stops aligned to the destination's local calendar day.
   - **Portable Project Backups:** Save and restore complete projects (metadata + downscaled photos) as `.travelticks.zip`.

2. **Instant Smart Auto-Generation**
   - Adaptive spatio-temporal clustering groups photos and visits into clean chronological **Stops** (from 18 km city-level clustering on international trips down to 0.6–1.8 km neighborhood clustering on single-city weekend trips) with reverse-geocoded place names.
   - Infers travel legs and transport modes (✈️ great-circle flight arcs, 🚆 train / 🚗 car / ⛴️ ferry / 🚌 bus / 🚶 walk along simplified Timeline GPS polylines or smooth geodesic curves).
   - Deduplicates rapid burst shots (`< 15s` apart) and curates **2–4 evenly spaced photos per stop** into styled collage popups.

3. **Lightweight Stop-by-Stop Studio**
   - Live interactive 3D map + Canvas2D preview player with scrubbing, stop tick markers, and optional **Reels/TikTok Safe-Zone guides**.
   - Left **Itinerary Stops** panel: rename stops/regions, edit dates, pick 0–4 collage photos, switch between 4 collage styles (**Polaroid**, **Editorial**, **Hero Strip**, **Film Strip**), freely insert photo-free waypoint stops at **Start**, **After #N**, **End**, or **Round-trip** (ideal for Home departure/return flights or layovers), reorder or delete stops, reposition pins directly on the map, assign unplaced photos, and override transport modes between stops.
   - Right **Style & Format** panel: switch aspect ratio (**9:16**, **1:1**, **16:9**), map theme (**Clean Travel**, **Dark Neon**, **Warm Atlas**), target duration (**Auto / 15s / 30s / 60s**), intro/outro text, HUD toggles, and `km`/`mi` units.

4. **Frame-Verified In-Browser MP4 Export (Option 2 Architecture)**
   - **Phase 1 (Local Tile Caching):** Intercepts OpenFreeMap vector tiles, TileJSON, and font glyphs via a custom `ttcache://` MapLibre protocol backed by RAM + Browser Cache Storage (with automatic retries) and pre-caches every zoom transition along the camera path.
   - **Phase 2 (Strict Frame-Verified Encoding):** Renders an in-viewport Live Render Monitor while strictly gating every frame on `isStyleLoaded() && areTilesLoaded() && loaded()` + a 16×16 blank-frame pixel guard, composites perspective-projected curved Canvas2D routes/collages/HUD (scaled cleanly across 9:16, 1:1, and 16:9), and encodes fast-start H.264 `.mp4` (**1080p HD / 720p Fast** at **30 fps or 60 fps**) directly via **WebCodecs + `mp4-muxer`**.

---

## API & Platform Feasibility Research (2025–2026)

Before building, we researched Google Photos, Google Maps Timeline, native mobile permissions, and map-tile licensing constraints as of 2025–2026. These verified findings shaped the architecture:

### 1. Google Photos APIs
- **Legacy Library API Scopes Removed (March 31, 2025):** Google deprecated and removed `photoslibrary.readonly`, `photoslibrary.sharing`, and full-library access scopes. Third-party apps cannot browse a user's albums or query photos by date range / GPS bounding box.
- **Google Photos Picker API (`photospicker.mediaitems.readonly` — planned for Phase 6):**
  - Launches Google's hosted picker UI (up to 2,000 items/session), returning `createTime` timestamps and 60-minute `baseUrl` download links — **but Google intentionally strips all GPS EXIF metadata** from API responses and downloaded files.
  - Because `baseUrl` requires `Authorization: Bearer` headers and triggers CORS/canvas-tainting if fetched directly in browser JS, Phase 6 will add a stateless Next.js OAuth + image-streaming proxy route and pair picked timestamps with `Timeline.json` or Quick Stops.
- **EXIF-Preserving Local Paths (Implemented in v1):**
  - Google Photos web **"Download all"** album ZIPs preserve embedded camera EXIF GPS + timestamps.
  - Google Takeout ZIPs preserve GPS/timestamps inside companion `.supplemental-metadata.json` / `.json` sidecars.
  - Desktop photo uploads preserve full EXIF; GPS-stripped uploads pair seamlessly with `Timeline.json` via timestamp correlation.

### 2. Google Maps Location History / Timeline
- **No Public Cloud API:** Google migrated Maps Timeline storage onto local user devices (end-to-end encrypted) and discontinued cloud web Timeline and automated Takeout Location History pipelines.
- **On-Device JSON Export (Supported on Both Platforms):**
  - **Android:** System *Settings → Location → Location services → Timeline → Export Timeline data* → `Timeline.json` (`semanticSegments`, `userLocationProfile`).
  - **iOS:** Google Maps app → *Profile → Settings → Location & Privacy → Export Timeline data* → `location-history.json` (top-level array with `geo:lat,lng` URIs).

### 3. Why Web Over Native Android for v1
- While native Android Photo Picker integrates with Google Photos (`CloudMediaProvider`) and supports `EXTRA_PICK_IMAGES_REQUEST_LOCATION_METADATA_ACCESS`, broad library auto-scanning (`READ_MEDIA_IMAGES` + `ACCESS_MEDIA_LOCATION`) is restricted under Google Play's May 2025 policy, and Maps Timeline still requires manual JSON export. Starting as a responsive Web app delivers cross-platform reach, zero store-review risk, and a spacious editing canvas.

### 4. Map Tile Licensing for Social Video Exports
- **Mapbox ToS Restriction:** Mapbox's Product Terms prohibit exporting standalone map videos for social media (outside incidental app promotion) without a paid Commercial Print & Video license.
- **OpenFreeMap + MapLibre GL JS (Implemented):** MapLibre GL JS v5 (BSD open-source) with **OpenFreeMap** vector tiles (OpenStreetMap/OpenMapTiles) requires **zero API keys**, allows commercial use, serves permissive CORS headers, and permits map video exports with `© OpenStreetMap` attribution baked into the canvas.

---

## Architecture & Product Decision Log

| Area | Decision | Rationale |
|---|---|---|
| **Platform** | **Web App** (Next.js App Router, desktop-first responsive studio) | Instant desktop/iOS/Android reach, zero App/Play Store policy friction. |
| **Data Ingestion (v1 Core)** | **Local / Album ZIP / Takeout ZIP + Android & iOS `Timeline.json` + Quick Stop/Date Builder + 4 Built-in Demos** | Works 100% locally with zero OAuth setup; Google Photos Picker API deferred to Phase 6. |
| **Video Format & Layout** | **9:16 vertical default** (+ **1:1** and **16:9** toggles); tilted 3D map fly-through, projected animated routes, live timeline HUD, photo-collage popups | Native Reels/TikTok/Shorts ergonomics plus square and widescreen export support. |
| **Media & Choreography** | **Photos only (v1)**; adaptive spatio-temporal clustering; burst deduplication; **1–4 curated collage photos per stop** (4 layout styles); zoomed-out trip stats outro | Crisp deterministic Canvas2D compositing and punchy storytelling even from large albums. |
| **Map + Overlay Split** | **MapLibre GL v5 (basemap vector tiles only via `ttcache://`) + Projected Canvas2D (routes, pins, collages, HUD)** | Eliminates GeoJSON worker stalls so `areTilesLoaded()` strictly verifies OpenFreeMap tiles with 0 blank frames. |
| **Video Rendering** | **Two-Phase Local-Cache WebCodecs H.264 MP4** (`VideoEncoder` + `mp4-muxer`, in-viewport Live Render Monitor, strict tile gate + blank-frame pixel guard) | Zero GPU server bills, 100% local privacy, deterministic zero-blank-frame H.264 output. |
| **Audio / Music** | **Silent video only (v1)** | Matches Reels/TikTok/Shorts workflows (adding trending native audio in-app) and keeps v1 export fast. |
| **Map Engine & Tiles** | **MapLibre GL JS v5 + OpenFreeMap vector tiles** (**Clean Travel**, **Dark Neon**, **Warm Atlas**) | Free, zero API keys, lightweight vector tiles, CORS-clean, and video-export safe (`© OpenStreetMap`). |
| **Accounts & Persistence** | **Local-first (`IndexedDB`) with zero login** + portable `.travelticks.zip` backup | Zero database/blob storage cost, strong privacy for sensitive location history. |
| **Web Stack** | **Next.js 15 (App Router) + React 19 + TypeScript + Tailwind CSS v4** | Single cohesive codebase ready to host stateless Phase 6 API routes alongside the client studio. |

---

## System Architecture

```mermaid
flowchart LR
    subgraph Browser["User's Browser (100% Local Processing, Caching & Rendering)"]
        direction TB
        Ingest["Ingestion Layer\n• Local / Album ZIP (EXIF)\n• Takeout ZIP (.json sidecars)\n• Timeline.json (Android & iOS)\n• Quick Stop/Date Builder"]
        Engine["Trip Intelligence Engine\n• Timestamp ↔ GPS Matcher\n• Adaptive Stop Clustering\n• Burst Dedupe & Photo Curator\n• Route Builder & Geocoder"]
        DB[("IndexedDB\nTrips + ≤1200px Blobs")]
        Studio["Stop-by-Stop Studio UI\n• MapLibre Preview + Canvas2D\n• Stop, Collage & Theme Controls"]
        TileCache["ttcache:// Protocol\nRAM + Cache Storage API\n(Retry Backoff + Slice Copy)"]
        Export["Two-Phase MP4 Exporter\n• Phase 1: Dense Waypoint Cache\n• Phase 2: Strict Tile Gate + Blank Guard\n• Projected Canvas2D + WebCodecs H.264"]

        Ingest --> Engine --> DB
        DB <--> Studio --> Export
        Studio <--> TileCache
        Export <--> TileCache
        Export --> MP4["Fast-Start .mp4\n(9:16 / 1:1 / 16:9)"]
    end

    subgraph NextServer["Next.js App Server (Stateless)"]
        DemoAPI["/api/demo/trips/*\nServes 4 Mock Datasets"]
        FuturePicker["Phase 6 (Planned)\n/api/google-photos/* Proxy"]
    end

    subgraph External["External Services"]
        OFM["OpenFreeMap Vector Tiles\n(OpenStreetMap)"]
        Photon["Photon Geocoder\n(with offline fallback)"]
    end

    Ingest <--> DemoAPI
    TileCache <--> OFM
    Engine <--> Photon
```

---

## Data Size, Performance & Privacy Profile

- **Map tile caching:** Vector tiles average 20–80 KB each and are cached via `ttcache://` in both RAM (`maxTileCacheSize: 600` decoded in MapLibre) and Browser Cache Storage. A 2,500 km Patagonia fly-through caches ~295 vector/glyph entries once and renders **450/450 verified frames with 0 blank frames in ~55s** (720×1280); repeat exports reuse cached tiles immediately.
- **Photo memory optimization:** Raw smartphone photos are downscaled immediately on import via `createImageBitmap` + `OffscreenCanvas` into `≤1200px` working blobs (~150–250 KB) and `≤320px` sidebar thumbnails (~15–30 KB).
- **Exported MP4 size:** A 15s 720×1280 H.264 export weighs **~5.8–6.1 MB**; a 30s 1080×1920 H.264 export weighs **~20–30 MB**.
- **Privacy by architecture:** Local photos, EXIF headers, and `Timeline.json` files **never leave the user's browser**.

---

## Tech Stack

- **Framework:** Next.js 15 (App Router), React 19, TypeScript 5.8, Tailwind CSS v4
- **Mapping & Geospatial:** `maplibre-gl` (v5), OpenFreeMap vector styles (`ttcache://` protocol cache), `@turf/turf` (great-circle arcs, Douglas-Peucker simplification)
- **Ingestion & Parsing:** `exifr` (EXIF 2.3 GPS + `OffsetTimeOriginal` timestamps), `jszip` (Album ZIP, Takeout sidecars, `.travelticks.zip` backups)
- **State & Local Persistence:** `zustand` (studio & playback state with debounced persistence), `idb` (`IndexedDB`)
- **Video Encoding:** Browser `WebCodecs` (`VideoEncoder`, `VideoFrame`) + `mp4-muxer` (fast-start H.264 ISO BMFF)
- **UI & Icons:** `lucide-react`, Plus Jakarta Sans / Space Grotesk / JetBrains Mono
- **Testing & Fixtures:** `vitest` (14 unit & integration tests across 4 mock trips) + `scripts/generate-mock-data.py` (pure-Python EXIF 2.3 injector + Android/iOS timeline builder)

---

## Scope: Implemented v1 vs. Next / v2+

### Implemented in Core v1
- Local photos, Album ZIP, Takeout sidecar ZIP, Android & iOS `Timeline.json` (with home estimation & multi-trip auto-detection), and Quick Stop/Date Builder (with destination-timezone alignment)
- 4 built-in example trips (**Japan**, **Italy**, **Patagonia**, **Rio**) playable in one click from the home screen
- Adaptive stop clustering, exact + interpolated timestamp-to-GPS matching, burst deduplication, Photon + offline geocoding, and route/transport inference
- 3 OpenFreeMap 3D themes (**Clean Travel**, **Dark Neon**, **Warm Atlas**) + 4 Canvas2D collage layouts (**Polaroid**, **Editorial**, **Hero Strip**, **Film Strip**)
- Full Stop-by-Stop Studio with live preview, safe-zone overlay, map pin repositioning, unplaced photo assignment, `IndexedDB` auto-save, and `.travelticks.zip` backup export/import
- Two-phase local-tile-cached WebCodecs H.264 `.mp4` exporter (1080p & 720p) with Live Render Monitor and per-frame blank-frame verification

### Next (Phase 6) & Future Roadmap (v2+)
- **Phase 6:** Stateless Google Photos Picker API integration (`/api/google-photos/*` OAuth2 PKCE + CORS-safe image relay)
- **v2+:** Optional background music (`AudioEncoder` + AAC muxing), embedded video clips inside collages, optional MapTiler Satellite/3D terrain pack, cloud accounts / shareable interactive web links, and Capacitor mobile wrapper

---

## Technical Reference

Read [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md) for the exact repository structure, TypeScript contracts, algorithms, Option 2 rendering pipeline internals, and test coverage, and [`mock-data/README.md`](./mock-data/README.md) for details on the 4 mock validation trips.
