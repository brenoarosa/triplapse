# Triplapse — User Personas (Ages 18–49)

This folder defines **6 realistic user personas** spanning ages **18–49** created to evaluate Triplapse and collect structured product, UX, performance, and roadmap feedback. Each individual persona file follows a consistent **Title + 3-paragraph description** format covering:

1. **Identity, Travel Style & Digital Ecosystem** (demographics, devices, browsers, photo sources, privacy posture, and competing tools)
2. **Goals & Triplapse Workflow** (intended video output, ingestion path, Studio customization, and core moments of delight)
3. **Friction Points, Edge Cases & Feedback Lens** (concrete usability gaps, technical constraints, and decision criteria grounded in Triplapse v1)

---

## Persona Roster & Coverage Matrix

| # | Persona | Age | Location | Devices & Browsers | Primary Photo Sources | Target Outputs | Primary Feedback Angles |
|---|---|---|---|---|---|---|---|
| 1 | [Maya Chen — Gen Z Study-Abroad Reels & TikTok Storyteller](./01-maya-chen-gen-z-storyteller.md) | 19 | Toronto / Tokyo | iPhone 15 + MacBook Air (Safari/Chrome), occasional Windows lab PC | iCloud Photos (HEIC, Live Photos, vertical clips), Instagram DMs | 9:16 · 15–30s · 60 fps (TikTok & Reels with native trending audio) | Mobile Studio ergonomics, 9:16 Reels safe zones, Live Photos/video clips, HEIC on Windows, `drawImageCover` head cropping, aesthetic customization |
| 2 | [Lucas Ferreira — Budget Rail & Hostel Backpacker](./02-lucas-ferreira-budget-backpacker.md) | 25 | São Paulo, Brazil | Mid-range Android + 8 GB Windows 11 laptop (Chrome/Edge) | Google Photos ZIP / Takeout + stripped-EXIF WhatsApp hostel photos | 9:16 WhatsApp Status / Stories & 1:1 grid · 30s | Google Photos Picker friction, Unplaced Photos bulk ergonomics, Portuguese date/itinerary parsing, Round-trip loops, low-RAM export speed, flaky Wi-Fi geocoding |
| 3 | [Priya Nair — Time-Poor Urban Weekend Explorer](./03-priya-nair-weekend-explorer.md) | 31 | Austin, TX, USA | iPhone 16 Pro + MacBook Pro (Chrome) | Apple Photos, AirDrop, shared partner albums | 9:16 & 1:1 · 15–30s (Instagram & group chats) | <10-minute Sunday-night speed, intra-city cluster merge/split, adding photos inside Studio, Undo/Redo, `mi`/`km` UI consistency, ExportModal jargon |
| 4 | [Hannah Lindqvist — Privacy-Conscious Parent & Family Memory Keeper](./04-hannah-lindqvist-privacy-first-parent.md) | 36 | Gothenburg, Sweden | iPhone + partner's Android + shared MacBook Air (Safari/Firefox) | Local folders & external USB family archives (zero cloud uploads) | 16:9 TV playback & 9:16 private Signal/WhatsApp · 30–60s | Local-first privacy champion, need for built-in music/audio, >4 photos per stop & photo captions, photo reassignment across stops, `IndexedDB` durability & `.triplapse.zip` backup UX |
| 5 | [Diego Morales — Overland Road-Tripper & Mirrorless Photographer](./05-diego-morales-roadtrip-photographer.md) | 42 | Denver, CO, USA | Fujifilm X-T5 (no GPS) + iPhone + Linux/macOS desktop (Chrome/Firefox) | Lightroom-exported JPEGs (timestamps, no GPS) + GPX tracks | 16:9 · 1080p 60 fps (YouTube intros & full-trip logs) | Manual Stops & Move Pin precision, geodesic arcs vs. real roads/GPX tracks, terrain/satellite basemaps, exposed per-stop zoom & hold-duration controls, 16:9 framing & wide-crop control |
| 6 | [Claire Dubois — Independent Boutique Travel Advisor](./06-claire-dubois-boutique-travel-advisor.md) | 48 | Lyon, France | MacBook Pro + iPad Pro (Safari/Chrome) | Photo-free itineraries + scouting/regional photography | 1:1 & 9:16 · 30s (client trip pitches & keepsake recaps) | Photo-free pre-trip teasers, French/European date localization (`DD/MM` & localized months), white-label brand accents/watermark, trip duplication templates, Mac-to-iPad client presentation |

---

## Using These Personas for App Feedback

To run a structured review of a new feature, UI flow, or release candidate:

1. **Full-Panel Feature Critique:** Evaluate a workflow (e.g. Import Wizard, Studio Stop Editing, or Export Modal) from all 6 perspectives to surface conflicting needs cleanly—such as silent TikTok-ready MP4s (Maya) versus ready-to-share family videos with music (Hannah), or 1-click consumer simplicity (Priya) versus cartographic depth (Diego).
2. **Targeted Scenario Walkthroughs:** Pick 2–3 personas aligned to the change being tested (for example, Maya + Lucas for mobile/cross-platform import, or Diego + Claire for Manual Stops, 16:9 framing, and localization).
3. **Prioritization Check:** Record feedback by severity (`Blocker`, `Friction`, `Polish`, `Roadmap Idea`) and tag which personas are impacted to distinguish broad UX wins from niche power-user requests.
