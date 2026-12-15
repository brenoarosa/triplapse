'use client';

import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  Compass,
  FileArchive,
  Film,
  Loader2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LanguageSwitcher } from '@/components/common/LanguageSwitcher';
import { TriplapseLogo } from '@/components/common/TriplapseLogo';
import { useI18n } from '@/components/i18n/I18nProvider';
import { ImportWizard } from '@/components/import/ImportWizard';
import { deleteTrip, getAssetThumbBlob, listTrips } from '@/lib/storage/db';
import { importTripBackupZip } from '@/lib/storage/project-io';
import { countUniqueStops, formatDistanceValue } from '@/lib/utils/trip-format';
import type { TripProject } from '@/types/trip';

export default function HomePage() {
  const router = useRouter();
  const { locale, t } = useI18n();
  const [trips, setTrips] = useState<TripProject[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [pendingDeleteTrip, setPendingDeleteTrip] = useState<TripProject | null>(null);
  const [deletingTrip, setDeletingTrip] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const refreshTrips = useCallback(async () => {
    try {
      const saved = await listTrips();
      setTrips(saved);

      const nextUrls: Record<string, string> = {};
      for (const trip of saved) {
        const coverId = trip.stops[0]?.featuredPhotoIds[0] ?? trip.photos[0]?.id;
        if (!coverId) continue;
        const blob = await getAssetThumbBlob(coverId);
        if (blob) {
          nextUrls[trip.id] = URL.createObjectURL(blob);
        }
      }
      setThumbUrls((prev) => {
        Object.values(prev).forEach((u) => URL.revokeObjectURL(u));
        return nextUrls;
      });
    } catch {
      // IndexedDB unavailable during SSR
    }
  }, []);

  useEffect(() => {
    refreshTrips();
  }, [refreshTrips]);

  useEffect(() => {
    if (!pendingDeleteTrip) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingTrip) {
        e.preventDefault();
        setPendingDeleteTrip(null);
        setDeleteError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDeleteTrip, deletingTrip]);

  async function handleConfirmDeleteTrip() {
    if (!pendingDeleteTrip || deletingTrip) return;
    setDeleteError(null);
    setDeletingTrip(true);
    try {
      await deleteTrip(pendingDeleteTrip.id);
      await refreshTrips();
      setPendingDeleteTrip(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : t.home.errorDeleteTrip);
    } finally {
      setDeletingTrip(false);
    }
  }

  async function handleRestoreBackup(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file) return;
    setBackupError(null);
    setRestoringBackup(true);
    try {
      const restored = await importTripBackupZip(file, locale);
      await refreshTrips();
      router.push(`/studio?id=${encodeURIComponent(restored.id)}`);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : t.home.errorRestoreBackup);
      setRestoringBackup(false);
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:px-5 sm:py-10">
      {/* Header */}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3 sm:mb-10 sm:gap-4">
        <div className="flex items-center gap-3">
          <div className="theme-cta-shadow flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-accent to-accent-end text-accent-fg sm:h-11 sm:w-11">
            <TriplapseLogo className="h-9 w-9 sm:h-10 sm:w-10" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight text-ink sm:text-2xl">
              Triplapse
            </h1>
            <p className="text-xs text-ink-muted">{t.home.tagline}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-success-border bg-success-soft px-3 py-1.5 text-xs font-medium text-success-text sm:px-3.5">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            {t.home.privacyBadge}
          </div>
          <LanguageSwitcher />
        </div>
      </header>

      {/* Create New Trip Wizard */}
      <section className="mb-8 sm:mb-12">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-ink">{t.home.createTitle}</h2>
            <p className="text-sm text-ink-muted">{t.home.createSubtitle}</p>
          </div>
          <a
            href="#sample-trips"
            className="inline-flex items-center gap-1 text-xs font-medium text-accent-text transition hover:underline"
          >
            {t.home.trySampleLink}
            <ArrowDown className="h-3.5 w-3.5" />
          </a>
        </div>
        <ImportWizard onTripCreated={refreshTrips} />
      </section>

      {/* Hidden input for restoring portable .triplapse.zip backups */}
      <input
        ref={backupInputRef}
        type="file"
        accept=".zip"
        className="hidden"
        onChange={(e) => {
          handleRestoreBackup(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Saved Local Trips & Portable Backup Restore */}
      {trips.length > 0 ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-ink">
                <Film className="h-4 w-4 text-accent-text" />
                {t.home.savedTripsTitle(trips.length)}
              </h2>
              <span className="text-xs text-ink-faint">{t.home.savedAutomatically}</span>
            </div>

            <button
              type="button"
              disabled={restoringBackup}
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-border-hover hover:text-ink disabled:opacity-50"
            >
              {restoringBackup ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileArchive className="h-3.5 w-3.5" />
              )}
              {restoringBackup ? t.home.restoringBackup : t.home.restoreBackupButton}
            </button>
          </div>

          {backupError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-danger-border bg-danger-soft p-3.5 text-xs text-danger-text">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-text" />
              <span>{backupError}</span>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {trips.map((trip) => {
              const unit = trip.settings?.distanceUnit ?? 'km';
              const totalKm = Math.round(
                trip.legs.reduce(
                  (s, l) => s + (Number.isFinite(l.distanceKm) ? Math.max(0, l.distanceKm) : 0),
                  0
                )
              );
              const distanceLabel = formatDistanceValue(totalKm, unit, locale);
              return (
                <div
                  key={trip.id}
                  className="group relative overflow-hidden rounded-2xl border border-border-subtle bg-surface transition hover:border-border-hover"
                >
                  <Link href={`/studio?id=${encodeURIComponent(trip.id)}`} className="block">
                    <div className="relative h-36 w-full overflow-hidden bg-surface-subtle">
                      {thumbUrls[trip.id] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumbUrls[trip.id]}
                          alt={trip.title}
                          className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-surface-subtle text-ink-faint">
                          <Compass className="h-10 w-10" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
                      <div className="absolute bottom-2.5 left-3 right-3 flex items-end justify-between">
                        <div>
                          <div className="font-display text-sm font-bold text-white">
                            {trip.title}
                          </div>
                          {trip.subtitle && (
                            <div className="text-[11px] text-white/80">{trip.subtitle}</div>
                          )}
                        </div>
                        <span className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-[10px] text-white backdrop-blur">
                          {trip.settings.aspectRatio}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between px-3.5 py-2.5 text-xs text-ink-muted">
                      <span>
                        {t.home.tripCardStats(
                          countUniqueStops(trip.stops),
                          trip.photos.length,
                          distanceLabel,
                          unit
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-accent-text transition group-hover:translate-x-0.5">
                        {t.home.openTrip} <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </Link>

                  <button
                    type="button"
                    aria-label={t.home.deleteTripAria(trip.title)}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDeleteError(null);
                      setPendingDeleteTrip(trip);
                    }}
                    className="absolute right-2.5 top-2.5 rounded-lg bg-black/65 p-1.5 text-white/85 opacity-90 backdrop-blur transition hover:bg-accent hover:text-accent-fg focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <section className="space-y-3 border-t border-border-subtle pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-border-subtle bg-surface/60 px-4 py-3.5">
            <div>
              <div className="text-xs font-medium text-ink-secondary">
                {t.home.alreadyHaveBackupTitle}
              </div>
              <p className="text-[11px] text-ink-faint">
                {t.home.alreadyHaveBackupPrefix}{' '}
                <span className="font-mono">.triplapse.zip</span>{' '}
                {t.home.alreadyHaveBackupSuffix}
              </p>
            </div>
            <button
              type="button"
              disabled={restoringBackup}
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-border-hover hover:text-ink disabled:opacity-50"
            >
              {restoringBackup ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileArchive className="h-3.5 w-3.5" />
              )}
              {restoringBackup ? t.home.restoringBackup : t.home.restoreBackupButton}
            </button>
          </div>

          {backupError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-danger-border bg-danger-soft p-3.5 text-xs text-danger-text">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-text" />
              <span>{backupError}</span>
            </div>
          )}
        </section>
      )}

      {pendingDeleteTrip && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!deletingTrip) {
              setPendingDeleteTrip(null);
              setDeleteError(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-trip-dialog-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-4 rounded-2xl border border-border-strong bg-surface-elevated p-5 shadow-2xl"
          >
            <div className="space-y-1.5">
              <h3
                id="delete-trip-dialog-title"
                className="font-display text-base font-bold text-ink"
              >
                {t.home.deleteConfirmTitle(pendingDeleteTrip.title)}
              </h3>
              <p className="text-xs leading-relaxed text-ink-muted">{t.home.deleteConfirmBody}</p>
            </div>
            {deleteError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-danger-border bg-danger-soft p-3 text-xs text-danger-text"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-text" />
                <span>{deleteError}</span>
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingTrip}
                onClick={() => {
                  setPendingDeleteTrip(null);
                  setDeleteError(null);
                }}
                className="rounded-xl border border-border-subtle px-3.5 py-2 text-xs font-medium text-ink-secondary transition hover:border-border-hover hover:text-ink disabled:opacity-50"
              >
                {t.home.deleteCancel}
              </button>
              <button
                type="button"
                disabled={deletingTrip}
                onClick={handleConfirmDeleteTrip}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
              >
                {deletingTrip && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {deletingTrip ? t.home.deletingTrip : t.home.deleteConfirmAction}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
