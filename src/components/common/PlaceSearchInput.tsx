'use client';

import { Loader2, MapPin, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { searchPlaces, type GeocodedPlace } from '@/lib/intelligence/geocoder';

interface PlaceSearchInputProps {
  placeholder?: string;
  onSelect: (place: GeocodedPlace) => void;
  className?: string;
}

export function PlaceSearchInput({
  placeholder = 'Search a city or landmark…',
  onSelect,
  className = '',
}: PlaceSearchInputProps) {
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
        const hits = await searchPlaces(trimmed, { allowNetwork: true, limit: 5 });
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
  }, [query]);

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
        <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => results.length > 0 && setOpen(true)}
          placeholder={placeholder}
          className="w-full rounded-xl border border-slate-700/80 bg-slate-900/90 py-2 pl-9 pr-8 text-sm text-slate-100 placeholder-slate-500 outline-none transition focus:border-rose-500/70 focus:ring-2 focus:ring-rose-500/20"
        />
        {loading && (
          <Loader2 className="absolute right-2.5 h-4 w-4 animate-spin text-slate-400" />
        )}
      </div>

      {open && results.length > 0 && (
        <ul className="absolute z-50 mt-1.5 max-h-60 w-full overflow-auto rounded-xl border border-slate-700 bg-slate-900/95 p-1 shadow-2xl backdrop-blur">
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
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition hover:bg-slate-800"
              >
                <MapPin className="h-4 w-4 shrink-0 text-rose-400" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-slate-100">{place.name}</div>
                  {place.region && (
                    <div className="truncate text-xs text-slate-400">{place.region}</div>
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
