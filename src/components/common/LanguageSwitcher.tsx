'use client';

import { Globe } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { LOCALE_OPTIONS, type Locale } from '@/lib/i18n';

interface LanguageSwitcherProps {
  compact?: boolean;
}

export function LanguageSwitcher({ compact = false }: LanguageSwitcherProps) {
  const { locale, setLocale, t } = useI18n();

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface-elevated text-ink-secondary transition hover:border-border-hover hover:text-ink ${
        compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
      }`}
    >
      <Globe className={compact ? 'h-3.5 w-3.5 shrink-0 text-ink-muted' : 'h-3.5 w-3.5 shrink-0 text-ink-muted'} />
      <select
        aria-label={t.language.selectAria}
        value={locale}
        onChange={(e) => setLocale(e.target.value as Locale)}
        className="cursor-pointer bg-transparent font-medium text-ink outline-none"
      >
        {LOCALE_OPTIONS.map((opt) => (
          <option key={opt.code} value={opt.code} className="bg-surface-elevated text-ink">
            {compact ? opt.shortLabel : opt.nativeLabel}
          </option>
        ))}
      </select>
    </div>
  );
}
