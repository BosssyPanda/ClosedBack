import { LAND } from '../game/map';
import { BaseLayers, buildBaseLayers, makeCanvas, Relief, RELIEF_SCALE } from './basemap';
import type { Palette } from './palette';
import type { ClientState } from './state';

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
}

const LETTER_GAP = 0.14; // extra space between letters, in font sizes
const LABEL_FONT_PX = 100;

/** Draws the atlas map: land, hill shading, territory, glowing borders, sea, mist, markers and names. */
export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base: BaseLayers;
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
  cam: Camera;
  hover = -1;
  flash: { tile: number; until: number } | null = null;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, private s: ClientState, private pal: Palette, relief: Relief | null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.base = buildBaseLayers(s.map, pal, relief);
    INK = pal.ink;
    TOKEN = pal.token;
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
    this.cam = { x: w / 2, y: h / 2, zoom: 2 };
    this.resize();
    this.fit();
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

  /** Repaints territory, border glow and mist from what the player knows. */
  private paintTerritory(): void {
    const s = this.s, m = s.map, w = m.width, pal = this.pal;
    const pix = this.terrPix, edge = this.edgePix, fog = this.fogPix;
    const glowYou = rgba(pal.glowYou[0], pal.glowYou[1], pal.glowYou[2], 1);
    const mixTo = pal.staleMix;
    const cell = 36;
    const cellsX = Math.ceil(m.width / cell);
    const ageSum = new Float64Array(cellsX * Math.ceil(m.height / cell));
    const ageN = new Uint32Array(ageSum.length);
    for (let t = 0; t < m.size; t++) {
      edge[t] = 0;
      fog[t] = 0;
      if (m.terrain[t] !== LAND) { pix[t] = 0; continue; }
      const tm = s.time[t];
      if (tm < 0) { pix[t] = 0; fog[t] = 0xff000000; continue; } // never seen: mist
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
        if (o === s.you) edge[t] = glowYou;
        else if (p.kind === 'country') edge[t] = rgba(r + (255 - r) * 0.5, g + (255 - g) * 0.5, b + (255 - b) * 0.5, live ? 0.75 : 0.4);
        r *= k; g *= k; b *= k;
      }
      pix[t] = rgba(r, g, b, a);
    }
    this.terrCtx.putImageData(this.terrImg, 0, 0);
    this.edgeCtx.putImageData(this.edgeImg, 0, 0);
    this.fogCtx.putImageData(this.fogImg, 0, 0);
    const now = performance.now();
    if (now - this.lastFx > 250) { this.softenLayers(); this.lastFx = now; }
    if (now - this.lastLabels > 600) { this.computeLabels(); this.lastLabels = now; }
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
        const nb = [x > 0 ? t - 1 : -1, x < w - 1 ? t + 1 : -1, t - w, t + w];
        for (const n of nb) {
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
      if (this.labelCover(label, comp, f.comp) >= 0.8) labels.push(label);
    }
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
    if (s.territoryDirty || performance.now() - this.lastPaint > 1000) this.paintTerritory();
    const W = window.innerWidth, H = window.innerHeight;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = `rgb(${pal.seaDeep.join(',')})`;
    ctx.fillRect(0, 0, W, H);
    const ox = W / 2 - cam.x * cam.zoom, oy = H / 2 - cam.y * cam.zoom;
    const mw = s.map.width * cam.zoom, mh = s.map.height * cam.zoom;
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

    const toS = (x: number, y: number): [number, number] => [ox + x * cam.zoom, oy + y * cam.zoom];
    const tileS = (t: number) => toS(s.map.x(t) + 0.5, s.map.y(t) + 0.5);

    // Live sight: dashed rings around our capital and watchtowers.
    ctx.save();
    ctx.setLineDash([7, 6]);
    for (const [width, colour] of [[3.2, 'rgba(20,16,12,0.35)'], [1.4, 'rgba(250,240,214,0.85)']] as const) {
      ctx.lineWidth = width;
      ctx.strokeStyle = colour;
      for (const src of s.sightSources) {
        const [x, y] = tileS(src.tile);
        ctx.beginPath();
        ctx.arc(x, y, src.radius * cam.zoom, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();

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
    this.drawLabels(ox, oy);

    // Buildings.
    for (const b of s.buildings) {
      const [x, y] = tileS(b.tile);
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      const p = s.players.get(b.owner);
      const col = p ? p.color : '#888';
      const size = Math.max(8, Math.min(17, cam.zoom * 2.4));
      if (b.type === 'tower') drawTower(ctx, x, y, size, col);
      else drawCity(ctx, x, y, size, col);
    }
    // Our capital.
    if (s.me && s.me.capital >= 0) {
      const [x, y] = tileS(s.me.capital);
      drawStar(ctx, x, y - Math.max(9, Math.min(18, cam.zoom * 2.6)), Math.max(6.5, Math.min(12, cam.zoom * 1.7)));
    }

    // Riders on their way to our capital.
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

    // Hover and flash rings.
    if (this.hover >= 0) {
      const [x, y] = tileS(this.hover);
      const r = Math.max(4, cam.zoom * 0.8);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(20,16,12,0.45)';
      ctx.strokeRect(x - r, y - r, r * 2, r * 2);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(250,240,214,0.95)';
      ctx.strokeRect(x - r, y - r, r * 2, r * 2);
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
    const ctx = this.ctx, z = this.cam.zoom, pal = this.pal;
    const W = window.innerWidth, H = window.innerHeight;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const l of this.labels) {
      const px = Math.min(84, l.size * z);
      if (px < (l.kind === 'tribe' ? 11 : 10)) continue;
      const total = l.ems.reduce((x, y) => x + y, 0) * px + LETTER_GAP * px * (l.ems.length - 1);
      const [cx, cy] = [ox + l.mx * z, oy + l.my * z];
      if (cx < -total || cy < -total || cx > W + total || cy > H + total) continue;
      const alpha = (l.kind === 'tribe' ? 0.6 : 0.82) * (l.stale ? 0.72 : 1);
      ctx.font = `${l.kind === 'tribe' ? 600 : 700} ${px}px ${pal.mapFont}`;
      ctx.fillStyle = `rgba(${pal.labelInk.join(',')},${alpha})`;
      ctx.strokeStyle = `rgba(${pal.labelHalo.join(',')},${alpha * 0.4})`;
      ctx.lineWidth = Math.max(2, px * 0.1);
      const base = Math.atan2(l.ey, l.ex);
      let u = -total / z / 2;
      const glyphs: [string, number, number, number][] = [];
      for (let i = 0; i < l.text.length; i++) {
        const adv = l.ems[i] * px;
        const uc = u + adv / 2 / z;
        const v = l.a * uc * uc + l.b * uc + l.c;
        const x = ox + (l.mx + uc * l.ex - v * l.ey) * z;
        const y = oy + (l.my + uc * l.ey + v * l.ex) * z;
        glyphs.push([l.text[i], x, y, base + Math.atan(2 * l.a * uc + l.b)]);
        u += (adv + LETTER_GAP * px) / z;
      }
      for (const pass of [0, 1]) {
        for (const [ch, x, y, ang] of glyphs) {
          ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
          ctx.translate(x, y);
          ctx.rotate(ang);
          if (pass === 0) ctx.strokeText(ch, 0, 0);
          else ctx.fillText(ch, 0, 0);
        }
      }
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
  }

  /** The whole map in a small box, with a frame showing what the main view covers. */
  drawMinimap(c: HTMLCanvasElement): void {
    const ctx = c.getContext('2d')!, w = c.width, h = c.height, m = this.s.map;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.base.thumb, 0, 0, w, h);
    ctx.drawImage(this.terr, 0, 0, w, h);
    ctx.globalAlpha = 0.9;
    ctx.drawImage(this.mist, 0, 0, w, h);
    ctx.globalAlpha = 1;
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
