import { describe, expect, it } from 'vitest';
import { computeFrameState } from '@/lib/animation/frame-state';
import { buildRenderSchedule } from '@/lib/animation/scheduler';
import {
  getMessages,
  matchSupportedLocale,
  parseAcceptLanguageHeader,
  resolveLocaleFromList,
  SUPPORTED_LOCALES,
} from '@/lib/i18n';
import { parseQuickItineraryText } from '@/lib/ingestion/quick-itinerary';
import { assembleTripProject } from '@/lib/intelligence/trip-assembler';
import { DEFAULT_TRIP_SETTINGS, type TripProject } from '@/types/trip';

describe('i18n — Browser Locale Detection & Translations', () => {
  it('maps browser language tags accurately onto EN, PT-BR, ES, and FR', () => {
    expect(matchSupportedLocale('pt-BR')).toBe('pt-BR');
    expect(matchSupportedLocale('pt')).toBe('pt-BR');
    expect(matchSupportedLocale('pt_PT')).toBe('pt-BR');
    expect(matchSupportedLocale('es')).toBe('es');
    expect(matchSupportedLocale('es-419')).toBe('es');
    expect(matchSupportedLocale('es-AR')).toBe('es');
    expect(matchSupportedLocale('fr')).toBe('fr');
    expect(matchSupportedLocale('fr-CA')).toBe('fr');
    expect(matchSupportedLocale('en-US')).toBe('en');
    expect(matchSupportedLocale('en-GB')).toBe('en');
    expect(matchSupportedLocale('ja-JP')).toBeNull();
    expect(matchSupportedLocale('')).toBeNull();
  });

  it('respects browser preference order and falls back to English for unsupported languages', () => {
    expect(resolveLocaleFromList(['ja-JP', 'pt-BR', 'en-US'])).toBe('pt-BR');
    expect(resolveLocaleFromList(['de-DE', 'fr-FR', 'en'])).toBe('fr');
    expect(resolveLocaleFromList(['es-MX', 'en-US'])).toBe('es');
    expect(resolveLocaleFromList(['de-DE', 'ja-JP'])).toBe('en');
    expect(resolveLocaleFromList([])).toBe('en');
  });

  it('parses HTTP Accept-Language headers respecting quality weights', () => {
    expect(parseAcceptLanguageHeader('pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7')).toBe('pt-BR');
    expect(parseAcceptLanguageHeader('de-DE;q=0.9,es-ES;q=0.8,en;q=0.7')).toBe('es');
    expect(parseAcceptLanguageHeader('en-US;q=0.5,fr-CA;q=0.9')).toBe('fr');
    expect(parseAcceptLanguageHeader('ja;q=1.0,ko;q=0.9')).toBe('en');
    expect(parseAcceptLanguageHeader(null)).toBe('en');
  });

  it('provides complete localized dictionaries for all 4 supported locales', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const m = getMessages(locale);
      expect(m.meta.title.length).toBeGreaterThan(5);
      expect(m.home.tagline.length).toBeGreaterThan(5);
      expect(m.importWizard.createTripVideoCta.length).toBeGreaterThan(3);
      expect(m.studio.exportVideo.length).toBeGreaterThan(3);
      expect(m.videoOverlay.introPill(4, 13)).toContain('4');
      expect(m.videoOverlay.introPill(4, 13)).toContain('13');
      expect(Object.keys(m.demoTrips)).toHaveLength(4);
      expect(Object.keys(m.stopSidebar.transportModes)).toHaveLength(6);
      expect(Object.keys(m.stylePanel.mapThemes)).toHaveLength(3);
    }

    expect(getMessages('pt-BR').videoOverlay.statDays).toBe('DIAS');
    expect(getMessages('es').videoOverlay.statDays).toBe('DÍAS');
    expect(getMessages('fr').videoOverlay.statDays).toBe('JOURS');
  });

  it('keeps Step 2 placeSearchPlaceholder compact and supports km/mi units on home trip cards across all locales', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const m = getMessages(locale);
      expect(m.importWizard.placeSearchPlaceholder.length).toBeLessThanOrEqual(32);
      expect(m.home.tripCardStats(4, 13, '1,240')).toContain('1,240 km');
      expect(m.home.tripCardStats(4, 13, '770', 'mi')).toContain('770 mi');
      expect(m.home.tripCardStats(4, 13, '771 mi', 'mi')).toContain('771 mi');
      expect(m.home.tripCardStats(4, 13, '771 mi', 'mi')).not.toContain('mi mi');
    }
  });

  it('maintains recursive key & value-type parity across EN, PT-BR, ES, and FR locales including M3 keys', () => {
    function collectShape(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
      const out: Record<string, string> = {};
      for (const key of Object.keys(obj).sort()) {
        const val = obj[key];
        const path = prefix ? `${prefix}.${key}` : key;
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          Object.assign(out, collectShape(val as Record<string, unknown>, path));
        } else {
          out[path] = typeof val;
        }
      }
      return out;
    }

    const baseShape = collectShape(getMessages('en') as unknown as Record<string, unknown>);
    for (const locale of SUPPORTED_LOCALES) {
      const m = getMessages(locale);
      const shape = collectShape(m as unknown as Record<string, unknown>);
      expect(shape).toEqual(baseShape);

      expect(m.home.deleteConfirmTitle('Tokyo Trip')).toContain('Tokyo Trip');
      expect(m.studio.undoTitle.length).toBeGreaterThan(2);
      expect(m.studio.redoTitle.length).toBeGreaterThan(2);
      expect(m.studio.tabStops(4)).toContain('4');
      expect(m.stopSidebar.featuredLimitWarning.length).toBeGreaterThan(10);
      expect(m.stopSidebar.featuredOrderLabel.length).toBeGreaterThan(3);
      expect(m.stopSidebar.unplacedSelectStopFirst.length).toBeGreaterThan(10);
      expect(m.stage.cancelPinPicking.length).toBeGreaterThan(2);
      expect(m.exportModal.phase1Preparing.length).toBeGreaterThan(5);
      expect(m.exportModal.technicalDetailsShow.length).toBeGreaterThan(3);
    }
  });

  it('parses quick itineraries in PT-BR, Spanish, and French with localized months & transport', () => {
    const ptStops = parseQuickItineraryText(
      'Out 10-12 Tóquio\nOut 13-14 Hakone (trem)\n15-17 out Quioto (ônibus)',
      2025
    );
    expect(ptStops).toEqual([
      { name: 'Tóquio', startDateIso: '2025-10-10', endDateIso: '2025-10-12', transportMode: undefined },
      { name: 'Hakone', startDateIso: '2025-10-13', endDateIso: '2025-10-14', transportMode: 'train' },
      { name: 'Quioto', startDateIso: '2025-10-15', endDateIso: '2025-10-17', transportMode: 'bus' },
    ]);

    const esStops = parseQuickItineraryText(
      'Ene 5-7 Madrid\n8-10 ene Barcelona (avión)',
      2025
    );
    expect(esStops).toEqual([
      { name: 'Madrid', startDateIso: '2025-01-05', endDateIso: '2025-01-07', transportMode: undefined },
      { name: 'Barcelona', startDateIso: '2025-01-08', endDateIso: '2025-01-10', transportMode: 'flight' },
    ]);

    const frStops = parseQuickItineraryText(
      '10-12 oct Tokyo\n13-14 févr. Paris (voiture)',
      2025
    );
    expect(frStops).toEqual([
      { name: 'Tokyo', startDateIso: '2025-10-10', endDateIso: '2025-10-12', transportMode: undefined },
      { name: 'Paris', startDateIso: '2025-02-13', endDateIso: '2025-02-14', transportMode: 'car' },
    ]);
  });

  it('localizes default trip titles and stop collage date labels', async () => {
    const project = await assembleTripProject({
      tripId: 'i18n-trip',
      photos: [],
      manualStops: [
        {
          name: 'Tóquio',
          region: 'Japão',
          location: { lat: 35.6762, lng: 139.6503 },
          startMs: Date.parse('2025-10-10T00:00:00Z'),
          endMs: Date.parse('2025-10-12T23:59:59Z'),
        },
      ],
      locale: 'pt-BR',
    });

    expect(project.title).toBe('Aventura em Japão');

    const withFeatured: TripProject = {
      ...project,
      settings: { ...DEFAULT_TRIP_SETTINGS },
      stops: [{ ...project.stops[0], featuredPhotoIds: ['p1'] }],
    };
    const schedule = buildRenderSchedule(withFeatured);
    const stopSeg = schedule.segments.find((s) => s.type === 'stop')!;
    const framePt = computeFrameState(withFeatured, schedule, stopSeg.startMs + 200, 'pt-BR');
    const frameFr = computeFrameState(withFeatured, schedule, stopSeg.startMs + 200, 'fr');

    expect(framePt.activeCollage?.dateLabel.toLowerCase()).toContain('out');
    expect(frameFr.activeCollage?.dateLabel.toLowerCase()).toContain('oct');
  });
});
