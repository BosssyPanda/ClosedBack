/**
 * The game's look: a calm historical atlas, chosen by Cindy on 13 Dec 2026.
 * Map in the spirit of Imperator: Rome and Europa Universalis (soft country colours on a dark
 * slate sea, big curved names), hill shading under the colours (Total War), glowing borders
 * (Humankind), and slim dark panels with mist over unseen land (Northgard).
 * All colours here are our own; nothing is taken from those games.
 */
export type Rgb3 = [number, number, number];

export interface Palette {
  // Land nobody holds
  land: Rgb3; // plains
  landLow: Rgb3; // river valleys and coastal plains
  landHigh: Rgb3; // highlands
  grain: number; // 0..1 strength of fine paper noise
  /** Painted ground (Cindy, 13 Dec: unseen land is painted, not grey mist; owners stay hidden). */
  paint: { plains: Rgb3; plainsDry: Rgb3; forest: Rgb3; hills: Rgb3; mountains: Rgb3; desert: Rgb3; rock: Rgb3; peak: Rgb3 };
  /** How much of the ground's colour is taken away under a realm's fill, so realm colours stay true. */
  ownedMute: number;
  /** Land never seen: this much colour taken away, and the cloud texture's strength. */
  unseenMute: number;
  mistAlpha: number;
  relief: number; // 0..1 strength of the hill shading
  // Sea
  sea: Rgb3;
  seaDeep: Rgb3;
  seaShore: Rgb3;
  coast: Rgb3;
  ripple: Rgb3;
  rippleAlpha: number;
  crossing: string;
  // Map writing
  mapFont: string;
  /** Numbers on the map (troops under names). */
  uiFont: string;
  regionLabel: string;
  seaLabel: string;
  labelInk: Rgb3;
  labelHalo: Rgb3;
  // Territory
  live: number; // fill alpha of land we see live
  liveTribe: number;
  stale: number; // fill alpha of old news, before it ages
  staleOld: number; // alpha lost once news is 2 min old
  staleMix: Rgb3; // what old news fades toward
  staleLift: number;
  borderDarken: number; // border tiles = colour times this
  glowYou: Rgb3; // the gold edge round your own realm
  mist: Rgb3;
  // Markers
  ink: string;
  token: string;
  // Players
  human: string;
  countries: Record<string, string>;
  tribes: string[];
  // Panels (CSS variables)
  ui: Record<string, string>;
}

const CINZEL = '"Cinzel", "Trajan Pro", Georgia, serif';
const ALEGREYA = '"Alegreya Sans", "Gill Sans", "Segoe UI", sans-serif';

export const STYLE: Palette = {
  land: [201, 195, 181],
  landLow: [190, 189, 160],
  landHigh: [214, 210, 201],
  grain: 0.07,
  paint: {
    plains: [158, 190, 110], plainsDry: [202, 193, 126], forest: [92, 134, 80], hills: [178, 167, 104],
    mountains: [152, 144, 122], desert: [222, 201, 150], rock: [160, 151, 134], peak: [228, 224, 216],
  },
  ownedMute: 0.88,
  unseenMute: 0.24,
  mistAlpha: 0.36,
  relief: 1,
  sea: [54, 70, 87],
  seaDeep: [42, 56, 71],
  seaShore: [72, 92, 110],
  coast: [24, 31, 40],
  ripple: [104, 122, 140],
  rippleAlpha: 0.32,
  crossing: 'rgba(222,198,138,0.8)',
  mapFont: CINZEL,
  uiFont: '"Alegreya Sans", "Gill Sans", "Segoe UI", sans-serif',
  regionLabel: 'rgba(60,52,40,0.26)',
  seaLabel: 'rgba(206,178,112,0.62)',
  labelInk: [30, 25, 20],
  labelHalo: [236, 230, 214],
  live: 0.66,
  liveTribe: 0.52,
  stale: 0.5,
  staleOld: 0.16,
  staleMix: [214, 208, 194],
  staleLift: 0.12,
  borderDarken: 0.58,
  glowYou: [255, 206, 92],
  mist: [228, 231, 234],
  ink: '#1e1914',
  token: '#efe6cf',
  human: '#3f6fd1',
  countries: { Rome: '#b4473d', Macedon: '#c9a237', Britannia: '#4f9a82' },
  // Soft atlas tones, kept away from blue so your own realm stays easy to find.
  tribes: ['#a99cc9', '#b8b06f', '#cc968c', '#d1b07a', '#93b59b', '#b78bb2', '#c99a68', '#93aaa3', '#a8a46a', '#c28c78', '#9f8fb4', '#c6b58e'],
  ui: {
    // Look C, "clean atlas, polished" (Cindy, 13 Dec): warm dark glass with a gold hairline.
    '--bar-top': '#2e2820', '--bar-bottom': '#1d1914',
    '--panel': 'rgba(28,25,20,0.9)', '--panel-2': 'rgba(40,35,28,0.95)',
    '--text': '#efe6d2', '--sub': '#ab9f87', '--line': 'rgba(239,230,210,0.12)',
    '--gold': '#e0b860', '--gold-line': 'rgba(196,160,96,0.62)',
    '--accent': '#e0b860', '--btn': '#2f2a22', '--btn-hover': '#3d362b', '--btn-text': '#efe6d2',
    '--banner': 'rgba(28,25,20,0.94)', '--banner-text': '#efe6d2', '--card': '#221e18',
    '--bg': '#2a3846', '--overlay': 'rgba(10,14,20,0.5)',
    '--c-troops': '#e0806f', '--c-gold': '#e4bd58', '--c-land': '#9cbc84', '--c-clock': '#93b6d2',
    '--danger': '#b4473d',
    '--radius': '8px', '--title-font': CINZEL, '--body-font': ALEGREYA,
  },
};
