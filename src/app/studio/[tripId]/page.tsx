'use client';

import { ArrowLeft, Check, Compass, Film, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ExportModal } from '@/components/studio/ExportModal';
import { PlaybackBar } from '@/components/studio/PlaybackBar';
import { StageViewport } from '@/components/studio/StageViewport';
import { StopSidebar } from '@/components/studio/StopSidebar';
import { StylePanel } from '@/components/studio/StylePanel';
import type { LoadedBitmapMap } from '@/lib/renderer/collage-layouts';
import { getAllTripAssets, getTrip } from '@/lib/storage/db';
import { useStudioStore } from '@/store/studio-store';

export default function StudioPage() {
  const params = useParams<{ tripId: string }>();
  const tripId = params?.tripId;

  const project = useStudioStore((s) => s.project);
  const saveStatus = useStudioStore((s) => s.saveStatus);
  const setProject = useStudioStore((s) => s.setProject);
  const setPlaying = useStudioStore((s) => s.setPlaying);

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [bitmaps, setBitmaps] = useState<LoadedBitmapMap>(new Map());
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    if (!tripId) return;
    let cancelled = false;
    const createdBitmaps: ImageBitmap[] = [];
    const createdUrls: string[] = [];

    async function load() {
      setLoading(true);
      setNotFound(false);
      try {
        const trip = await getTrip(tripId);
        if (cancelled) return;
        if (!trip) {
          setNotFound(true);
          setProject(null);
          return;
        }

        const assets = await getAllTripAssets(trip.id);
        if (cancelled) return;

        const nextBitmaps: LoadedBitmapMap = new Map();
        const nextThumbs: Record<string, string> = {};

        for (const asset of assets) {
          try {
            const bmp = await createImageBitmap(asset.workingBlob);
            nextBitmaps.set(asset.id, bmp);
            createdBitmaps.push(bmp);
          } catch {
            // Skip undecodable image gracefully
          }
          const url = URL.createObjectURL(asset.thumbBlob);
          nextThumbs[asset.id] = url;
          createdUrls.push(url);
        }

        if (cancelled) return;
        setBitmaps(nextBitmaps);
        setThumbUrls(nextThumbs);
        setProject(trip);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();

    return () => {
      cancelled = true;
      for (const bmp of createdBitmaps) bmp.close();
      for (const u of createdUrls) URL.revokeObjectURL(u);
    };
  }, [tripId, setProject]);

  if (loading) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-[#090d16] text-slate-300">
        <Loader2 className="h-7 w-7 animate-spin text-rose-400" />
        <p className="text-sm">Opening trip studio…</p>
      </div>
    );
  }

  if (notFound || !project) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-[#090d16] p-6 text-center">
        <Compass className="h-10 w-10 text-slate-600" />
        <h1 className="font-display text-xl font-bold text-white">Trip not found</h1>
        <p className="max-w-sm text-sm text-slate-400">
          This trip isn&apos;t saved in this browser&apos;s local storage. Create a new trip or load
          our demo from the home screen.
        </p>
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Home
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#090d16]">
      {/* Studio Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800/90 bg-slate-950/95 px-4">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href="/"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 transition hover:border-slate-600 hover:text-white"
            title="All Trips"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="truncate font-display text-sm font-bold text-white">{project.title}</h1>
            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <span>
                {project.stops.length} stops · {project.photos.length} photos
              </span>
              <span>•</span>
              <span className="inline-flex items-center gap-1 text-emerald-400/90">
                {saveStatus === 'saving' ? (
                  'Saving…'
                ) : (
                  <>
                    <Check className="h-3 w-3" /> Saved locally
                  </>
                )}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            setExportOpen(true);
          }}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-rose-500 to-orange-500 px-4 py-2 font-display text-xs font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:brightness-110"
        >
          <Film className="h-4 w-4" />
          Export MP4
        </button>
      </header>

      {/* Main 3-Pane Studio Workspace */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <StopSidebar thumbUrls={thumbUrls} />

        <div className="flex min-h-[420px] min-w-0 flex-1 flex-col">
          <StageViewport bitmaps={bitmaps} />
          <PlaybackBar />
        </div>

        <StylePanel />
      </div>

      {/* Client-side WebCodecs Export Modal */}
      <ExportModal
        project={project}
        open={exportOpen}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
}
