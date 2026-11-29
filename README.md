# Travel Ticks

**Turn your trip photos and travel history into shareable, animated 3D map-itinerary short videos for social media.**

Travel Ticks is a privacy-first web application that transforms raw travel photos and location timelines into smooth, vertical short-form videos (Instagram Reels, TikTok, YouTube Shorts, WhatsApp, and widescreen/square exports). It animates a tilted 3D vector map along your travel itinerary, tracks dates on a live timeline HUD, pops up curated photo-collage cards at each stop, and finishes with a zoomed-out summary of your entire journey — rendered 100% locally in your browser to crisp H.264 `.mp4`.

> **Project Status:** Pre-implementation design & architecture locked. See [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md) for the complete technical blueprint and phased implementation roadmap.

---

## Table of Contents

1. [Core Concept & User Experience](#core-concept--user-experience)
2. [API & Platform Feasibility Research (2025–2026)](#api--platform-feasibility-research-20252026)
3. [Architecture & Product Decision Log](#architecture--product-decision-log)
4. [High-Level System Architecture](#high-level-system-architecture)
5. [Data Size, Performance & Privacy Profile](#data-size-performance--privacy-profile)
6. [Planned Tech Stack](#planned-tech-stack)
7. [Scope: v1 vs. Future Roadmap](#scope-v1-vs-future-roadmap)

---

## Core Concept & User Experience

Creating a polished travel recap video usually takes hours of manual keyframing in desktop video editors. Travel Ticks automates the tedious 90% while keeping simple, high-leverage controls in the user's hands:

1. **Flexible, Low-Friction Trip Import (4 Unified Paths)**
   - **Google Photos Picker API:** Launch Google's official picker UI directly from the app to select trip photos (with capture timestamps intact).
   - **Guided Google Maps `Timeline.json` Import:** Drop an exported Timeline JSON from Android or iOS (with an interactive 3-step visual guide). Parsed 100% locally in the browser to **auto-detect trips away from home**, extract exact routes/visits, and **recover GPS coordinates for Google Photos Picker items via timestamp matching**.
   - **Local Photos & Google Photos Album ZIP Upload:** Drag-and-drop local JPEGs/HEICs/PNGs or a Google Photos web *"Download all"* album `.zip` (which preserves original EXIF GPS + timestamps) to build the entire map itinerary automatically with zero Maps export required.
   - **Quick Stop & Date Builder (Fallback):** For users without Maps Timeline enabled or geotagged photos, type/paste a quick itinerary (e.g., *"Oct 10–13 Rome, Oct 13–15 Florence, Oct 15–18 Venice"*) or search places on the map — picked photos are automatically bucketed onto stops by capture date.

2. **Instant Smart Auto-Generation**
   - Automatically clusters photos and visits into clean itinerary **Stops** (spatio-temporal clustering + reverse-geocoded place names).
   - Infers travel legs and transport modes (✈️ flight arcs for long jumps, 🚆 train / 🚗 car / 🚶 walk segments along simplified GPS tracks or smooth geodesic curves).
   - Curates **2–4 well-spaced photos per stop** into styled collage popups (Polaroid stack, magazine grid, split cards) and calculates balanced pacing.

3. **Lightweight Stop-by-Stop Studio**
   - Live interactive map preview player with real-time scrubbing.
   - Clean stop-card sidebar to rename/reorder/remove stops, adjust dates, swap or reorder collage photos, choose collage layouts per stop, change transport icons, switch map themes (**Clean Light**, **Dark Modern**, **Warm Vintage**), toggle aspect ratio (**9:16**, **1:1**, **16:9**), set total duration (**15s / 30s / 60s**), and customize the intro title card & outro stats.

4. **Private In-Browser MP4 Export**
   - Deterministic frame-by-frame WebGL + Canvas2D compositing encoded directly in the browser via **WebCodecs (H.264 MP4)**.
   - Produces smooth 30fps 1080p (or mobile-friendly 720p) silent `.mp4` videos ready to pair with trending audio directly inside Instagram Reels, TikTok, or YouTube Shorts.

---

## API & Platform Feasibility Research (2025–2026)

Before designing the architecture, we thoroughly investigated Google Photos, Google Maps Timeline, native mobile permissions, and map-tile licensing constraints as of 2025–2026. These verified findings directly shaped every decision below:

### 1. Google Photos APIs
- **Legacy Library API Scopes Removed (March 31, 2025):** Google deprecated and removed `photoslibrary.readonly`, `photoslibrary.sharing`, and full-library access scopes. Third-party apps **cannot** list a user's existing albums, browse their library silently, or query photos by date range / GPS bounding box.
- **Google Photos Picker API (`photospicker.mediaitems.readonly`):**
  - Allows launching Google's hosted picker UI where users manually select up to **2,000 items per session** (users can search by album title or date inside Google's picker UI, though there is no one-click album import).
  - Returns `PickedMediaItem` with `createTime` (original RFC 3339 capture timestamp), dimensions, `filename`, and a temporary `baseUrl` (expires in 60 minutes).
  - **Critical Limitation — GPS Stripped by Design:** Google intentionally omits GPS coordinates from Picker API responses **and** strips EXIF GPS blocks even when downloading via `baseUrl=d`.
  - **CORS / Auth Requirement:** Downloading media bytes from `baseUrl` requires an `Authorization: Bearer <token>` header and sizing parameters (e.g. `=w1200-h1200`), which can trigger browser CORS/canvas-tainting issues if fetched directly in frontend JS. **Solution:** A tiny, stateless same-origin API route relays OAuth and streams image bytes to the browser without persisting any data.
- **EXIF-Preserving Alternatives:**
  - Google Photos Web **"Download all"** on an album generates a `.zip` that **preserves embedded camera EXIF GPS + timestamps**.
  - Desktop file uploads preserve full EXIF (note: mobile browsers like iOS Safari and Android Chrome frequently strip GPS from standard `<input type="file">` photo picks).
  - Combining Google Photos Picker (`createTime`) with an exported Google Maps `Timeline.json` cleanly recovers GPS coordinates via **timestamp correlation**.

### 2. Google Maps Location History / Timeline
- **No Public Cloud API:** Google migrated Maps Timeline storage onto users' local devices (end-to-end encrypted) and discontinued cloud web Timeline and automated Takeout Location History pipelines. No Google Cloud endpoint exists to fetch a user's historical timeline remotely.
- **On-Device JSON Export (Supported on Both Platforms):**
  - **Android:** System *Settings → Location → Location services → Timeline → Export Timeline data* → `Timeline.json` (contains `semanticSegments`, `rawSignals`, `userLocationProfile`).
  - **iOS:** Google Maps app → *Profile → Settings → Location & Privacy → Export Timeline data* → `location-history.json` (JSON array of `visit`, `activity`, `timelinePath` objects).
- One export covers a user's entire travel history and can be parsed completely client-side in milliseconds.

### 3. Why Web Over Native Android for v1
- On Android, the native Photo Picker integrates with Google Photos (`CloudMediaProvider`) and supports `MediaStore.EXTRA_PICK_IMAGES_REQUEST_LOCATION_METADATA_ACCESS` for user-consented EXIF GPS. However, broad auto-scanning (`READ_MEDIA_IMAGES` + `ACCESS_MEDIA_LOCATION`) is strictly restricted under Google Play's May 2025 Photo and Video Permissions policy, and Maps Timeline still requires manual JSON export anyway.
- Starting as a **responsive Web app** gives immediate desktop + iOS + Android reach, zero Play Store approval friction, a better screen for trip editing, and fast iteration — while keeping the door open for a future mobile wrapper (e.g., Capacitor).

### 4. Map Tile Licensing for Social Video Exports
- **Mapbox ToS Restriction:** Mapbox's Product Terms prohibit exporting standalone map videos or screen recordings for social media (outside incidental app promotion) without purchasing an enterprise Commercial Print & Video license.
- **OpenFreeMap + MapLibre GL JS (Winner):** MapLibre GL JS (BSD open-source, v5 with 3D pitch/bearing and globe projection) paired with **OpenFreeMap** vector tiles (built on OpenStreetMap/OpenMapTiles) requires **zero API keys**, allows **commercial use**, sends permissive **CORS headers**, and permits map video exports with simple `© OpenStreetMap` attribution in the frame.

---

## Architecture & Product Decision Log

| Area | Final Decision | Rationale |
|---|---|---|
| **Platform** | **Web App** (desktop-first editor, responsive) | Cross-platform reach (desktop/iOS/Android), zero App/Play Store policy risk, faster iteration. |
| **Data Ingestion (v1)** | **Full Combo:** Google Photos Picker API + Guided `Timeline.json` (Android & iOS) + Quick Stop/Date Fallback + Local/Album ZIP EXIF | Covers every user scenario seamlessly: Google-connected users, Maps Timeline power users, album-ZIP downloaders, and users with no location history at all. |
| **Video Format & Layout** | **9:16 vertical default** (+ **1:1** and **16:9** toggles); full-bleed tilted 3D map fly-through, animated route + transport icon, live timeline HUD, photo-collage popups | Built natively for Reels/TikTok/Shorts while supporting feed posts and widescreen recaps. |
| **Media & Choreography** | **Photos only (v1)**; smart spatio-temporal stop clustering; **2–4 photo curated collage popup per stop** (auto-picked, user-editable); zoomed-out trip stats outro | Keeps Canvas/WebCodecs compositing crisp and deterministic while producing punchy, story-driven videos even from 100+ raw trip photos. |
| **Editing Scope** | **Auto-generate + Lightweight Stop-by-Stop Editor** | Instant gratification on import, with focused polish controls (stops, dates, collage selection/layouts, transport modes, map themes, pacing, intro/outro) instead of NLE complexity. |
| **Video Rendering** | **Client-side deterministic WebCodecs H.264 MP4** (`VideoEncoder` + `mp4-muxer`, with graceful fallback notice/MediaRecorder fallback if unsupported) | Zero GPU/render server cost, 100% local photo privacy, deterministic frame stepping eliminates dropped frames. |
| **Audio / Music** | **Silent video only (v1)** | Matches real Reels/TikTok/Shorts creator behavior (adding trending native audio in-app) and keeps the v1 WebCodecs pipeline focused and fast. |
| **Map Engine & Tiles** | **MapLibre GL JS v5 + OpenFreeMap vector tiles** (custom Light, Dark, and Vintage themes) | Free, zero API keys, lightest network footprint (~3–12 MB/trip), CORS-clean, and legally safe for video export (`© OpenStreetMap` attribution). |
| **Accounts & Persistence** | **Local-first (`IndexedDB`) with no mandatory login** + `.trip.json` backup export/import + **stateless API proxy** strictly for Google Photos Picker | Zero database/blob storage costs, maximum privacy for sensitive travel location history, instant start with zero signup wall. |
| **Web Stack** | **Next.js (App Router) + TypeScript + Tailwind CSS** | Single cohesive codebase for the client studio and stateless `/api/google-photos/*` routes; straightforward deployment to Vercel, Node, or Docker. |

---

## High-Level System Architecture

```mermaid
flowchart LR
    subgraph UserDevice["User's Browser (100% Local Processing & Storage)"]
        direction TB
        Ingest["Ingestion Layer\n• Local / Album ZIP (EXIF)\n• Timeline.json (Android/iOS)\n• Quick Stop/Date Builder\n• Google Photos Picker UI"]
        Engine["Trip Intelligence Engine\n• Timestamp ↔ GPS Matcher\n• Spatio-Temporal Stop Clustering\n• Reverse Geocoding & Route Builder\n• Image Downscaler (≤1200px)"]
        DB[("IndexedDB\nLocal Trips & Thumbnails")]
        Studio["Stop-by-Stop Studio UI\n• Interactive Preview\n• Collage / Theme / Pacing Controls"]
        Render["Deterministic Render Pipeline\n• MapLibre GL (WebGL)\n• Canvas2D Collage & Timeline HUD\n• WebCodecs H.264 + mp4-muxer"]

        Ingest --> Engine --> DB
        DB <--> Studio --> Render
        Render --> MP4["Downloadable .mp4\n(9:16 / 1:1 / 16:9)"]
    end

    subgraph ThinServer["Stateless Next.js API Routes (Zero Data Stored)"]
        OAuth["/api/google-photos/auth\nOAuth2 PKCE & Token Handling"]
        PickerAPI["/api/google-photos/sessions\nCreate/Poll Picker Sessions"]
        Proxy["/api/google-photos/proxy\nCORS-Safe Image Byte Relay"]
    end

    subgraph External["External Services"]
        GPhotos["Google Photos Picker API"]
        OFM["OpenFreeMap Vector Tiles\n(OpenStreetMap)"]
        Geo["Photon / Nominatim\nGeocoding"]
    end

    Ingest <--> OAuth
    Ingest <--> PickerAPI
    Ingest <--> Proxy
    OAuth <--> GPhotos
    PickerAPI <--> GPhotos
    Proxy <--> GPhotos
    Studio <--> OFM
    Render <--> OFM
    Engine <--> Geo
```

---

## Data Size, Performance & Privacy Profile

Map rendering and video export are intentionally engineered to stay lightweight on both bandwidth and device memory:

- **Map tile data:** Vector tiles average 20–80 KB each. A typical 5-city trip fly-through transfers roughly **3–12 MB total** and is cached by the browser — replaying previews and exporting the MP4 require **0 additional tile downloads**.
- **Photo memory optimization:** Raw smartphone photos (e.g., 30 photos ≈ 150 MB) are downscaled immediately on import using `createImageBitmap` + OffscreenCanvas into collage-sized working blobs (`≤1200px` max edge, WebP/JPEG), shrinking memory usage to **~5–8 MB** per trip.
- **Exported MP4 size:** A 30-second 1080×1920 H.264 export (~6–8 Mbps) weighs **~20–30 MB**. A **720p Fast Export** preset (~10–15 MB) is included for older or memory-constrained mobile devices.
- **Privacy by architecture:** `Timeline.json` files and local photos **never leave the user's browser**. When using Google Photos Picker, the Next.js proxy streams selected photo bytes straight through to the client in memory without writing files or tokens to a database or disk.

---

## Planned Tech Stack

- **Framework:** Next.js (App Router), React 19, TypeScript, Tailwind CSS
- **Mapping & Geospatial:** `maplibre-gl` (v5), OpenFreeMap vector tile styles, `@turf/turf` (great-circle arcs, distance, simplification, bounding boxes)
- **Ingestion & Parsing:** `exifr` (JPEG/HEIC/PNG EXIF GPS & `DateTimeOriginal`), `jszip` (Google Photos album `.zip` & Takeout extraction), `heic2any` (fallback HEIC decoding where browsers lack native HEIC support)
- **State & Local Persistence:** `zustand` (studio & playback state), `idb` (IndexedDB wrapper for projects & downscaled photo blobs)
- **Video Encoding:** Browser `WebCodecs` (`VideoEncoder`, `VideoFrame`) + `mp4-muxer` (pure TypeScript ISO BMFF H.264 muxer)
- **Geocoding:** Photon (Komoot OpenStreetMap geocoder) with Nominatim fallback + local caching
- **Testing:** Vitest (unit tests for parsers, clustering, timestamp matching, timeline math) + Playwright (end-to-end studio and export verification)

---

## Scope: v1 vs. Future Roadmap

### Included in v1
- All 4 ingestion paths (Google Photos Picker, Android/iOS `Timeline.json` with auto-trip detection, Local/Album ZIP EXIF, Quick Stop/Date Builder)
- Automatic stop clustering, timestamp-to-GPS correlation, reverse geocoding, and route generation (flight arcs + GPS tracks)
- Tilted 3D vector map fly-through with 3 curated themes (Clean Light, Dark Modern, Warm Vintage)
- Stop-by-Stop Editor (stops, dates, 2–4 photo collage layouts, transport icons, duration/pacing, aspect ratio 9:16 / 1:1 / 16:9, intro title & outro stats)
- Local-first `IndexedDB` persistence + `.trip.json` project export/import
- Client-side silent H.264 `.mp4` video export (1080p & 720p presets)
- Built-in sample demo trip (so anyone can test the studio and export a video in 10 seconds with zero uploads)

### Explicitly Deferred (v2+)
- Background music upload / bundled royalty-free tracks (`AudioEncoder` + AAC muxing)
- Embedded live video clips inside collage popups
- Cloud user accounts, cross-device sync, and shareable live interactive map links
- Optional MapTiler Satellite & 3D terrain theme pack
- Native mobile wrapper (Capacitor) for direct Android/iOS Photo Picker integration

---

## Next Step

Read [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md) for the complete technical specification, data models, algorithms, rendering pipeline internals, folder layout, and phased build plan.
