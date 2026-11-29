# Travel Ticks — Multi-Trip Mock Validation Dataset (4 Example Trips)

This directory contains **4 complete, geographically diverse example trips** (37 scenic smartphone-style JPEGs with authentic EXIF 2.3 headers, Album ZIPs, Takeout sidecar ZIPs, GPS-stripped sets, and Quick Itinerary files) designed to validate every core v1 photo-import and manual-editing workflow.

## The 4 Example Trips (`mock-data/trips/`)

| Trip Slug | Title | Route & Transport | Photos | Special Edge Cases Validated |
|---|---|---|---|---|
| `japan-autumn` | **Autumn in Japan 2025** | Tokyo → Hakone → Kyoto → Osaka (🚆 Shinkansen & trains) | 13 | `+09:00` JST timezone, 8s burst-shot deduplication (Kyoto), Quick Itinerary destination-local date bucketing, mixed `4:3`/`3:4`/`1:1` crops. |
| `italy-classic` | **Summer in Italy 2025** | Venice → Florence → Rome → Positano (🚆 high-speed rail + 🚗 Amalfi drive) | 9 | `+02:00` CEST timezone, Apple iPhone EXIF tags, Warm Atlas theme showcase, mixed rail + coastal road legs. |
| `patagonia-roadtrip` | **Patagonia & Andes Explorer** | Buenos Aires → Bariloche → El Chaltén → Ushuaia (✈️ flights + 🚗 Ruta 40) | 8 | **Southern & Western hemisphere (`S`/`W`) EXIF GPS**, `-03:00` ART timezone, long-haul curved flight arcs + rotated jet glyph + high-altitude zoom-out choreography. |
| `rio-weekend` | **Rio de Janeiro Weekend** | Ipanema → Christ the Redeemer → Sugarloaf & Urca (🚶/🚗 urban hops) | 7 | **Single-city tight-radius adaptive clustering** (`ε ≈ 1.6 km`), Southern/Western hemisphere urban stops within a 7 km coastal footprint. |

## Contents Inside Each `mock-data/trips/<slug>/` Folder

- `photos-with-exif/` — Committed canonical JPEGs with full binary EXIF 2.3 (`DateTimeOriginal`, `OffsetTimeOriginal`, DMS `GPSLatitude`/`GPSLongitude` with `N/S/E/W`, `GPSAltitude`, `Make`, `Model`).
- `quick-itinerary.txt` — Pasteable plain-text itinerary for the Manual Stops & Quick Itinerary Builder.
- `metadata.json` — Trip summary metadata.
- `photos-no-gps/`, `album.zip`, and `takeout.zip` — Derived local test fixtures (ready on disk; gitignored to avoid committing duplicate photo binaries, regenerated losslessly in ~1 second).

## Regenerating All Derived Fixtures

```bash
python3 scripts/generate-mock-data.py
```
