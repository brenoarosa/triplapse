'use client';

import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Compass,
  ImagePlus,
  Loader2,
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
import { extractPhotosFromZip } from '@/lib/ingestion/zip-importer';
import { searchPlaces } from '@/lib/intelligence/geocoder';
import { assembleTripProject, type ManualStopDraft } from '@/lib/intelligence/trip-assembler';
import { saveAssetBlob, saveTrip } from '@/lib/storage/db';
import { importTripBackupZip } from '@/lib/storage/project-io';
import type { GeoPoint, PhotoAsset, TransportMode } from '@/types/trip';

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

  const [quickText, setQuickText] = useState('');
  const [quickStops, setQuickStops] = useState<QuickStopRow[]>([]);
  const [parsingQuick, setParsingQuick] = useState(false);

  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [loadingDemoSlug, setLoadingDemoSlug] = useState<DemoTripSlug | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);

  const gpsPhotoCount = stagedPhotos.filter((s) => s.photo.location !== null).length;

  async function handlePhotoOrZipFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);

    const files = Array.from(fileList);

    // If the user drops/picks a portable Triplapse backup file here, restore it directly
    if (files.length === 1 && files[0].name.toLowerCase().endsWith('.triplapse.zip')) {
      setBusyMessage(`Restoring ${files[0].name}…`);
      try {
        const restored = await importTripBackupZip(files[0]);
        onTripCreated?.();
        router.push(`/studio?id=${encodeURIComponent(restored.id)}`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to restore trip backup.');
        setBusyMessage(null);
      }
      return;
    }

    setBusyMessage('Reading your photos…');

    const added: StagedPhoto[] = [];
    const tempTripId = 'staged';

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const lower = file.name.toLowerCase();

        if (lower.endsWith('.zip')) {
          setBusyMessage(`Opening ${file.name}…`);
          const zipPhotos = await extractPhotosFromZip(file);
          for (let j = 0; j < zipPhotos.length; j++) {
            const zp = zipPhotos[j];
            setBusyMessage(`Preparing photo ${j + 1} of ${zipPhotos.length}…`);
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
          setBusyMessage(`Preparing photo ${i + 1} of ${files.length}…`);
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
        setErrorMsg(
          'Couldn\u2019t find any matching places from that list. Try adding city names like "Tokyo" or "Rome".'
        );
      } else {
        setQuickStops(resolvedRows);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Couldn\u2019t read that itinerary. Try one stop per line, like "Oct 10-12 Tokyo".'
      );
    } finally {
      setParsingQuick(false);
    }
  }

  async function handleGenerateTrip() {
    setErrorMsg(null);

    if (stagedPhotos.length === 0 && quickStops.length === 0) {
      setErrorMsg('Add some photos or at least one stop to get started.');
      return;
    }

    const tripId = `trip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setBusyMessage('Mapping your stops and routes…');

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

      // 2. Build manual stop drafts if Manual Stops were populated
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
        manualStops,
        allowNetworkGeocoding: true,
      });

      if (project.stops.length === 0) {
        setErrorMsg(
          'None of these photos include location info. Add at least one stop in Step 2, then you can attach your photos to stops in the Studio.'
        );
        return;
      }

      await saveTrip(project);
      onTripCreated?.();
      router.push(`/studio?id=${encodeURIComponent(project.id)}`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Something went wrong while creating your trip. Please try again.'
      );
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleTryDemoTrip(slug: DemoTripSlug) {
    setErrorMsg(null);
    const chosen = DEMO_TRIPS.find((t) => t.slug === slug);
    setLoadingDemoSlug(slug);
    setBusyMessage(`Loading ${chosen?.title ?? 'sample trip'}…`);
    try {
      const demo = await createDemoTrip(slug, (msg) => setBusyMessage(msg));
      onTripCreated?.();
      router.push(`/studio?id=${encodeURIComponent(demo.id)}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load sample trip.');
      setBusyMessage(null);
      setLoadingDemoSlug(null);
    }
  }

  const canGenerate = stagedPhotos.length > 0 || quickStops.length > 0;
  const isBusy = Boolean(busyMessage);

  return (
    <div className="space-y-6">
      {/* Main 2-Column Ingestion Grid */}
      <div className="grid gap-4 md:grid-cols-2">
        {/* Card 1: Photos / Album ZIP / Takeout ZIP */}
        <div className="flex flex-col justify-between rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-display text-sm font-semibold text-ink">
                <ImagePlus className="h-4 w-4 text-accent-text" />
                1. Add Your Photos
              </span>
              {stagedPhotos.length > 0 && (
                <span className="rounded-full bg-success-soft px-2.5 py-0.5 font-mono text-[11px] font-medium text-success-text">
                  {stagedPhotos.length} photos ({gpsPhotoCount} with location)
                </span>
              )}
            </div>

            <div
              role="button"
              tabIndex={0}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (!isBusy) handlePhotoOrZipFiles(e.dataTransfer.files);
              }}
              onClick={() => !isBusy && photoInputRef.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !isBusy) {
                  e.preventDefault();
                  photoInputRef.current?.click();
                }
              }}
              className="group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-border-strong bg-surface-subtle px-4 py-7 text-center transition hover:border-accent-border hover:bg-surface-hover sm:py-9"
            >
              <Upload className="mb-2 h-7 w-7 text-ink-muted transition group-hover:text-accent-text" />
              <p className="text-sm font-medium text-ink">
                Choose or drop photos, or a Google Photos ZIP
              </p>
              <span className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-fg shadow-sm transition group-hover:bg-accent-hover">
                <ImagePlus className="h-3.5 w-3.5" />
                Select Photos or ZIP
              </span>
              <p className="mt-2.5 text-xs text-ink-faint">
                We automatically read photo dates and locations (including Google Takeout ZIPs).
                Photos without a location can be placed on any stop later.
              </p>
              <input
                ref={photoInputRef}
                type="file"
                multiple
                accept="image/*,.zip"
                className="hidden"
                onChange={(e) => {
                  handlePhotoOrZipFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {photoStatus && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
              <span className="flex flex-wrap items-center gap-1.5 text-success-text">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{photoStatus}</span>
                {stagedPhotos.length > 0 && gpsPhotoCount === 0 && (
                  <span className="text-warn-text">— add stops in Step 2 to place them</span>
                )}
              </span>
              <button
                type="button"
                onClick={() => {
                  setStagedPhotos([]);
                  setPhotoStatus(null);
                }}
                className="text-ink-faint hover:text-accent-text"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {/* Card 2: Manual Stops & Quick Itinerary Builder */}
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 font-display text-sm font-semibold text-ink">
                <Calendar className="h-4 w-4 text-warn-text" />
                2. Add Stops Yourself{' '}
                <span className="font-sans text-xs font-normal text-ink-faint">(optional)</span>
              </span>
              {quickStops.length > 0 && (
                <span className="rounded-full bg-warn-soft px-2.5 py-0.5 font-mono text-[11px] font-medium text-warn-text">
                  {quickStops.length} stop{quickStops.length === 1 ? '' : 's'}
                </span>
              )}
            </div>

            <PlaceSearchInput
              placeholder="Search & add a city or landmark (e.g. São Paulo, Valparaíso)…"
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
                    id: `qs-${Date.now()}-${prev.length}`,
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
              <div className="max-h-36 space-y-1.5 overflow-y-auto pr-0.5">
                {quickStops.map((qs, idx) => (
                  <div
                    key={qs.id}
                    className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-mono text-ink-faint">{idx + 1}.</span>
                    <span className="font-medium text-ink">{qs.name}</span>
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
                      className="ml-auto rounded border border-border-strong bg-surface-elevated px-1.5 py-0.5 text-[11px] text-ink"
                    />
                    <span className="text-ink-faint">–</span>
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
                      className="rounded border border-border-strong bg-surface-elevated px-1.5 py-0.5 text-[11px] text-ink"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setQuickStops((prev) => prev.filter((row) => row.id !== qs.id))
                      }
                      className="text-ink-faint hover:text-accent-text"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5 pt-1">
              <label className="text-[11px] text-ink-faint">
                Or paste your itinerary (helpful if your photos don&apos;t have locations):
              </label>
              <div className="flex gap-2">
                <textarea
                  rows={2}
                  value={quickText}
                  onChange={(e) => setQuickText(e.target.value)}
                  placeholder={'Oct 10-12 Tokyo\nOct 13-14 Hakone (train)'}
                  className="flex-1 rounded-xl border border-border-strong bg-surface-subtle p-2 font-mono text-[11px] text-ink placeholder-ink-faint outline-none focus:border-warn-border"
                />
                <button
                  type="button"
                  disabled={parsingQuick || !quickText.trim()}
                  onClick={handleParseQuickText}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-warn-border bg-warn-soft px-3 text-xs font-semibold text-warn-text transition hover:brightness-110 disabled:opacity-40"
                >
                  {parsingQuick ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Add Stops
                </button>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-ink-faint">
            Leave blank if your photos already have locations — we&apos;ll map your stops
            automatically. You can add stops or move pins anytime in the Studio.
          </p>
        </div>
      </div>

      {/* Title & Primary Generate CTA */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-surface p-4 sm:flex-row sm:items-center">
        <input
          type="text"
          value={tripTitle}
          onChange={(e) => setTripTitle(e.target.value)}
          placeholder="Optional trip title (e.g. Autumn in Japan 2025)…"
          className="flex-1 rounded-xl border border-border-strong bg-surface-subtle px-3.5 py-2.5 text-sm text-ink placeholder-ink-faint outline-none focus:border-accent-border"
        />

        <button
          type="button"
          disabled={!canGenerate || isBusy}
          onClick={handleGenerateTrip}
          className="theme-cta-shadow inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent to-accent-end px-6 py-2.5 font-display text-sm font-semibold text-accent-fg transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busyMessage && !loadingDemoSlug ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {busyMessage}
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              Create Trip Video
            </>
          )}
        </button>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-xl border border-danger-border bg-danger-soft p-3.5 text-xs text-danger-text">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-text" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 4 Example Demo Trips Gallery */}
      <div id="sample-trips" className="theme-banner scroll-mt-6 space-y-3 rounded-2xl border p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="font-display text-sm font-semibold text-ink">
                Or Try a Sample Trip
              </div>
              <p className="text-xs text-ink-muted">
                Pick any sample trip to preview how Triplapse maps your route and photos in 3D.
              </p>
            </div>
          </div>

          {loadingDemoSlug && busyMessage && (
            <span className="hidden items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-xs font-medium text-accent-text sm:inline-flex">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {busyMessage}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
          {DEMO_TRIPS.map((demo) => {
            const isLoadingThis = loadingDemoSlug === demo.slug;
            return (
              <button
                key={demo.slug}
                type="button"
                disabled={isBusy}
                onClick={() => handleTryDemoTrip(demo.slug)}
                className="group relative overflow-hidden rounded-xl border border-border-subtle bg-surface-elevated text-left transition hover:border-accent-border hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-60"
              >
                <div className="relative h-24 w-full overflow-hidden bg-surface-subtle sm:h-28">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={getDemoCoverUrl(demo)}
                    alt={demo.title}
                    className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
                  <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[10px] font-medium text-white backdrop-blur">
                    {demo.badge}
                  </span>
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold text-accent-fg opacity-95 shadow transition group-hover:bg-accent-hover">
                    {isLoadingThis ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Loading…
                      </>
                    ) : (
                      <>
                        <Compass className="h-3 w-3" />
                        Preview
                      </>
                    )}
                  </span>
                </div>
                <div className="p-2 sm:p-2.5">
                  <div className="truncate font-display text-xs font-bold text-ink">
                    {demo.title}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-ink-muted">{demo.tagline}</div>
                  <div className="mt-1 font-mono text-[10px] text-ink-faint">{demo.dateLabel}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
