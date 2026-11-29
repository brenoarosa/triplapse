# Travel Ticks — Mock Validation Dataset

This directory contains a complete, realistic mock dataset (**"Autumn in Japan 2025"**) designed to validate every core v1 ingestion, trip-intelligence, and video-rendering path without needing live Google Photos OAuth or real personal location history.

## Contents

| Path | Description | Primary Path Validated |
|---|---|---|
| `photos-with-exif/` | 13 scenic JPEGs (landscape `1200×900`, portrait `900×1200`, square `1080×1080`) with authentic embedded **EXIF 2.3 binary headers** (`DateTimeOriginal`, `OffsetTimeOriginal +09:00`, `GPSLatitude`, `GPSLongitude`, `GPSAltitude`, `Make`, `Model`, `Orientation`). | Direct local drag-and-drop photo upload + EXIF GPS/timestamp extraction + mixed aspect-ratio collage cropping. |
| `photos-no-gps/` | Same 13 JPEGs with **`DateTimeOriginal` preserved and GPS EXIF stripped** (simulating Google Photos Picker downloads or mobile browser uploads). | Timestamp-to-GPS matching against `Timeline.json` (both exact visit match & mid-transit linear interpolation) and date-bucketing against Quick Stop/Date Builder. |
| `google-photos-album.zip` | Ready-to-drop `.zip` simulating Google Photos web **"Download all"** (original EXIF GPS intact inside JPEGs). | ZIP extraction + zero-Maps-export auto-clustering & route generation. |
| `google-takeout-sample.zip` | Ready-to-drop `.zip` simulating **Google Takeout** (GPS-stripped JPEGs paired with `.supplemental-metadata.json` sidecar files holding `geoDataExif` & `photoTakenTime`). | Takeout ZIP ingestion + JSON sidecar metadata pairing. |
| `timelines/timeline-android.json` | Authentic **Android** Google Maps `Timeline.json` (`semanticSegments[]` + `userLocationProfile.frequentPlaces` using `"35.6595°, 139.7004°"` coordinates). | Android schema parser, home estimation (São Paulo), multi-trip auto-detection (**Rio Weekend** + **Autumn in Japan**), GPS path simplification, and transport mode inference. |
| `timelines/timeline-ios.json` | Authentic **iOS** Google Maps `location-history.json` (top-level array using `"geo:35.6595,139.7004"` URIs and `durationMinutesOffsetFromStartTime`). | iOS schema parser parity with Android output. |
| `quick-itinerary.txt` | Pasteable plain-text itinerary (`Oct 10-12 Tokyo`, `Oct 13-14 Hakone (train)`, `Oct 15-17 Kyoto (train)`, `Oct 18-19 Osaka (train)`). | Quick Stop & Date Builder text parser + date-based photo bucketing. |
| `expected-ground-truth.json` | Machine-readable expected home base, detected trips, stops, legs, photo assignments, burst flags, and Timeline match types. | Automated Vitest assertions and manual QA checklist. |

## Built-in Edge Cases Covered

1. **Multi-Trip Home Detection (`Timeline.json`):** Includes 2+ weeks of overnight home visits in São Paulo (`-23.5615, -46.6559`) plus **two distinct trips** away from home — a short Rio de Janeiro weekend (Sept 19–21, 2025) and the 10-day Japan trip (Oct 10–19, 2025).
2. **Exact Visit vs. Linear Path Interpolation:** 12 photos fall cleanly inside Timeline `visit` intervals (`timeline-exact`), while `IMG_20251013_154500_hakone_autumn.jpg` occurs mid-transit along a Hakone `timelinePath` with no enclosing visit — verifying linear spatial interpolation (`timeline-interpolated`).
3. **Burst-Shot Deduplication:** `IMG_20251015_073512_kyoto_fushimi.jpg` and `IMG_20251015_073520_kyoto_fushimi_burst.jpg` are taken 8 seconds apart at the same spot in Kyoto to verify smart collage photo curation avoids picking near-duplicate bursts.
4. **Mixed Aspect Ratios:** Includes `4:3` landscape, `3:4` portrait, and `1:1` square photos across stops to validate `object-fit: cover` rendering in all 4 collage layouts (`polaroid-stack`, `editorial-grid`, `hero-strip`, `film-strip`).
5. **Timezone Handling:** All Japan photos carry `+09:00` JST EXIF offsets while home/flight segments in `Timeline.json` span `-03:00` (BRT) to `+09:00` (JST), ensuring UTC normalization works across international datelines.

## Regenerating Fixtures

To keep Git lean, `photos-with-exif/`, `timelines/`, `quick-itinerary.txt`, and `expected-ground-truth.json` are committed directly, while derived duplicates (`photos-no-gps/`, `google-photos-album.zip`, and `google-takeout-sample.zip`) are gitignored and built losslessly on demand in ~1 second:

```bash
python3 scripts/generate-mock-data.py
```
