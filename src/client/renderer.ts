import { LAND } from '../game/map';
import type { PlayerInfo, UnitType } from '../game/protocol';
import { BaseLayers, buildBaseLayers, makeCanvas, Relief, RELIEF_SCALE } from './basemap';
import { MapGL } from './mapgl';
import { TerrainMarks } from './terrain';
import type { Palette } from './palette';
import { formatAge, formatNumber, type ClientState, type Rgb } from './state';
import { timed } from './perf';
import { BURST_MS, drawShip, drawSquad, setArmyColours, type Squad } from './armies';

let INK = '#1e1914';
let TOKEN = '#efe6cf';

export interface Camera { x: number; y: number; zoom: number } // x,y = map tile at screen centre; zoom = px per tile

interface Acc { n: number; sx: number; sy: number; sxx: number; syy: number; sxy: number; live: number }

/** A country name laid along a gentle curve through its land: v = a·u² + b·u + c in the label's own axes. */
interface CurvedLabel {
  id: number; text: string; kind: string; stale: boolean;
  mx: number; my: number; ex: number; ey: number; a: number; b: number; c: number;
  size: number; // font size in tiles
  ems: number[]; // advance of each letter, in font sizes
  /** The name drawn once at one font size; each frame only copies it (drawing letters every frame was slow). */
  sprite?: { q: number; dpr: number; c: HTMLCanvasElement; x: number; y: number; w: number; h: number };
}

/** Font sizes are rounded to steps of about 12%, so a name is redrawn only when the zoom moves a step. */
function quantize(px: number): number {
  return Math.pow(2, Math.round(Math.log2(px) * 6) / 6);
}

const LETTER_GAP = 0.14; // extra space between letters, in font sizes
const LABEL_FONT_PX = 100;

/** Draws the atlas map: land, hill shading, territory, glowing borders, sea, mist, markers and names. */
export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private overlay: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base: BaseLayers;
  /** The map drawn on the GPU (smooth at any zoom); null = the older 2D drawing. */
  private glmap: MapGL | null;
  private glUploaded = 0;
  private cpuStale = true;
  // Tile-sized layers rebuilt from what the player knows.
  private terr: HTMLCanvasElement;
  private terrCtx: CanvasRenderingContext2D;
  private terrImg: ImageData;
  private terrPix: Uint32Array;
  private edge: HTMLCanvasElement;
  private edgeCtx: CanvasRenderingContext2D;
  private edgeImg: ImageData;
  private edgePix: Uint32Array;
  private fog: HTMLCanvasElement;
  private fogCtx: CanvasRenderingContext2D;
  private fogImg: ImageData;
  private fogPix: Uint32Array;
  // Softened versions at RELIEF_SCALE.
  private glow: HTMLCanvasElement;
  private glowCtx: CanvasRenderingContext2D;
  private mist: HTMLCanvasElement;
  private mistCtx: CanvasRenderingContext2D;
  private lastPaint = 0;
  private lastFx = 0;
  private lastLabels = 0;
  private labels: CurvedLabel[] = [];
  private emCache = new Map<string, number[]>();
  private compIds: Int32Array | null = null;
  private compQueue: Int32Array | null = null;
  private ages: { x: number; y: number; age: number }[] = [];
  private icons = new Map<string, HTMLCanvasElement>();
  private marks: TerrainMarks;
  private overlayKey = '';
  /** Marches as drawn: smoothed head position (tiles), facing, most troops seen, last troops, last heavy loss. */
  private marches = new Map<string, { x: number; y: number; dir: number; max: number; last: number; burstAt: number; seen: number }>();
  private lastAnim = 0;
  private lastFrame = 0;
  private miniKey = '';
  cam: Camera;
  hover = -1;
  /** The realm that leads on land (as far as our news tells us): it gets a crown over its name. */
  leader = 0;
  flash: { tile: number; until: number } | null = null;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, private s: ClientState, private pal: Palette, relief: Relief | null) {
    this.canvas = canvas;
    this.base = timed('base', () => buildBaseLayers(s.map, pal, relief));
    this.glmap = new URLSearchParams(location.search).has('map2d') ? null : timed('glinit', () => MapGL.create(canvas, s, this.base, pal));
    // Without WebGL the whole map is drawn in 2D on the overlay canvas (it sits on top; clicks
    // still reach the map canvas below it).
    this.overlay = overlay;
    this.ctx = overlay.getContext('2d')!;
    INK = pal.ink;
    TOKEN = pal.token;
    setArmyColours(pal.ink, pal.token);
    const w = s.map.width, h = s.map.height;
    [this.terr, this.terrCtx] = makeCanvas(w, h);
    this.terrImg = this.terrCtx.createImageData(w, h);
    this.terrPix = new Uint32Array(this.terrImg.data.buffer);
    [this.edge, this.edgeCtx] = makeCanvas(w, h);
    this.edgeImg = this.edgeCtx.createImageData(w, h);
    this.edgePix = new Uint32Array(this.edgeImg.data.buffer);
    [this.fog, this.fogCtx] = makeCanvas(w, h);
    this.fogImg = this.fogCtx.createImageData(w, h);
    this.fogPix = new Uint32Array(this.fogImg.data.buffer);
    [this.glow, this.glowCtx] = makeCanvas(w * RELIEF_SCALE, h * RELIEF_SCALE);
    [this.mist, this.mistCtx] = makeCanvas(w * RELIEF_SCALE, h * RELIEF_SCALE);
    this.marks = new TerrainMarks(s.map);
    this.cam = { x: w / 2, y: h / 2, zoom: 2 };
    this.resize();
    this.fit();
  }

  resize(): void {
    this.dpr = window.devicePixelRatio || 1;
    for (const c of new Set([this.canvas, this.overlay])) {
      c.width = Math.round(window.innerWidth * this.dpr);
      c.height = Math.round(window.innerHeight * this.dpr);
    }
  }

  /** Frees the GPU textures before a new map's renderer takes the canvas. */
  destroy(): void {
    this.glmap?.destroy();
    this.glmap = null;
  }

  get usesGpu(): boolean {
    return this.glmap !== null;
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

  /** Moves the view to a map position (in tiles) without changing the zoom. */
  lookAt(x: number, y: number): void {
    this.cam.x = x;
    this.cam.y = y;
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

  /**
   * Repaints territory from what the player knows: for the minimap, the news-age notes and the
   * names. Without WebGL it also paints the border glow and mist that the GPU map draws itself.
   */
  private paintTerritory(): void {
    const s = this.s, m = s.map, w = m.width, pal = this.pal, full = !this.glmap;
    const pix = this.terrPix, edge = this.edgePix, fog = this.fogPix;
    const glowYou = rgba(pal.glowYou[0], pal.glowYou[1], pal.glowYou[2], 1);
    // Minimap: land never seen keeps its painted colour under a light veil, as on the main map.
    const mistPx = rgba(pal.mist[0], pal.mist[1], pal.mist[2], Math.min(0.9, pal.mistAlpha + 0.12));
    const mixTo = pal.staleMix;
    const cell = 36;
    const cellsX = Math.ceil(m.width / cell);
    const ageSum = new Float64Array(cellsX * Math.ceil(m.height / cell));
    const ageN = new Uint32Array(ageSum.length);
    // Colours by owner id, looked up once (a Map lookup per tile was a third of the time).
    const maxId = Math.max(1, ...s.players.keys());
    const lut = new Array<(PlayerInfo & { rgb: Rgb }) | undefined>(maxId + 1);
    for (const [id, p] of s.players) lut[id] = p;
    for (let t = 0; t < m.size; t++) {
      edge[t] = 0;
      fog[t] = 0;
      if (m.terrain[t] !== LAND) { pix[t] = 0; continue; }
      const tm = s.time[t];
      if (tm < 0) { pix[t] = 0; fog[t] = full ? 0xff000000 : mistPx; continue; } // never seen: mist
      const o = s.owner[t];
      if (o === 0) { pix[t] = 0; continue; }
      const p = lut[o];
      if (!p) { pix[t] = 0; continue; }
      const x = t % w, y = (t / w) | 0;
      let border = false;
      if (x > 0 && m.terrain[t - 1] === LAND && s.owner[t - 1] !== o) border = true;
      else if (x < w - 1 && m.terrain[t + 1] === LAND && s.owner[t + 1] !== o) border = true;
      else if (t >= w && m.terrain[t - w] === LAND && s.owner[t - w] !== o) border = true;
      else if (t < m.size - w && m.terrain[t + w] === LAND && s.owner[t + w] !== o) border = true;
      // Our own land is always bright (Cindy, 13 Dec 2026); others fade with the age of the news.
      const live = s.live[t] === 1 || o === s.you;
      let { r, g, b } = p.rgb;
      let a: number;
      if (live) {
        a = border ? 0.95 : p.kind === 'tribe' ? pal.liveTribe : pal.live;
      } else {
        // Old news keeps the owner's colour but grows paler with age.
        const age = Math.min(120, (s.tick - tm) / 10);
        const fade = age / 120;
        const mix = Math.min(0.85, pal.staleLift + 0.28 * fade);
        r = r * (1 - mix) + mixTo[0] * mix; g = g * (1 - mix) + mixTo[1] * mix; b = b * (1 - mix) + mixTo[2] * mix;
        a = (border ? 0.8 : pal.stale) - pal.staleOld * fade;
        const c = Math.floor(x / cell) + Math.floor(y / cell) * cellsX;
        ageSum[c] += (s.tick - tm) / 10;
        ageN[c]++;
      }
      if (border) {
        const k = pal.borderDarken;
        if (full) {
          if (o === s.you) edge[t] = glowYou;
          else if (p.kind === 'country') edge[t] = rgba(r + (255 - r) * 0.5, g + (255 - g) * 0.5, b + (255 - b) * 0.5, live ? 0.75 : 0.4);
        }
        r *= k; g *= k; b *= k;
      }
      pix[t] = rgba(r, g, b, a);
    }
    this.terrCtx.putImageData(this.terrImg, 0, 0);
    this.fogCtx.putImageData(this.fogImg, 0, 0);
    const now = performance.now();
    if (full) {
      this.edgeCtx.putImageData(this.edgeImg, 0, 0);
      if (now - this.lastFx > 250) { timed('soften', () => this.softenLayers()); this.lastFx = now; }
    }
    if (now - this.lastLabels > 600) { timed('labelfit', () => this.computeLabels()); this.lastLabels = now; }
    this.ages = [];
    for (let c = 0; c < ageN.length; c++) {
      if (ageN[c] < 450) continue;
      const age = ageSum[c] / ageN[c];
      if (age < 15) continue;
      this.ages.push({ x: (c % cellsX + 0.5) * cell, y: (Math.floor(c / cellsX) + 0.5) * cell, age });
    }
    this.s.territoryDirty = false;
    this.lastPaint = now;
  }

  /** Blurs the border edges into a glow, and the unseen-land mask into soft mist. */
  private softenLayers(): void {
    const gw = this.glow.width, gh = this.glow.height;
    const g = this.glowCtx;
    g.clearRect(0, 0, gw, gh);
    g.imageSmoothingEnabled = true;
    g.filter = 'blur(3px)';
    g.drawImage(this.edge, 0, 0, gw, gh);
    g.filter = 'blur(0.8px)';
    g.drawImage(this.edge, 0, 0, gw, gh);
    g.filter = 'none';

    const mc = this.mistCtx;
    mc.globalCompositeOperation = 'source-over';
    mc.clearRect(0, 0, gw, gh);
    mc.imageSmoothingEnabled = true;
    mc.filter = 'blur(4px)';
    mc.drawImage(this.fog, 0, 0, gw, gh);
    mc.filter = 'none';
    mc.globalCompositeOperation = 'source-in';
    mc.drawImage(this.base.mistTexture, 0, 0);
    mc.globalCompositeOperation = 'source-over';
  }

  /**
   * Fits each realm's name along the long axis of its largest connected piece of land that the
   * player knows about (scattered old news must not stretch a name across other realms).
   */
  private computeLabels(): void {
    const s = this.s, m = s.map, w = m.width;
    const K = 7;
    // Largest connected piece per owner.
    const comp = this.compIds ?? (this.compIds = new Int32Array(m.size));
    comp.fill(-1);
    const queue = this.compQueue ?? (this.compQueue = new Int32Array(m.size));
    const best = new Map<number, { id: number; acc: Acc }>();
    let next = 0;
    for (let t0 = 0; t0 < m.size; t0++) {
      if (comp[t0] >= 0 || s.time[t0] < 0 || m.terrain[t0] !== LAND) continue;
      const o = s.owner[t0];
      if (o === 0) continue;
      const id = next++;
      const acc: Acc = { n: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, live: 0 };
      let head = 0, tail = 0;
      queue[tail++] = t0;
      comp[t0] = id;
      while (head < tail) {
        const t = queue[head++];
        const x = t % w, y = (t / w) | 0, cx = x + 0.5, cy = y + 0.5;
        acc.n++; acc.sx += cx; acc.sy += cy; acc.sxx += cx * cx; acc.syy += cy * cy; acc.sxy += cx * cy;
        if (s.live[t]) acc.live++;
        for (let j = 0; j < 4; j++) {
          const n = j === 0 ? (x > 0 ? t - 1 : -1) : j === 1 ? (x < w - 1 ? t + 1 : -1) : j === 2 ? t - w : t + w;
          if (n < 0 || n >= m.size || comp[n] >= 0 || s.time[n] < 0 || s.owner[n] !== o || m.terrain[n] !== LAND) continue;
          comp[n] = id;
          queue[tail++] = n;
        }
      }
      const b = best.get(o);
      if (!b || acc.n > b.acc.n) best.set(o, { id, acc });
    }
    interface Fit { id: number; comp: number; mx: number; my: number; ex: number; ey: number; half: number; bins: Float64Array; stale: boolean }
    const fits = new Map<number, Fit>();
    const byComp = new Map<number, Fit>();
    for (const [id, { id: cid, acc: e }] of best) {
      const p = s.players.get(id);
      if (!p || e.n < (p.kind === 'tribe' ? 30 : 20)) continue;
      const mx = e.sx / e.n, my = e.sy / e.n;
      const cxx = e.sxx / e.n - mx * mx, cyy = e.syy / e.n - my * my, cxy = e.sxy / e.n - mx * my;
      const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
      const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
      const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
      let th = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      // Round shapes read best with level text; long shapes follow their length.
      th *= Math.min(1, Math.max(0, (Math.sqrt(l1 / l2) - 1.15) / 0.6));
      th = Math.max(-1.1, Math.min(1.1, th));
      const ex = Math.cos(th), ey = Math.sin(th);
      const varU = cxx * ex * ex + 2 * cxy * ex * ey + cyy * ey * ey;
      const f: Fit = { id, comp: cid, mx, my, ex, ey, half: Math.max(2, Math.sqrt(3 * varU)), bins: new Float64Array(K * 3), stale: e.live < e.n / 2 };
      fits.set(id, f);
      byComp.set(cid, f);
    }
    for (let t = 0; t < m.size; t++) {
      if (comp[t] < 0) continue;
      const f = byComp.get(comp[t]);
      if (!f) continue;
      const dx = (t % w) + 0.5 - f.mx, dy = ((t / w) | 0) + 0.5 - f.my;
      const u = dx * f.ex + dy * f.ey, v = -dx * f.ey + dy * f.ex;
      const k = Math.min(K - 1, Math.max(0, Math.floor(((u + f.half) / (2 * f.half)) * K)));
      f.bins[k * 3]++; f.bins[k * 3 + 1] += v; f.bins[k * 3 + 2] += v * v;
    }
    const labels: CurvedLabel[] = [];
    const oldById = new Map(this.labels.map((l) => [l.id, l]));
    for (const f of fits.values()) {
      const p = s.players.get(f.id)!;
      // Weighted least squares for v = a·u² + b·u + c through the middle of each slice.
      const S = new Float64Array(5), T = new Float64Array(3);
      let used = 0, varW = 0, nW = 0;
      for (let k = 0; k < K; k++) {
        const n = f.bins[k * 3];
        if (n < 2) continue;
        used++;
        const u = -f.half + ((k + 0.5) * 2 * f.half) / K, v = f.bins[k * 3 + 1] / n;
        varW += f.bins[k * 3 + 2] - n * v * v; nW += n;
        let up = 1;
        for (let j = 0; j < 5; j++) { S[j] += n * up; if (j < 3) T[j] += n * up * v; up *= u; }
      }
      let a = 0, b = 0, c = 0;
      if (used >= 3) [c, b, a] = solve3(S, T);
      else if (nW) c = T[0] / S[0];
      a = Math.max(-0.24 / f.half, Math.min(0.24 / f.half, a));
      b = Math.max(-0.25, Math.min(0.25, b));
      const thick = 2 * Math.sqrt(3 * Math.max(0.5, varW / Math.max(1, nW)));
      const text = (f.id === s.you ? 'Your realm' : p.name).toUpperCase();
      const ems = this.letterEms(text);
      const emWidth = ems.reduce((x, y) => x + y, 0) + LETTER_GAP * (text.length - 1);
      let size = Math.min((1.6 * f.half) / emWidth, 0.62 * thick);
      if (p.kind === 'tribe') size *= 0.8;
      const label: CurvedLabel = { id: f.id, text, kind: p.kind, stale: f.stale, mx: f.mx, my: f.my, ex: f.ex, ey: f.ey, a, b, c, size, ems };
      // Shrink the name until it sits on the realm's own land; drop it if it never does.
      for (let tries = 0; tries < 5 && this.labelCover(label, comp, f.comp) < 0.8; tries++) label.size *= 0.75;
      if (this.labelCover(label, comp, f.comp) < 0.8) continue;
      // A name whose shape barely changed keeps its drawing (redrawing every name twice a second cost up to 41 ms).
      const old = oldById.get(f.id);
      if (old && old.text === label.text && Math.abs(old.size / label.size - 1) < 0.08 && Math.abs(old.ex * label.ey - old.ey * label.ex) < 0.06
        && Math.abs(old.a - label.a) * f.half * f.half < 0.5 && Math.abs(old.b - label.b) * f.half < 0.5 && Math.abs(old.c - label.c) < 0.6) {
        old.mx = label.mx; old.my = label.my; old.stale = label.stale;
        labels.push(old);
      } else labels.push(label);
    }
    // Draw order = priority when names collide: rival countries and players by size (their troops answer
    // "whom can I beat?"), then ours (our own numbers are in the dock), then tribes.
    const rank = (l: CurvedLabel) => (l.id === s.you ? 1 : l.kind === 'tribe' ? 2 : 0);
    labels.sort((x, y) => rank(x) - rank(y) || y.size - x.size);
    this.labels = labels;
  }

  /** Share of points under a label's letters (centre, top, bottom) that fall on the given piece of land. */
  private labelCover(l: CurvedLabel, comp: Int32Array, id: number): number {
    const m = this.s.map;
    const total = l.ems.reduce((x, y) => x + y, 0) + LETTER_GAP * (l.ems.length - 1);
    let u = (-total * l.size) / 2, hit = 0, n = 0;
    for (const em of l.ems) {
      const uc = u + (em * l.size) / 2;
      const v0 = l.a * uc * uc + l.b * uc + l.c;
      for (const dv of [-0.32, 0, 0.32]) {
        const v = v0 + dv * l.size;
        const x = Math.floor(l.mx + uc * l.ex - v * l.ey), y = Math.floor(l.my + uc * l.ey + v * l.ex);
        n++;
        if (m.inside(x, y) && comp[m.tile(x, y)] === id) hit++;
      }
      u += (em + LETTER_GAP) * l.size;
    }
    return n ? hit / n : 0;
  }

  private letterEms(text: string): number[] {
    let ems = this.emCache.get(text);
    if (!ems) {
      const ctx = this.ctx;
      ctx.font = `700 ${LABEL_FONT_PX}px ${this.pal.mapFont}`;
      ems = [...text].map((ch) => ctx.measureText(ch).width / LABEL_FONT_PX);
      this.emCache.set(text, ems);
    }
    return ems;
  }

  draw(): void {
    const s = this.s, ctx = this.ctx, cam = this.cam, pal = this.pal;
    const W = window.innerWidth, H = window.innerHeight;
    const ox = W / 2 - cam.x * cam.zoom, oy = H / 2 - cam.y * cam.zoom;
    const mw = s.map.width * cam.zoom, mh = s.map.height * cam.zoom;
    const nowMs = performance.now();
    if (this.glmap) {
      // The GPU gets the changed rows at most 15 times a second, and draws only when something
      // changed. Names, news ages and the minimap are worked out on the CPU a few times a second.
      if (s.territoryDirty && nowMs - this.glUploaded > 66) {
        const rows = s.takeDirtyRows();
        if (rows) timed('upload', () => this.glmap!.upload(rows));
        this.glUploaded = nowMs;
        s.territoryDirty = false;
        this.cpuStale = true;
      }
      if ((this.cpuStale && nowMs - this.lastPaint > 400) || nowMs - this.lastPaint > 1500) {
        const dirty = s.territoryDirty;
        timed('paint', () => this.paintTerritory());
        s.territoryDirty = dirty;
        this.cpuStale = false;
      }
      timed('gl', () => this.glmap!.draw(cam, W, H, this.dpr));
    } else if (s.territoryDirty || nowMs - this.lastPaint > 1000) {
      timed('paint', () => this.paintTerritory());
    }

    // The markers on top are drawn again only when something they show changed, or while something moves.
    const flashing = !!this.flash && nowMs < this.flash.until;
    // Marching soldiers walk at about 30 frames a second; riders and flashes get every frame.
    const marching = s.seen.length > 0 || s.ships.length > 0 || !!s.me?.attacks.some((a) => a.tip >= 0);
    const moving = s.riders.length > 0 || flashing || (marching && nowMs - this.lastAnim > 33);
    const key = `${cam.x},${cam.y},${cam.zoom},${W},${H},${this.dpr},${s.version},${this.hover},${this.lastPaint},${this.labels.length}`;
    if (!moving && key === this.overlayKey) return;
    this.overlayKey = key;
    this.lastAnim = nowMs;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.glmap) {
      ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    } else {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.fillStyle = `rgb(${pal.seaDeep.join(',')})`;
      ctx.fillRect(0, 0, W, H);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.base.paper, ox, oy, mw, mh);
      ctx.drawImage(this.terr, ox, oy, mw, mh);
      ctx.globalCompositeOperation = 'soft-light';
      ctx.drawImage(this.base.shade, ox, oy, mw, mh);
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(this.glow, ox, oy, mw, mh);
      ctx.drawImage(this.base.sea, ox, oy, mw, mh);
      ctx.globalAlpha = 0.9;
      ctx.drawImage(this.mist, ox, oy, mw, mh);
      ctx.globalAlpha = 1;
      this.fadeEdges(ox, oy, mw, mh);
    }
    timed('overlay', () => this.drawOverlay(ox, oy, W, H));
  }

  private drawOverlay(ox: number, oy: number, W: number, H: number): void {
    const s = this.s, ctx = this.ctx, cam = this.cam, pal = this.pal;
    const toS = (x: number, y: number): [number, number] => [ox + x * cam.zoom, oy + y * cam.zoom];
    const tileS = (t: number) => toS(s.map.x(t) + 0.5, s.map.y(t) + 0.5);

    // Forests, hills, mountains and desert as atlas symbols, when zoomed in.
    // Forests, hills and peaks show everywhere: the ground is known, only who holds it is hidden.
    timed('terrain', () => this.marks.draw(ctx, cam, W, H, this.dpr, () => true));

    // Live sight: dashed rings around our capital and watchtowers. Zoomed out they would only be
    // clutter (the bright land already shows what we see), so they fade away.
    const ringA = Math.min(1, Math.max(0, (cam.zoom - 1.6) / 1.4));
    if (ringA > 0) {
      ctx.save();
      ctx.setLineDash([7, 6]);
      for (const [width, colour] of [[3.2, `rgba(20,16,12,${0.35 * ringA})`], [1.4, `rgba(250,240,214,${0.85 * ringA})`]] as const) {
        ctx.lineWidth = width;
        ctx.strokeStyle = colour;
        ctx.beginPath();
        for (const src of s.sightSources) {
          const [x, y] = tileS(src.tile);
          const r = src.radius * cam.zoom;
          if (x + r < 0 || y + r < 0 || x - r > W || y - r > H) continue;
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // How old the news is, written on faded areas.
    if (cam.zoom >= 3.4) {
      ctx.font = `italic 500 13px ${pal.ui['--body-font']}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(236,230,214,0.6)';
      ctx.fillStyle = 'rgba(30,25,20,0.85)';
      for (const a of this.ages) {
        const [x, y] = toS(a.x, a.y);
        if (x < -40 || y < -20 || x > W + 40 || y > H + 20) continue;
        const text = `news ${formatShortAge(a.age)} old`;
        ctx.strokeText(text, x, y);
        ctx.fillText(text, x, y);
      }
    }

    // Names of realms, curved along their land.
    timed('labels', () => this.drawLabels(ox, oy));

    // Our garrisons' guarded ground, when zoomed in enough to matter.
    if (cam.zoom >= 3 && s.me) {
      ctx.save();
      ctx.setLineDash([3, 5]);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(255,238,200,0.45)';
      ctx.beginPath();
      const r = (s.me.done.includes('castles') ? 10 : 7) * cam.zoom;
      for (const b of s.buildings) {
        if (b.type !== 'garrison' || b.owner !== s.you) continue;
        const [x, y] = tileS(b.tile);
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.restore();
    }

    timed('icons', () => this.drawBuildings(tileS, W, H));

    // Archer posts: the ground they guard, and how many archers stand there.
    const myColor = s.players.get(s.you)?.color ?? pal.human;
    if (s.me) for (const post of s.me.posts) {
      const [x, y] = tileS(post.tile);
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, post.radius * cam.zoom, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,206,92,0.10)';
      ctx.fill();
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(255,206,92,0.8)';
      ctx.stroke();
      ctx.restore();
      drawBadge(ctx, x, y, myColor, 'archers', formatTroops(post.troops));
    }

    // Our scouts and what they can see.
    if (s.me) for (const sc of s.me.scouts) {
      const [x, y] = toS(sc.x, sc.y);
      ctx.save();
      ctx.setLineDash([2, 5]);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(250,240,214,0.7)';
      ctx.beginPath();
      ctx.arc(x, y, sc.sight * cam.zoom, 0, Math.PI * 2);
      ctx.stroke();
      if (!sc.leaveTick) {
        const [tx, ty] = toS(sc.targetX, sc.targetY);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
      }
      ctx.restore();
      drawBadge(ctx, x, y, myColor, 'scouts', '');
    }

    // Marches: little soldiers behind a banner at the head of each column, with where it is heading.
    timed('armies', () => this.drawArmies(tileS, toS, W, H));
    // Our capital.
    if (s.me && s.me.capital >= 0) {
      const [x, y] = tileS(s.me.capital);
      drawStar(ctx, x, y - Math.max(9, Math.min(18, cam.zoom * 2.6)), Math.max(6.5, Math.min(12, cam.zoom * 1.7)));
    }

    // Riders on their way to our capital, carrying news we do not have yet.
    const now = s.smoothTick();
    for (const r of s.riders) {
      const f = Math.min(1, Math.max(0, (now - r.departTick) / (r.arriveTick - r.departTick)));
      const [x0, y0] = tileS(r.from), [x1, y1] = tileS(r.to);
      const x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f;
      ctx.save();
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = 'rgba(250,240,214,0.8)';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x, y); ctx.stroke();
      ctx.restore();
      drawRider(ctx, x, y, Math.atan2(y1 - y0, x1 - x0), s.players.get(s.you)?.color ?? pal.human);
    }

    // Hover ring.
    if (this.hover >= 0) {
      const [x, y] = tileS(this.hover);
      const r = Math.max(6, cam.zoom * 1.1);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = 'rgba(20,16,12,0.4)';
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(250,240,214,0.95)';
      ctx.stroke();
    }
    if (this.flash && performance.now() < this.flash.until) {
      const [x, y] = tileS(this.flash.tile);
      const k = (this.flash.until - performance.now()) / 1500;
      ctx.strokeStyle = `rgba(255,206,92,${k})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, 12 + (1 - k) * 30, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /**
   * Our marches and the ones we can see: the head glides between the tiles the rules report, the
   * squad faces where it walks, and the strength bar compares the troops left with the most it had.
   */
  private drawArmies(tileS: (t: number) => [number, number], toS: (x: number, y: number) => [number, number], W: number, H: number): void {
    const s = this.s, ctx = this.ctx, map = s.map;
    const now = performance.now();
    const dt = Math.min(200, now - (this.lastFrame || now));
    this.lastFrame = now;
    const glide = 1 - Math.exp(-dt / 140);
    const meCol = s.players.get(s.you)?.color ?? this.pal.human;
    const troopsOf = (id: number): number | null => {
      if (id === s.you) return s.me ? s.me.troops : null;
      const k = s.intel.get(id);
      return k ? k.troops : null;
    };
    type M = { key: string; tip: number; focus: number; attacker: number; target: number; troops: number; unit: UnitType };
    const list: M[] = [];
    if (s.me) for (const a of s.me.attacks) if (a.tip >= 0) list.push({ key: `${s.you}:${a.id}`, tip: a.tip, focus: a.focus, attacker: s.you, target: a.target, troops: a.troops, unit: a.unit });
    for (const a of s.seen) list.push({ key: `${a.attacker}:${a.id}`, tip: a.tip, focus: -1, attacker: a.attacker, target: a.target, troops: a.troops, unit: a.unit });
    const squads: { sq: Squad; arrow: [number, number, number, number] | null }[] = [];
    for (const a of list) {
      const tx = map.x(a.tip) + 0.5, ty = map.y(a.tip) + 0.5;
      let m = this.marches.get(a.key);
      if (!m) {
        m = { x: tx, y: ty, dir: 1, max: a.troops, last: a.troops, burstAt: -1e9, seen: now };
        this.marches.set(a.key, m);
      }
      m.seen = now;
      // Jumps (a new head far away) are not walked across.
      if (Math.hypot(tx - m.x, ty - m.y) > 12) { m.x = tx; m.y = ty; }
      const ox = m.x;
      m.x += (tx - m.x) * glide;
      m.y += (ty - m.y) * glide;
      if (a.focus >= 0) {
        const fx = map.x(a.focus) - map.x(a.tip);
        if (Math.abs(fx) > 1) m.dir = fx < 0 ? -1 : 1;
      } else if (Math.abs(m.x - ox) > 0.002) m.dir = m.x < ox ? -1 : 1;
      if (a.troops > m.max) m.max = a.troops;
      // A sudden heavy loss on someone's land (armies meeting, a fort) flashes sparks.
      if (a.target && a.troops < m.last * 0.7 && m.last - a.troops > 50) m.burstAt = now;
      m.last = a.troops;
      const [x, y] = toS(m.x, m.y);
      if (x < -60 || y < -80 || x > W + 60 || y > H + 60) continue;
      const col = s.players.get(a.attacker)?.color ?? '#888';
      let fight: Squad['fight'] = null;
      if (a.target) {
        const foe = s.players.get(a.target);
        const def = troopsOf(a.target);
        fight = { foe: foe?.color ?? '#888', share: def === null ? null : a.troops / Math.max(1, a.troops + def) };
      }
      const age = now - m.burstAt;
      let arrow: [number, number, number, number] | null = null;
      if (a.attacker === s.you && a.focus >= 0) {
        const [fx, fy] = tileS(a.focus);
        if (Math.hypot(fx - x, fy - y) > 24) arrow = [x, y, fx, fy];
      }
      squads.push({
        arrow,
        sq: {
          x, y, dir: m.dir, col: a.attacker === s.you ? meCol : col, unit: a.unit, troops: a.troops,
          strength: a.troops / Math.max(1, m.max), fight, burst: age < BURST_MS ? age : -1,
          seed: (a.key.length * 7 + parseInt(a.key.split(':')[1], 10) * 13) % 97,
        },
      });
    }
    // Ships: a dotted line from our own ships to the beach they will land on.
    const ships: { x: number; y: number; dir: number; col: string; troops: number; seed: number }[] = [];
    for (const sh of s.ships) {
      const key = `ship:${sh.owner}:${sh.id}`;
      let m = this.marches.get(key);
      if (!m) { m = { x: sh.x, y: sh.y, dir: 1, max: sh.troops, last: sh.troops, burstAt: -1e9, seen: now }; this.marches.set(key, m); }
      m.seen = now;
      if (Math.hypot(sh.x - m.x, sh.y - m.y) > 12) { m.x = sh.x; m.y = sh.y; }
      const ox = m.x;
      m.x += (sh.x - m.x) * glide;
      m.y += (sh.y - m.y) * glide;
      if (Math.abs(m.x - ox) > 0.002) m.dir = m.x < ox ? -1 : 1;
      const [x, y] = toS(m.x, m.y);
      const mine = sh.owner === s.you;
      if (mine && sh.landing !== undefined) {
        const [lx, ly] = tileS(sh.landing);
        ctx.save();
        ctx.setLineDash([2, 5]);
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(255,244,214,0.8)';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(lx, ly); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(lx, ly, 3.2, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,244,214,0.9)'; ctx.fill();
        ctx.restore();
      }
      if (x < -60 || y < -60 || x > W + 60 || y > H + 60) continue;
      ships.push({ x, y, dir: m.dir, col: mine ? meCol : s.players.get(sh.owner)?.color ?? '#888', troops: sh.troops, seed: sh.id % 13 });
    }
    for (const sh of ships) drawShip(ctx, sh, now);
    for (const [k, m] of this.marches) if (now - m.seen > 3000) this.marches.delete(k);
    for (const it of squads) if (it.arrow) drawArrow(ctx, it.arrow[0], it.arrow[1], it.arrow[2], it.arrow[3], 'rgba(255,238,200,0.75)');
    squads.sort((a, b) => a.sq.y - b.sq.y);
    for (const it of squads) drawSquad(ctx, it.sq, now);
  }

  /**
   * Buildings as small atlas symbols. Zoomed out only cities show (late games had hundreds of icons
   * on top of each other), and where icons would overlap the more important one wins.
   */
  private drawBuildings(tileS: (t: number) => [number, number], W: number, H: number): void {
    const s = this.s, ctx = this.ctx, z = this.cam.zoom;
    const size = Math.round(Math.max(9, Math.min(18, z * 2.4)));
    const rank = (type: string, owner: number) => (owner === s.you ? 0 : 10) + (type === 'city' ? 0 : type === 'tower' ? 1 : type === 'garrison' ? 2 : 3);
    const list: { x: number; y: number; type: string; col: string; r: number }[] = [];
    for (const b of s.buildings) {
      const mine = b.owner === s.you;
      // Zoomed out: our own buildings and other cities only; far out: cities only.
      if (z < 1.6 && b.type !== 'city') continue;
      if (z < 2.6 && !mine && b.type !== 'city') continue;
      const [x, y] = tileS(b.tile);
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      const p = s.players.get(b.owner);
      list.push({ x, y, type: b.type, col: p ? p.color : '#888', r: rank(b.type, b.owner) });
    }
    list.sort((a, b) => a.r - b.r);
    const cell = size * 0.9;
    const taken = new Set<number>();
    const keep: typeof list = [];
    for (const it of list) {
      const k = Math.floor(it.x / cell) * 4096 + Math.floor(it.y / cell);
      if (taken.has(k)) continue;
      taken.add(k);
      keep.push(it);
    }
    // Least important first, so the most important ends up on top.
    for (let i = keep.length - 1; i >= 0; i--) {
      const it = keep[i];
      const img = this.icon(it.type, it.col, size);
      const half = img.width / this.dpr / 2;
      ctx.drawImage(img, it.x - half, it.y - half, half * 2, half * 2);
    }
  }

  /** A building symbol drawn once per type, colour and size, then copied. */
  private icon(type: string, col: string, size: number): HTMLCanvasElement {
    const key = `${type}|${col}|${size}|${this.dpr}`;
    let c = this.icons.get(key);
    if (c) return c;
    if (this.icons.size > 600) this.icons.clear();
    const box = Math.ceil(size * 1.6 + 4);
    c = document.createElement('canvas');
    c.width = c.height = Math.ceil(box * this.dpr);
    const g = c.getContext('2d')!;
    g.scale(this.dpr, this.dpr);
    drawToken(g, box / 2, box / 2, type === 'city' ? size * 1.12 : size, col, type);
    this.icons.set(key, c);
    return c;
  }

  /** Fades the map's cut edges into the sea colour, like the margin of an atlas page. */
  private fadeEdges(ox: number, oy: number, mw: number, mh: number): void {
    const ctx = this.ctx, d = 22 * this.cam.zoom;
    const solid = `rgba(${this.pal.seaDeep.join(',')},1)`, clear = `rgba(${this.pal.seaDeep.join(',')},0)`;
    const sides: [number, number, number, number, number, number, number, number][] = [
      [ox, oy, ox + d, oy, ox, oy, d, mh],
      [ox + mw, oy, ox + mw - d, oy, ox + mw - d, oy, d, mh],
      [ox, oy, ox, oy + d, ox, oy, mw, d],
      [ox, oy + mh, ox, oy + mh - d, ox, oy + mh - d, mw, d],
    ];
    for (const [x0, y0, x1, y1, rx, ry, rw, rh] of sides) {
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, solid);
      g.addColorStop(1, clear);
      ctx.fillStyle = g;
      ctx.fillRect(rx, ry, rw, rh);
    }
  }

  private drawLabels(ox: number, oy: number): void {
    const ctx = this.ctx, z = this.cam.zoom;
    const W = window.innerWidth, H = window.innerHeight;
    let budget = 4; // names drawn afresh per frame; the rest reuse their old drawing until their turn
    // A name that would sit on top of a more important one is left out (where realms interleave, two
    // names crossing each other read as neither). Boxes are shrunk, since curved names fill them loosely.
    const taken: [number, number, number, number][] = [];
    for (const l of this.labels) {
      // Names stop growing at a cap, smaller for your own realm (it was huge zoomed in), and fade
      // as you zoom in further so they never hide the land they name.
      const cap = l.id === this.s.you ? 40 : l.kind === 'tribe' ? 34 : 56;
      const raw = l.size * z;
      const px = Math.min(cap, raw);
      if (px < (l.kind === 'tribe' ? 11 : 10)) continue;
      const over = raw / cap;
      const alpha = (l.kind === 'tribe' ? 0.6 : 0.82) * (l.stale ? 0.72 : 1) * (over > 1 ? Math.max(0.35, 1 - (over - 1) * 0.3) : 1);
      const q = quantize(px);
      if ((!l.sprite || l.sprite.q !== q || l.sprite.dpr !== this.dpr) && (budget-- > 0 || !l.sprite)) l.sprite = this.renderLabel(l, q);
      const sp = l.sprite!, k = px / sp.q;
      const cx = ox + l.mx * z, cy = oy + l.my * z;
      const x = cx + sp.x * k, y = cy + sp.y * k, w = sp.w * k, h = sp.h * k;
      if (x > W || y > H || x + w < 0 || y + h < 0) continue;
      const ix = w * 0.2, iy = h * 0.2;
      const box: [number, number, number, number] = [x + ix, y + iy, x + w - ix, y + h - iy];
      if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      taken.push(box);
      ctx.globalAlpha = alpha;
      ctx.drawImage(sp.c, x, y, w, h);
      // Under the name: its troops (live for us and for realms we see, old news with its age for the rest).
      const zl = px / l.size;
      const mx = cx - l.c * l.ey * zl, my = cy + l.c * l.ex * zl; // middle of the curved name
      const nx = -l.ey, ny = l.ex;
      this.drawTroops(l.id, mx + nx * px * 0.95, my + ny * px * 0.95, Math.max(11, Math.min(19, px * 0.5)), l.kind === 'tribe');
      if (l.id === this.leader) this.drawCrown(mx - nx * px * 1.05, my - ny * px * 1.05, Math.max(12, Math.min(26, px * 0.62)));
    }
    ctx.globalAlpha = 1;
  }

  /** A realm's troop count under its name: live, or the last news of it and how old that is. */
  private drawTroops(id: number, x: number, y: number, size: number, tribe: boolean): void {
    const s = this.s, ctx = this.ctx;
    let troops: number, age = 0;
    if (id === s.you) {
      if (!s.me) return;
      troops = s.me.troops;
    } else {
      const k = s.intel.get(id);
      if (!k) return;
      troops = k.troops;
      age = Math.max(0, (s.tick - k.tick) / 10);
    }
    const live = age < 2;
    const text = live ? formatNumber(troops) : `${formatNumber(troops)} · ${formatAge(Math.round(age))} ago`;
    ctx.font = `700 ${size}px ${this.pal.uiFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = (tribe ? 0.75 : 0.95) * (live ? 1 : Math.max(0.5, 1 - age / 240));
    ctx.lineWidth = Math.max(2.5, size * 0.28);
    ctx.strokeStyle = `rgba(${this.pal.labelHalo.join(',')},0.75)`;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = live ? `rgb(${this.pal.labelInk.join(',')})` : `rgba(${this.pal.labelInk.join(',')},0.8)`;
    ctx.fillText(text, x, y);
    ctx.globalAlpha = 1;
  }

  /** A small gold crown over the leading realm's name. */
  private drawCrown(x: number, y: number, size: number): void {
    const ctx = this.ctx, w = size, h = size * 0.62;
    ctx.save();
    ctx.translate(x - w / 2, y - h / 2);
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * 0.25);
    ctx.lineTo(w * 0.28, h * 0.6);
    ctx.lineTo(w * 0.5, 0);
    ctx.lineTo(w * 0.72, h * 0.6);
    ctx.lineTo(w, h * 0.25);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = '#e4bd58';
    ctx.strokeStyle = 'rgba(60, 40, 10, 0.85)';
    ctx.lineWidth = Math.max(1.2, size * 0.07);
    ctx.lineJoin = 'round';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** Draws a curved name once at font size px, centred on its realm's middle. */
  private renderLabel(l: CurvedLabel, px: number): NonNullable<CurvedLabel['sprite']> {
    const pal = this.pal, z = px / l.size, dpr = this.dpr;
    const total = l.ems.reduce((x, y) => x + y, 0) * px + LETTER_GAP * px * (l.ems.length - 1);
    const base = Math.atan2(l.ey, l.ex);
    let u = -total / z / 2;
    const glyphs: [string, number, number, number][] = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < l.text.length; i++) {
      const adv = l.ems[i] * px;
      const uc = u + adv / 2 / z;
      const v = l.a * uc * uc + l.b * uc + l.c;
      const x = (uc * l.ex - v * l.ey) * z;
      const y = (uc * l.ey + v * l.ex) * z;
      glyphs.push([l.text[i], x, y, base + Math.atan(2 * l.a * uc + l.b)]);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      u += (adv + LETTER_GAP * px) / z;
    }
    const pad = px * 0.9;
    const bx = Math.floor(x0 - pad), by = Math.floor(y0 - pad);
    const bw = Math.ceil(x1 + pad) - bx, bh = Math.ceil(y1 + pad) - by;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(bw * dpr));
    c.height = Math.max(1, Math.ceil(bh * dpr));
    const g = c.getContext('2d')!;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.font = `${l.kind === 'tribe' ? 600 : 700} ${px}px ${pal.mapFont}`;
    g.fillStyle = `rgb(${pal.labelInk.join(',')})`;
    g.strokeStyle = `rgba(${pal.labelHalo.join(',')},0.4)`;
    g.lineWidth = Math.max(2, px * 0.1);
    for (const pass of [0, 1]) {
      for (const [ch, x, y, ang] of glyphs) {
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.translate(x - bx, y - by);
        g.rotate(ang);
        if (pass === 0) g.strokeText(ch, 0, 0);
        else g.fillText(ch, 0, 0);
      }
    }
    return { q: px, dpr, c, x: bx, y: by, w: bw, h: bh };
  }

  /** The whole map in a small box, with a frame showing what the main view covers. */
  drawMinimap(c: HTMLCanvasElement): void {
    const key = `${this.cam.x},${this.cam.y},${this.cam.zoom},${c.width},${c.height},${this.lastPaint},${window.innerWidth},${window.innerHeight}`;
    if (key === this.miniKey) return;
    this.miniKey = key;
    const ctx = c.getContext('2d')!, w = c.width, h = c.height, m = this.s.map;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.base.thumb, 0, 0, w, h);
    ctx.drawImage(this.terr, 0, 0, w, h);
    if (this.glmap) ctx.drawImage(this.fog, 0, 0, w, h);
    else {
      ctx.globalAlpha = 0.9;
      ctx.drawImage(this.mist, 0, 0, w, h);
      ctx.globalAlpha = 1;
    }
    const kx = w / m.width, ky = h / m.height;
    if (this.s.me && this.s.me.capital >= 0) {
      ctx.fillStyle = `rgb(${this.pal.glowYou.join(',')})`;
      ctx.beginPath();
      ctx.arc((m.x(this.s.me.capital) + 0.5) * kx, (m.y(this.s.me.capital) + 0.5) * ky, 2.6 * (w / 240), 0, Math.PI * 2);
      ctx.fill();
    }
    const vw = (window.innerWidth / this.cam.zoom) * kx, vh = (window.innerHeight / this.cam.zoom) * ky;
    const x = this.cam.x * kx - vw / 2, y = this.cam.y * ky - vh / 2;
    ctx.lineWidth = Math.max(1.5, w / 160);
    ctx.strokeStyle = 'rgba(10,12,16,0.6)';
    ctx.strokeRect(x, y, vw, vh);
    ctx.lineWidth = Math.max(1, w / 240);
    ctx.strokeStyle = this.pal.ui['--gold'];
    ctx.strokeRect(x, y, vw, vh);
  }
}

/** Solves the 3x3 normal equations of a quadratic fit; returns [c, b, a]. */
function solve3(S: Float64Array, T: Float64Array): [number, number, number] {
  const M = [[S[0], S[1], S[2]], [S[1], S[2], S[3]], [S[2], S[3], S[4]]];
  const det = (A: number[][]) =>
    A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
  const D = det(M);
  if (Math.abs(D) < 1e-9) return [T[0] / S[0], 0, 0];
  const out: number[] = [];
  for (let col = 0; col < 3; col++) {
    const A = M.map((row, i) => row.map((v, j) => (j === col ? T[i] : v)));
    out.push(det(A) / D);
  }
  return [out[0], out[1], out[2]];
}

function formatShortAge(sec: number): string {
  if (sec < 60) return `${Math.round(sec / 5) * 5} s`;
  return `${Math.round(sec / 60)} min`;
}

function rgba(r: number, g: number, b: number, a: number): number {
  return ((Math.round(a * 255) & 255) << 24) | ((Math.round(b) & 255) << 16) | ((Math.round(g) & 255) << 8) | (Math.round(r) & 255);
}

/**
 * A building as a round seal: parchment disc, a ring in the owner's colour, and an inked symbol,
 * the same family as the march banners and post badges, so every marker on the map reads alike.
 */
function drawToken(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, col: string, type: string): void {
  const r = s * 0.62;
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, r + 1, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20,16,12,0.35)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = TOKEN;
  ctx.fill();
  ctx.lineWidth = Math.max(1.8, s * 0.16);
  ctx.strokeStyle = col;
  ctx.stroke();
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = Math.max(1, s * 0.075);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const u = r * 0.62;
  ctx.beginPath();
  if (type === 'city') {
    // Three houses with pitched roofs, the middle one taller.
    const house = (cx: number, w: number, h: number) => {
      ctx.moveTo(cx - w, u * 0.62); ctx.lineTo(cx - w, u * 0.62 - h); ctx.lineTo(cx, u * 0.62 - h - w * 0.9);
      ctx.lineTo(cx + w, u * 0.62 - h); ctx.lineTo(cx + w, u * 0.62); ctx.closePath();
    };
    house(-u * 0.58, u * 0.3, u * 0.55);
    house(u * 0.58, u * 0.3, u * 0.55);
    ctx.fill();
    ctx.beginPath();
    house(0, u * 0.36, u * 0.85);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.stroke();
  } else if (type === 'tower') {
    // A stone tower with battlements.
    ctx.moveTo(-u * 0.34, u * 0.75); ctx.lineTo(-u * 0.3, -u * 0.4); ctx.lineTo(-u * 0.5, -u * 0.4); ctx.lineTo(-u * 0.5, -u * 0.8);
    ctx.lineTo(-u * 0.25, -u * 0.8); ctx.lineTo(-u * 0.25, -u * 0.6); ctx.lineTo(-u * 0.08, -u * 0.6); ctx.lineTo(-u * 0.08, -u * 0.8);
    ctx.lineTo(u * 0.08, -u * 0.8); ctx.lineTo(u * 0.08, -u * 0.6); ctx.lineTo(u * 0.25, -u * 0.6); ctx.lineTo(u * 0.25, -u * 0.8);
    ctx.lineTo(u * 0.5, -u * 0.8); ctx.lineTo(u * 0.5, -u * 0.4); ctx.lineTo(u * 0.3, -u * 0.4); ctx.lineTo(u * 0.34, u * 0.75);
    ctx.closePath();
    ctx.fill();
  } else if (type === 'garrison') {
    // A shield with a cross.
    ctx.moveTo(-u * 0.6, -u * 0.7); ctx.lineTo(u * 0.6, -u * 0.7); ctx.lineTo(u * 0.6, -u * 0.05);
    ctx.quadraticCurveTo(u * 0.55, u * 0.55, 0, u * 0.82); ctx.quadraticCurveTo(-u * 0.55, u * 0.55, -u * 0.6, -u * 0.05);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -u * 0.5); ctx.lineTo(0, u * 0.55); ctx.moveTo(-u * 0.38, -u * 0.12); ctx.lineTo(u * 0.38, -u * 0.12);
    ctx.strokeStyle = TOKEN;
    ctx.stroke();
  } else if (type === 'stables') {
    // A horseshoe.
    ctx.lineWidth = Math.max(1.6, s * 0.14);
    ctx.arc(0, -u * 0.05, u * 0.55, Math.PI * 0.82, Math.PI * 2.18);
    ctx.stroke();
  } else {
    // A small trebuchet.
    ctx.moveTo(-u * 0.6, u * 0.7); ctx.lineTo(0, -u * 0.25); ctx.lineTo(u * 0.6, u * 0.7);
    ctx.moveTo(-u * 0.75, -u * 0.7); ctx.lineTo(u * 0.55, -u * 0.05);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-u * 0.72, -u * 0.62, u * 0.16, 0, Math.PI * 2);
    ctx.fill();
  }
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

function formatTroops(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}




/** A tiny emblem per troop type, drawn in a circle of radius r. */
function drawUnitGlyph(ctx: CanvasRenderingContext2D, unit: UnitType, r: number): void {
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = Math.max(1.2, r * 0.18);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  switch (unit) {
    case 'infantry': // sword
      ctx.moveTo(-r * 0.5, r * 0.5); ctx.lineTo(r * 0.5, -r * 0.5);
      ctx.moveTo(-r * 0.45, r * 0.1); ctx.lineTo(-r * 0.1, r * 0.45);
      ctx.stroke();
      break;
    case 'cavalry': // horse head
      ctx.moveTo(-r * 0.35, r * 0.55); ctx.lineTo(-r * 0.2, -r * 0.2); ctx.lineTo(r * 0.1, -r * 0.55);
      ctx.lineTo(r * 0.55, -r * 0.05); ctx.lineTo(r * 0.3, r * 0.1); ctx.lineTo(r * 0.05, -r * 0.05); ctx.lineTo(r * 0.2, r * 0.55);
      ctx.closePath();
      ctx.fill();
      break;
    case 'siege': // wheel
      ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2);
      ctx.moveTo(-r * 0.5, 0); ctx.lineTo(r * 0.5, 0); ctx.moveTo(0, -r * 0.5); ctx.lineTo(0, r * 0.5);
      ctx.stroke();
      break;
    case 'archers': // bow and arrow
      ctx.arc(-r * 0.15, 0, r * 0.55, -Math.PI * 0.4, Math.PI * 0.4);
      ctx.moveTo(-r * 0.55, 0); ctx.lineTo(r * 0.55, 0);
      ctx.stroke();
      break;
    case 'scouts': // eye
      ctx.moveTo(-r * 0.6, 0); ctx.quadraticCurveTo(0, -r * 0.6, r * 0.6, 0); ctx.quadraticCurveTo(0, r * 0.6, -r * 0.6, 0);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2); ctx.fill();
      break;
  }
  ctx.restore();
}

/** A round token with a troop emblem, and an optional count under it. */
function drawBadge(ctx: CanvasRenderingContext2D, x: number, y: number, col: string, unit: UnitType, text: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, 10, 0, Math.PI * 2);
  ctx.fillStyle = TOKEN;
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = col;
  ctx.stroke();
  drawUnitGlyph(ctx, unit, 8);
  if (text) pill(ctx, 0, 17, text, col);
  ctx.restore();
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, col: string): void {
  ctx.save();
  ctx.font = '700 12px "Alegreya Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 10;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 8, w, 16, 8);
  ctx.fillStyle = 'rgba(24,31,40,0.9)';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = col;
  ctx.stroke();
  ctx.fillStyle = '#f3ecdc';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function drawArrow(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, col: string): void {
  const a = Math.atan2(y1 - y0, x1 - x0);
  ctx.save();
  ctx.strokeStyle = col;
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 5]);
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - Math.cos(a - 0.4) * 9, y1 - Math.sin(a - 0.4) * 9);
  ctx.lineTo(x1 - Math.cos(a + 0.4) * 9, y1 - Math.sin(a + 0.4) * 9);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
