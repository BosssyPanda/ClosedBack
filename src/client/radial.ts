import { ICONS } from './icons';

/**
 * The right-click wheel, laid out as OpenFront's: a round button in the middle for the main order,
 * a ring of four around it (info on top, close on the right), and an outer ring that opens for
 * buildings. Every piece carries a tooltip ("Name|what it does|price|note") instead of text, so the
 * wheel stays small over the map.
 */
export interface RadialItem {
  id: string;
  /** Key into ICONS. */
  icon: string;
  tip: string;
  /** Greyed out; the tooltip says why. */
  off?: boolean;
  /** The price line shows in red (cannot afford). */
  no?: boolean;
  /** build: gold piece; close: turns red on hover; calm: a centre that is not an attack. */
  kind?: 'build' | 'close' | 'calm';
}

export interface RadialSpec {
  title: string;
  sub: string;
  /** Extra lines under the caption (the Info piece). */
  info?: string[];
  /** The middle button; null shows it empty. */
  centre: RadialItem | null;
  /** Inner ring, clockwise from the top. */
  ring: RadialItem[];
  /** Outer ring, clockwise from the top; shown when present. */
  outer?: RadialItem[];
  /** The ring piece whose outer ring is open. */
  openId?: string;
}

/** Radii: centre button, inner ring, outer ring (px). */
const MID = 30, IN0 = 37, IN1 = 92, OUT0 = 97, OUT1 = 142;
const GAP = 0.035;

const pt = (r: number, a: number) => `${(r * Math.sin(a)).toFixed(1)} ${(-r * Math.cos(a)).toFixed(1)}`;
/** A ring piece from angle a0 to a1 (0 = up, clockwise). */
function sector(r0: number, r1: number, a0: number, a1: number): string {
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return `M${pt(r1, a0)}A${r1} ${r1} 0 ${big} 1 ${pt(r1, a1)}L${pt(r0, a1)}A${r0} ${r0} 0 ${big} 0 ${pt(r0, a0)}Z`;
}
/** An icon placed in the SVG at (x, y). */
function glyph(icon: string, x: number, y: number, size: number): string {
  const s = ICONS[icon] ?? '';
  return s.replace('<svg ', `<svg x="${(x - size / 2).toFixed(1)}" y="${(y - size / 2).toFixed(1)}" width="${size}" height="${size}" `);
}
const attr = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function ring(items: RadialItem[], r0: number, r1: number, size: number, openId?: string): string {
  const n = items.length, step = (Math.PI * 2) / n;
  return items.map((it, i) => {
    const mid = i * step, a0 = mid - step / 2 + GAP, a1 = mid + step / 2 - GAP;
    const rc = (r0 + r1) / 2;
    const cls = ['seg', it.kind ?? '', it.off ? 'off' : '', it.no ? 'dear' : '', it.id === openId ? 'open' : ''].filter(Boolean).join(' ');
    return `<g class="${cls}" data-id="${attr(it.id)}" data-tip="${attr(it.tip)}"${it.no ? ' data-tipno="1"' : ''}>`
      + `<path d="${sector(r0, r1, a0, a1)}"/><g class="gl">${glyph(it.icon, rc * Math.sin(mid), -rc * Math.cos(mid), size)}</g></g>`;
  }).join('');
}

export function drawRadial(el: HTMLElement, spec: RadialSpec, fresh: boolean): void {
  const c = spec.centre;
  const midCls = ['mid', !c || c.off ? 'off' : '', c?.kind === 'calm' ? 'calm' : '', c?.no ? 'dear' : ''].filter(Boolean).join(' ');
  const centre = `<g class="${midCls}"${c ? ` data-id="${attr(c.id)}" data-tip="${attr(c.tip)}"${c.no ? ' data-tipno="1"' : ''}` : ''}>`
    + `<circle r="${MID}"/>${c ? `<g class="gl">${glyph(c.icon, 0, 0, 28)}</g>` : ''}</g>`;
  const outer = spec.outer ? ring(spec.outer, OUT0, OUT1, 26) : '';
  const html = `<svg viewBox="-150 -150 300 300">${outer}${ring(spec.ring, IN0, IN1, 27, spec.openId)}${centre}</svg>`
    + `<div class="lbl" style="bottom:${(spec.outer ? OUT1 : IN1) + 8}px">${attr(spec.title)}<small>${attr(spec.sub)}</small>`
    + `${(spec.info ?? []).map((l) => `<span class="inf">${attr(l)}</span>`).join('')}</div>`;
  // A redraw with nothing new leaves the wheel alone; a changed one swaps in without the pop.
  el.classList.toggle('still', !fresh);
  if (!fresh && el.dataset.html === html) return;
  el.dataset.html = html;
  el.innerHTML = html;
}

/** Keeps the whole wheel (with its outer ring) on screen. */
export function placeRadial(el: HTMLElement, x: number, y: number): void {
  const m = OUT1 + 6;
  el.style.left = `${Math.max(m, Math.min(innerWidth - m, x))}px`;
  el.style.top = `${Math.max(m + 40, Math.min(innerHeight - m, y))}px`;
}
