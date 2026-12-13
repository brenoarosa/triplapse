'use client';

import { ArrowLeft, Check, Compass, Film, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { LanguageSwitcher } from '@/components/common/LanguageSwitcher';
import { useI18n } from '@/components/i18n/I18nProvider';
import { ExportModal } from '@/components/studio/ExportModal';
import { PlaybackBar } from '@/components/studio/PlaybackBar';
import { StageViewport } from '@/components/studio/StageViewport';
import { StopSidebar } from '@/components/studio/StopSidebar';
import { StylePanel } from '@/components/studio/StylePanel';
import type { LoadedBitmapMap } from '@/lib/renderer/collage-layouts';
import { getAllTripAssets, getTrip } from '@/lib/storage/db';
import { useStudioStore } from '@/store/studio-store';

function StudioLoadingScreen() {
  const { t } = useI18n();
  return (
    <div className="flex h-screen flex-col items-center justify-center gap-3 bg-page text-ink-secondary">
      <Loader2 className="h-7 w-7 animate-spin text-accent-text" />
      <p className="text-sm">{t.studio.openingStudio}</p>
    </div>
  );
}

function StudioContent() {
  const searchParams = useSearchParams();
  const tripId = searchParams.get('id');
  const { t } = useI18n();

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
    if (!tripId) {
      setNotFound(true);
      setProject(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const createdBitmaps: ImageBitmap[] = [];
    const createdUrls: string[] = [];

    async function load(id: string) {
      setLoading(true);
      setNotFound(false);
      try {
        const trip = await getTrip(id);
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

    load(tripId);

    return () => {
      cancelled = true;
      for (const bmp of createdBitmaps) bmp.close();
      for (const u of createdUrls) URL.revokeObjectURL(u);
    };
  }, [tripId, setProject]);

  if (loading) {
    return <StudioLoadingScreen />;
  }

  if (notFound || !project) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-page p-6 text-center">
        <Compass className="h-10 w-10 text-ink-faint" />
        <h1 className="font-display text-xl font-bold text-ink">{t.studio.tripNotFoundTitle}</h1>
        <p className="max-w-sm text-sm text-ink-muted">{t.studio.tripNotFoundBody}</p>
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-fg hover:bg-accent-hover"
        >
          <ArrowLeft className="h-4 w-4" />
          {t.studio.backToHome}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-page">
      {/* Studio Top Bar */}
      <header className="theme-panel flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href="/"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-elevated text-ink-secondary transition hover:border-border-hover hover:text-ink"
            title={t.studio.allTripsTitle}
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="truncate font-display text-sm font-bold text-ink">{project.title}</h1>
            <div className="flex items-center gap-2 text-[11px] text-ink-faint">
              <span>{t.studio.headerCounts(project.stops.length, project.photos.length)}</span>
              <span>•</span>
              <span className="inline-flex items-center gap-1 text-success-text">
                {saveStatus === 'saving' ? (
                  t.studio.saving
                ) : (
                  <>
                    <Check className="h-3 w-3" /> {t.studio.saved}
                  </>
                )}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <LanguageSwitcher compact />
          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              setExportOpen(true);
            }}
            className="theme-cta-shadow inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-accent to-accent-end px-4 py-2 font-display text-xs font-semibold text-accent-fg transition hover:brightness-110"
          >
            <Film className="h-4 w-4" />
            {t.studio.exportVideo}
          </button>
        </div>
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

export default function StudioPage() {
  return (
    <Suspense fallback={<StudioLoadingScreen />}>
      <StudioContent />
    </Suspense>
  );
}
