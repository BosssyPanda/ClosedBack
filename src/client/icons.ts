/** Small ink-style icons (stroke uses the text colour). */
const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS: Record<string, string> = {
  troops: svg('<circle cx="8" cy="7" r="3"/><circle cx="16" cy="7" r="3"/><path d="M2 20c0-4 3-6 6-6s6 2 6 6M12 20c0-4 2-6 4-6 3 0 6 2 6 6"/>'),
  gold: svg('<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>'),
  land: svg('<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  pause: svg('<path d="M9 5v14M15 5v14"/>'),
  star: svg('<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>'),
  sword: svg('<path d="M14 4h6v6L9 21l-3-3z"/><path d="M5 14l5 5M3 21l3-3"/>'),
  rider: svg('<path d="M4 18l2-6 5-2 3-4 2 1-1 3 3 2-1 2-3-1-2 3 1 2"/><circle cx="10" cy="5" r="1.6"/><path d="M6 12l-1 6M14 13l2 5"/>'),
  tower: svg('<path d="M8 21l1-12h6l1 12z"/><path d="M7 9V5h2v2h2V5h2v2h2V5h2v4z"/>'),
  city: svg('<path d="M3 21V11l5-4 5 4v10M13 21V8h8v13M3 21h18"/><path d="M7 21v-4h2v4"/>'),
  scroll: svg('<path d="M7 4h11a2 2 0 0 1 2 2v1h-4"/><path d="M16 7v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-1h10"/><path d="M7 4a2 2 0 0 0-2 2v11M9 9h4M9 12h4"/>'),
  play: svg('<path d="M7 5l12 7-12 7z"/>'),
  alarm: svg('<path d="M12 3l9 17H3z"/><path d="M12 10v4M12 17v.5"/>'),
  infantry: svg('<path d="M14 4h6v6L9 21l-3-3z"/><path d="M5 14l5 5M3 21l3-3"/>'),
  archers: svg('<path d="M6 3c6 3 6 15 0 18"/><path d="M6 3v18M4 12h16M17 9l3 3-3 3"/>'),
  cavalry: svg('<path d="M7 21l1-7-3-1 2-6 4-3 2 3 5 2 1 3-3 1-3-2-1 3 2 7"/><circle cx="13.5" cy="7.5" r=".6"/>'),
  siege: svg('<circle cx="8" cy="17" r="3"/><circle cx="17" cy="17" r="3"/><path d="M5 14h15M8 14l6-9 3 2M14 5l-3-2"/>'),
  scouts: svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  garrison: svg('<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"/><path d="M12 8v8M8.5 11.5h7"/>'),
  stables: svg('<path d="M7 20V12a5 5 0 0 1 10 0v8"/><path d="M5 20h4M15 20h4M7 15h0.01M17 15h0.01"/>'),
  workshop: svg('<path d="M4 20l8-13 8 13z"/><path d="M3 5l13 6M12 7v13"/>'),
  research: svg('<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/><path d="M7.5 15h9"/>'),
  crown: svg('<path d="M3 18h18M4 18l-1-10 5 4 4-7 4 7 5-4-1 10"/>'),
  recall: svg('<path d="M9 14l-5-5 5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'),
};
