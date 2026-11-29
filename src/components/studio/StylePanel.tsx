'use client';

import { Clock, Download, Monitor, Palette, Smartphone, Square } from 'lucide-react';
import { useState } from 'react';
import { MAP_THEMES } from '@/lib/map/styles';
import { exportTripBackupZip } from '@/lib/storage/project-io';
import { useStudioStore } from '@/store/studio-store';
import type { AspectRatio, DurationPreset, MapThemeId } from '@/types/trip';

const ASPECT_OPTIONS: Array<{ id: AspectRatio; label: string; sub: string; Icon: typeof Smartphone }> = [
  { id: '9:16', label: '9:16', sub: 'Reels / TikTok', Icon: Smartphone },
  { id: '1:1', label: '1:1', sub: 'Square Feed', Icon: Square },
  { id: '16:9', label: '16:9', sub: 'Widescreen', Icon: Monitor },
];

const DURATION_OPTIONS: Array<{ id: DurationPreset; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 15, label: '15s' },
  { id: 30, label: '30s' },
  { id: 60, label: '60s' },
];

export function StylePanel() {
  const project = useStudioStore((s) => s.project);
  const updateMeta = useStudioStore((s) => s.updateMeta);
  const updateSettings = useStudioStore((s) => s.updateSettings);
  const [backingUp, setBackingUp] = useState(false);

  if (!project) return null;

  async function handleDownloadBackup() {
    if (!project) return;
    setBackingUp(true);
    try {
      const blob = await exportTripBackupZip(project);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trip';
      a.href = url;
      a.download = `${slug}.travelticks.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setBackingUp(false);
    }
  }

  return (
    <aside className="flex h-full w-full flex-col border-l border-slate-800/90 bg-slate-950/80 lg:w-72 xl:w-80">
      <div className="border-b border-slate-800/80 px-4 py-3">
        <h2 className="font-display text-sm font-semibold text-white">Style &amp; Format</h2>
        <p className="text-[11px] text-slate-500">Map theme, pacing, titles &amp; layout</p>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4 text-xs">
        {/* Aspect Ratio */}
        <div>
          <label className="mb-2 block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Video Aspect Ratio
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {ASPECT_OPTIONS.map(({ id, label, sub, Icon }) => {
              const active = project.settings.aspectRatio === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => updateSettings({ aspectRatio: id })}
                  className={`flex flex-col items-center rounded-xl border px-2 py-2.5 transition ${
                    active
                      ? 'border-rose-500 bg-rose-500/15 text-white'
                      : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  <Icon className="mb-1 h-4 w-4" />
                  <span className="font-mono text-xs font-semibold">{label}</span>
                  <span className="text-[10px] opacity-70">{sub}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Map Theme */}
        <div>
          <label className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <Palette className="h-3.5 w-3.5" />
            Map Theme (OpenFreeMap)
          </label>
          <div className="space-y-1.5">
            {(Object.keys(MAP_THEMES) as MapThemeId[]).map((id) => {
              const theme = MAP_THEMES[id];
              const active = project.settings.mapTheme === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => updateSettings({ mapTheme: id })}
                  className={`flex w-full items-center gap-3 rounded-xl border p-2 text-left transition ${
                    active
                      ? 'border-rose-500 bg-rose-500/10 text-white'
                      : 'border-slate-800 bg-slate-900/50 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div
                    style={{ background: theme.previewBg }}
                    className="relative h-9 w-12 shrink-0 overflow-hidden rounded-lg border border-white/15"
                  >
                    <span
                      style={{ backgroundColor: theme.routePrimary }}
                      className="absolute bottom-1.5 left-1.5 right-1.5 h-1 rounded-full"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-xs font-semibold">{theme.label}</div>
                    <div className="truncate text-[10px] text-slate-400">{theme.description}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Target Duration */}
        <div>
          <label className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <Clock className="h-3.5 w-3.5" />
            Target Video Length
          </label>
          <div className="grid grid-cols-4 gap-1">
            {DURATION_OPTIONS.map((opt) => {
              const active = project.settings.durationPreset === opt.id;
              return (
                <button
                  key={String(opt.id)}
                  type="button"
                  onClick={() => updateSettings({ durationPreset: opt.id })}
                  className={`rounded-lg border py-1.5 font-mono text-xs font-medium transition ${
                    active
                      ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                      : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Title & Subtitle */}
        <div className="space-y-2.5">
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Intro &amp; Outro Card Text
          </label>
          <input
            type="text"
            value={project.title}
            onChange={(e) => updateMeta({ title: e.target.value })}
            placeholder="Trip title"
            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white outline-none focus:border-rose-500"
          />
          <input
            type="text"
            value={project.subtitle ?? ''}
            onChange={(e) => updateMeta({ subtitle: e.target.value })}
            placeholder="Subtitle / dates"
            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 outline-none focus:border-rose-500"
          />
        </div>

        {/* HUD & Card Toggles */}
        <div className="space-y-2 rounded-xl border border-slate-800/80 bg-slate-900/40 p-3">
          {(
            [
              ['showIntro', 'Show Intro Title Card'],
              ['showTimelineHud', 'Show Top Date & Timeline Bar'],
              ['showOutroStats', 'Show Outro Trip Stats Card'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex cursor-pointer items-center justify-between py-0.5">
              <span className="text-slate-300">{label}</span>
              <input
                type="checkbox"
                checked={project.settings[key]}
                onChange={(e) => updateSettings({ [key]: e.target.checked })}
                className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-rose-500"
              />
            </label>
          ))}

          <div className="flex items-center justify-between border-t border-slate-800 pt-2">
            <span className="text-slate-300">Distance Unit</span>
            <div className="inline-flex rounded-lg bg-slate-950 p-0.5 font-mono text-[11px]">
              {(['km', 'mi'] as const).map((unit) => (
                <button
                  key={unit}
                  type="button"
                  onClick={() => updateSettings({ distanceUnit: unit })}
                  className={`rounded-md px-2.5 py-0.5 transition ${
                    project.settings.distanceUnit === unit
                      ? 'bg-rose-500 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {unit}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Backup Footer */}
      <div className="border-t border-slate-800/80 p-3">
        <button
          type="button"
          disabled={backingUp}
          onClick={handleDownloadBackup}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/80 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-white disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5" />
          {backingUp ? 'Packaging Backup…' : 'Save Portable Project (.zip)'}
        </button>
      </div>
    </aside>
  );
}
