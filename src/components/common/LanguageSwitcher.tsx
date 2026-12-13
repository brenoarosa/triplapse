'use client';

import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { LOCALE_OPTIONS, type Locale } from '@/lib/i18n';

interface LanguageSwitcherProps {
  compact?: boolean;
}

function FlagIcon({ locale, className = 'h-3.5 w-5' }: { locale: Locale; className?: string }) {
  switch (locale) {
    case 'pt-BR':
      return (
        <svg
          viewBox="0 0 24 16"
          aria-hidden="true"
          className={`${className} shrink-0 rounded-[2px] ring-1 ring-black/15`}
        >
          <rect width="24" height="16" fill="#009B3A" />
          <polygon points="12,2 21.5,8 12,14 2.5,8" fill="#FFDF00" />
          <circle cx="12" cy="8" r="3.6" fill="#002776" />
          <path
            d="M8.7 7.4c2.1-.6 4.6-.3 6.5.9"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="0.9"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'es':
      return (
        <svg
          viewBox="0 0 24 16"
          aria-hidden="true"
          className={`${className} shrink-0 rounded-[2px] ring-1 ring-black/15`}
        >
          <rect width="24" height="4" y="0" fill="#AA151B" />
          <rect width="24" height="8" y="4" fill="#F1BF00" />
          <rect width="24" height="4" y="12" fill="#AA151B" />
          <rect x="6" y="6" width="3" height="4" rx="0.8" fill="#AA151B" opacity="0.85" />
        </svg>
      );
    case 'fr':
      return (
        <svg
          viewBox="0 0 24 16"
          aria-hidden="true"
          className={`${className} shrink-0 rounded-[2px] ring-1 ring-black/15`}
        >
          <rect width="8" height="16" x="0" fill="#002395" />
          <rect width="8" height="16" x="8" fill="#FFFFFF" />
          <rect width="8" height="16" x="16" fill="#ED2939" />
        </svg>
      );
    case 'en':
    default:
      return (
        <svg
          viewBox="0 0 24 16"
          aria-hidden="true"
          className={`${className} shrink-0 rounded-[2px] ring-1 ring-black/15`}
        >
          <rect width="24" height="16" fill="#FFFFFF" />
          <rect width="24" height="2" y="0" fill="#B22234" />
          <rect width="24" height="2" y="3.5" fill="#B22234" />
          <rect width="24" height="2" y="7" fill="#B22234" />
          <rect width="24" height="2" y="10.5" fill="#B22234" />
          <rect width="24" height="2" y="14" fill="#B22234" />
          <rect width="10.5" height="9" x="0" y="0" fill="#3C3B6E" />
          <circle cx="2.5" cy="2.5" r="0.7" fill="#FFFFFF" />
          <circle cx="5.2" cy="2.5" r="0.7" fill="#FFFFFF" />
          <circle cx="8" cy="2.5" r="0.7" fill="#FFFFFF" />
          <circle cx="3.8" cy="4.5" r="0.7" fill="#FFFFFF" />
          <circle cx="6.6" cy="4.5" r="0.7" fill="#FFFFFF" />
          <circle cx="2.5" cy="6.5" r="0.7" fill="#FFFFFF" />
          <circle cx="5.2" cy="6.5" r="0.7" fill="#FFFFFF" />
          <circle cx="8" cy="6.5" r="0.7" fill="#FFFFFF" />
        </svg>
      );
  }
}

export function LanguageSwitcher({ compact = false }: LanguageSwitcherProps) {
  const { locale, setLocale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const activeOption = LOCALE_OPTIONS.find((opt) => opt.code === locale) ?? LOCALE_OPTIONS[0];

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={t.language.selectAria}
        aria-haspopup="menu"
        aria-expanded={open}
        title={activeOption.nativeLabel}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1 rounded-xl border border-border-strong bg-surface-elevated text-ink-secondary transition hover:border-border-hover hover:text-ink ${
          compact ? 'h-8 px-2' : 'h-8 px-2.5'
        }`}
      >
        <FlagIcon locale={locale} className="h-3.5 w-5" />
        <ChevronDown
          className={`h-3 w-3 text-ink-muted transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t.language.label}
          className="absolute right-0 z-50 mt-1.5 w-44 overflow-hidden rounded-xl border border-border-strong bg-surface-elevated p-1 shadow-xl backdrop-blur"
        >
          {LOCALE_OPTIONS.map((opt) => {
            const isSelected = opt.code === locale;
            return (
              <button
                key={opt.code}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={() => {
                  setLocale(opt.code);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                  isSelected
                    ? 'bg-accent-soft font-semibold text-accent-text'
                    : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                }`}
              >
                <FlagIcon locale={opt.code} className="h-3.5 w-5" />
                <span className="flex-1 truncate">{opt.nativeLabel}</span>
                {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-accent-text" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
