'use client';

import { Check, ChevronDown, Moon, Palette, Sun } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useColorScheme } from '@/components/common/ThemeProvider';
import { COLOR_SCHEMES } from '@/lib/theme/color-schemes';

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { schemeId, scheme, setSchemeId } = useColorScheme();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const lightSchemes = COLOR_SCHEMES.filter((s) => s.mode === 'light');
  const darkSchemes = COLOR_SCHEMES.filter((s) => s.mode === 'dark');

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Switch color scheme"
        className="inline-flex items-center gap-2 rounded-xl border border-border-strong bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-border-hover hover:text-ink"
      >
        <span className="flex items-center -space-x-1">
          <span
            style={{ backgroundColor: scheme.swatches[0] }}
            className="h-3.5 w-3.5 rounded-full border border-border-strong"
          />
          <span
            style={{ backgroundColor: scheme.swatches[2] }}
            className="h-3.5 w-3.5 rounded-full border border-border-strong"
          />
        </span>
        {!compact && <span className="hidden sm:inline">{scheme.name}</span>}
        {compact && <Palette className="h-3.5 w-3.5 text-ink-muted" />}
        <ChevronDown className="h-3.5 w-3.5 text-ink-muted" />
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-72 overflow-hidden rounded-2xl border border-border-strong bg-surface-elevated p-2 shadow-2xl">
          <div className="mb-1.5 flex items-center gap-1.5 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <Sun className="h-3 w-3" />
            Light Palettes
          </div>
          <div className="space-y-1">
            {lightSchemes.map((opt) => {
              const active = opt.id === schemeId;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSchemeId(opt.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                    active
                      ? 'bg-accent-soft text-ink'
                      : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                  }`}
                >
                  <span className="flex shrink-0 items-center -space-x-1">
                    {opt.swatches.slice(0, 3).map((hex, i) => (
                      <span
                        key={i}
                        style={{ backgroundColor: hex }}
                        className="h-3.5 w-3.5 rounded-full border border-black/15"
                      />
                    ))}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{opt.name}</div>
                    <div className="truncate text-[10px] text-ink-muted">{opt.tagline}</div>
                  </div>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent-text" />}
                </button>
              );
            })}
          </div>

          <div className="my-2 border-t border-border-subtle" />

          <div className="mb-1.5 flex items-center gap-1.5 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <Moon className="h-3 w-3" />
            Dark Palettes
          </div>
          <div className="space-y-1">
            {darkSchemes.map((opt) => {
              const active = opt.id === schemeId;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSchemeId(opt.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                    active
                      ? 'bg-accent-soft text-ink'
                      : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                  }`}
                >
                  <span className="flex shrink-0 items-center -space-x-1">
                    {opt.swatches.slice(0, 3).map((hex, i) => (
                      <span
                        key={i}
                        style={{ backgroundColor: hex }}
                        className="h-3.5 w-3.5 rounded-full border border-white/15"
                      />
                    ))}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{opt.name}</div>
                    <div className="truncate text-[10px] text-ink-muted">{opt.tagline}</div>
                  </div>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent-text" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
