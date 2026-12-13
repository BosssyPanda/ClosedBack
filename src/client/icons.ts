/**
 * Filled game icons: the shape takes the text colour, and darker details are drawn over it in
 * see-through black, so one icon reads on any panel colour (the study on 13 Dec found thin
 * outline icons made the screen look like an office app).
 */
const svg = (body: string) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${body}</svg>`;
/** Darker detail over the filled shape. */
const ink = (d: string) => `<path d="${d}" fill="#000" fill-opacity=".3"/>`;
/** A lighter part, for depth. */
const soft = (d: string) => `<path d="${d}" fill-opacity=".55"/>`;

const SWORD = '<path d="M21.6 2.4l-.9 4.1L11 16.2 7.8 13l9.7-9.7z"/><path d="M4.4 12.2l1.4-1.4 7.4 7.4-1.4 1.4z"/>' + soft('M5.1 16.8l2.1 2.1-3.6 3.6-2.1-2.1z');
const HORSE = '<path d="M7.5 22v-5.6L4.3 13l1.8-5.9 4.7-4.4 1.6 1.7 3.9 1 3.4 4.8-1.6 1.6-3.4-1-1.8 3.1V22z"/>';

export const ICONS: Record<string, string> = {
  // three bars of different height: the realms ranked
  board: svg('<rect x="3" y="11" width="5" height="10" rx="1"/><rect x="9.5" y="4" width="5" height="17" rx="1"/>' + soft('M16 8h5v13h-5z')),
  // a person: the realm's name column
  person: svg('<circle cx="12" cy="7.5" r="4.2"/>' + soft('M3.8 21c.6-4.6 4-7.6 8.2-7.6s7.6 3 8.2 7.6z')),
  // two arrowheads: faster game
  fast: svg('<path d="M3 5.5l9 6.5-9 6.5z"/><path d="M12 5.5l9 6.5-9 6.5z" fill-opacity=".75"/>'),
  // a question mark in a ring
  help: svg(soft('M12 2.5a9.5 9.5 0 110 19 9.5 9.5 0 010-19z') + '<path d="M9 9.2a3.1 3.1 0 016.2.1c0 2.2-2.4 2.4-2.4 4.4h-2c0-3 2.4-3.2 2.4-4.4a1.2 1.2 0 00-2.4-.1zM10.8 15.4h2.2v2.2h-2.2z"/>'),
  // four corners pulled out: full screen
  expand: svg('<path d="M3 3h7v2.4H5.4V10H3zM14 3h7v7h-2.4V5.4H14zM3 14h2.4v4.6H10V21H3zM18.6 14H21v7h-7v-2.4h4.6z"/>'),
  // a door with an arrow out: leave the match
  leave: svg(soft('M3 3h10v18H3z') + '<path d="M14.5 7.5l5 4.5-5 4.5v-3H9v-3h5.5z"/>'),
  // a letter i in a ring
  info: svg(soft('M12 2.5a9.5 9.5 0 110 19 9.5 9.5 0 010-19z') + '<path d="M10.8 10h2.4v7.5h-2.4zM10.8 6.3h2.4v2.4h-2.4z"/>'),
  // a cross
  close: svg('<path d="M5.6 4l6.4 6.4L18.4 4 20 5.6 13.6 12l6.4 6.4-1.6 1.6-6.4-6.4L5.6 20 4 18.4l6.4-6.4L4 5.6z"/>'),
  // a hammer: build
  build: svg('<path d="M13.6 3.2l6.9 3.4-1.9 3.6-2.2-1.1-8.9 11.6-3.1-2.4 8.8-11.4-1.4-1z"/>' + soft('M12.2 3.6l2.7-1.4 1.1 1.8-2.4 1.4z')),
  // a curved arrow back
  back: svg('<path d="M9.5 4.5V8H14a6.5 6.5 0 010 13h-3v-2.6h3a3.9 3.9 0 000-7.8H9.5V14L3.5 9.2z"/>'),
  // a soldier's helmet
  troops: svg('<path d="M12 2.5c-4.7 0-8 3.6-8 8.6V18h4.2v-5.8h7.6V18H20v-6.9c0-5-3.3-8.6-8-8.6z"/>' + soft('M10.9 1h2.2v8.6h-2.2z') + ink('M8.2 12.2h7.6v1.6H8.2z')),
  // a stack of coins
  gold: svg('<ellipse cx="12" cy="6" rx="7.5" ry="3.2"/>' + soft('M4.5 9.3c0 1.8 3.4 3.2 7.5 3.2s7.5-1.4 7.5-3.2v3c0 1.8-3.4 3.2-7.5 3.2s-7.5-1.4-7.5-3.2zM4.5 15.3c0 1.8 3.4 3.2 7.5 3.2s7.5-1.4 7.5-3.2v3c0 1.8-3.4 3.2-7.5 3.2s-7.5-1.4-7.5-3.2z') + ink('M9 5.4h6v1.2H9z')),
  // a flag planted on held land
  land: svg('<path d="M7.2 3.6h12.3l-3 4.2 3 4.2H7.2z"/>' + soft('M4.6 2h2.3v20H4.6z')),
  clock: svg(soft('M12 2.5a9.5 9.5 0 110 19 9.5 9.5 0 010-19z') + '<path d="M10.9 6h2.2v5.6l3.7 2.2-1.1 1.9-4.8-2.9z"/>'),
  pause: svg('<rect x="5.5" y="4" width="4.5" height="16" rx="1.2"/><rect x="14" y="4" width="4.5" height="16" rx="1.2"/>'),
  // a speaker with sound waves, and the same speaker crossed out
  sound: svg('<path d="M3.5 9h3.8L12 4.6v14.8L7.3 15H3.5a1 1 0 01-1-1v-4a1 1 0 011-1z"/><path d="M15.2 8.6a4.6 4.6 0 010 6.8M17.8 6a8.3 8.3 0 010 12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>'),
  muted: svg('<path d="M3.5 9h3.8L12 4.6v14.8L7.3 15H3.5a1 1 0 01-1-1v-4a1 1 0 011-1z"/><path d="M15.5 9.2l5.6 5.6M21.1 9.2l-5.6 5.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>'),
  play: svg('<path d="M7 4.2v15.6a.8.8 0 001.2.7l12.3-7.8a.8.8 0 000-1.4L8.2 3.5A.8.8 0 007 4.2z"/>'),
  star: svg('<path d="M12 1.8l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.9l-6.4 3.5L7 14.3l-5.3-5 7.2-.9z"/>'),
  sword: svg(SWORD),
  infantry: svg(SWORD),
  // a horse carrying a sealed letter
  rider: svg(HORSE + soft('M16.5 13.5h6v4.5h-6z') + ink('M16.5 13.5l3 2.3 3-2.3z')),
  cavalry: svg(HORSE + ink('M13.9 7.6a.9.9 0 110 1.8.9.9 0 010-1.8z')),
  tower: svg('<path d="M7.6 22l1.1-12.6h6.6L16.4 22z"/>' + soft('M6 9.4V3h2.6v2.1h2V3h2.8v2.1h2V3H18v6.4z') + ink('M11 13.5h2v3h-2z')),
  city: svg(soft('M2 21.5V11l5-4 5 4v10.5z') + '<path d="M11.5 21.5V7.5L16.8 3 22 7.5v14z"/>' + ink('M15.8 15.5h2v6h-2zM6 16h2v5.5H6z')),
  scroll: svg('<path d="M6 3h11.2a3 3 0 010 6H16v10a3 3 0 01-3 3H5.8a3 3 0 010-6H7V6a3 3 0 00-1-3z"/>' + ink('M9.5 9.5h4.5v1.4H9.5zM9.5 12.8h4.5v1.4H9.5z')),
  alarm: svg('<path d="M10.6 3.2a1.6 1.6 0 012.8 0l8.8 15.6a1.6 1.6 0 01-1.4 2.4H3.2a1.6 1.6 0 01-1.4-2.4z"/>' + ink('M10.9 8.5h2.2v6h-2.2zM10.9 16.2h2.2v2.2h-2.2z')),
  // a bow with an arrow on the string
  archers: svg('<path d="M5.6 1.8c7.6 3.6 7.6 16.8 0 20.4l-1.4-1.4C10.2 17.4 10.2 6.6 4.2 3.2z"/>' + soft('M5 3h1v18H5z') + '<path d="M3.5 11h13.2v2H3.5zM15.8 8.2L21.5 12l-5.7 3.8z"/>'),
  // a catapult
  siege: svg('<path d="M2.5 17.2h19v2.6h-19z"/>' + soft('M5.6 17.2l3.4-7.4h2.2l-3.4 7.4z') + '<path d="M8.4 16.4l9.4-11.1 1.6 1.3-9.4 11.1z"/><circle cx="19.2" cy="4.6" r="2.6"/>' + ink('M5 19.8a2 2 0 104 0zM15 19.8a2 2 0 104 0z')),
  scouts: svg('<path d="M12 4.8C5.8 4.8 1.6 12 1.6 12s4.2 7.2 10.4 7.2S22.4 12 22.4 12 18.2 4.8 12 4.8z"/>' + ink('M12 8.2a3.8 3.8 0 110 7.6 3.8 3.8 0 010-7.6z') + soft('M13.2 9.4a1.2 1.2 0 110 2.4 1.2 1.2 0 010-2.4z')),
  garrison: svg('<path d="M12 2l8.5 3.2v6.2c0 5.3-3.7 9.3-8.5 10.6-4.8-1.3-8.5-5.3-8.5-10.6V5.2z"/>' + ink('M12 2v20c4.8-1.3 8.5-5.3 8.5-10.6V5.2z') + soft('M10.9 7h2.2v10h-2.2zM7.5 10.9h9v2.2h-9z')),
  stables: svg('<path d="M4.5 3h4.6v9a2.9 2.9 0 005.8 0V3h4.6v9a7.5 7.5 0 01-15 0z"/>' + ink('M6.2 5h1.2v1.4H6.2zM16.6 5h1.2v1.4h-1.2zM6.4 9.5h1.2v1.4H6.4zM16.4 9.5h1.2v1.4h-1.2z')),
  // an anchor: the port
  port: svg('<path d="M11 2.5h2v4h-2z"/><circle cx="12" cy="4.6" r="2.3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M11 7h2v12.6h-2zM7.5 9.2h9v1.9h-9z"/><path d="M3.6 12.6l2.6 1.1-.7.5A6.9 6.9 0 0011 18.9V21a8.9 8.9 0 01-7.3-6.1l-.9.5zM20.4 12.6l.8 2.3-.9-.5A8.9 8.9 0 0113 21v-2.1a6.9 6.9 0 005.5-4.7l-.7-.5z"/>'),
  // a mallet: the builders' workshop
  workshop: svg('<path d="M8.5 3h12v5.4h-12z"/>' + soft('M12.8 8.4h3.4V22h-3.4z') + ink('M6.4 4h2.1v3.4H6.4z')),
  // a scholar's flask
  research: svg('<path d="M9 2h6v2h-1v5.2l6.2 9.9A2 2 0 0118.5 22h-13a2 2 0 01-1.7-2.9L10 9.2V4H9z"/>' + ink('M6.8 16h10.4l1.5 3.2a.9.9 0 01-.8 1.3H6.1a.9.9 0 01-.8-1.3z')),
  crown: svg('<path d="M2 6.8l5 5 5-8 5 8 5-5-2 13.2H4z"/>' + ink('M4.3 16.8h15.4l-.3 2H4.6z')),
  // an arrow turning back home
  recall: svg('<path d="M9 3.5L2.8 9.4 9 15.3v-3.6h6a3.6 3.6 0 010 7.2h-3.2v3h3.2a6.6 6.6 0 000-13.2H9z"/>'),
};
