'use client';

import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';
import { Crosshair } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { computeFrameState } from '@/lib/animation/frame-state';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { loadThemedMapStyle } from '@/lib/map/styles';
import {
  ensureTileCacheProtocol,
  transformOpenFreeMapRequest,
} from '@/lib/map/tile-cache';
import { drawFrameOverlay } from '@/lib/renderer/canvas-overlay';
import type { LoadedBitmapMap } from '@/lib/renderer/collage-layouts';
import { useStudioStore } from '@/store/studio-store';

interface StageViewportProps {
  bitmaps: LoadedBitmapMap;
}

export function StageViewport({ bitmaps }: StageViewportProps) {
  const { locale, t } = useI18n();
  const project = useStudioStore((s) => s.project);
  const selectedStopId = useStudioStore((s) => s.selectedStopId);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const currentTimeMs = useStudioStore((s) => s.currentTimeMs);
  const showSafeZones = useStudioStore((s) => s.showSafeZones);
  const isPinPickingMode = useStudioStore((s) => s.isPinPickingMode);
  const setPlaying = useStudioStore((s) => s.setPlaying);
  const setCurrentTimeMs = useStudioStore((s) => s.setCurrentTimeMs);
  const setPinPickingMode = useStudioStore((s) => s.setPinPickingMode);
  const updateStopLocation = useStudioStore((s) => s.updateStopLocation);

  const stageRef = useRef<HTMLDivElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const loadedThemeRef = useRef<string | null>(null);
  const mapReadyRef = useRef(false);
  const drawLatestRef = useRef<() => void>(() => {});
  const syncCameraRef = useRef<() => void>(() => {});

  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 360,
    height: 640,
  });
  const [mapLoading, setMapLoading] = useState(true);

  const schedule = useMemo(
    () => (project ? buildRenderSchedule(project) : null),
    [project]
  );

  // Measure parent container and fit the exact aspect ratio (9:16, 1:1, 16:9) cleanly
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !project) return;

    const recompute = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const pad = rect.width < 520 || rect.height < 420 ? 10 : 20;
      const availW = Math.max(64, rect.width - pad * 2);
      const availH = Math.max(64, rect.height - pad * 2);

      const ratio =
        project.settings.aspectRatio === '9:16'
          ? 9 / 16
          : project.settings.aspectRatio === '1:1'
            ? 1
            : 16 / 9;

      let w = availW;
      let h = w / ratio;
      if (h > availH) {
        h = availH;
        w = h * ratio;
      }
      const nextW = Math.max(64, Math.round(w));
      const nextH = Math.max(64, Math.round(h));
      setStageSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
      );
    };

    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project?.settings.aspectRatio]);

  // Initialize MapLibre GL map once per project (wired into shared `tlcache://` tile cache)
  useEffect(() => {
    if (!mapContainerRef.current || !project || !schedule || mapRef.current) return;

    let cancelled = false;
    let containerRo: ResizeObserver | null = null;
    let onMapSync: (() => void) | null = null;

    setMapLoading(true);
    ensureTileCacheProtocol();
    const theme = project.settings.mapTheme;
    const initialFrame = computeFrameState(project, schedule, currentTimeMs, locale);

    loadThemedMapStyle(theme).then((style) => {
      if (cancelled || !mapContainerRef.current) return;
      loadedThemeRef.current = theme;

      const map = new maplibregl.Map({
        container: mapContainerRef.current,
        style,
        center: initialFrame.camera.center,
        zoom: initialFrame.camera.zoom,
        pitch: initialFrame.camera.pitch,
        bearing: initialFrame.camera.bearing,
        interactive: false,
        attributionControl: false,
        canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
        fadeDuration: 0,
        maxTileCacheSize: 400,
        maxTileCacheZoomLevels: 12,
        cancelPendingTileRequestsWhileZooming: false,
        transformRequest: transformOpenFreeMapRequest,
      });

      onMapSync = () => {
        drawLatestRef.current();
      };
      map.on('render', onMapSync);
      map.on('move', onMapSync);
      map.on('resize', onMapSync);

      containerRo = new ResizeObserver(() => {
        if (cancelled) return;
        map.resize();
        drawLatestRef.current();
      });
      containerRo.observe(mapContainerRef.current);

      map.on('load', () => {
        if (cancelled) return;
        mapReadyRef.current = true;
        setMapLoading(false);
        map.resize();
        syncCameraRef.current();
        drawLatestRef.current();
      });

      mapRef.current = map;
    });

    return () => {
      cancelled = true;
      mapReadyRef.current = false;
      containerRo?.disconnect();
      if (mapRef.current && onMapSync) {
        mapRef.current.off('render', onMapSync);
        mapRef.current.off('move', onMapSync);
        mapRef.current.off('resize', onMapSync);
      }
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  // Swap vector theme cleanly when mapTheme changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !project || !schedule) return;
    if (loadedThemeRef.current === project.settings.mapTheme) return;

    let cancelled = false;
    const nextTheme = project.settings.mapTheme;
    loadedThemeRef.current = nextTheme;
    setMapLoading(true);

    loadThemedMapStyle(nextTheme).then((style) => {
      if (cancelled || !mapRef.current) return;
      map.once('style.load', () => {
        if (cancelled) return;
        setMapLoading(false);
        map.resize();
        syncCameraRef.current();
        drawLatestRef.current();
      });
      map.setStyle(style);
    });

    return () => {
      cancelled = true;
    };
  }, [project?.settings.mapTheme, project, schedule]);

  // Resize MapLibre synchronously after stageSize DOM commit
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (map) {
      map.resize();
    }
    drawLatestRef.current();
    const raf = requestAnimationFrame(() => {
      if (mapRef.current) {
        mapRef.current.resize();
      }
      drawLatestRef.current();
    });
    return () => cancelAnimationFrame(raf);
  }, [stageSize.width, stageSize.height]);

  // Toggle MapLibre pan/zoom interactions during pin-picking mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (isPinPickingMode) {
      map.dragPan.enable();
      map.scrollZoom.enable();
      map.touchZoomRotate.enable();
      map.doubleClickZoom.enable();
    } else {
      map.dragPan.disable();
      map.scrollZoom.disable();
      map.touchZoomRotate.disable();
      map.doubleClickZoom.disable();
    }
  }, [isPinPickingMode, mapLoading]);

  // Escape cancels pin-picking mode
  useEffect(() => {
    if (!isPinPickingMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPinPickingMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPinPickingMode, setPinPickingMode]);

  // Handle click-to-reposition-pin mode on the map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!isPinPickingMode || !selectedStopId) return;

    const onClick = (e: maplibregl.MapMouseEvent) => {
      updateStopLocation(selectedStopId, {
        lat: Number(e.lngLat.lat.toFixed(5)),
        lng: Number(e.lngLat.lng.toFixed(5)),
      });
    };

    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [isPinPickingMode, selectedStopId, updateStopLocation]);

  // Pure Canvas2D overlay draw (no jumpTo / resize to avoid render feedback loops)
  const drawCanvasOverlay = useCallback(
    (timeMs: number) => {
      if (!project || !schedule) return;
      const frame = computeFrameState(project, schedule, timeMs, locale);
      const renderFrame = isPinPickingMode
        ? { ...frame, activeCollage: undefined, introOpacity: 0, outroState: undefined }
        : frame;

      const map = mapRef.current;
      const canvas = overlayCanvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(stageSize.width * dpr);
      const targetH = Math.round(stageSize.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawFrameOverlay(
        ctx,
        stageSize.width,
        stageSize.height,
        project,
        renderFrame,
        map && mapReadyRef.current ? map : null,
        bitmaps,
        { clearFirst: true, locale }
      );
    },
    [project, schedule, stageSize.width, stageSize.height, bitmaps, locale, isPinPickingMode]
  );

  // Sync MapLibre camera pose when not manually panning/zooming in Move Pin mode
  const syncCameraToTime = useCallback(
    (timeMs: number) => {
      if (!project || !schedule || isPinPickingMode) return;
      const map = mapRef.current;
      if (!map || !mapReadyRef.current) return;
      const frame = computeFrameState(project, schedule, timeMs, locale);
      try {
        map.jumpTo({
          center: frame.camera.center,
          zoom: frame.camera.zoom,
          pitch: frame.camera.pitch,
          bearing: frame.camera.bearing,
        });
      } catch {
        // Ignore transient style swap state before style.load completes
      }
    },
    [project, schedule, locale, isPinPickingMode]
  );

  useLayoutEffect(() => {
    drawLatestRef.current = () => drawCanvasOverlay(useStudioStore.getState().currentTimeMs);
    syncCameraRef.current = () => syncCameraToTime(useStudioStore.getState().currentTimeMs);
  }, [drawCanvasOverlay, syncCameraToTime]);

  // Sync camera & overlay whenever timeline or stage state changes
  useEffect(() => {
    syncCameraToTime(currentTimeMs);
    drawCanvasOverlay(currentTimeMs);
  }, [currentTimeMs, mapLoading, syncCameraToTime, drawCanvasOverlay]);

  // Smooth requestAnimationFrame playback loop
  useEffect(() => {
    if (!isPlaying || !schedule) return;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(100, now - lastTs);
      lastTs = now;
      const prev = useStudioStore.getState().currentTimeMs;
      const next = prev + dt;

      if (next >= schedule.totalDurationMs) {
        setCurrentTimeMs(schedule.totalDurationMs);
        setPlaying(false);
        return;
      }

      setCurrentTimeMs(next);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, schedule, setCurrentTimeMs, setPlaying]);

  if (!project) return null;

  return (
    <div
      ref={stageRef}
      className="relative flex flex-1 items-center justify-center overflow-hidden bg-stage"
    >
      <div className="theme-stage-glow pointer-events-none absolute inset-0" />

      <div
        style={{ width: stageSize.width, height: stageSize.height }}
        className={`theme-stage-frame relative overflow-hidden rounded-2xl border transition-colors ${
          isPinPickingMode
            ? 'cursor-crosshair border-accent ring-2 ring-accent-soft'
            : 'border-border-strong'
        }`}
      >
        <div ref={mapContainerRef} className="h-full w-full" />

        <canvas
          ref={overlayCanvasRef}
          style={{ width: stageSize.width, height: stageSize.height }}
          className="pointer-events-none absolute inset-0"
        />

        {showSafeZones && project.settings.aspectRatio === '9:16' && (
          <div className="pointer-events-none absolute inset-0 z-20">
            <div className="absolute inset-x-0 top-0 h-[10%] border-b border-dashed border-amber-400/60 bg-amber-500/10" />
            <div className="absolute bottom-[16%] right-0 top-[46%] w-[15%] border-l border-dashed border-amber-400/60 bg-amber-500/10" />
            <div className="absolute inset-x-0 bottom-0 h-[18%] border-t border-dashed border-amber-400/60 bg-amber-500/10">
              <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                {t.stage.coveredBySocialUi}
              </span>
            </div>
          </div>
        )}

        {isPinPickingMode && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-30 flex w-max max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-2 rounded-full bg-accent px-3 py-1.5 text-center text-xs font-semibold leading-snug text-accent-fg shadow-lg">
            <Crosshair className="h-3.5 w-3.5 shrink-0" />
            <span>{t.stage.pinPickingBanner}</span>
            <button
              type="button"
              onClick={() => setPinPickingMode(false)}
              className="pointer-events-auto ml-0.5 shrink-0 rounded-full bg-black/20 px-2 py-0.5 text-[10px] font-bold hover:bg-black/35"
            >
              {t.stage.cancelPinPicking}
            </button>
          </div>
        )}

        {mapLoading && (
          <div className="pointer-events-none absolute bottom-3 right-3 z-20 rounded-full bg-black/70 px-2.5 py-1 font-mono text-[10px] text-white/90 backdrop-blur">
            {t.stage.loadingMap}
          </div>
        )}
      </div>
    </div>
  );
}
