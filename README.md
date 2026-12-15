# Triplapse

**Turn your trip photos into shareable, animated 3D map-itinerary short videos for social media.**

Triplapse is a privacy-first web application that transforms travel photos and simple stop itineraries into smooth short-form videos (9:16 vertical for Instagram Reels, TikTok, YouTube Shorts, and WhatsApp, plus 1:1 square and 16:9 widescreen). It animates a tilted 3D vector map along curved travel routes, tracks dates on a live progress HUD, pops up curated photo-collage cards at each stop, and finishes with a zoomed-out summary of your entire journey — rendered 100% locally in your browser to crisp H.264 `.mp4`.

> **Project Status:** **Core v1 + Phase A (Trust & Correctness Sprint) implemented & verified** (responsive mobile/tablet/desktop Studio, 50-entry Undo/Redo + Home delete safety, canonical hemisphere-safe calendar dates, multilingual itinerary parsing & city/proximity geocoding, Reels safe zones, `km`/`mi` parity, collapsed export telemetry, and 65 unit tests). Phase 6 (Google Photos Picker OAuth integration) remains intentionally deferred. See [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md) for the complete technical specification.

---

## Table of Contents

1. [Quick Start](#quick-start)
2. [Core Concept & User Experience](#core-concept--user-experience)
3. [API & Platform Feasibility Research (2025–2026)](#api--platform-feasibility-research-20252026)
4. [Architecture & Product Decision Log](#architecture--product-decision-log)
5. [System Architecture](#system-architecture)
6. [Data Size, Performance & Privacy Profile](#data-size-performance--privacy-profile)
7. [Tech Stack](#tech-stack)
8. [Scope: Implemented v1 + Phase A vs. Next / v2+](#scope-implemented-v1--phase-a-vs-next--v2)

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
npm test                                       # Run Vitest unit & regression suite (7 suites, 65 tests across mock trips, dates, geocoder, overlay, store, i18n, security)
npm run typecheck                              # Strict TypeScript check (tsc --noEmit)
npm run sync:demos                             # Sync canonical EXIF JPEGs from mock-data/ into public/demo-trips/
npm run build                                  # Build 100% static export into out/ (auto-syncs demo photos)
NEXT_PUBLIC_BASE_PATH=/triplapse npm run build # Build static export for GitHub Pages subpath (/triplapse/)
npm run mock:generate                          # Losslessly rebuild derived ZIPs & GPS-stripped fixtures in mock-data/
```

### Deploying to GitHub Pages

Triplapse exports as a 100% static site (`output: 'export'` → `out/`) with zero runtime server required and ships with [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml):

1. In your GitHub repository, go to **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
2. Push to `main` (or trigger the workflow manually via **Actions → Deploy Triplapse to GitHub Pages → Run workflow**).
3. The workflow automatically detects the repo's `base_path` (e.g. `/triplapse`), builds `out/`, and publishes the static artifact to `https://<username>.github.io/<repo>/` without Jekyll processing (`public/.nojekyll` is kept for manual branch-based deploys).

---

## Core Concept & User Experience

Creating a polished travel recap video usually takes hours of manual keyframing in desktop video editors. Triplapse automates the tedious 90% while keeping simple, intuitive manual controls right in your hands:

1. **Simple, Zero-Friction Import (Photos + Manual Stops)**
   - **4 Built-in Example Trips:** Launch Japan, Italy, Patagonia, or Rio de Janeiro straight into the Studio in one click (running the real EXIF extraction + adaptive stop clustering pipeline).
   - **Local Photos, Album ZIP & Takeout ZIP Upload:** Drag-and-drop local JPEGs/PNGs/WebPs/HEICs, a Google Photos web *"Download all"* album `.zip` (embedded EXIF GPS + timestamps), or a Google Takeout `.zip` (automatically pairs `.supplemental-metadata.json` / `.json` sidecars).
   - **Manual Stops & Quick Itinerary Builder:** Search and add cities/landmarks with dates (showing region/country, canonical hemisphere-safe calendar dates, and `Start ≤ End` date clamping), or paste a multilingual plain-text itinerary (`EN`/`PT-BR`/`ES`/`FR`/`DE`/`IT`, e.g., `"Oct 10-12 Tokyo\n12-13 Out Ushuaia (voo)"`) resolved with city-level filtering and neighbor proximity bias — photos without GPS are bucketed by destination local calendar day, and any remaining photos without EXIF land in the Studio's **Unplaced Photos** tray for one-click assignment.
   - **Portable Project Backups:** Save and restore complete projects (metadata + downscaled photos, NFD-normalized `.triplapse.zip` filenames) from the Studio and the Home screen's Saved Trips / Backup Restore section (with confirmation & inline error handling when deleting saved trips).

2. **Instant Smart Auto-Generation**
   - Adaptive spatio-temporal clustering groups geotagged photos into clean chronological **Stops** (from 18 km city-level clustering on international trips down to 0.6–1.8 km neighborhood clustering on single-city weekend trips) with city/locality-preferring reverse-geocoded place names.
   - Connects stops with gracefully curved geodesic routes (opposing arcs for round-trip return legs) and distance-inferred transport modes (✈️ flight, 🚆 train, 🚗 car, ⛴️ ferry, 🚌 distinct bus icon, 🚶 walk) that can be overridden per leg.
   - Deduplicates rapid burst shots (`< 15s` apart) and curates **2–4 evenly spaced photos per stop** into styled collage popups.

3. **Lightweight Stop-by-Stop Studio**
   - Single-tree responsive workspace across phones (`<md` stage + Stops/Style tabs), tablets (`md` 2-row grid), and desktops (`lg+` 3-column layout) with `ResizeObserver`-synchronized MapLibre + Canvas2D preview, scrubbing, stop tick markers, exact `15s` / `30s` / `60s` duration presets, mid-leg `Origin → Destination` HUD context, `0`-photo Outro accuracy, and **Reels/TikTok Safe-Zone guides** (with Top HUD, Outro card, and Film Strip captions clear of UI/sprockets).
   - Left **Itinerary Stops** panel: rename stops/regions, edit canonical calendar dates, pick **0–4 collage photos** (explicit warning at the 4-photo cap) and reorder **Collage Order** (`moveFeaturedPhoto`), switch between 4 collage styles (**Polaroid**, **Editorial**, **Hero Strip**, **Film Strip**), **freely add photo-free waypoint stops** at **Start**, **After #N**, **End**, or **Round-trip** (ideal for Home departure/return flights or layovers), reorder or delete stops with 50-entry **Undo/Redo** (`Cmd/Ctrl+Z`) and inline delete-undo banner, interactively pan/zoom while repositioning pins (**Move Pin**), click-assign accessible unplaced no-EXIF photos to any stop, and override transport modes between stops.
   - Right **Style & Format** panel: switch aspect ratio (**9:16**, **1:1**, **16:9**), map theme (**Clean Travel**, **Dark Neon**, **Warm Atlas**), target duration (**Auto / 15s / 30s / 60s**), auto-synced or custom intro/outro text, HUD toggles, and `km`/`mi` units applied consistently across Home cards, `StopSidebar`, and Outro.

4. **Multithreaded Frame-Verified In-Browser MP4 Export (Option 2 + Tier 1 Worker Pipeline)**
   - **Phase 1 (Local Tile Caching):** Intercepts OpenFreeMap vector tiles, TileJSON, and font glyphs via a custom `tlcache://` MapLibre protocol backed by RAM + Browser Cache Storage (with automatic retries and `2–4` parallel MapLibre decode workers) and pre-caches every zoom transition along the camera path (`preparing` and `caching` both report Phase 1 cleanly).
   - **Phase 2 (2-Stage Pipelined Encoding):** Main thread captures single-paint tile-verified WebGL frames (`areTilesLoaded() && loaded()` + gated `16×16` blank-frame pixel guard on transition/audit frames) and projects lightweight screen geometry (`Float32Array`), transferring zero-copy `ImageBitmap`s to a dedicated **`frame-encoder.worker.ts`** that runs `OffscreenCanvas` 2D overlay compositing + WebCodecs H.264 `VideoEncoder` + `mp4-muxer` in parallel (**1080p HD / 720p Fast** at **30 fps or 60 fps**), exporting NFD-normalized `.mp4` files with raw WebCodecs telemetry tucked cleanly behind a collapsed-by-default `"Technical details"` toggle.

---

## API & Platform Feasibility Research (2025–2026)

Before building, we researched Google Photos, Google Maps Location History, native mobile permissions, and map-tile licensing constraints as of 2025–2026. These findings shaped the architecture:

### 1. Google Photos APIs
- **Legacy Library API Scopes Removed (March 31, 2025):** Google deprecated and removed `photoslibrary.readonly`, `photoslibrary.sharing`, and full-library access scopes. Third-party apps cannot browse a user's albums or query photos by date range / GPS bounding box.
- **Google Photos Picker API (`photospicker.mediaitems.readonly` — planned for Phase 6):**
  - Launches Google's hosted picker UI (up to 2,000 items/session), returning `createTime` timestamps and 60-minute `baseUrl` download links — **but Google intentionally strips all GPS EXIF metadata** from API responses and downloaded files.
  - Because `baseUrl` requires `Authorization: Bearer` headers and triggers CORS/canvas-tainting if fetched directly in browser JS, Phase 6 will add a stateless Next.js OAuth + image-streaming proxy route and pair picked timestamps with Manual Stops or click-to-assign in the Studio.
- **EXIF-Preserving Local Paths (Implemented in v1):**
  - Google Photos web **"Download all"** album ZIPs preserve embedded camera EXIF GPS + timestamps.
  - Google Takeout ZIPs preserve GPS/timestamps inside companion `.supplemental-metadata.json` / `.json` sidecars.
  - Direct photo uploads preserve full EXIF; photos without EXIF can be bucketed via Manual Stops or assigned to any stop in the Studio's Unplaced Photos tray.

### 2. Why We Dropped Google Maps `Timeline.json`
- Google migrated Maps Timeline storage exclusively onto local mobile devices with no public cloud API, forcing users to navigate buried Android/iOS system menus and transfer raw JSON exports.
- Requiring or presenting `Timeline.json` adds unnecessary complexity for everyday travelers. Relying cleanly on **photo EXIF / Takeout sidecars + fast manual stop & pin editing** (including freely adding photo-free origin/return/layover stops and click-assigning no-EXIF photos) delivers a much simpler, faster workflow.

### 3. Why Web Over Native Android for v1
- While native Android Photo Picker supports `EXTRA_PICK_IMAGES_REQUEST_LOCATION_METADATA_ACCESS`, broad library auto-scanning (`READ_MEDIA_IMAGES` + `ACCESS_MEDIA_LOCATION`) is restricted under Google Play's May 2025 policy. Starting as a responsive Web app delivers cross-platform reach, zero store-review risk, and a spacious editing canvas.

### 4. Map Tile Licensing for Social Video Exports
- **Mapbox ToS Restriction:** Mapbox's Product Terms prohibit exporting standalone map videos for social media (outside incidental app promotion) without a paid Commercial Print & Video license.
- **OpenFreeMap + MapLibre GL JS (Implemented):** MapLibre GL JS v5 (BSD open-source) with **OpenFreeMap** vector tiles (OpenStreetMap/OpenMapTiles) requires **zero API keys**, allows commercial use, serves permissive CORS headers, and permits map video exports with `© OpenStreetMap` attribution baked into the canvas.

---

## Architecture & Product Decision Log

| Area | Decision | Rationale |
|---|---|---|
| **Platform** | **Web App** (Next.js App Router, single-tree responsive Studio across `<md` tabs, `md` 2-row grid, and `lg+` 3-column layout with `ResizeObserver` canvas sync) | Instant desktop/iOS/Android reach, zero App/Play Store policy friction, and usable portrait/phone editing without starving the map viewport. |
| **Data Ingestion (v1 Core)** | **Local Photos / Album ZIP / Takeout ZIP + Manual Stops & Quick Itinerary Builder + 4 Built-in Demos** | Zero-friction local workflow with no `Timeline.json` export hurdles and no OAuth setup; Google Photos Picker API deferred to Phase 6. |
| **Missing EXIF / Custom Stops** | **Accessible Unplaced Photos tray + freely addable photo-free waypoints (`Start`, `After #N`, `End`, `Round-trip`) + interactive pan/zoom pin moving + 50-entry Undo/Redo & delete confirmation** | Handles WhatsApp/stripped photos and Home departure/return flights effortlessly inside the Studio while protecting users from accidental deletes. |
| **Video Format & Layout** | **9:16 vertical default** (+ **1:1** and **16:9** toggles with aspect-aware overlay scaling); tilted 3D map fly-through, curved routes, live `Origin → Destination` date HUD, Reels safe-zone & sprocket clearance, photo-collage popups | Native Reels/TikTok/Shorts ergonomics plus clean square and widescreen export support. |
| **Media & Choreography** | **Photos only (v1)**; adaptive spatio-temporal clustering; burst deduplication; **0–4 curated & reorderable collage photos per stop** (4 layout styles); opposing curved return arcs; zoomed-out trip stats outro (`0`-photo safe) | Crisp deterministic Canvas2D compositing and punchy storytelling even from large albums. |
| **Map + Overlay Split** | **MapLibre GL v5 (basemap vector tiles only via `tlcache://`) + Projected Canvas2D (curved routes, pins, collages, high-opacity HUD)** | Eliminates GeoJSON worker stalls so `areTilesLoaded()` strictly verifies OpenFreeMap tiles with 0 blank frames while keeping HUD cards legible over dense map labels. |
| **Video Rendering** | **Two-Phase Local-Cache WebCodecs H.264 MP4** (`VideoEncoder` + `mp4-muxer`, 30/60 fps, in-viewport Live Render Monitor, strict tile gate + blank-frame pixel guard, collapsed technical details) | Zero GPU server bills, 100% local privacy, deterministic zero-blank-frame H.264 output with clean consumer-facing export progress. |
| **Audio / Music** | **Silent video only (v1)** | Matches Reels/TikTok/Shorts workflows (adding trending native audio in-app) and keeps v1 export fast. |
| **Map Engine & Tiles** | **MapLibre GL JS v5 + OpenFreeMap vector tiles** (**Clean Travel**, **Dark Neon**, **Warm Atlas**) | Free, zero API keys, lightweight vector tiles, CORS-clean, and video-export safe (`© OpenStreetMap`). |
| **Accounts & Persistence** | **Local-first (`IndexedDB`) with zero login** + portable `.triplapse.zip` backup (`slugifyFilename` NFD-normalized `.zip`/`.mp4` names) | Zero database/blob storage cost, strong privacy for personal travel photos, and cross-OS ASCII-safe downloads. |
| **Internationalization** | **Client-side i18n (`EN`, `PT-BR`, `ES`, `FR`)** auto-detected from browser language (`navigator.languages`) with manual `LanguageSwitcher` (`localStorage`), `EN/PT-BR/ES/FR/DE/IT` itinerary parsing, and `km`/`mi` unit formatting | Works seamlessly under 100% static GitHub Pages export and localizes UI copy, sample trips, multilingual itinerary parsing, unit labels across Home/Studio/Outro, and rendered video HUD/cards (preview & worker MP4). |
| **Web Stack** | **Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS v4** | Single cohesive codebase ready to host stateless Phase 6 API routes alongside the client studio. |

---

## System Architecture

```mermaid
flowchart LR
    subgraph Browser["User's Browser (100% Local Processing, Caching & Rendering)"]
        direction TB
        Ingest["Ingestion Layer\n• Local Photos / Album ZIP (EXIF)\n• Takeout ZIP (.json sidecars)\n• Manual Stops & Quick Itinerary"]
        Engine["Trip Intelligence Engine\n• Adaptive Stop Clustering\n• Local-Date Bucketing\n• Burst Dedupe & Photo Curator\n• Curved Route Builder & Geocoder"]
        DB[("IndexedDB\nTrips + ≤1200px Blobs")]
        Studio["Stop-by-Stop Studio UI\n• MapLibre Preview + Canvas2D\n• Photo-Free Stops, Pin Picker & Unplaced Tray"]
        TileCache["tlcache:// Protocol\nRAM + Cache Storage API\n(Retry Backoff + Slice Copy)"]
        Export["Two-Phase MP4 Exporter\n• Phase 1: Dense Waypoint Cache\n• Phase 2: Strict Tile Gate + Blank Guard\n• Projected Canvas2D + WebCodecs H.264 (30/60fps)"]

        Ingest --> Engine --> DB
        DB <--> Studio --> Export
        Studio <--> TileCache
        Export <--> TileCache
        Export --> MP4["Fast-Start .mp4\n(9:16 / 1:1 / 16:9)"]
    end

    subgraph StaticHost["Static Hosting (GitHub Pages / CDN — Zero Backend)"]
        DemoAssets["/demo-trips/<slug>/*.jpg\n37 Static EXIF Mock Photos"]
        FuturePicker["Phase 6 (Planned)\nSeparate OAuth / Picker Proxy"]
    end

    subgraph External["External Services"]
        OFM["OpenFreeMap Vector Tiles\n(OpenStreetMap)"]
        Photon["Photon Geocoder\n(with accent-free offline fallback)"]
    end

    Ingest <--> DemoAssets
    TileCache <--> OFM
    Engine <--> Photon
```

---

## Data Size, Performance & Privacy Profile

- **Map tile caching & 1080p 60 fps throughput:** Vector tiles average 20–80 KB each and are cached via `tlcache://` in both RAM (`maxTileCacheSize: 600` decoded across `2–4` MapLibre workers) and Browser Cache Storage. On a 15s **1080×1920 @ 60 fps (900-frame)** Japan export, the Tier 1 worker pipeline renders **900/900 verified frames with 0 blank frames in `50.8s` (`17.7 fps`, 2.56× faster than single-thread `130.3s` / `6.9 fps`)**; repeat exports reuse cached tiles immediately.
- **Photo memory optimization:** Raw smartphone photos are downscaled immediately on import via `createImageBitmap` + `OffscreenCanvas` into `≤1200px` working blobs (~150–250 KB) and `≤320px` sidebar thumbnails (~15–30 KB).
- **Exported MP4 size:** A 15s 720×1280 30fps H.264 export weighs **~5.8–6.1 MB**; a 30s 1080×1920 export weighs **~20–30 MB** (~1.4× larger at 60fps).
- **Privacy by architecture:** Local photos and EXIF headers **never leave the user's browser**.

---

## Tech Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript 5.9, Tailwind CSS v4
- **Mapping & Geospatial:** `maplibre-gl` (v5), OpenFreeMap vector styles (`tlcache://` protocol cache), `@turf/turf` (great-circle arcs)
- **Ingestion & Parsing:** `exifr` (EXIF 2.3 GPS + `OffsetTimeOriginal` timestamps), `jszip` (bounded streaming Album ZIP, Takeout sidecars, schema-validated `.triplapse.zip` backups)
- **State & Local Persistence:** `zustand` (studio & playback state with debounced persistence), `idb` (`IndexedDB` with atomic `trips` + `assets` transactions)
- **Video Encoding:** Browser `WebCodecs` (`VideoEncoder`, `VideoFrame`) + `mp4-muxer` (fast-start H.264 ISO BMFF)
- **UI & Icons:** Custom inline-SVG Triplapse brand logo (`TriplapseLogo` + `icon.svg` / multi-size `favicon.ico`), `lucide-react`, Plus Jakarta Sans / Space Grotesk / JetBrains Mono
- **Testing & Fixtures:** `vitest` (65 unit & integration tests across 7 suites covering 4 mock trips, canonical dates/formatting, geocoder, animation engine, Canvas2D overlay/safe zones, Zustand store Undo/Redo, i18n, and security hardening) + `scripts/generate-mock-data.py` (pure-Python EXIF 2.3 injector & ZIP packager)

---

## Scope: Implemented v1 + Phase A vs. Next / v2+

### Implemented in Core v1 & Phase A (Trust & Correctness Sprint)
- Local photos, Album ZIP, Takeout sidecar ZIP, and Manual Stops & Quick Itinerary Builder (with canonical hemisphere-safe UTC calendar dates, `Start ≤ End` date clamping, multilingual `EN/PT-BR/ES/FR/DE/IT` parsing, and destination-timezone photo alignment)
- 4 built-in example trips (**Japan**, **Italy**, **Patagonia**, **Rio**) playable in one click from the home screen
- Adaptive EXIF stop clustering, burst deduplication, city/proximity-biased Photon + 32-place accent-free offline geocoding, city/locality-preferring reverse geocoding, and curved geodesic route generation (with opposing arcs for round-trip return legs)
- 3 OpenFreeMap 3D themes (**Clean Travel**, **Dark Neon**, **Warm Atlas**) + 4 Canvas2D collage layouts (**Polaroid**, **Editorial**, **Hero Strip**, **Film Strip**) with Reels safe-zone & sprocket clearance, distinct `bus` glyph, `0`-photo Outro accuracy, `Origin → Destination` mid-leg HUD, high-opacity HUD pills, and aspect-aware overlay scaling (9:16, 1:1, 16:9)
- Responsive single-tree Stop-by-Stop Studio (`<md` tabs, `md` 2-row grid, `lg+` 3-column) with `ResizeObserver` projection sync, 50-entry **Undo/Redo** (`Cmd/Ctrl+Z`) + inline stop-delete undo + Home trip-delete confirmation, **Collage Order** photo reordering + 4-photo limit notice, auto-synced subtitles & round-trip stop counts, exact `15s/30s/60s` presets, `km`/`mi` unit parity across Home/Sidebar/Outro, interactive pan/zoom pin repositioning, accessible Unplaced Photos tray, `IndexedDB` auto-save, and NFD-normalized `.triplapse.zip` backup export/import
- Two-phase local-tile-cached WebCodecs H.264 `.mp4` exporter (1080p & 720p, 30 fps & 60 fps) with Live Render Monitor, unified Phase 1 preparing/caching badge, collapsed-by-default `"Technical details"` telemetry, and per-frame blank-frame verification
- Full localization in **English**, **Portuguese (PT-BR)**, **Spanish**, and **French** — automatically respecting the browser's default language, with a live language switcher, multilingual itinerary parsing, and localized video overlays/cards

### Next (Phase 6) & Future Roadmap (v2+)
- **Phase 6:** Stateless Google Photos Picker API integration (`/api/google-photos/*` OAuth2 PKCE + CORS-safe image relay)
- **v2+:** Optional background music (`AudioEncoder` + AAC muxing), embedded video clips inside collages, optional MapTiler Satellite/3D terrain pack, cloud accounts / shareable interactive web links, and Capacitor mobile wrapper

---

## Technical Reference

Read [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md) for the exact repository structure, TypeScript contracts, algorithms, Option 2 rendering pipeline internals, and test coverage, [`mock-data/README.md`](./mock-data/README.md) for details on the 4 mock validation trips, and [`personas/README.md`](./personas/README.md) for the 6 user personas (ages 18–49) used for structured app feedback.
