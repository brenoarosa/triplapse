# Travel Ticks — Multi-Trip Mock Validation Dataset (4 Example Trips)

This directory contains **4 complete, geographically diverse example trips** (37 scenic smartphone-style JPEGs with authentic EXIF 2.3 headers, Android & iOS `Timeline.json` files, Album ZIPs, Takeout sidecar ZIPs, GPS-stripped sets, and Quick Itinerary files) designed to validate every core v1 workflow and edge case.

## The 4 Example Trips (`mock-data/trips/`)

| Trip Slug | Title | Route & Transport | Photos | Special Edge Cases Validated |
|---|---|---|---|---|
| `japan-autumn` | **Autumn in Japan 2025** | Tokyo → Hakone → Kyoto → Osaka (🚆 Shinkansen & trains) | 13 | `+09:00` JST timezone, 8s burst-shot deduplication (Kyoto), mid-transit `timelinePath` linear GPS interpolation (Hakone), mixed `4:3`/`3:4`/`1:1` crops. |
| `italy-classic` | **Summer in Italy 2025** | Venice → Florence → Rome → Positano (🚆 high-speed rail + 🚗 Amalfi drive) | 9 | `+02:00` CEST timezone, Apple iPhone EXIF tags, Warm Atlas theme showcase, mixed rail + coastal road legs. |
| `patagonia-roadtrip` | **Patagonia & Andes Explorer** | Buenos Aires → Bariloche → El Chaltén → Ushuaia (✈️ flights + 🚗 Ruta 40) | 8 | **Southern & Western hemisphere (`S`/`W`) EXIF GPS**, `-03:00` ART timezone, long-haul great-circle flight arcs + rotated jet glyph + high-altitude zoom-out choreography. |
| `rio-weekend` | **Rio de Janeiro Weekend** | Ipanema → Christ the Redeemer → Sugarloaf & Urca (🚗 urban hops) | 7 | **Single-city tight-radius adaptive clustering** (`ε = 0.45 km`), Southern/Western hemisphere urban stops within a 7 km coastal footprint. |

## Master Multi-Trip Timelines (`mock-data/timelines/`)

- **`timeline-android.json`** (`semanticSegments[]` + `userLocationProfile.frequentPlaces`) and **`timeline-ios.json`** (top-level array with `geo:lat,lng` URIs) both contain a full 2025 history with routine overnight stays in **São Paulo (Home)** plus **all 4 trips** above (113 canonical segments).
- Dropping either master file into the Import Wizard validates home estimation and **4-trip auto-detection**!

## Contents Inside Each `mock-data/trips/<slug>/` Folder

- `photos-with-exif/` — Committed canonical JPEGs with full binary EXIF 2.3 (`DateTimeOriginal`, `OffsetTimeOriginal`, DMS `GPSLatitude`/`GPSLongitude` with `N/S/E/W`, `GPSAltitude`, `Make`, `Model`).
- `timeline-android.json` & `timeline-ios.json` — Standalone timelines scoped to that trip.
- `quick-itinerary.txt` — Pasteable plain-text itinerary for the Quick Stop & Date Builder.
- `metadata.json` — Trip summary metadata.
- `photos-no-gps/`, `album.zip`, and `takeout.zip` — Derived local test fixtures (ready on disk; gitignored to avoid committing duplicate photo binaries, regenerated losslessly in ~1 second).

## Regenerating All Derived Fixtures

```bash
python3 scripts/generate-mock-data.py
```
