'use client';

import { Clock, Download, Monitor, Palette, Smartphone, Square } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { MAP_THEMES } from '@/lib/map/styles';
import { exportTripBackupZip } from '@/lib/storage/project-io';
import { slugifyFilename } from '@/lib/utils/trip-format';
import { useStudioStore } from '@/store/studio-store';
import type { AspectRatio, DurationPreset, MapThemeId } from '@/types/trip';

interface StylePanelProps {
  className?: string;
}

const ASPECT_OPTIONS: Array<{ id: AspectRatio; label: string; Icon: typeof Smartphone }> = [
  { id: '9:16', label: '9:16', Icon: Smartphone },
  { id: '1:1', label: '1:1', Icon: Square },
  { id: '16:9', label: '16:9', Icon: Monitor },
];

const DURATION_IDS: readonly DurationPreset[] = ['auto', 15, 30, 60];

export function StylePanel({ className = '' }: StylePanelProps) {
  const { t } = useI18n();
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
      const slug = slugifyFilename(project.title, 'trip');
      a.href = url;
      a.download = `${slug}.triplapse.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setBackingUp(false);
    }
  }

  return (
    <aside
      className={`theme-panel flex min-h-0 w-full flex-col border-border-subtle md:h-full lg:w-72 lg:border-l lg:border-t-0 xl:w-80 ${className}`}
    >
      <div className="border-b border-border-subtle px-4 py-3">
        <h2 className="font-display text-sm font-semibold text-ink">{t.stylePanel.title}</h2>
        <p className="text-[11px] text-ink-faint">{t.stylePanel.subtitle}</p>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4 text-xs">
        {/* Aspect Ratio */}
        <div>
          <label className="mb-2 block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            {t.stylePanel.videoFormatLabel}
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {ASPECT_OPTIONS.map(({ id, label, Icon }) => {
              const active = project.settings.aspectRatio === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => updateSettings({ aspectRatio: id })}
                  className={`flex flex-col items-center rounded-xl border px-2 py-2.5 transition ${
                    active
                      ? 'border-accent bg-accent-soft text-ink'
                      : 'border-border-subtle bg-surface text-ink-muted hover:border-border-hover hover:text-ink'
                  }`}
                >
                  <Icon className="mb-1 h-4 w-4" />
                  <span className="font-mono text-xs font-semibold">{label}</span>
                  <span className="text-[10px] opacity-75">{t.stylePanel.aspectSubtitles[id]}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Map Theme */}
        <div>
          <label className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <Palette className="h-3.5 w-3.5" />
            {t.stylePanel.mapStyleLabel}
          </label>
          <div className="space-y-1.5">
            {(Object.keys(MAP_THEMES) as MapThemeId[]).map((id) => {
              const theme = MAP_THEMES[id];
              const themeCopy = t.stylePanel.mapThemes[id];
              const active = project.settings.mapTheme === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => updateSettings({ mapTheme: id })}
                  className={`flex w-full items-center gap-3 rounded-xl border p-2 text-left transition ${
                    active
                      ? 'border-accent bg-accent-soft text-ink'
                      : 'border-border-subtle bg-surface text-ink-secondary hover:border-border-hover'
                  }`}
                >
                  <div
                    style={{ background: theme.previewBg }}
                    className="relative h-9 w-12 shrink-0 overflow-hidden rounded-lg border border-black/15"
                  >
                    <span
                      style={{ backgroundColor: theme.routePrimary }}
                      className="absolute bottom-1.5 left-1.5 right-1.5 h-1 rounded-full"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-xs font-semibold text-ink">
                      {themeCopy.label}
                    </div>
                    <div className="truncate text-[10px] text-ink-muted">
                      {themeCopy.description}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Target Duration */}
        <div>
          <label className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <Clock className="h-3.5 w-3.5" />
            {t.stylePanel.videoLengthLabel}
          </label>
          <div className="grid grid-cols-4 gap-1">
            {DURATION_IDS.map((preset) => {
              const active = project.settings.durationPreset === preset;
              return (
                <button
                  key={String(preset)}
                  type="button"
                  onClick={() => updateSettings({ durationPreset: preset })}
                  className={`rounded-lg border py-1.5 font-mono text-xs font-medium transition ${
                    active
                      ? 'border-accent bg-accent-soft text-accent-text'
                      : 'border-border-subtle bg-surface text-ink-muted hover:border-border-hover hover:text-ink'
                  }`}
                >
                  {preset === 'auto' ? t.stylePanel.durationAuto : `${preset}s`}
                </button>
              );
            })}
          </div>
        </div>

        {/* Title & Subtitle */}
        <div className="space-y-2.5">
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            {t.stylePanel.openingEndingTextLabel}
          </label>
          <input
            type="text"
            value={project.title}
            onChange={(e) => updateMeta({ title: e.target.value })}
            placeholder={t.stylePanel.tripTitlePlaceholder}
            className="w-full rounded-xl border border-border-strong bg-surface-subtle px-3 py-2 text-xs text-ink outline-none focus:border-accent"
          />
          <input
            type="text"
            value={project.subtitle ?? ''}
            onChange={(e) => updateMeta({ subtitle: e.target.value })}
            placeholder={t.stylePanel.subtitlePlaceholder}
            className="w-full rounded-xl border border-border-strong bg-surface-subtle px-3 py-2 text-xs text-ink-secondary outline-none focus:border-accent"
          />
        </div>

        {/* HUD & Card Toggles */}
        <div className="space-y-2 rounded-xl border border-border-subtle bg-surface p-3">
          {(
            [
              ['showIntro', t.stylePanel.toggleOpeningCard],
              ['showTimelineHud', t.stylePanel.toggleTopBar],
              ['showOutroStats', t.stylePanel.toggleEndingStats],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex cursor-pointer items-center justify-between py-0.5">
              <span className="text-ink-secondary">{label}</span>
              <input
                type="checkbox"
                checked={project.settings[key]}
                onChange={(e) => updateSettings({ [key]: e.target.checked })}
                className="h-4 w-4 rounded border-border-strong bg-surface-subtle accent-accent"
              />
            </label>
          ))}

          <div className="flex items-center justify-between border-t border-border-subtle pt-2">
            <span className="text-ink-secondary">{t.stylePanel.distanceUnitLabel}</span>
            <div className="inline-flex rounded-lg bg-surface-subtle p-0.5 font-mono text-[11px]">
              {(['km', 'mi'] as const).map((unit) => (
                <button
                  key={unit}
                  type="button"
                  onClick={() => updateSettings({ distanceUnit: unit })}
                  className={`rounded-md px-2.5 py-0.5 transition ${
                    project.settings.distanceUnit === unit
                      ? 'bg-accent text-accent-fg'
                      : 'text-ink-muted hover:text-ink'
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
      <div className="border-t border-border-subtle p-3">
        <button
          type="button"
          disabled={backingUp}
          onClick={handleDownloadBackup}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface-elevated py-2 text-xs font-medium text-ink-secondary transition hover:border-border-hover hover:text-ink disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5" />
          {backingUp ? t.stylePanel.creatingBackup : t.stylePanel.downloadBackup}
        </button>
      </div>
    </aside>
  );
}
