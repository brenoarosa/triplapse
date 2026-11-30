'use client';

import { ArrowRight, Compass, Film, ShieldCheck, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ThemeSwitcher } from '@/components/common/ThemeSwitcher';
import { ImportWizard } from '@/components/import/ImportWizard';
import { deleteTrip, getAssetThumbBlob, listTrips } from '@/lib/storage/db';
import type { TripProject } from '@/types/trip';

export default function HomePage() {
  const [trips, setTrips] = useState<TripProject[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});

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

  async function handleDeleteTrip(id: string) {
    await deleteTrip(id);
    await refreshTrips();
  }

  return (
    <main className="mx-auto max-w-5xl px-5 py-10">
      {/* Header */}
      <header className="mb-10 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="theme-cta-shadow flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-accent to-accent-end text-accent-fg">
            <Compass className="h-6 w-6" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
              Triplapse
            </h1>
            <p className="text-xs text-ink-muted">
              3D map itinerary &amp; photo collage short-video studio
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-success-border bg-success-soft px-3.5 py-1.5 text-xs font-medium text-success-text">
            <ShieldCheck className="h-3.5 w-3.5" />
            100% Private · Processed &amp; rendered in your browser
          </div>
          <ThemeSwitcher />
        </div>
      </header>

      {/* Create New Trip Wizard */}
      <section className="mb-12">
        <div className="mb-4">
          <h2 className="font-display text-lg font-semibold text-ink">Create a Trip Video</h2>
          <p className="text-sm text-ink-muted">
            Drop geotagged photos or an album ZIP — or define stops manually and arrange photos &amp;
            pins right in the Studio.
          </p>
        </div>
        <ImportWizard onTripCreated={refreshTrips} />
      </section>

      {/* Saved Local Trips */}
      {trips.length > 0 && (
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-ink">
              <Film className="h-4 w-4 text-accent-text" />
              Saved Trips ({trips.length})
            </h2>
            <span className="text-xs text-ink-faint">Auto-saved locally in IndexedDB</span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {trips.map((trip) => {
              const totalKm = Math.round(trip.legs.reduce((s, l) => s + l.distanceKm, 0));
              return (
                <div
                  key={trip.id}
                  className="group relative overflow-hidden rounded-2xl border border-border-subtle bg-surface transition hover:border-border-hover"
                >
                  <Link href={`/studio/${trip.id}`} className="block">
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
                        {trip.stops.length} stops · {trip.photos.length} photos ·{' '}
                        {totalKm.toLocaleString()} km
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-accent-text transition group-hover:translate-x-0.5">
                        Open <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </Link>

                  <button
                    type="button"
                    aria-label={`Delete ${trip.title}`}
                    onClick={() => handleDeleteTrip(trip.id)}
                    className="absolute right-2.5 top-2.5 rounded-lg bg-black/65 p-1.5 text-white/80 opacity-0 backdrop-blur transition hover:bg-accent hover:text-accent-fg group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </main>
  );
}
