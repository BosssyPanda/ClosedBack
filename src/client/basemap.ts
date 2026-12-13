import { GameMap, SEA } from '../game/map';
import type { Palette } from './palette';

/** Pixels per tile in the painted base layers. */
export const BASE_SCALE = 4;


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

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/**
 * Paints the static map once in the chosen style: a land layer, and a sea layer (sea colour,
 * coastline, ripple lines, sea crossings) that is drawn above the territory colours.
 */
export function buildBaseLayers(map: GameMap, pal: Palette): { paper: HTMLCanvasElement; sea: HTMLCanvasElement } {
  const PAPER = pal.land, SEA_RGB = pal.sea, INK = pal.coast;
  const S = BASE_SCALE;
  const W = map.width * S, H = map.height * S;

  // Smooth land mask: bilinear upscale of the tile grid.
  const v = new Float32Array(W * H);
  const land = (x: number, y: number) => {
    x = Math.min(map.width - 1, Math.max(0, x));
    y = Math.min(map.height - 1, Math.max(0, y));
    return map.terrain[y * map.width + x] === SEA ? 0 : 1;
  };
  for (let py = 0; py < H; py++) {
    const fy = (py + 0.5) / S - 0.5, y0 = Math.floor(fy), ty = fy - y0;
    for (let px = 0; px < W; px++) {
      const fx = (px + 0.5) / S - 0.5, x0 = Math.floor(fx), tx = fx - x0;
      const a = land(x0, y0) * (1 - tx) + land(x0 + 1, y0) * tx;
      const b = land(x0, y0 + 1) * (1 - tx) + land(x0 + 1, y0 + 1) * tx;
      v[py * W + px] = a * (1 - ty) + b * ty;
    }
  }
  const coverage = new Float32Array(W * H);
  for (let i = 0; i < v.length; i++) {
    const t = Math.min(1, Math.max(0, (v[i] - 0.4) / 0.2));
    coverage[i] = t * t * (3 - 2 * t);
  }
  const near = boxBlur(coverage, W, H, Math.round(S * 1.6));
  const far = boxBlur(coverage, W, H, Math.round(S * 3.5));

  // Paper.
  const [paper, pc] = makeCanvas(W, H);
  pc.fillStyle = `rgb(${PAPER.join(',')})`;
  pc.fillRect(0, 0, W, H);
  const [blot, bc] = makeCanvas(48, 38);
  const blotData = bc.createImageData(48, 38);
  for (let i = 0; i < 48 * 38; i++) {
    const n = Math.random();
    blotData.data[i * 4] = pal.landTone[0];
    blotData.data[i * 4 + 1] = pal.landTone[1];
    blotData.data[i * 4 + 2] = pal.landTone[2];
    blotData.data[i * 4 + 3] = n * 255 * pal.blotch;
  }
  bc.putImageData(blotData, 0, 0);
  pc.imageSmoothingEnabled = true;
  pc.drawImage(blot, 0, 0, W, H);
  const [grain, gc] = makeCanvas(256, 256);
  const grainData = gc.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const n = Math.random() < 0.5 ? 0 : 255;
    grainData.data[i * 4] = n;
    grainData.data[i * 4 + 1] = n;
    grainData.data[i * 4 + 2] = n;
    grainData.data[i * 4 + 3] = Math.random() * 255 * pal.grain;
  }
  gc.putImageData(grainData, 0, 0);
  pc.fillStyle = pc.createPattern(grain, 'repeat')!;
  pc.fillRect(0, 0, W, H);
  if (pal.vignette) {
    const vignette = pc.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    vignette.addColorStop(0, 'rgba(255,255,255,0)');
    vignette.addColorStop(1, pal.vignette);
    pc.fillStyle = vignette;
    pc.fillRect(0, 0, W, H);
  }

  // Region names, in the style of an old map.
  pc.fillStyle = pal.regionLabel;
  pc.textAlign = 'center';
  pc.textBaseline = 'middle';
  for (const p of map.places) {
    if (p.kind !== 'land') continue;
    pc.font = `600 ${S * 6}px ${pal.mapFont}`;
    const text = p.name.toUpperCase().split('').join(String.fromCharCode(8202));
    pc.fillText(text, (p.x + 0.5) * S, (p.y + 0.5) * S);
  }

  // Sea layer: transparent over land.
  const [sea, sc] = makeCanvas(W, H);
  const img = sc.createImageData(W, H);
  const d = img.data;
  for (let i = 0; i < W * H; i++) {
    const c = coverage[i];
    let r = SEA_RGB[0], g = SEA_RGB[1], b = SEA_RGB[2];
    let a = 1 - c;
    // Water changes colour close to the shore.
    const shore = Math.min(1, near[i] * 2.2);
    r += shore * pal.shore[0]; g += shore * pal.shore[1]; b += shore * pal.shore[2];
    // Ripple lines.
    const ripple1 = 1 - Math.min(1, Math.abs(near[i] - 0.16) / 0.03);
    const ripple2 = 1 - Math.min(1, Math.abs(far[i] - 0.1) / 0.018);
    const rip = (c < 0.5 ? Math.max(ripple1, ripple2 * 0.65) * pal.ripple : 0);
    // Ink coastline.
    const ink = Math.max(0, 1 - Math.abs(v[i] - 0.5) / 0.1);
    const inkA = Math.max(ink * 0.95, rip);
    r = r * (1 - inkA) + INK[0] * inkA;
    g = g * (1 - inkA) + INK[1] * inkA;
    b = b * (1 - inkA) + INK[2] * inkA;
    a = Math.max(a, inkA);
    d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = a * 255;
  }
  sc.putImageData(img, 0, 0);

  // Sea crossings as dotted routes.
  sc.strokeStyle = `rgba(${INK.join(',')},0.8)`;
  sc.lineWidth = S * 0.45;
  sc.setLineDash([S * 0.8, S * 0.9]);
  for (const [a, b] of map.crossings) {
    sc.beginPath();
    sc.moveTo((map.x(a) + 0.5) * S, (map.y(a) + 0.5) * S);
    sc.lineTo((map.x(b) + 0.5) * S, (map.y(b) + 0.5) * S);
    sc.stroke();
  }
  sc.setLineDash([]);
  return { paper, sea };
}
