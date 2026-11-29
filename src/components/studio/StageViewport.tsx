'use client';

import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';
import { Crosshair } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { computeFrameState } from '@/lib/animation/frame-state';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import { ensureTripMapLayers, syncMapWithFrameState } from '@/lib/map/layers';
import { loadThemedMapStyle } from '@/lib/map/styles';
import { drawFrameOverlay } from '@/lib/renderer/canvas-overlay';
import type { LoadedBitmapMap } from '@/lib/renderer/collage-layouts';
import { useStudioStore } from '@/store/studio-store';

interface StageViewportProps {
  bitmaps: LoadedBitmapMap;
}

export function StageViewport({ bitmaps }: StageViewportProps) {
  const project = useStudioStore((s) => s.project);
  const selectedStopId = useStudioStore((s) => s.selectedStopId);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const currentTimeMs = useStudioStore((s) => s.currentTimeMs);
  const showSafeZones = useStudioStore((s) => s.showSafeZones);
  const isPinPickingMode = useStudioStore((s) => s.isPinPickingMode);
  const setPlaying = useStudioStore((s) => s.setPlaying);
  const setCurrentTimeMs = useStudioStore((s) => s.setCurrentTimeMs);
  const updateStopLocation = useStudioStore((s) => s.updateStopLocation);

  const stageRef = useRef<HTMLDivElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const loadedThemeRef = useRef<string | null>(null);
  const mapReadyRef = useRef(false);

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
      const pad = 20;
      const availW = Math.max(240, rect.width - pad * 2);
      const availH = Math.max(240, rect.height - pad * 2);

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
      setStageSize({ width: Math.round(w), height: Math.round(h) });
    };

    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project?.settings.aspectRatio]);

  // Initialize MapLibre GL map once
  useEffect(() => {
    if (!mapContainerRef.current || !project || !schedule || mapRef.current) return;

    let cancelled = false;
    const theme = project.settings.mapTheme;
    const initialFrame = computeFrameState(project, schedule, currentTimeMs);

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
      });

      map.on('load', () => {
        if (cancelled) return;
        mapReadyRef.current = true;
        setMapLoading(false);
        ensureTripMapLayers(map, project);
        syncMapWithFrameState(map, project, initialFrame);
      });

      mapRef.current = map;
    });

    return () => {
      cancelled = true;
      mapReadyRef.current = false;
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
        const frame = computeFrameState(project, schedule, useStudioStore.getState().currentTimeMs);
        ensureTripMapLayers(map, project);
        syncMapWithFrameState(map, project, frame);
      });
      map.setStyle(style);
    });

    return () => {
      cancelled = true;
    };
  }, [project?.settings.mapTheme, project, schedule]);

  // Resize MapLibre whenever stageSize changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const raf = requestAnimationFrame(() => map.resize());
    return () => cancelAnimationFrame(raf);
  }, [stageSize.width, stageSize.height]);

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

  // Render helper: sync MapLibre camera/layers + draw Canvas2D overlay
  const drawAtTime = (timeMs: number) => {
    if (!project || !schedule) return;
    const frame = computeFrameState(project, schedule, timeMs);
    const map = mapRef.current;

    if (map && mapReadyRef.current && map.isStyleLoaded()) {
      map.jumpTo({
        center: frame.camera.center,
        zoom: frame.camera.zoom,
        pitch: frame.camera.pitch,
        bearing: frame.camera.bearing,
      });
      syncMapWithFrameState(map, project, frame);
    }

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
      frame,
      map && mapReadyRef.current ? map : null,
      bitmaps,
      { clearFirst: true }
    );
  };

  // Sync static / scrubbed frame whenever state changes
  useEffect(() => {
    drawAtTime(currentTimeMs);
    // Also re-draw once map finishes initial tile/style paint
    const map = mapRef.current;
    if (!map) return;
    const onRender = () => drawAtTime(useStudioStore.getState().currentTimeMs);
    map.once('idle', onRender);
    return () => {
      map.off('idle', onRender);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTimeMs, project, schedule, stageSize.width, stageSize.height, bitmaps, mapLoading]);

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
      className="relative flex flex-1 items-center justify-center overflow-hidden bg-[#060910]"
    >
      {/* Subtle radial stage glow */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(244,63,94,0.08),transparent_65%)]" />

      <div
        style={{ width: stageSize.width, height: stageSize.height }}
        className={`relative overflow-hidden rounded-2xl border shadow-[0_24px_80px_rgba(0,0,0,0.65)] transition-all ${
          isPinPickingMode
            ? 'cursor-crosshair border-rose-400 ring-2 ring-rose-500/40'
            : 'border-slate-700/80'
        }`}
      >
        {/* WebGL MapLibre Layer */}
        <div ref={mapContainerRef} className="h-full w-full" />

        {/* Synchronized Canvas2D Collage & HUD Layer */}
        <canvas
          ref={overlayCanvasRef}
          style={{ width: stageSize.width, height: stageSize.height }}
          className="pointer-events-none absolute inset-0"
        />

        {/* Optional Reels / TikTok Safe-Zone Guides */}
        {showSafeZones && project.settings.aspectRatio === '9:16' && (
          <div className="pointer-events-none absolute inset-0 z-20">
            {/* Top status safe margin */}
            <div className="absolute inset-x-0 top-0 h-[10%] border-b border-dashed border-amber-400/60 bg-amber-500/10" />
            {/* Right-side Like/Comment/Share button zone */}
            <div className="absolute bottom-[16%] right-0 top-[46%] w-[15%] border-l border-dashed border-amber-400/60 bg-amber-500/10" />
            {/* Bottom caption & audio bar zone */}
            <div className="absolute inset-x-0 bottom-0 h-[18%] border-t border-dashed border-amber-400/60 bg-amber-500/10">
              <span className="absolute bottom-2 right-2 rounded bg-slate-950/80 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                Reels / TikTok UI Zone
              </span>
            </div>
          </div>
        )}

        {/* Pin-repositioning helper banner */}
        {isPinPickingMode && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full bg-rose-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-lg">
            <Crosshair className="h-3.5 w-3.5" />
            Click anywhere on the map to move this stop pin
          </div>
        )}

        {mapLoading && (
          <div className="pointer-events-none absolute bottom-3 right-3 z-20 rounded-full bg-slate-950/75 px-2.5 py-1 font-mono text-[10px] text-slate-300 backdrop-blur">
            Loading vector tiles…
          </div>
        )}
      </div>
    </div>
  );
}
