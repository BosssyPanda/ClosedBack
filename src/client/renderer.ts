import { LAND } from '../game/map';
import { buildBaseLayers } from './basemap';
import type { Palette } from './palette';
import type { ClientState } from './state';

let INK = '#111827';
let TOKEN = '#ffffff';

export interface Camera { x: number; y: number; zoom: number } // x,y = map tile at screen centre; zoom = px per tile

/** Draws the base map, territory washes, buildings, riders and labels on one canvas. */
export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private paper: HTMLCanvasElement;
  private sea: HTMLCanvasElement;
  private terr: HTMLCanvasElement;
  private terrCtx: CanvasRenderingContext2D;
  private terrImg: ImageData;
  private terrPix: Uint32Array;
  private lastPaint = 0;
  private labels: { id: number; x: number; y: number; n: number; stale: boolean }[] = [];
  private ages: { x: number; y: number; age: number }[] = [];
  cam: Camera;
  hover = -1;
  flash: { tile: number; until: number } | null = null;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, private s: ClientState, private pal: Palette) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    const base = buildBaseLayers(s.map, pal);
    this.paper = base.paper;
    this.sea = base.sea;
    INK = pal.ink;
    TOKEN = pal.token;
    this.terr = document.createElement('canvas');
    this.terr.width = s.map.width;
    this.terr.height = s.map.height;
    this.terrCtx = this.terr.getContext('2d')!;
    this.terrImg = this.terrCtx.createImageData(s.map.width, s.map.height);
    this.terrPix = new Uint32Array(this.terrImg.data.buffer);
    this.cam = { x: s.map.width / 2, y: s.map.height / 2, zoom: 2 };
    this.resize();
    this.fit();
  }

  setPalette(pal: Palette): void {
    this.pal = pal;
    const base = buildBaseLayers(this.s.map, pal);
    this.paper = base.paper;
    this.sea = base.sea;
    INK = pal.ink;
    TOKEN = pal.token;
    this.s.territoryDirty = true;
  }

  resize(): void {
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(window.innerWidth * this.dpr);
    this.canvas.height = Math.round(window.innerHeight * this.dpr);
  }

  fit(): void {
    const m = this.s.map;
    this.cam.zoom = Math.min(window.innerWidth / m.width, window.innerHeight / m.height) * 0.98;
    this.cam.x = m.width / 2;
    this.cam.y = m.height / 2;
  }

  screenToTile(sx: number, sy: number): number {
    const m = this.s.map;
    const x = Math.floor(this.cam.x + (sx - window.innerWidth / 2) / this.cam.zoom);
    const y = Math.floor(this.cam.y + (sy - window.innerHeight / 2) / this.cam.zoom);
    return m.inside(x, y) ? m.tile(x, y) : -1;
  }

  tileToScreen(t: number): [number, number] {
    const m = this.s.map;
    return [
      (m.x(t) + 0.5 - this.cam.x) * this.cam.zoom + window.innerWidth / 2,
      (m.y(t) + 0.5 - this.cam.y) * this.cam.zoom + window.innerHeight / 2,
    ];
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const before = [this.cam.x + (sx - window.innerWidth / 2) / this.cam.zoom, this.cam.y + (sy - window.innerHeight / 2) / this.cam.zoom];
    const minZoom = Math.min(window.innerWidth / this.s.map.width, window.innerHeight / this.s.map.height) * 0.8;
    this.cam.zoom = Math.min(24, Math.max(minZoom, this.cam.zoom * factor));
    this.cam.x = before[0] - (sx - window.innerWidth / 2) / this.cam.zoom;
    this.cam.y = before[1] - (sy - window.innerHeight / 2) / this.cam.zoom;
    this.clampCam();
  }

  pan(dx: number, dy: number): void {
    this.cam.x -= dx / this.cam.zoom;
    this.cam.y -= dy / this.cam.zoom;
    this.clampCam();
  }

  centerOn(t: number): void {
    this.cam.x = this.s.map.x(t) + 0.5;
    this.cam.y = this.s.map.y(t) + 0.5;
    if (this.cam.zoom < 4) this.cam.zoom = 4;
    this.clampCam();
  }

  private clampCam(): void {
    this.cam.x = Math.min(this.s.map.width, Math.max(0, this.cam.x));
    this.cam.y = Math.min(this.s.map.height, Math.max(0, this.cam.y));
  }

  /** Repaints the territory washes from what the player knows. */
  private paintTerritory(): void {
    const s = this.s, m = s.map, w = m.width, pal = this.pal;
    const pix = this.terrPix;
    const [ur, ug, ub, ua] = pal.unexplored;
    const mixTo = pal.staleMix;
    const sums = new Map<number, { x: number; y: number; n: number; live: number }>();
    const cell = 24;
    const cellsX = Math.ceil(m.width / cell);
    const ageSum = new Float64Array(cellsX * Math.ceil(m.height / cell));
    const ageN = new Uint32Array(ageSum.length);
    for (let t = 0; t < m.size; t++) {
      if (m.terrain[t] !== LAND) { pix[t] = 0; continue; }
      const tm = s.time[t];
      if (tm < 0) { pix[t] = rgba(ur, ug, ub, ua); continue; } // never seen
      const o = s.owner[t];
      if (o === 0) { pix[t] = 0; continue; }
      const p = s.players.get(o);
      if (!p) { pix[t] = 0; continue; }
      const x = t % w, y = (t / w) | 0;
      let border = false;
      if (x > 0 && m.terrain[t - 1] === LAND && s.owner[t - 1] !== o) border = true;
      else if (x < w - 1 && m.terrain[t + 1] === LAND && s.owner[t + 1] !== o) border = true;
      else if (t >= w && m.terrain[t - w] === LAND && s.owner[t - w] !== o) border = true;
      else if (t < m.size - w && m.terrain[t + w] === LAND && s.owner[t + w] !== o) border = true;
      const live = s.live[t] === 1;
      let { r, g, b } = p.rgb;
      let a: number;
      if (live) {
        a = border ? pal.liveBorder : pal.live;
      } else {
        // Old news keeps the owner's colour but grows paler with age.
        const age = Math.min(120, (s.tick - tm) / 10);
        const fade = age / 120;
        const mix = Math.min(0.85, pal.staleLift + 0.25 * fade);
        r = r * (1 - mix) + mixTo[0] * mix; g = g * (1 - mix) + mixTo[1] * mix; b = b * (1 - mix) + mixTo[2] * mix;
        a = (border ? pal.staleBorder : pal.stale) - pal.staleOld * fade;
        const c = Math.floor(x / cell) + Math.floor(y / cell) * cellsX;
        ageSum[c] += (s.tick - tm) / 10;
        ageN[c]++;
      }
      if (border) {
        if (pal.border === 'darken') { r *= 0.62; g *= 0.62; b *= 0.62; }
        else { r = r + (255 - r) * 0.45; g = g + (255 - g) * 0.45; b = b + (255 - b) * 0.45; }
      }
      pix[t] = rgba(r, g, b, a);
      let e = sums.get(o);
      if (!e) { e = { x: 0, y: 0, n: 0, live: 0 }; sums.set(o, e); }
      e.x += x; e.y += y; e.n++;
      if (live) e.live++;
    }
    this.terrCtx.putImageData(this.terrImg, 0, 0);
    this.labels = [...sums].filter(([, e]) => e.n >= 30).map(([id, e]) => ({ id, x: e.x / e.n + 0.5, y: e.y / e.n + 0.5, n: e.n, stale: e.live < e.n / 2 }));
    this.ages = [];
    for (let c = 0; c < ageN.length; c++) {
      if (ageN[c] < 120) continue;
      const age = ageSum[c] / ageN[c];
      if (age < 15) continue;
      this.ages.push({ x: (c % cellsX + 0.5) * cell, y: (Math.floor(c / cellsX) + 0.5) * cell, age });
    }
    this.s.territoryDirty = false;
    this.lastPaint = performance.now();
  }

  draw(): void {
    const s = this.s, ctx = this.ctx, cam = this.cam;
    if (s.territoryDirty || performance.now() - this.lastPaint > 1000) this.paintTerritory();
    const W = window.innerWidth, H = window.innerHeight;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.pal.ui['--bg'];
    ctx.fillRect(0, 0, W, H);
    const ox = W / 2 - cam.x * cam.zoom, oy = H / 2 - cam.y * cam.zoom;
    const mw = s.map.width * cam.zoom, mh = s.map.height * cam.zoom;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.paper, ox, oy, mw, mh);
    ctx.globalCompositeOperation = this.pal.blend;
    ctx.imageSmoothingEnabled = cam.zoom < 6;
    ctx.drawImage(this.terr, ox, oy, mw, mh);
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.sea, ox, oy, mw, mh);

    const toS = (x: number, y: number): [number, number] => [ox + x * cam.zoom, oy + y * cam.zoom];
    const tileS = (t: number) => toS(s.map.x(t) + 0.5, s.map.y(t) + 0.5);

    // Live sight: dashed ink circles around our capital and watchtowers.
    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.6;
    for (const src of s.sightSources) {
      const [x, y] = tileS(src.tile);
      ctx.beginPath();
      ctx.arc(x, y, src.radius * cam.zoom, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // How old the news is, written on faded areas.
    if (cam.zoom >= 3.2) {
      ctx.font = `500 12px ${this.pal.mapFont}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = INK;
      ctx.globalAlpha = 0.7;
      for (const a of this.ages) {
        const [x, y] = toS(a.x, a.y);
        if (x < -40 || y < -20 || x > W + 40 || y > H + 20) continue;
        ctx.fillText(`news ${formatShortAge(a.age)} old`, x, y);
      }
      ctx.globalAlpha = 1;
    }

    // Buildings.
    for (const b of s.buildings) {
      const [x, y] = tileS(b.tile);
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      const p = s.players.get(b.owner);
      const col = p ? p.color : '#888';
      const size = Math.max(7, Math.min(16, cam.zoom * 2.4));
      if (b.type === 'tower') drawTower(ctx, x, y, size, col);
      else drawCity(ctx, x, y, size, col);
    }
    // Our capital.
    if (s.me && s.me.capital >= 0) {
      const [x, y] = tileS(s.me.capital);
      drawStar(ctx, x, y - Math.max(9, Math.min(18, cam.zoom * 2.6)), Math.max(6, Math.min(11, cam.zoom * 1.6)));
    }

    // Riders on their way to our capital.
    const now = s.smoothTick();
    for (const r of s.riders) {
      const f = Math.min(1, Math.max(0, (now - r.departTick) / (r.arriveTick - r.departTick)));
      const [x0, y0] = tileS(r.from), [x1, y1] = tileS(r.to);
      const x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f;
      ctx.save();
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = INK;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x, y); ctx.stroke();
      ctx.restore();
      drawRider(ctx, x, y, Math.atan2(y1 - y0, x1 - x0), s.players.get(s.you)?.color ?? '#1f6feb');
    }

    // Names on known territory.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const l of this.labels) {
      const p = s.players.get(l.id);
      if (!p) continue;
      const size = Math.min(22, Math.max(11, Math.sqrt(l.n) * cam.zoom * 0.12));
      if (size < 11.5 && p.kind === 'tribe') continue;
      const [x, ly] = toS(l.x, l.y);
      const y = ly + size * 0.9; // sit below the capital or city icon
      ctx.font = `${p.kind === 'tribe' ? 500 : 700} ${Math.round(size)}px ${this.pal.mapFont}`;
      ctx.lineWidth = 3.5;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = this.pal.labelStroke;
      ctx.fillStyle = this.pal.labelFill;
      ctx.globalAlpha = l.stale ? 0.75 : 1;
      const text = l.id === s.you ? 'Your realm' : p.name;
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    }
    ctx.globalAlpha = 1;

    // Hover and flash rings.
    if (this.hover >= 0) {
      const [x, y] = tileS(this.hover);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      const r = Math.max(4, cam.zoom * 0.8);
      ctx.strokeRect(x - r, y - r, r * 2, r * 2);
    }
    if (this.flash && performance.now() < this.flash.until) {
      const [x, y] = tileS(this.flash.tile);
      const k = (this.flash.until - performance.now()) / 1500;
      ctx.strokeStyle = `rgba(160,40,20,${k})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, 12 + (1 - k) * 30, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function formatShortAge(sec: number): string {
  if (sec < 60) return `${Math.round(sec / 5) * 5} s`;
  return `${Math.round(sec / 60)} min`;
}

function rgba(r: number, g: number, b: number, a: number): number {
  return ((Math.round(a * 255) & 255) << 24) | ((Math.round(b) & 255) << 16) | ((Math.round(g) & 255) << 8) | (Math.round(r) & 255);
}

function drawCity(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, col: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = col;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(-s * 0.5, s * 0.35);
  ctx.lineTo(-s * 0.5, -s * 0.1);
  ctx.lineTo(-s * 0.15, -s * 0.45);
  ctx.lineTo(s * 0.15, -s * 0.1);
  ctx.lineTo(s * 0.15, -s * 0.3);
  ctx.lineTo(s * 0.5, -s * 0.3);
  ctx.lineTo(s * 0.5, s * 0.35);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawTower(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, col: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = col;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.3;
  const w = s * 0.32;
  ctx.beginPath();
  ctx.moveTo(-w, s * 0.5);
  ctx.lineTo(-w * 0.8, -s * 0.45);
  ctx.lineTo(-w * 1.15, -s * 0.45);
  ctx.lineTo(-w * 1.15, -s * 0.7);
  ctx.lineTo(w * 1.15, -s * 0.7);
  ctx.lineTo(w * 1.15, -s * 0.45);
  ctx.lineTo(w * 0.8, -s * 0.45);
  ctx.lineTo(w, s * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = '#e8b931';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.3;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** A small rider token: horse and flag, facing where it rides. */
function drawRider(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, flag: string): void {
  ctx.save();
  ctx.translate(x, y);
  const flip = Math.cos(angle) < 0 ? -1 : 1;
  ctx.scale(flip, 1);
  ctx.fillStyle = TOKEN;
  ctx.strokeStyle = flag;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.beginPath(); // horse body, neck and head
  ctx.ellipse(-0.5, 1.5, 4.2, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(2.5, 0.5); ctx.lineTo(4.8, -3.2); ctx.lineTo(6.2, -2.6); ctx.lineTo(4.2, 1.2);
  ctx.fill();
  ctx.fillRect(-4, 3, 1, 3); ctx.fillRect(-2, 3, 1, 3); ctx.fillRect(1.5, 3, 1, 3); ctx.fillRect(3, 3, 1, 3);
  ctx.beginPath(); // rider
  ctx.arc(-0.5, -2.6, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = flag;
  ctx.lineWidth = 1.2;
  ctx.beginPath(); // pennant
  ctx.moveTo(-2, -2); ctx.lineTo(-3, -8);
  ctx.stroke();
  ctx.fillStyle = flag;
  ctx.beginPath();
  ctx.moveTo(-3, -8); ctx.lineTo(-6.5, -7); ctx.lineTo(-2.7, -5.8);
  ctx.fill();
  ctx.restore();
}
