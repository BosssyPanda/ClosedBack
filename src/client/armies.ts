import type { UnitType } from '../game/protocol';

/**
 * Armies on the map: a few little soldiers walking behind a banner bearer, a counter with the troops
 * still marching and a strength bar (how much of the march is left, like a Hearts of Iron unit
 * counter), and where they fight on someone's land, crossed swords with a bar that shows who is
 * stronger, plus sparks. Everything is in screen pixels so it reads the same at every zoom.
 */
export interface Squad {
  x: number;
  y: number;
  /** 1 = walking right, -1 = walking left. */
  dir: number;
  col: string;
  unit: UnitType;
  troops: number;
  /** Troops left as a share of the most this march has had, 0..1. */
  strength: number;
  /** Set while the head is on someone's land: the defender's colour and the attacker's share of strength (null = unknown). */
  fight: { foe: string; share: number | null } | null;
  /** Milliseconds since a sudden heavy loss (a clash), or -1. */
  burst: number;
  /** Something to tell squads apart, so they do not step in time. */
  seed: number;
}

const SKIN = '#e8cda4';
const WOOD = '#7a5634';
const HORSE = '#6e4c30';
const STEEL = '#c9c3b4';

let INK = '#1e1914';
let TOKEN = '#efe6cf';

export function setArmyColours(ink: string, token: string): void {
  INK = ink;
  TOKEN = token;
}

/** How many figures stand for a march of this size. */
export function figuresFor(troops: number): number {
  return troops < 150 ? 1 : troops < 600 ? 2 : troops < 2500 ? 3 : troops < 10000 ? 4 : 5;
}

/** Where the soldiers stand behind the banner bearer (walking right; x back, y down). */
const SPOTS: [number, number][] = [[-10, -3], [-10, 5], [-19, 0], [-19, 8]];

export function drawSquad(ctx: CanvasRenderingContext2D, sq: Squad, t: number): void {
  const n = figuresFor(sq.troops);
  const wide = sq.unit === 'cavalry' || sq.unit === 'siege';
  ctx.save();
  ctx.translate(sq.x, sq.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // A soft shadow under the squad grounds it on the map.
  ctx.fillStyle = 'rgba(20,16,12,0.28)';
  ctx.beginPath();
  ctx.ellipse(-(n > 1 ? 9 : 1) * (wide ? 1.4 : 1) * SIZE * sq.dir, 3, (6 + (n > 1 ? 7 : 0) + (n > 3 ? 4 : 0)) * (wide ? 1.4 : 1) * SIZE, 4.2 * SIZE, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.scale(sq.dir * SIZE, SIZE);
  // Back rows first so the front ones overlap them.
  const order = SPOTS.slice(0, n - 1).map((p, i) => ({ p, i })).sort((a, b) => a.p[1] - b.p[1]);
  for (const { p, i } of order) {
    ctx.save();
    ctx.translate(p[0] * (wide ? 1.45 : 1), p[1]);
    figure(ctx, sq.unit, sq.col, t * 0.011 + sq.seed + i * 1.7);
    ctx.restore();
  }
  bearer(ctx, sq.unit, sq.col, t * 0.011 + sq.seed + 5.1);
  if (sq.fight) sparks(ctx, t, sq.seed, 1);
  if (sq.burst >= 0) sparks(ctx, t, sq.seed + 3, 1 + 2 * (1 - sq.burst / BURST_MS));
  ctx.restore();

  counter(ctx, -5 * sq.dir, 14, sq);
  if (sq.fight) battle(ctx, 4 * sq.dir, -34 * SIZE - 24, sq, t);
  ctx.restore();
}

export const BURST_MS = 800;
/** Soldiers are drawn this much larger than their sketch below (which is in pixels at 1). */
const SIZE = 1.3;

/** One soldier with his feet at 0,0, facing right. */
function figure(ctx: CanvasRenderingContext2D, unit: UnitType, col: string, phase: number): void {
  if (unit === 'cavalry') return horseman(ctx, col, phase);
  if (unit === 'siege') return ram(ctx, col, phase);
  const s = Math.sin(phase), bob = Math.abs(Math.cos(phase)) * 0.8;
  ctx.translate(0, -bob);
  legs(ctx, s);
  body(ctx, col);
  if (unit === 'archers') {
    ctx.strokeStyle = WOOD;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(1.4, -8, 4.6, -Math.PI * 0.42, Math.PI * 0.42);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(240,232,214,0.85)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(1.4 + 4.6 * Math.cos(-Math.PI * 0.42), -8 + 4.6 * Math.sin(-Math.PI * 0.42));
    ctx.lineTo(1.4 + 4.6 * Math.cos(Math.PI * 0.42), -8 + 4.6 * Math.sin(Math.PI * 0.42));
    ctx.stroke();
  } else {
    spear(ctx, 3.2, -2, 4, -18);
    shield(ctx, 2.4, -7.2, col);
  }
}

function legs(ctx: CanvasRenderingContext2D, s: number): void {
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-0.6, -4.6); ctx.lineTo(-0.6 + s * 2, 0);
  ctx.moveTo(0.6, -4.6); ctx.lineTo(0.6 - s * 2, 0);
  ctx.stroke();
}

/** Tunic in the realm's colour, head and helmet. */
function body(ctx: CanvasRenderingContext2D, col: string): void {
  ctx.fillStyle = col;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(-2.6, -4); ctx.lineTo(2.6, -4); ctx.lineTo(1.9, -10.2); ctx.lineTo(-1.9, -10.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = SKIN;
  ctx.beginPath();
  ctx.arc(0, -12.2, 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = STEEL; // helmet
  ctx.beginPath();
  ctx.arc(0, -12.6, 2.2, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function spear(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.strokeStyle = WOOD;
  ctx.lineWidth = 1.1;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  ctx.fillStyle = STEEL;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.moveTo(x1, y1 - 3); ctx.lineTo(x1 + 1.1, y1 + 0.4); ctx.lineTo(x1 - 1.1, y1 + 0.4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function shield(ctx: CanvasRenderingContext2D, x: number, y: number, col: string): void {
  ctx.fillStyle = TOKEN;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.ellipse(x, y, 2.3, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.ellipse(x, y, 1.1, 1.8, 0, 0, Math.PI * 2);
  ctx.fill();
}

function horseman(ctx: CanvasRenderingContext2D, col: string, phase: number): void {
  const s = Math.sin(phase * 1.4), bob = Math.abs(Math.cos(phase * 1.4)) * 1;
  ctx.translate(0, -bob);
  ctx.strokeStyle = HORSE;
  ctx.lineWidth = 1.3;
  ctx.beginPath(); // four legs, front and back pairs swinging against each other
  ctx.moveTo(-3.6, -4); ctx.lineTo(-3.6 + s * 1.6, 0);
  ctx.moveTo(-2.4, -4); ctx.lineTo(-2.4 - s * 1.6, 0);
  ctx.moveTo(2.6, -4); ctx.lineTo(2.6 - s * 1.6, 0);
  ctx.moveTo(3.8, -4); ctx.lineTo(3.8 + s * 1.6, 0);
  ctx.stroke();
  ctx.fillStyle = HORSE;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.ellipse(0, -5.6, 5, 2.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath(); // neck and head
  ctx.moveTo(3.2, -6.6); ctx.lineTo(5.6, -10.4); ctx.lineTo(7.6, -9.6); ctx.lineTo(5.4, -5.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = col; // saddle cloth
  ctx.fillRect(-2.2, -7.6, 3.6, 3);
  ctx.translate(-0.4, -6.4); // rider
  ctx.fillStyle = col;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(-1.8, 0); ctx.lineTo(1.8, 0); ctx.lineTo(1.4, -4.6); ctx.lineTo(-1.4, -4.6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = SKIN;
  ctx.beginPath(); ctx.arc(0, -6.4, 1.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = STEEL;
  ctx.beginPath(); ctx.arc(0, -6.8, 2, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
  spear(ctx, -2, 1, 9, -7); // couched lance
}

function ram(ctx: CanvasRenderingContext2D, col: string, phase: number): void {
  const spin = phase * 0.9;
  ctx.fillStyle = WOOD;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.9;
  ctx.beginPath(); // roofed frame
  ctx.moveTo(-6, -3); ctx.lineTo(6, -3); ctx.lineTo(4, -9); ctx.lineTo(-4, -9);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.fillRect(-3, -8, 6, 2.2);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(3, -4.8); ctx.lineTo(8.5, -4.8); ctx.stroke(); // the ram's beam
  for (const wx of [-3.6, 3.6]) {
    ctx.fillStyle = TOKEN;
    ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.arc(wx, -1.8, 1.9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(wx + Math.cos(spin) * 1.9, -1.8 + Math.sin(spin) * 1.9);
    ctx.lineTo(wx - Math.cos(spin) * 1.9, -1.8 - Math.sin(spin) * 1.9);
    ctx.stroke();
  }
}

/** The soldier at the front who carries the realm's banner with the troop emblem on it. */
function bearer(ctx: CanvasRenderingContext2D, unit: UnitType, col: string, phase: number): void {
  ctx.save();
  if (unit === 'cavalry') {
    horseman(ctx, col, phase);
  } else {
    const s = Math.sin(phase), bob = Math.abs(Math.cos(phase)) * 0.8;
    ctx.translate(0, -bob);
    legs(ctx, s);
    body(ctx, col);
  }
  ctx.restore();
  // Pole and swallow-tail flag, swaying a little.
  const sway = Math.sin(phase * 0.7) * 1.2;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(-1.5, -2); ctx.lineTo(-1.5, -32); ctx.stroke();
  ctx.fillStyle = col;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-1.5, -32);
  ctx.quadraticCurveTo(8, -33 + sway, 17, -32 + sway);
  ctx.lineTo(13, -25.5 + sway * 0.6);
  ctx.lineTo(17, -19 + sway);
  ctx.quadraticCurveTo(8, -20 + sway, -1.5, -19);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.save();
  ctx.translate(6.6, -25.6 + sway * 0.5);
  ctx.fillStyle = TOKEN;
  ctx.beginPath(); ctx.arc(0, 0, 4.6, 0, Math.PI * 2); ctx.fill();
  emblem(ctx, unit, 4.2);
  ctx.restore();
  ctx.fillStyle = '#e0b860'; // gilded finial
  ctx.beginPath(); ctx.arc(-1.5, -33.2, 1.5, 0, Math.PI * 2); ctx.fill();
}

/** Tiny troop emblem on the banner. */
function emblem(ctx: CanvasRenderingContext2D, unit: UnitType, r: number): void {
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  switch (unit) {
    case 'cavalry':
      ctx.moveTo(-r * 0.35, r * 0.55); ctx.lineTo(-r * 0.2, -r * 0.2); ctx.lineTo(r * 0.1, -r * 0.55);
      ctx.lineTo(r * 0.55, -r * 0.05); ctx.lineTo(r * 0.3, r * 0.1); ctx.lineTo(r * 0.05, -r * 0.05); ctx.lineTo(r * 0.2, r * 0.55);
      ctx.closePath();
      ctx.fill();
      return;
    case 'archers':
      ctx.arc(-r * 0.15, 0, r * 0.55, -Math.PI * 0.4, Math.PI * 0.4);
      ctx.moveTo(-r * 0.55, 0); ctx.lineTo(r * 0.55, 0);
      break;
    case 'siege':
      ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2);
      ctx.moveTo(-r * 0.5, 0); ctx.lineTo(r * 0.5, 0); ctx.moveTo(0, -r * 0.5); ctx.lineTo(0, r * 0.5);
      break;
    default:
      ctx.moveTo(-r * 0.5, r * 0.5); ctx.lineTo(r * 0.5, -r * 0.5);
      ctx.moveTo(-r * 0.45, r * 0.1); ctx.lineTo(-r * 0.1, r * 0.45);
  }
  ctx.stroke();
}

/** Little bright sparks in front of the squad where it meets the enemy. */
function sparks(ctx: CanvasRenderingContext2D, t: number, seed: number, power: number): void {
  const step = Math.floor(t / 70);
  const count = Math.round(3 * power);
  ctx.lineWidth = 1.2;
  for (let i = 0; i < count; i++) {
    const h = hash(step * 31 + i * 7 + Math.floor(seed * 100));
    const a = h * Math.PI * 2;
    const r0 = 2 + hash(h * 977) * 3 * power;
    const len = 2 + hash(h * 131) * 3 * power;
    const cx = 9, cy = -7;
    ctx.strokeStyle = i % 2 ? 'rgba(255,240,200,0.95)' : 'rgba(255,190,80,0.95)';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len));
    ctx.stroke();
  }
}

function hash(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/** Troops still marching, with a strength bar along the bottom of the counter. */
function counter(ctx: CanvasRenderingContext2D, x: number, y: number, sq: Squad, bar = true): void {
  const text = formatTroops(sq.troops);
  ctx.font = '700 12px "Alegreya Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = Math.max(30, ctx.measureText(text).width + 12);
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 8, w, bar ? 19 : 16, 5);
  ctx.fillStyle = 'rgba(28,25,20,0.92)';
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = sq.col;
  ctx.stroke();
  ctx.fillStyle = '#efe6d2';
  ctx.fillText(text, x, y + 0.5);
  if (!bar) return;
  const bw = w - 6, k = Math.max(0, Math.min(1, sq.strength));
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(x - bw / 2, y + 7, bw, 2.5);
  ctx.fillStyle = k > 0.6 ? '#8cc265' : k > 0.3 ? '#e0b860' : '#d8573f';
  ctx.fillRect(x - bw / 2, y + 7, bw * k, 2.5);
}

/** Crossed swords over the fight and a bar: attacker's colour on the left, defender's on the right. */
function battle(ctx: CanvasRenderingContext2D, x: number, y: number, sq: Squad, t: number): void {
  const f = sq.fight!;
  const pulse = 1 + Math.sin(t * 0.008) * 0.06;
  ctx.save();
  ctx.translate(x, y);
  ctx.save();
  ctx.scale(pulse, pulse);
  ctx.beginPath();
  ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(28,25,20,0.92)';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#e0b860';
  ctx.stroke();
  ctx.lineCap = 'round';
  for (const s of [1, -1]) { // two swords crossing
    ctx.strokeStyle = '#efe6d2';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(-5 * s, 5); ctx.lineTo(5 * s, -5); ctx.stroke();
    ctx.strokeStyle = '#e0b860';
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(-5.6 * s, 2.2); ctx.lineTo(-2.2 * s, 5.6); ctx.stroke();
  }
  ctx.restore();
  if (f.share !== null) {
    const bw = 34, k = Math.max(0.06, Math.min(0.94, f.share));
    ctx.beginPath();
    ctx.roundRect(-bw / 2 - 1.5, 11, bw + 3, 7, 3.5);
    ctx.fillStyle = 'rgba(28,25,20,0.92)';
    ctx.fill();
    ctx.fillStyle = sq.col;
    ctx.fillRect(-bw / 2, 12.5, bw * k, 4);
    ctx.fillStyle = f.foe;
    ctx.fillRect(-bw / 2 + bw * k, 12.5, bw * (1 - k), 4);
    ctx.fillStyle = 'rgba(255,248,230,0.9)';
    ctx.fillRect(-bw / 2 + bw * k - 0.75, 11.5, 1.5, 6);
  }
  ctx.restore();
}

export function formatTroops(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export interface ShipSprite {
  x: number;
  y: number;
  dir: number;
  col: string;
  troops: number;
  seed: number;
}

/** A small sailing ship in the realm's colours, rocking on the waves, with the troops on board. */
export function drawShip(ctx: CanvasRenderingContext2D, sh: ShipSprite, t: number): void {
  const rock = Math.sin(t * 0.004 + sh.seed) * 0.06;
  const bob = Math.sin(t * 0.005 + sh.seed * 2) * 0.8;
  ctx.save();
  ctx.translate(sh.x, sh.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Wake: two pale lines trailing behind.
  ctx.strokeStyle = 'rgba(240,246,250,0.55)';
  ctx.lineWidth = 1.2;
  for (const k of [1, -1]) {
    ctx.beginPath();
    ctx.moveTo(-9 * sh.dir, 3);
    ctx.quadraticCurveTo(-16 * sh.dir, 3 + k * 3, -24 * sh.dir, 3 + k * 6);
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(0, bob);
  ctx.rotate(rock);
  ctx.scale(sh.dir * SIZE, SIZE);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  ctx.fillStyle = WOOD; // hull
  ctx.beginPath();
  ctx.moveTo(-10, -2); ctx.lineTo(10, -2); ctx.quadraticCurveTo(9, 3, 5, 4); ctx.lineTo(-7, 4); ctx.quadraticCurveTo(-10, 2, -10, -2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = sh.col; // stripe along the hull
  ctx.fillRect(-8.5, -1, 17, 1.6);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.3;
  ctx.beginPath(); ctx.moveTo(0, -2); ctx.lineTo(0, -19); ctx.stroke(); // mast
  ctx.fillStyle = sh.col; // square sail, bellied by the wind
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(-6, -17); ctx.lineTo(6, -17); ctx.quadraticCurveTo(8, -11, 6, -5); ctx.lineTo(-6, -5); ctx.quadraticCurveTo(-4, -11, -6, -17);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = TOKEN; // emblem disc on the sail
  ctx.beginPath(); ctx.arc(0.5, -11, 2.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e0b860';
  ctx.beginPath(); ctx.moveTo(0, -19); ctx.lineTo(4, -20.5); ctx.lineTo(0, -22); ctx.closePath(); ctx.fill(); // pennant
  ctx.restore();
  counter(ctx, 0, 18, { x: 0, y: 0, dir: sh.dir, col: sh.col, unit: 'infantry', troops: sh.troops, strength: 1, fight: null, burst: -1, seed: 0 }, false);
  ctx.restore();
}
