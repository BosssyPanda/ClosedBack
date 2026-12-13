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
  palette: svg('<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.5-.8 1.2-1.6-.4-1 .3-2 1.4-2H17a4 4 0 0 0 4-4c0-5-4-10.4-9-10.4z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7" r="1.2"/><circle cx="15" cy="7.5" r="1.2"/>'),
  alarm: svg('<path d="M12 3l9 17H3z"/><path d="M12 10v4M12 17v.5"/>'),
};
