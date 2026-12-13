'use client';

import { ArrowLeft, Check, Compass, Film, Loader2, Redo2, Undo2 } from 'lucide-react';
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
import { countUniqueStops } from '@/lib/utils/trip-format';
import { useStudioStore } from '@/store/studio-store';

function StudioLoadingScreen() {
  const { t } = useI18n();
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-page text-ink-secondary">
      <Loader2 className="h-7 w-7 animate-spin text-accent-text" />
      <p className="text-sm">{t.studio.openingStudio}</p>
    </div>
  );
}

function StudioContent() {
  const searchParams = useSearchParams();
  const tripId = searchParams.get('id');
  const { locale, t } = useI18n();

  const project = useStudioStore((s) => s.project);
  const saveStatus = useStudioStore((s) => s.saveStatus);
  const canUndo = useStudioStore((s) => s.canUndo);
  const canRedo = useStudioStore((s) => s.canRedo);
  const setProject = useStudioStore((s) => s.setProject);
  const setStoreLocale = useStudioStore((s) => s.setLocale);
  const setPlaying = useStudioStore((s) => s.setPlaying);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [bitmaps, setBitmaps] = useState<LoadedBitmapMap>(new Map());
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [exportOpen, setExportOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'stops' | 'style'>('stops');

  useEffect(() => {
    setStoreLocale(locale);
  }, [locale, setStoreLocale]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (exportOpen) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (target.isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (tag === 'INPUT') {
          const inputType = ((target as HTMLInputElement).type || 'text').toLowerCase();
          if (!['checkbox', 'radio', 'range', 'button', 'submit'].includes(inputType)) {
            return;
          }
        }
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (canUndo) {
          e.preventDefault();
          undo();
        }
      } else if (
        (key === 'z' && e.shiftKey) ||
        (key === 'y' && !e.shiftKey && e.ctrlKey && !e.metaKey)
      ) {
        if (canRedo) {
          e.preventDefault();
          redo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canUndo, canRedo, undo, redo, exportOpen]);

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

  const uniqueStopCount = countUniqueStops(project.stops);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-page">
      {/* Studio Top Bar */}
      <header className="theme-panel flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-2.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Link
            href="/"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-elevated text-ink-secondary transition hover:border-border-hover hover:text-ink"
            title={t.studio.allTripsTitle}
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="truncate font-display text-sm font-bold text-ink">{project.title}</h1>
            <div className="flex items-center gap-1.5 text-[11px] text-ink-faint sm:gap-2">
              <span className="truncate">
                {t.studio.headerCounts(uniqueStopCount, project.photos.length)}
              </span>
              <span className="hidden sm:inline">•</span>
              <span className="hidden items-center gap-1 text-success-text sm:inline-flex">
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

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={!canUndo}
              onClick={undo}
              title={t.studio.undoTitle}
              aria-label={t.studio.undoAria}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-strong bg-surface-elevated text-ink-secondary transition hover:border-border-hover hover:text-ink disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={redo}
              title={t.studio.redoTitle}
              aria-label={t.studio.redoAria}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-strong bg-surface-elevated text-ink-secondary transition hover:border-border-hover hover:text-ink disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <LanguageSwitcher compact />
          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              setExportOpen(true);
            }}
            className="theme-cta-shadow inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-accent to-accent-end px-2.5 py-1.5 font-display text-[11px] font-semibold text-accent-fg transition hover:brightness-110 sm:gap-2 sm:px-4 sm:py-2 sm:text-xs"
          >
            <Film className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            <span>{t.studio.exportVideo}</span>
          </button>
        </div>
      </header>

      {/* Main 3-Pane Studio Workspace (single tree across mobile, tablet portrait & desktop) */}
      <div className="flex min-h-0 flex-1 flex-col md:grid md:grid-cols-2 md:grid-rows-[minmax(420px,52dvh)_minmax(0,1fr)] lg:flex lg:flex-row">
        <StopSidebar
          thumbUrls={thumbUrls}
          className={`${
            mobileTab === 'stops' ? 'flex flex-1' : 'hidden'
          } order-3 md:order-none md:col-start-1 md:row-start-2 md:flex md:flex-none md:border-r md:border-t lg:order-1`}
        />

        <div className="order-1 flex h-[47dvh] min-h-[280px] min-w-0 shrink-0 flex-col md:col-span-2 md:row-start-1 md:h-full md:min-h-0 lg:order-2 lg:h-auto lg:min-h-0 lg:flex-1">
          <StageViewport bitmaps={bitmaps} />
          <PlaybackBar />
        </div>

        {/* Compact Mobile Tab Switcher (<md) */}
        <div
          role="tablist"
          className="theme-panel order-2 flex shrink-0 border-y border-border-subtle md:hidden"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'stops'}
            onClick={() => setMobileTab('stops')}
            className={`flex-1 py-2 text-center font-display text-xs font-semibold transition ${
              mobileTab === 'stops'
                ? 'border-b-2 border-accent bg-accent-soft/50 text-accent-text'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {t.studio.tabStops(uniqueStopCount)}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'style'}
            onClick={() => setMobileTab('style')}
            className={`flex-1 py-2 text-center font-display text-xs font-semibold transition ${
              mobileTab === 'style'
                ? 'border-b-2 border-accent bg-accent-soft/50 text-accent-text'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {t.studio.tabStyle}
          </button>
        </div>

        <StylePanel
          className={`${
            mobileTab === 'style' ? 'flex flex-1' : 'hidden'
          } order-3 md:order-none md:col-start-2 md:row-start-2 md:flex md:flex-none md:border-t lg:order-3 lg:border-l`}
        />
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
