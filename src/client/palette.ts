/** Visual styles for the map and panels. Cindy picks one; the others can go after. */
export type Rgb3 = [number, number, number];

export interface Palette {
  id: string;
  name: string;
  blurb: string;
  // Map
  land: Rgb3;
  landTone: Rgb3; // soft blotches mixed into the land
  blotch: number; // 0..1 strength of the blotches
  grain: number; // 0..1 strength of fine noise
  sea: Rgb3;
  shore: Rgb3; // added to the sea close to the coast
  coast: Rgb3; // coastline and ripple lines
  ripple: number;
  vignette: string; // '' for none
  regionLabel: string;
  mapFont: string;
  unexplored: [number, number, number, number];
  blend: GlobalCompositeOperation;
  live: number; liveBorder: number;
  stale: number; staleBorder: number; staleOld: number; // alpha lost once news is 2 min old
  staleMix: Rgb3; // what old news fades toward
  staleLift: number; // how far old news is pushed toward staleMix at once (more = paler)
  border: 'darken' | 'lighten';
  labelFill: string; labelStroke: string;
  ink: string; // sight rings, icon outlines, rider tokens
  token: string; // rider token background
  // Players
  human: string;
  countries: Record<string, string>;
  tribes: string[];
  // Panels (CSS variables)
  ui: Record<string, string>;
}

const OUTFIT = '"Outfit", "Segoe UI", system-ui, sans-serif';
const FREDOKA = '"Fredoka", "Trebuchet MS", system-ui, sans-serif';

export const PALETTES: Palette[] = [
  {
    id: 'modern',
    name: 'Modern map',
    blurb: 'Clean light land, deep blue sea, bold colours, dark panels',
    land: [238, 240, 234],
    landTone: [214, 222, 206],
    blotch: 0.5,
    grain: 0.06,
    sea: [36, 99, 196],
    shore: [40, 52, 40],
    coast: [20, 48, 104],
    ripple: 0.3,
    vignette: '',
    regionLabel: 'rgba(70,84,110,0.32)',
    mapFont: OUTFIT,
    unexplored: [110, 122, 146, 0.24],
    blend: 'source-over',
    live: 0.82, liveBorder: 1, stale: 0.5, staleBorder: 0.85, staleOld: 0.2,
    staleMix: [255, 255, 255],
    staleLift: 0.1,
    border: 'darken',
    labelFill: 'rgba(17,24,39,0.95)', labelStroke: 'rgba(255,255,255,0.85)',
    ink: '#111827', token: '#ffffff',
    human: '#1f6feb',
    countries: { Rome: '#e5383b', Macedon: '#f59e0b', Britannia: '#10b981' },
    tribes: ['#8b5cf6', '#ec4899', '#06b6d4', '#f97316', '#84cc16', '#be123c', '#6366f1', '#eab308', '#14b8a6', '#a16207'],
    ui: {
      '--panel': 'rgba(17,24,39,0.93)', '--text': '#f3f4f6', '--sub': '#9ca3af', '--line': 'rgba(255,255,255,0.14)',
      '--accent': '#3b82f6', '--btn': '#1f2937', '--btn-hover': '#374151', '--btn-on': '#3b82f6', '--btn-on-text': '#ffffff',
      '--banner': '#111827', '--banner-text': '#ffffff', '--card': '#111827', '--bg': '#cfd8e3', '--overlay': 'rgba(15,23,42,0.45)',
      '--c-troops': '#f87171', '--c-gold': '#fbbf24', '--c-land': '#34d399', '--c-clock': '#60a5fa',
      '--radius': '10px', '--title-font': OUTFIT, '--body-font': OUTFIT,
    },
  },
  {
    id: 'storybook',
    name: 'Storybook',
    blurb: 'Green meadows, turquoise sea, candy colours, white panels',
    land: [178, 218, 128],
    landTone: [140, 196, 96],
    blotch: 0.6,
    grain: 0.08,
    sea: [64, 186, 222],
    shore: [56, 40, 14],
    coast: [28, 96, 74],
    ripple: 0.35,
    vignette: '',
    regionLabel: 'rgba(30,86,46,0.45)',
    mapFont: FREDOKA,
    unexplored: [255, 255, 255, 0.36],
    blend: 'source-over',
    live: 0.78, liveBorder: 1, stale: 0.74, staleBorder: 0.9, staleOld: 0.2,
    staleMix: [255, 255, 255],
    staleLift: 0.42,
    border: 'darken',
    labelFill: 'rgba(25,40,60,0.95)', labelStroke: 'rgba(255,255,255,0.92)',
    ink: '#1d3557', token: '#ffffff',
    human: '#2f7cf6',
    countries: { Rome: '#f0433a', Macedon: '#ff9a1a', Britannia: '#9b4cf0' },
    tribes: ['#ff6fb5', '#13b8a0', '#f2c218', '#7a6cff', '#ff8c42', '#2bc4e8', '#e84a5f', '#c97b4a', '#f78fb3', '#5d6bd6'],
    ui: {
      '--panel': 'rgba(255,255,255,0.96)', '--text': '#22314a', '--sub': '#5a6a84', '--line': 'rgba(34,49,74,0.16)',
      '--accent': '#ff5a5f', '--btn': '#eef3fb', '--btn-hover': '#dde8f8', '--btn-on': '#2f7cf6', '--btn-on-text': '#ffffff',
      '--banner': '#2f7cf6', '--banner-text': '#ffffff', '--card': '#ffffff', '--bg': '#8fd3e8', '--overlay': 'rgba(20,60,90,0.3)',
      '--c-troops': '#ff5a5f', '--c-gold': '#ffb000', '--c-land': '#16b06a', '--c-clock': '#2f7cf6',
      '--radius': '16px', '--title-font': FREDOKA, '--body-font': FREDOKA,
    },
  },
  {
    id: 'night',
    name: 'Night glow',
    blurb: 'Dark map, glowing coasts and neon colours',
    land: [40, 47, 62],
    landTone: [52, 60, 80],
    blotch: 0.5,
    grain: 0.05,
    sea: [9, 14, 28],
    shore: [16, 40, 72],
    coast: [80, 176, 255],
    ripple: 0.3,
    vignette: '',
    regionLabel: 'rgba(170,200,240,0.24)',
    mapFont: OUTFIT,
    unexplored: [0, 0, 0, 0.38],
    blend: 'source-over',
    live: 0.8, liveBorder: 1, stale: 0.48, staleBorder: 0.85, staleOld: 0.2,
    staleMix: [40, 47, 62],
    staleLift: 0.1,
    border: 'lighten',
    labelFill: 'rgba(255,255,255,0.96)', labelStroke: 'rgba(0,0,0,0.65)',
    ink: '#dbeafe', token: '#0f172a',
    human: '#3d8bff',
    countries: { Rome: '#ff3b5c', Macedon: '#ffb020', Britannia: '#22e0a0' },
    tribes: ['#b25cff', '#ff4fd8', '#22d3ee', '#ff7a1a', '#a3e635', '#ff5470', '#7c83ff', '#ffd60a', '#2dd4bf', '#e0a96d'],
    ui: {
      '--panel': 'rgba(12,18,32,0.9)', '--text': '#e6f0ff', '--sub': '#8aa0c0', '--line': 'rgba(90,180,255,0.3)',
      '--accent': '#22d3ee', '--btn': '#16213a', '--btn-hover': '#1e2d4f', '--btn-on': '#22d3ee', '--btn-on-text': '#04121c',
      '--banner': '#22d3ee', '--banner-text': '#04121c', '--card': '#0c1220', '--bg': '#070b14', '--overlay': 'rgba(0,0,0,0.5)',
      '--c-troops': '#ff5470', '--c-gold': '#ffd60a', '--c-land': '#22e0a0', '--c-clock': '#3d8bff',
      '--radius': '10px', '--title-font': OUTFIT, '--body-font': OUTFIT,
    },
  },
];

export function paletteById(id: string | null): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES[0];
}
