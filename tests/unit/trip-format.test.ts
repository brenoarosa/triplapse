import { describe, expect, it } from 'vitest';
import { validateAndSanitizeBackupProject } from '@/lib/storage/project-io';
import {
  addDaysIso,
  clampDateRangeIso,
  countUniqueStops,
  formatDistanceValue,
  getStopDateRangeIso,
  parseIsoDateToUtcMs,
  slugifyFilename,
  todayIso,
} from '@/lib/utils/trip-format';

describe('trip-format utilities & backup schema allowlist', () => {
  it('parses canonical YYYY-MM-DD dates to UTC ms without calendar rollover', () => {
    expect(parseIsoDateToUtcMs('2025-10-15')).toBe(Date.UTC(2025, 9, 15, 12, 0, 0, 0));
    expect(parseIsoDateToUtcMs('2025-10-15', 9)).toBe(Date.UTC(2025, 9, 15, 9, 0, 0, 0));
    expect(parseIsoDateToUtcMs('2025-10-15', 18)).toBe(Date.UTC(2025, 9, 15, 18, 0, 0, 0));

    expect(Number.isNaN(parseIsoDateToUtcMs('2025-02-30'))).toBe(true);
    expect(Number.isNaN(parseIsoDateToUtcMs('2025-13-01'))).toBe(true);
    expect(Number.isNaN(parseIsoDateToUtcMs('not-a-date'))).toBe(true);
    expect(Number.isNaN(parseIsoDateToUtcMs(''))).toBe(true);
  });

  it('computes local todayIso and shifts calendar days across month/year boundaries', () => {
    const today = todayIso();
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const now = new Date();
    const expectedToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    expect(today).toBe(expectedToday);

    expect(addDaysIso('2025-12-31', 1)).toBe('2026-01-01');
    expect(addDaysIso('2025-03-01', -1)).toBe('2025-02-28');
    expect(addDaysIso('2024-02-28', 1)).toBe('2024-02-29');
  });

  it('prefers canonical startDateIso/endDateIso over shifted epoch ms in getStopDateRangeIso', () => {
    expect(
      getStopDateRangeIso({
        startMs: Date.parse('2025-10-09T15:00:00Z'),
        endMs: Date.parse('2025-10-12T14:59:59Z'),
        startDateIso: '2025-10-10',
        endDateIso: '2025-10-12',
      })
    ).toEqual({ startDateIso: '2025-10-10', endDateIso: '2025-10-12' });

    // Falls back to UTC date from startMs/endMs when ISO fields are missing
    expect(
      getStopDateRangeIso({
        startMs: Date.parse('2025-06-14T09:00:00Z'),
        endMs: Date.parse('2025-06-16T18:00:00Z'),
      })
    ).toEqual({ startDateIso: '2025-06-14', endDateIso: '2025-06-16' });

    // Clamps inverted endDateIso to startDateIso
    expect(
      getStopDateRangeIso({
        startMs: 0,
        endMs: 0,
        startDateIso: '2025-06-20',
        endDateIso: '2025-06-18',
      })
    ).toEqual({ startDateIso: '2025-06-20', endDateIso: '2025-06-20' });
  });

  it('clamps inverted date ranges symmetrically on start/end edits', () => {
    expect(clampDateRangeIso('2025-10-15', '2025-10-10', 'start')).toEqual({
      startDateIso: '2025-10-15',
      endDateIso: '2025-10-15',
    });
    expect(clampDateRangeIso('2025-10-15', '2025-10-10', 'end')).toEqual({
      startDateIso: '2025-10-10',
      endDateIso: '2025-10-10',
    });
    expect(clampDateRangeIso('2025-10-10', '2025-10-15', 'start')).toEqual({
      startDateIso: '2025-10-10',
      endDateIso: '2025-10-15',
    });
    expect(clampDateRangeIso('', '2025-10-15', 'start')).toEqual({
      startDateIso: '2025-10-15',
      endDateIso: '2025-10-15',
    });
  });

  it('formats distances in km and mi across supported locales', () => {
    expect(formatDistanceValue(1240, 'km', 'en')).toBe('1,240 km');
    expect(formatDistanceValue(1240, 'mi', 'en')).toBe('771 mi');
    expect(formatDistanceValue(1240, 'km', 'pt-BR')).toBe('1.240 km');
    expect(formatDistanceValue(1240, 'mi', 'es')).toBe('771 mi');
    expect(formatDistanceValue(1240, 'mi', 'fr')).toBe('771 mi');
  });

  it('slugifies filenames by transliterating special Latin letters and stripping NFD diacritics', () => {
    expect(slugifyFilename('São Paulo')).toBe('sao-paulo');
    expect(slugifyFilename("Été à Côte d'Azur")).toBe('ete-a-cote-d-azur');
    expect(slugifyFilename('Patagônia & El Chaltén 2025')).toBe('patagonia-el-chalten-2025');
    expect(slugifyFilename('Łódź')).toBe('lodz');
    expect(slugifyFilename('Øresund & Straße')).toBe('oresund-strasse');
    expect(slugifyFilename('Đà Nẵng · Ærø · Cœur')).toBe('da-nang-aero-coeur');
    expect(slugifyFilename('東京', 'trip')).toBe('trip');
    expect(slugifyFilename('   ', 'triplapse-trip')).toBe('triplapse-trip');
  });

  it('deduplicates round-trip stops identically to computeTripStats', () => {
    expect(countUniqueStops([])).toBe(0);
    expect(
      countUniqueStops([
        { name: 'São Paulo', center: { lat: -23.5505, lng: -46.6333 } },
        { name: 'Valparaíso', center: { lat: -33.0472, lng: -71.6127 } },
        { name: 'são paulo ', center: { lat: -23.5505, lng: -46.6333 } },
      ])
    ).toBe(2);
  });

  it('allowlists startDateIso, endDateIso, and subtitleCustomized in validateAndSanitizeBackupProject', () => {
    const raw = {
      id: 'orig-1',
      schemaVersion: 1,
      title: 'Kyoto Trip',
      subtitle: 'Oct 15, 2025 – Oct 17, 2025',
      subtitleCustomized: true,
      photos: [],
      stops: [
        {
          id: 's1',
          order: 0,
          name: 'Kyoto',
          center: { lat: 35.0116, lng: 135.7681 },
          startMs: Date.UTC(2025, 9, 15, 9, 0, 0),
          endMs: Date.UTC(2025, 9, 17, 18, 0, 0),
          startDateIso: '2025-10-15',
          endDateIso: '2025-10-17',
          allPhotoIds: [],
          featuredPhotoIds: [],
          collageLayout: 'polaroid-stack',
        },
        {
          id: 's2',
          order: 1,
          name: 'Osaka',
          center: { lat: 34.6937, lng: 135.5023 },
          startMs: Date.UTC(2025, 9, 18, 9, 0, 0),
          endMs: Date.UTC(2025, 9, 18, 18, 0, 0),
          startDateIso: '2025-02-30', // invalid calendar date -> stripped
          endDateIso: '2025-10-18',
          allPhotoIds: [],
          featuredPhotoIds: [],
          collageLayout: 'polaroid-stack',
        },
      ],
      legs: [],
      unplacedPhotoIds: [],
      settings: {},
    };

    const { project } = validateAndSanitizeBackupProject(raw, 'fresh-1', 'Unsupported');
    expect(project.subtitleCustomized).toBe(true);
    expect(project.stops[0].startDateIso).toBe('2025-10-15');
    expect(project.stops[0].endDateIso).toBe('2025-10-17');
    expect(project.stops[1].startDateIso).toBeUndefined();
    expect(project.stops[1].endDateIso).toBe('2025-10-18');
  });
});
