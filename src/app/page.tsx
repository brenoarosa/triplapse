'use client';

import { ArrowRight, Compass, Film, ShieldCheck, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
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
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-orange-500 text-white shadow-lg shadow-rose-500/25">
            <Compass className="h-6 w-6" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white">
              Travel Ticks
            </h1>
            <p className="text-xs text-slate-400">
              3D map itinerary &amp; photo collage short-video studio
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-medium text-emerald-300">
          <ShieldCheck className="h-3.5 w-3.5" />
          100% Private · Processed &amp; rendered in your browser
        </div>
      </header>

      {/* Create New Trip Wizard */}
      <section className="mb-12">
        <div className="mb-4">
          <h2 className="font-display text-lg font-semibold text-white">Create a Trip Video</h2>
          <p className="text-sm text-slate-400">
            Drop geotagged photos, an album ZIP, or pair any photos with your Google Maps{' '}
            <code className="text-sky-300">Timeline.json</code>.
          </p>
        </div>
        <ImportWizard onTripCreated={refreshTrips} />
      </section>

      {/* Saved Local Trips */}
      {trips.length > 0 && (
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
              <Film className="h-4 w-4 text-rose-400" />
              Saved Trips ({trips.length})
            </h2>
            <span className="text-xs text-slate-500">Auto-saved locally in IndexedDB</span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {trips.map((trip) => {
              const totalKm = Math.round(trip.legs.reduce((s, l) => s + l.distanceKm, 0));
              return (
                <div
                  key={trip.id}
                  className="group relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 transition hover:border-slate-700"
                >
                  <Link href={`/studio/${trip.id}`} className="block">
                    <div className="relative h-36 w-full overflow-hidden bg-slate-950">
                      {thumbUrls[trip.id] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumbUrls[trip.id]}
                          alt={trip.title}
                          className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950 text-slate-600">
                          <Compass className="h-10 w-10" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/20 to-transparent" />
                      <div className="absolute bottom-2.5 left-3 right-3 flex items-end justify-between">
                        <div>
                          <div className="font-display text-sm font-bold text-white">
                            {trip.title}
                          </div>
                          {trip.subtitle && (
                            <div className="text-[11px] text-slate-300">{trip.subtitle}</div>
                          )}
                        </div>
                        <span className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-[10px] text-white backdrop-blur">
                          {trip.settings.aspectRatio}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between px-3.5 py-2.5 text-xs text-slate-400">
                      <span>
                        {trip.stops.length} stops · {trip.photos.length} photos ·{' '}
                        {totalKm.toLocaleString()} km
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-rose-400 group-hover:translate-x-0.5 transition">
                        Open <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </Link>

                  <button
                    type="button"
                    aria-label={`Delete ${trip.title}`}
                    onClick={() => handleDeleteTrip(trip.id)}
                    className="absolute right-2.5 top-2.5 rounded-lg bg-slate-950/70 p-1.5 text-slate-400 opacity-0 backdrop-blur transition hover:bg-rose-500/80 hover:text-white group-hover:opacity-100"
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
