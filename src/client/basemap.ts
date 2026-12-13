import { GameMap, SEA } from '../game/map';
import type { Palette } from './palette';

/** Pixels per tile in the sea layer (coastlines need the detail). */
export const BASE_SCALE = 4;
/** Big maps get fewer sea pixels per tile so the layer stays near this many pixels (memory and start-up time). */
const MAX_SEA_PIXELS = 5_000_000;
export function seaScale(map: GameMap): number {
  return Math.max(1, Math.min(BASE_SCALE, Math.floor(Math.sqrt(MAX_SEA_PIXELS / (map.width * map.height)))));
}
/** Pixels per tile in the height image, land colours, hill shading and mist. */
export const RELIEF_SCALE = 2;

/** Heights at RELIEF_SCALE pixels per tile (0 = sea level), from src/map/relief.png. */
export interface Relief { w: number; h: number; data: Uint8Array }

export interface BaseLayers {
  paper: HTMLCanvasElement; // land colours (no shading)
  shade: HTMLCanvasElement; // hill shading, drawn with 'soft-light' over land and territory
  sea: HTMLCanvasElement; // sea, coastline, crossings; transparent over land
  mistTexture: HTMLCanvasElement; // cloudy white, cut to unseen land by the renderer
  thumb: HTMLCanvasElement; // small finished map for the minimap
}

export function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const win = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / win;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / win;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth fractal value noise in 0..1. */
export function fractalNoise(w: number, h: number, cell: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(w * h);
  let amp = 1, total = 0, size = cell;
  for (let o = 0; o < octaves; o++) {
    for (let y = 0; y < h; y++) {
      const fy = y / size, y0 = Math.floor(fy);
      let ty = fy - y0; ty = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < w; x++) {
        const fx = x / size, x0 = Math.floor(fx);
        let tx = fx - x0; tx = tx * tx * (3 - 2 * tx);
        const a = hash(x0, y0, seed + o), b = hash(x0 + 1, y0, seed + o);
        const c = hash(x0, y0 + 1, seed + o), d = hash(x0 + 1, y0 + 1, seed + o);
        out[y * w + x] += amp * ((a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty);
      }
    }
    total += amp;
    amp *= 0.5;
    size = Math.max(1, size / 2);
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Land coverage 0..1 at `scale` pixels per tile, bilinear from the tile grid. */
function landCoverage(map: GameMap, scale: number): Float32Array {
  const W = map.width * scale, H = map.height * scale;
  const v = new Float32Array(W * H);
  const land = (x: number, y: number) => {
    x = Math.min(map.width - 1, Math.max(0, x));
    y = Math.min(map.height - 1, Math.max(0, y));
    return map.terrain[y * map.width + x] === SEA ? 0 : 1;
  };
  for (let py = 0; py < H; py++) {
    const fy = (py + 0.5) / scale - 0.5, y0 = Math.floor(fy), ty = fy - y0;
    for (let px = 0; px < W; px++) {
      const fx = (px + 0.5) / scale - 0.5, x0 = Math.floor(fx), tx = fx - x0;
      const a = land(x0, y0) * (1 - tx) + land(x0 + 1, y0) * tx;
      const b = land(x0, y0 + 1) * (1 - tx) + land(x0 + 1, y0 + 1) * tx;
      v[py * W + px] = a * (1 - ty) + b * ty;
    }
  }
  return v;
}

function smooth01(t: number): number {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

/**
 * Ground colour at `scale` pixels per tile (r, g, b floats): each tile's ground type, blended
 * smoothly into its neighbours, with broad patches of greener and drier grass on the plains.
 */
function paintedGround(map: GameMap, pal: Palette, scale: number): Float32Array {
  const W = map.width * scale, H = map.height * scale, P = pal.paint;
  const byGround = [P.plains, P.forest, P.hills, P.mountains, P.desert];
  const ch = [new Float32Array(W * H), new Float32Array(W * H), new Float32Array(W * H)];
  const dry = fractalNoise(W >> 2, H >> 2, 30, 3, 41);
  for (let py = 0; py < H; py++) {
    const ty = Math.min(map.height - 1, Math.floor(py / scale));
    for (let px = 0; px < W; px++) {
      const tx = Math.min(map.width - 1, Math.floor(px / scale));
      const g = map.ground[ty * map.width + tx] ?? 0;
      let c = byGround[g] ?? P.plains;
      if (g === 0) {
        const d = smooth01((dry[(py >> 2) * (W >> 2) + (px >> 2)] - 0.35) / 0.4);
        c = [P.plains[0] * (1 - d) + P.plainsDry[0] * d, P.plains[1] * (1 - d) + P.plainsDry[1] * d, P.plains[2] * (1 - d) + P.plainsDry[2] * d];
      }
      const i = py * W + px;
      ch[0][i] = c[0]; ch[1][i] = c[1]; ch[2][i] = c[2];
    }
  }
  const r = Math.max(1, Math.round(scale * 1.5));
  const out = new Float32Array(W * H * 3);
  for (let k = 0; k < 3; k++) {
    const b = boxBlur(boxBlur(ch[k], W, H, r), W, H, r);
    for (let i = 0; i < W * H; i++) out[i * 3 + k] = b[i];
  }
  return out;
}

/** Paints the static map once: land colours, hill shading, sea and the minimap picture. */
export function buildBaseLayers(map: GameMap, pal: Palette, relief: Relief | null): BaseLayers {
  const R = RELIEF_SCALE, RW = map.width * R, RH = map.height * R;

  // ---- heights: the real height image, roughened in the mountains so ridges show
  const cov = landCoverage(map, R);
  const ridges = fractalNoise(RW, RH, 18, 4, 11);
  // Smooth the source (it is coarse and a little noisy), then flatten the plains so only real
  // hills and mountains catch the light.
  const raw = new Float32Array(RW * RH);
  if (relief) for (let i = 0; i < raw.length; i++) raw[i] = relief.data[i] / 110;
  const smooth = boxBlur(boxBlur(raw, RW, RH, 2), RW, RH, 1);
  const height = new Float32Array(RW * RH);
  for (let i = 0; i < height.length; i++) {
    const e = Math.min(1, Math.max(0, (smooth[i] - 0.06) / 0.94)) ** 1.25;
    const ridge = 1 - Math.abs(2 * ridges[i] - 1);
    height[i] = (e + (ridge - 0.5) * 0.3 * e) * cov[i];
  }

  // ---- land colours: painted by ground (meadow, forest, hills, rock, sand), then by height
  const [paper, pc] = makeCanvas(RW, RH);
  const pimg = pc.createImageData(RW, RH);
  const tone = fractalNoise(RW, RH, 60, 3, 5);
  const ground = paintedGround(map, pal, R);
  for (let i = 0; i < RW * RH; i++) {
    const e = Math.min(1, Math.max(0, height[i] * 1.4));
    const rock = smooth01((e - 0.35) / 0.45) * 0.6;   // highlands turn to bare rock
    const snow = smooth01((e - 0.78) / 0.22) * 0.75;  // the highest peaks go pale
    const t = (tone[i] - 0.5) * 14;
    for (let k = 0; k < 3; k++) {
      let c = ground[i * 3 + k];
      c = c * (1 - rock) + pal.paint.rock[k] * rock;
      c = c * (1 - snow) + pal.paint.peak[k] * snow;
      pimg.data[i * 4 + k] = c + t;
    }
    pimg.data[i * 4 + 3] = 255;
  }
  pc.putImageData(pimg, 0, 0);

  // ---- hill shading: light from the north-west, mid grey = no change
  const [shade, hc] = makeCanvas(RW, RH);
  const simg = hc.createImageData(RW, RH);
  const L = [-0.62, -0.62, 0.48];
  const flat = L[2];
  const Z = 26 * pal.relief;
  for (let y = 0; y < RH; y++) {
    for (let x = 0; x < RW; x++) {
      const i = y * RW + x;
      const dx = (height[y * RW + Math.min(RW - 1, x + 1)] - height[y * RW + Math.max(0, x - 1)]) * Z;
      const dy = (height[Math.min(RH - 1, y + 1) * RW + x] - height[Math.max(0, y - 1) * RW + x]) * Z;
      const s = (-dx * L[0] - dy * L[1] + L[2]) / Math.sqrt(dx * dx + dy * dy + 1);
      const g = 128 + Math.max(-1, Math.min(1, (s - flat) * 1.6)) * 100;
      simg.data[i * 4] = g; simg.data[i * 4 + 1] = g; simg.data[i * 4 + 2] = g;
      simg.data[i * 4 + 3] = cov[i] * 255;
    }
  }
  hc.putImageData(simg, 0, 0);

  // Region names, faint, in the style of an old atlas.
  pc.fillStyle = pal.regionLabel;
  pc.textAlign = 'center';
  pc.textBaseline = 'middle';
  pc.font = `600 ${R * 6}px ${pal.mapFont}`;
  for (const p of map.places) {
    if (p.kind !== 'land' || !p.name) continue;
    spacedText(pc, p.name.toUpperCase(), (p.x + 0.5) * R, (p.y + 0.5) * R, R * 1.4);
  }

  // ---- sea
  const S = seaScale(map), W = map.width * S, H = map.height * S;
  const v = landCoverage(map, S);
  const coverage = new Float32Array(W * H);
  for (let i = 0; i < v.length; i++) {
    const t = Math.min(1, Math.max(0, (v[i] - 0.4) / 0.2));
    coverage[i] = t * t * (3 - 2 * t);
  }
  const near = boxBlur(coverage, W, H, Math.round(S * 1.4));
  const far = boxBlur(coverage, W, H, Math.round(S * 6));
  const mottle = fractalNoise(W >> 2, H >> 2, 20, 3, 23);
  const [sea, sc] = makeCanvas(W, H);
  const img = sc.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const c = coverage[i];
      const deep = Math.max(0, 1 - far[i] * 3.2);
      const shore = Math.min(1, near[i] * 2.4);
      const m = (mottle[(y >> 2) * (W >> 2) + (x >> 2)] - 0.5) * 10;
      let r = pal.sea[0] * (1 - deep) + pal.seaDeep[0] * deep;
      let g = pal.sea[1] * (1 - deep) + pal.seaDeep[1] * deep;
      let b = pal.sea[2] * (1 - deep) + pal.seaDeep[2] * deep;
      r = r * (1 - shore * 0.6) + pal.seaShore[0] * shore * 0.6 + m;
      g = g * (1 - shore * 0.6) + pal.seaShore[1] * shore * 0.6 + m;
      b = b * (1 - shore * 0.6) + pal.seaShore[2] * shore * 0.6 + m;
      // One faint depth line off the coast, like an engraved chart.
      const rip = c < 0.5 ? Math.max(0, 1 - Math.abs(near[i] - 0.12) / 0.025) * pal.rippleAlpha : 0;
      r = r * (1 - rip) + pal.ripple[0] * rip; g = g * (1 - rip) + pal.ripple[1] * rip; b = b * (1 - rip) + pal.ripple[2] * rip;
      // Dark coastline.
      const inkA = Math.max(0, 1 - Math.abs(v[i] - 0.5) / 0.12) * 0.9;
      r = r * (1 - inkA) + pal.coast[0] * inkA; g = g * (1 - inkA) + pal.coast[1] * inkA; b = b * (1 - inkA) + pal.coast[2] * inkA;
      d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b;
      d[i * 4 + 3] = Math.max(1 - c, inkA) * 255;
    }
  }
  sc.putImageData(img, 0, 0);
  // Sea crossings as dotted routes.
  sc.strokeStyle = pal.crossing;
  sc.lineWidth = S * 0.42;
  sc.lineCap = 'round';
  sc.setLineDash([S * 0.2, S * 1.1]);
  for (const [a, b] of map.crossings) {
    const ax = (map.x(a) + 0.5) * S, ay = (map.y(a) + 0.5) * S, bx = (map.x(b) + 0.5) * S, by = (map.y(b) + 0.5) * S;
    sc.beginPath();
    if (map.wrapsAround(a, b)) {
      // The route leaves one edge of the world and comes back at the other: draw both ends out to the edge.
      const [lx, ly, rx, ry] = ax < bx ? [ax, ay, bx, by] : [bx, by, ax, ay];
      const stub = 14 * S;
      sc.moveTo(lx, ly); sc.lineTo(lx - stub, ly);
      sc.moveTo(rx, ry); sc.lineTo(rx + stub, ry);
    } else {
      sc.moveTo(ax, ay);
      sc.lineTo(bx, by);
    }
    sc.stroke();
  }
  sc.setLineDash([]);
  // Sea names.
  sc.fillStyle = pal.seaLabel;
  sc.textAlign = 'center';
  sc.textBaseline = 'middle';
  for (const s of map.seas) {
    const x = s.x * S, y = s.y * S;
    sc.save();
    sc.translate(x, y);
    sc.rotate(s.angle ?? 0);
    sc.font = `600 ${s.size * S}px ${pal.mapFont}`;
    spacedText(sc, s.name.toUpperCase(), 0, 0, s.size * S * 0.22);
    sc.restore();
  }

  // ---- mist texture
  const [mistTexture, mc] = makeCanvas(RW, RH);
  const cloud = fractalNoise(RW, RH, 70, 5, 31);
  const mimg = mc.createImageData(RW, RH);
  for (let i = 0; i < RW * RH; i++) {
    const n = cloud[i];
    const lit = (n - 0.5) * 34;
    mimg.data[i * 4] = pal.mist[0] + lit;
    mimg.data[i * 4 + 1] = pal.mist[1] + lit;
    mimg.data[i * 4 + 2] = pal.mist[2] + lit;
    mimg.data[i * 4 + 3] = Math.min(255, 60 + n * 160) * pal.mistAlpha;
  }
  mc.putImageData(mimg, 0, 0);

  // ---- fine grain on the land colours
  const [grain, gc] = makeCanvas(128, 128);
  const gd = gc.createImageData(128, 128);
  for (let i = 0; i < 128 * 128; i++) {
    const n = Math.random() < 0.5 ? 0 : 255;
    gd.data[i * 4] = n; gd.data[i * 4 + 1] = n; gd.data[i * 4 + 2] = n;
    gd.data[i * 4 + 3] = Math.random() * 255 * pal.grain;
  }
  gc.putImageData(gd, 0, 0);
  pc.fillStyle = pc.createPattern(grain, 'repeat')!;
  pc.fillRect(0, 0, RW, RH);

  // ---- minimap picture
  const [thumb, tc] = makeCanvas(map.width, map.height);
  tc.drawImage(paper, 0, 0, map.width, map.height);
  tc.globalCompositeOperation = 'soft-light';
  tc.drawImage(shade, 0, 0, map.width, map.height);
  tc.globalCompositeOperation = 'source-over';
  tc.drawImage(sea, 0, 0, map.width, map.height);

  return { paper, shade, sea, mistTexture, thumb };
}

/** Draws text with extra space between letters, centred on x. */
function spacedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, gap: number): void {
  const widths = [...text].map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + gap * (text.length - 1);
  let cx = x - total / 2;
  const align = ctx.textAlign;
  ctx.textAlign = 'left';
  [...text].forEach((ch, i) => { ctx.fillText(ch, cx, y); cx += widths[i] + gap; });
  ctx.textAlign = align;
}
