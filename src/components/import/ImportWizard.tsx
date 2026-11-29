'use client';

import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Compass,
  FileArchive,
  ImagePlus,
  Loader2,
  MapPin,
  Route,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { PlaceSearchInput } from '@/components/common/PlaceSearchInput';
import {
  createDemoTrip,
  DEMO_TRIPS,
  getDemoCoverUrl,
  type DemoTripSlug,
} from '@/lib/demo/sample-trip';
import { extractExifMetadata } from '@/lib/ingestion/exif-reader';
import { processImageInBrowser } from '@/lib/ingestion/image-processor';
import {
  dateIsoToLocalRangeMs,
  parseQuickItineraryText,
} from '@/lib/ingestion/quick-itinerary';
import { parseGoogleTimelineJson, sliceTimeline } from '@/lib/ingestion/timeline-parser';
import { detectTripsFromTimeline } from '@/lib/ingestion/trip-detector';
import { extractPhotosFromZip } from '@/lib/ingestion/zip-importer';
import { searchPlaces } from '@/lib/intelligence/geocoder';
import { assembleTripProject, type ManualStopDraft } from '@/lib/intelligence/trip-assembler';
import { saveAssetBlob, saveTrip } from '@/lib/storage/db';
import { importTripBackupZip } from '@/lib/storage/project-io';
import type { DetectedTrip, NormalizedTimeline } from '@/types/timeline';
import type { GeoPoint, PhotoAsset, TransportMode } from '@/types/trip';
import { TimelineGuide } from './TimelineGuide';

interface StagedPhoto {
  photo: PhotoAsset;
  workingBlob: Blob;
  thumbBlob: Blob;
}

interface QuickStopRow {
  id: string;
  name: string;
  region?: string;
  location: GeoPoint;
  startDateIso: string;
  endDateIso: string;
  transportModeToHere?: TransportMode;
}

export function ImportWizard({ onTripCreated }: { onTripCreated?: () => void }) {
  const router = useRouter();

  const [tripTitle, setTripTitle] = useState('');
  const [stagedPhotos, setStagedPhotos] = useState<StagedPhoto[]>([]);
  const [photoStatus, setPhotoStatus] = useState<string | null>(null);

  const [timeline, setTimeline] = useState<NormalizedTimeline | null>(null);
  const [timelineFilename, setTimelineFilename] = useState<string | null>(null);
  const [detectedTrips, setDetectedTrips] = useState<DetectedTrip[]>([]);
  const [selectedDetectedTripId, setSelectedDetectedTripId] = useState<string | null>(null);

  const [showQuickBuilder, setShowQuickBuilder] = useState(false);
  const [quickText, setQuickText] = useState('');
  const [quickStops, setQuickStops] = useState<QuickStopRow[]>([]);
  const [parsingQuick, setParsingQuick] = useState(false);

  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const timelineInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const gpsPhotoCount = stagedPhotos.filter((s) => s.photo.location !== null).length;

  async function handlePhotoOrZipFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    setBusyMessage('Extracting photos & EXIF metadata…');

    const files = Array.from(fileList);
    const added: StagedPhoto[] = [];
    const tempTripId = 'staged';

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const lower = file.name.toLowerCase();

        if (lower.endsWith('.zip')) {
          setBusyMessage(`Unpacking ${file.name}…`);
          const zipPhotos = await extractPhotosFromZip(file);
          for (let j = 0; j < zipPhotos.length; j++) {
            const zp = zipPhotos[j];
            setBusyMessage(`Optimizing ${zp.filename} (${j + 1}/${zipPhotos.length})…`);
            const rawBlob = new Blob([zp.bytes as unknown as BlobPart], { type: zp.mimeType });
            const processed = await processImageInBrowser(rawBlob);
            added.push({
              photo: {
                id: `staged-${Date.now()}-${i}-${j}`,
                tripId: tempTripId,
                filename: zp.filename,
                source: zp.source,
                takenAtMs: zp.takenAtMs,
                location: zp.location,
                locationSource: zp.locationSource,
                locationConfidence: zp.locationConfidence,
                width: processed.width,
                height: processed.height,
                aspectRatio: processed.aspectRatio,
                caption: zp.caption,
              },
              workingBlob: processed.workingBlob,
              thumbBlob: processed.thumbBlob,
            });
          }
        } else if (/\.(jpe?g|png|webp|heic|heif)$/i.test(lower)) {
          setBusyMessage(`Reading EXIF & optimizing ${file.name} (${i + 1}/${files.length})…`);
          const exif = await extractExifMetadata(file);
          const processed = await processImageInBrowser(file);
          added.push({
            photo: {
              id: `staged-${Date.now()}-${i}`,
              tripId: tempTripId,
              filename: file.name,
              source: 'local',
              takenAtMs: exif.takenAtMs ?? file.lastModified ?? null,
              location: exif.location,
              locationSource: exif.location ? 'exif' : 'none',
              locationConfidence: exif.location ? 1 : 0,
              width: processed.width,
              height: processed.height,
              aspectRatio: processed.aspectRatio,
            },
            workingBlob: processed.workingBlob,
            thumbBlob: processed.thumbBlob,
          });
        }
      }

      setStagedPhotos((prev) => [...prev, ...added]);
      setPhotoStatus(`Added ${added.length} photo${added.length === 1 ? '' : 's'}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to read uploaded photos.');
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleTimelineFile(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file) return;
    setErrorMsg(null);
    setBusyMessage(`Parsing ${file.name} locally…`);
    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      const parsed = parseGoogleTimelineJson(raw);
      const trips = detectTripsFromTimeline(parsed);

      setTimeline(parsed);
      setTimelineFilename(file.name);
      setDetectedTrips(trips);
      setSelectedDetectedTripId(trips[0]?.id ?? null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not parse Google Maps Timeline JSON.'
      );
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleParseQuickText() {
    if (!quickText.trim()) return;
    setParsingQuick(true);
    setErrorMsg(null);
    try {
      // Infer year from staged photos if available
      const photoYear = stagedPhotos
        .map((s) => s.photo.takenAtMs)
        .filter((ms): ms is number => ms !== null)[0];
      const defaultYear = photoYear ? new Date(photoYear).getUTCFullYear() : 2025;

      const parsed = parseQuickItineraryText(quickText, defaultYear);
      const resolvedRows: QuickStopRow[] = [];
      let cursorDate = new Date(`${defaultYear}-10-10T00:00:00Z`);

      for (let i = 0; i < parsed.length; i++) {
        const item = parsed[i];
        const hits = await searchPlaces(item.name, { allowNetwork: true, limit: 1 });
        if (hits.length === 0) continue;
        const startIso = item.startDateIso ?? cursorDate.toISOString().slice(0, 10);
        const endIso = item.endDateIso ?? startIso;
        cursorDate = new Date(Date.parse(`${endIso}T00:00:00Z`) + 86_400_000);

        resolvedRows.push({
          id: `qs-${Date.now()}-${i}`,
          name: hits[0].name,
          region: hits[0].region,
          location: hits[0].location,
          startDateIso: startIso,
          endDateIso: endIso,
          transportModeToHere: item.transportMode,
        });
      }

      if (resolvedRows.length === 0) {
        setErrorMsg('Could not geocode any places from the pasted itinerary.');
      } else {
        setQuickStops(resolvedRows);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to parse itinerary text.');
    } finally {
      setParsingQuick(false);
    }
  }

  async function handleGenerateTrip() {
    setErrorMsg(null);

    if (stagedPhotos.length === 0 && !timeline && quickStops.length === 0) {
      setErrorMsg('Add photos, a Timeline.json, or at least one stop before generating.');
      return;
    }

    const tripId = `trip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setBusyMessage('Building stops, matching timestamps & routes…');

    try {
      // 1. Save staged blobs into IndexedDB under the new tripId
      const photoAssets: PhotoAsset[] = [];
      for (let i = 0; i < stagedPhotos.length; i++) {
        const staged = stagedPhotos[i];
        const photoId = `${tripId}-p${i + 1}`;
        await saveAssetBlob({
          id: photoId,
          tripId,
          workingBlob: staged.workingBlob,
          thumbBlob: staged.thumbBlob,
        });
        photoAssets.push({
          ...staged.photo,
          id: photoId,
          tripId,
        });
      }

      // 2. Slice Timeline if a detected trip is selected
      let activeTimeline = timeline;
      if (timeline && selectedDetectedTripId) {
        const chosen = detectedTrips.find((t) => t.id === selectedDetectedTripId);
        if (chosen) {
          activeTimeline = sliceTimeline(timeline, chosen.startMs, chosen.endMs);
        }
      }

      // 3. Build manual stop drafts if Quick Builder was populated
      const manualStops: ManualStopDraft[] | undefined =
        quickStops.length > 0
          ? quickStops.map((qs) => {
              const range = dateIsoToLocalRangeMs(qs.startDateIso, qs.endDateIso, qs.location.lng);
              return {
                name: qs.name,
                region: qs.region,
                location: qs.location,
                startMs: range.startMs,
                endMs: range.endMs,
                transportModeToHere: qs.transportModeToHere,
              };
            })
          : undefined;

      const project = await assembleTripProject({
        tripId,
        title: tripTitle.trim() || undefined,
        photos: photoAssets,
        timeline: activeTimeline,
        manualStops,
        allowNetworkGeocoding: true,
      });

      if (project.stops.length === 0) {
        setErrorMsg(
          'No stops could be placed because none of the uploaded photos contain GPS coordinates. Drop a Timeline.json or add stops in the Quick Builder below.'
        );
        setShowQuickBuilder(true);
        return;
      }

      await saveTrip(project);
      onTripCreated?.();
      router.push(`/studio/${project.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to assemble trip.');
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleTryDemoTrip(slug: DemoTripSlug) {
    setErrorMsg(null);
    const chosen = DEMO_TRIPS.find((t) => t.slug === slug);
    setBusyMessage(`Loading ${chosen?.title ?? 'demo trip'}…`);
    try {
      const demo = await createDemoTrip(slug, (msg) => setBusyMessage(msg));
      onTripCreated?.();
      router.push(`/studio/${demo.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load demo trip.');
      setBusyMessage(null);
    }
  }

  async function handleImportBackup(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file) return;
    setErrorMsg(null);
    setBusyMessage(`Restoring ${file.name}…`);
    try {
      const restored = await importTripBackupZip(file);
      onTripCreated?.();
      router.push(`/studio/${restored.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to import project backup.');
      setBusyMessage(null);
    }
  }

  const canGenerate = stagedPhotos.length > 0 || timeline !== null || quickStops.length > 0;

  return (
    <div className="space-y-6">
      {/* 4 Example Demo Trips Gallery & Backup Bar */}
      <div className="space-y-3 rounded-2xl border border-rose-500/25 bg-gradient-to-br from-rose-500/10 via-slate-900/90 to-sky-500/10 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/20 text-rose-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="font-display text-sm font-semibold text-white">
                Instant Example Trips (4 Ready-to-Play Demos)
              </div>
              <p className="text-xs text-slate-400">
                Click any mock trip to run our real EXIF + Timeline pipeline and jump straight into the 3D Studio.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => backupInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
          >
            <FileArchive className="h-3.5 w-3.5" />
            Import Backup (.zip)
          </button>
          <input
            ref={backupInputRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={(e) => handleImportBackup(e.target.files)}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {DEMO_TRIPS.map((demo) => (
            <button
              key={demo.slug}
              type="button"
              disabled={Boolean(busyMessage)}
              onClick={() => handleTryDemoTrip(demo.slug)}
              className="group relative overflow-hidden rounded-xl border border-slate-800 bg-slate-950/90 text-left transition hover:border-rose-400/70 hover:shadow-lg hover:shadow-rose-500/10 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div className="relative h-28 w-full overflow-hidden bg-slate-900">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={getDemoCoverUrl(demo)}
                  alt={demo.title}
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/35 to-transparent" />
                <span className="absolute left-2 top-2 rounded-full bg-slate-950/75 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-200 backdrop-blur">
                  {demo.badge}
                </span>
                <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-semibold text-white opacity-90 shadow transition group-hover:bg-rose-400">
                  <Compass className="h-3 w-3" />
                  Launch
                </span>
              </div>
              <div className="p-2.5">
                <div className="truncate font-display text-xs font-bold text-white">
                  {demo.title}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-slate-400">{demo.tagline}</div>
                <div className="mt-1 font-mono text-[10px] text-slate-500">{demo.dateLabel}</div>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Main 2-Column Ingestion Grid */}
      <div className="grid gap-4 md:grid-cols-2">
        {/* Card 1: Photos / Album ZIP / Takeout ZIP */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-2 font-display text-sm font-semibold text-white">
                <ImagePlus className="h-4 w-4 text-rose-400" />
                1. Trip Photos or Album ZIP
              </span>
              {stagedPhotos.length > 0 && (
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-300">
                  {stagedPhotos.length} loaded ({gpsPhotoCount} GPS)
                </span>
              )}
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handlePhotoOrZipFiles(e.dataTransfer.files);
              }}
              onClick={() => photoInputRef.current?.click()}
              className="group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/60 px-4 py-7 text-center transition hover:border-rose-500/60 hover:bg-slate-900/80"
            >
              <Upload className="mb-2 h-7 w-7 text-slate-400 transition group-hover:text-rose-400" />
              <p className="text-sm font-medium text-slate-200">
                Drop photos, Album ZIP, or Takeout ZIP
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Reads EXIF GPS &amp; timestamps or Takeout JSON sidecars locally
              </p>
              <input
                ref={photoInputRef}
                type="file"
                multiple
                accept="image/*,.zip"
                className="hidden"
                onChange={(e) => handlePhotoOrZipFiles(e.target.files)}
              />
            </div>
          </div>

          {photoStatus && (
            <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
              <span className="flex items-center gap-1.5 text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {photoStatus}
                {stagedPhotos.length > 0 && gpsPhotoCount === 0 && (
                  <span className="text-amber-300"> — pair with Timeline.json or Quick Stops</span>
                )}
              </span>
              <button
                type="button"
                onClick={() => {
                  setStagedPhotos([]);
                  setPhotoStatus(null);
                }}
                className="text-slate-500 hover:text-rose-400"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {/* Card 2: Google Maps Timeline.json */}
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-2 font-display text-sm font-semibold text-white">
                <Route className="h-4 w-4 text-sky-400" />
                2. Google Maps Timeline.json{' '}
                <span className="font-sans text-xs font-normal text-slate-500">(optional)</span>
              </span>
              {timeline && (
                <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-sky-300">
                  {timeline.format.toUpperCase()} · {timeline.visits.length} visits
                </span>
              )}
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleTimelineFile(e.dataTransfer.files);
              }}
              onClick={() => timelineInputRef.current?.click()}
              className="group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/60 px-4 py-6 text-center transition hover:border-sky-500/60 hover:bg-slate-900/80"
            >
              <MapPin className="mb-2 h-6 w-6 text-slate-400 transition group-hover:text-sky-400" />
              <p className="text-sm font-medium text-slate-200">
                {timelineFilename ?? 'Drop Timeline.json or location-history.json'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Auto-detects trips, draws real train/car paths &amp; matches GPS-stripped photos
              </p>
              <input
                ref={timelineInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => handleTimelineFile(e.target.files)}
              />
            </div>

            {detectedTrips.length > 0 && (
              <div className="mt-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  <span>Auto-detected trips ({detectedTrips.length})</span>
                  <button
                    type="button"
                    onClick={() => setSelectedDetectedTripId(null)}
                    className={`text-[11px] normal-case ${
                      selectedDetectedTripId === null ? 'text-sky-300' : 'text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    Use entire file
                  </button>
                </div>
                <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                  {detectedTrips.map((trip) => {
                    const active = selectedDetectedTripId === trip.id;
                    return (
                      <button
                        key={trip.id}
                        type="button"
                        onClick={() => setSelectedDetectedTripId(trip.id)}
                        className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition ${
                          active
                            ? 'border-sky-400/70 bg-sky-500/15 text-white'
                            : 'border-slate-800 bg-slate-950/50 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div>
                          <div className="font-semibold">{trip.label}</div>
                          <div className="text-[11px] text-slate-400">
                            {trip.dayCount} days · {trip.visitCount} visits ·{' '}
                            {trip.maxDistanceFromHomeKm.toLocaleString()} km from home
                          </div>
                        </div>
                        {active && <CheckCircle2 className="h-4 w-4 shrink-0 text-sky-400" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <TimelineGuide />
        </div>
      </div>

      {/* Collapsible Card 3: Quick Stop & Date Fallback */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
        <button
          type="button"
          onClick={() => setShowQuickBuilder((v) => !v)}
          className="flex w-full items-center justify-between text-left"
        >
          <span className="flex items-center gap-2 font-display text-sm font-semibold text-slate-200">
            <Calendar className="h-4 w-4 text-amber-400" />
            3. Quick Stop &amp; Date Builder{' '}
            <span className="font-sans text-xs font-normal text-slate-500">
              (no GPS or Timeline? Paste stops &amp; dates)
            </span>
          </span>
          <span className="text-xs font-medium text-amber-400">
            {quickStops.length > 0
              ? `${quickStops.length} stops configured`
              : showQuickBuilder
                ? 'Hide'
                : 'Open'}
          </span>
        </button>

        {showQuickBuilder && (
          <div className="mt-4 space-y-4 border-t border-slate-800 pt-4">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-400">
                  Paste rough itinerary (one stop per line or comma-separated)
                </label>
                <textarea
                  rows={4}
                  value={quickText}
                  onChange={(e) => setQuickText(e.target.value)}
                  placeholder={'Oct 10-12 Tokyo\nOct 13-14 Hakone (train)\nOct 15-17 Kyoto (train)\nOct 18-19 Osaka (train)'}
                  className="w-full rounded-xl border border-slate-700/80 bg-slate-950/90 p-3 font-mono text-xs text-slate-100 placeholder-slate-600 outline-none focus:border-amber-500/70"
                />
                <button
                  type="button"
                  disabled={parsingQuick || !quickText.trim()}
                  onClick={handleParseQuickText}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/30 disabled:opacity-40"
                >
                  {parsingQuick ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Parse &amp; Geocode Itinerary
                </button>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-400">
                  Or search &amp; add stops individually
                </label>
                <PlaceSearchInput
                  placeholder="Add city or landmark (e.g. Kyoto, Rome)…"
                  onSelect={(place) => {
                    const last = quickStops[quickStops.length - 1];
                    const nextDate = last
                      ? new Date(Date.parse(`${last.endDateIso}T00:00:00Z`) + 86_400_000)
                          .toISOString()
                          .slice(0, 10)
                      : '2025-10-10';
                    setQuickStops((prev) => [
                      ...prev,
                      {
                        id: `qs-${Date.now()}`,
                        name: place.name,
                        region: place.region,
                        location: place.location,
                        startDateIso: nextDate,
                        endDateIso: nextDate,
                      },
                    ]);
                  }}
                />

                {quickStops.length > 0 && (
                  <div className="max-h-40 space-y-1.5 overflow-y-auto pt-1">
                    {quickStops.map((qs, idx) => (
                      <div
                        key={qs.id}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-xs"
                      >
                        <span className="font-mono text-slate-500">{idx + 1}.</span>
                        <span className="font-medium text-slate-100">{qs.name}</span>
                        <input
                          type="date"
                          value={qs.startDateIso}
                          onChange={(e) =>
                            setQuickStops((prev) =>
                              prev.map((row) =>
                                row.id === qs.id ? { ...row, startDateIso: e.target.value } : row
                              )
                            )
                          }
                          className="ml-auto rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
                        />
                        <span className="text-slate-500">–</span>
                        <input
                          type="date"
                          value={qs.endDateIso}
                          onChange={(e) =>
                            setQuickStops((prev) =>
                              prev.map((row) =>
                                row.id === qs.id ? { ...row, endDateIso: e.target.value } : row
                              )
                            )
                          }
                          className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setQuickStops((prev) => prev.filter((row) => row.id !== qs.id))
                          }
                          className="text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Title & Primary Generate CTA */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:flex-row sm:items-center">
        <input
          type="text"
          value={tripTitle}
          onChange={(e) => setTripTitle(e.target.value)}
          placeholder="Optional trip title (e.g. Autumn in Japan 2025)…"
          className="flex-1 rounded-xl border border-slate-700/80 bg-slate-950/80 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-rose-500/70"
        />

        <button
          type="button"
          disabled={!canGenerate || Boolean(busyMessage)}
          onClick={handleGenerateTrip}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-rose-500 to-orange-500 px-6 py-2.5 font-display text-sm font-semibold text-white shadow-lg shadow-rose-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busyMessage ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {busyMessage}
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              Generate Trip Video
            </>
          )}
        </button>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
}
