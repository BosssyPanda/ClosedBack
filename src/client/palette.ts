/** The game's look: map, players' colours and panels. "Storybook", chosen by Cindy on 13 Dec 2026. */
export type Rgb3 = [number, number, number];

export interface Palette {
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

const FREDOKA = '"Fredoka", "Trebuchet MS", system-ui, sans-serif';

export const STYLE: Palette = {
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
};
