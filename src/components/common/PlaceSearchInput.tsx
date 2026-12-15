'use client';

import { Loader2, MapPin, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { searchPlaces, type GeocodedPlace } from '@/lib/intelligence/geocoder';
import type { GeoPoint } from '@/types/trip';

interface PlaceSearchInputProps {
  placeholder?: string;
  onSelect: (place: GeocodedPlace) => void;
  className?: string;
  proximity?: GeoPoint;
  cityOnly?: boolean;
}

export function PlaceSearchInput({
  placeholder,
  onSelect,
  className = '',
  proximity,
  cityOnly,
}: PlaceSearchInputProps) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodedPlace[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setOpen(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const hits = await searchPlaces(trimmed, {
          allowNetwork: true,
          limit: 5,
          locale,
          proximity,
          cityOnly,
        });
        if (!cancelled) {
          setResults(hits);
          setOpen(hits.length > 0);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, locale, proximity?.lat, proximity?.lng, cityOnly]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3 h-4 w-4 text-ink-muted" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => results.length > 0 && setOpen(true)}
          placeholder={placeholder ?? t.placeSearch.defaultPlaceholder}
          className={`w-full rounded-xl border border-border-strong bg-surface-subtle py-2 pl-9 ${loading ? 'pr-8' : 'pr-3'} text-[13px] text-ink placeholder-ink-faint outline-none transition focus:border-accent-border focus:ring-2 focus:ring-accent-soft sm:text-sm`}
        />
        {loading && (
          <Loader2 className="absolute right-2.5 h-4 w-4 animate-spin text-ink-muted" />
        )}
      </div>

      {open && results.length > 0 && (
        <ul className="absolute z-50 mt-1.5 max-h-60 w-full overflow-auto rounded-xl border border-border-strong bg-surface-elevated p-1 shadow-2xl backdrop-blur">
          {results.map((place, idx) => (
            <li key={`${place.name}-${place.location.lat}-${idx}`}>
              <button
                type="button"
                onClick={() => {
                  onSelect(place);
                  setQuery('');
                  setResults([]);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition hover:bg-surface-hover"
              >
                <MapPin className="h-4 w-4 shrink-0 text-accent-text" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-ink">{place.name}</div>
                  {place.region && (
                    <div className="truncate text-xs text-ink-muted">{place.region}</div>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
