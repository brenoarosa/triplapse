export type ColorSchemeId =
  | 'midnight-rose'
  | 'warm-atlas'
  | 'nordic-studio'
  | 'sage-trail'
  | 'mediterranean'
  | 'obsidian-gold'
  | 'deep-fjord'
  | 'forest-night'
  | 'twilight-plum';

export interface ColorSchemeDefinition {
  id: ColorSchemeId;
  name: string;
  mode: 'light' | 'dark';
  tagline: string;
  description: string;
  swatches: [string, string, string, string]; // [bg, surface, accent, accentEnd]
  recommendedMapTheme: 'clean-light' | 'dark-modern' | 'warm-vintage';
  isOriginal?: boolean;
}

export const DEFAULT_COLOR_SCHEME: ColorSchemeId = 'nordic-studio';

export const COLOR_SCHEMES: ColorSchemeDefinition[] = [
  // ── Light Palettes ────────────────────────────────────────────────────────
  {
    id: 'nordic-studio',
    name: 'Nordic Mist',
    mode: 'light',
    tagline: 'Crisp alabaster daylight & fjord cobalt',
    description:
      'Clean Scandinavian daylight studio with cool white surfaces, sharp ink contrast, cobalt blue primaries, and glacial teal accents.',
    swatches: ['#f3f6fa', '#ffffff', '#2563eb', '#0284c7'],
    recommendedMapTheme: 'clean-light',
  },
  {
    id: 'warm-atlas',
    name: 'Warm Atlas',
    mode: 'light',
    tagline: 'Parchment linen & terracotta cartography',
    description:
      'Editorial travel journal palette with warm cream parchment surfaces, espresso ink typography, terracotta CTAs, and verdigris highlights.',
    swatches: ['#f6f1e7', '#fdfaf3', '#c85a32', '#d97736'],
    recommendedMapTheme: 'warm-vintage',
  },
  {
    id: 'sage-trail',
    name: 'Botanical Trail',
    mode: 'light',
    tagline: 'Soft eucalyptus mist & deep pine green',
    description:
      'National-park inspired light theme pairing misty sage backdrops with deep forest pine buttons and warm trail-ochre highlights.',
    swatches: ['#eff4ee', '#fafcf9', '#1e6b4b', '#2d8a61'],
    recommendedMapTheme: 'clean-light',
  },
  {
    id: 'mediterranean',
    name: 'Riviera Sun',
    mode: 'light',
    tagline: 'Sunlit limestone, Aegean blue & citrus amber',
    description:
      'Coastal European light palette combining warm whitewashed limestone surfaces with rich Aegean sea blue and sunlit amber accents.',
    swatches: ['#faf6ef', '#ffffff', '#0369a1', '#0ea5e9'],
    recommendedMapTheme: 'clean-light',
  },
  // ── Dark Palettes ─────────────────────────────────────────────────────────
  {
    id: 'obsidian-gold',
    name: 'Obsidian Cinema',
    mode: 'dark',
    tagline: 'Neutral matte charcoal & cinema amber gold',
    description:
      'Film-grading studio aesthetic with true neutral obsidian charcoal (no blue tint), warm ivory text, and luminous gold-bronze accents.',
    swatches: ['#0c0b0a', '#171412', '#d99b26', '#e07a24'],
    recommendedMapTheme: 'dark-modern',
  },
  {
    id: 'deep-fjord',
    name: 'Deep Fjord',
    mode: 'dark',
    tagline: 'Abyssal petrol teal & electric cyan',
    description:
      'Nautical night-navigation workspace with rich petrol-teal depths, ice-white typography, and crisp cyan-to-seafoam accents.',
    swatches: ['#061117', '#0c1e27', '#06b6d4', '#14b8a6'],
    recommendedMapTheme: 'dark-modern',
  },
  {
    id: 'forest-night',
    name: 'Alpine Dusk',
    mode: 'dark',
    tagline: 'Deep evergreen shadows & campfire copper',
    description:
      'Moody topographic night theme blending dark pine surfaces with warm copper-ember buttons and subtle moss highlights.',
    swatches: ['#09120d', '#112018', '#d97742', '#e59a47'],
    recommendedMapTheme: 'dark-modern',
  },
  {
    id: 'twilight-plum',
    name: 'Kyoto Twilight',
    mode: 'dark',
    tagline: 'Velvet dusk indigo & orchid violet',
    description:
      'Atmospheric creative studio built on deep velvet plum-indigo panels with crisp moonlit typography and orchid-violet accents.',
    swatches: ['#0e0a19', '#181229', '#8b5cf6', '#a855f7'],
    recommendedMapTheme: 'dark-modern',
  },
  {
    id: 'midnight-rose',
    name: 'Midnight Rose',
    mode: 'dark',
    tagline: 'Deep navy slate with coral-orange gradients',
    description: 'Classic dark theme with navy surfaces and vibrant rose-orange accents.',
    swatches: ['#090d16', '#0f172a', '#f43f5e', '#f97316'],
    recommendedMapTheme: 'dark-modern',
    isOriginal: true,
  },
];

export const NEW_COLOR_SCHEMES = COLOR_SCHEMES.filter((s) => !s.isOriginal);

export function isValidColorScheme(value: string | null | undefined): value is ColorSchemeId {
  return COLOR_SCHEMES.some((s) => s.id === value);
}

export function getColorScheme(id: ColorSchemeId): ColorSchemeDefinition {
  return COLOR_SCHEMES.find((s) => s.id === id) ?? COLOR_SCHEMES[0];
}
