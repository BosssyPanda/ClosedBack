import { GameMap, SEA } from '../game/map';

/** Pixels per tile in the painted base layers. */
export const BASE_SCALE = 4;

const PAPER: [number, number, number] = [236, 222, 189];
const SEA_RGB: [number, number, number] = [160, 186, 183];
const INK: [number, number, number] = [74, 55, 36];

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
 * Paints the static map once: an aged paper layer, and a sea layer (sea wash, ink coastline,
 * ripple lines, sea crossings) that is drawn above the territory colours.
 */
export function buildBaseLayers(map: GameMap): { paper: HTMLCanvasElement; sea: HTMLCanvasElement } {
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
    blotData.data[i * 4] = 150 + n * 60;
    blotData.data[i * 4 + 1] = 120 + n * 50;
    blotData.data[i * 4 + 2] = 80 + n * 40;
    blotData.data[i * 4 + 3] = 255;
  }
  bc.putImageData(blotData, 0, 0);
  pc.globalAlpha = 0.16;
  pc.globalCompositeOperation = 'multiply';
  pc.imageSmoothingEnabled = true;
  pc.drawImage(blot, 0, 0, W, H);
  const [grain, gc] = makeCanvas(256, 256);
  const grainData = gc.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const n = 200 + Math.random() * 55;
    grainData.data[i * 4] = n;
    grainData.data[i * 4 + 1] = n * 0.97;
    grainData.data[i * 4 + 2] = n * 0.9;
    grainData.data[i * 4 + 3] = 255;
  }
  gc.putImageData(grainData, 0, 0);
  pc.globalAlpha = 0.35;
  pc.fillStyle = pc.createPattern(grain, 'repeat')!;
  pc.fillRect(0, 0, W, H);
  pc.globalAlpha = 1;
  const vignette = pc.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  vignette.addColorStop(0, 'rgba(255,255,255,0)');
  vignette.addColorStop(1, 'rgba(120,85,45,0.45)');
  pc.fillStyle = vignette;
  pc.fillRect(0, 0, W, H);
  pc.globalCompositeOperation = 'source-over';

  // Region names, in the style of an old map.
  pc.fillStyle = 'rgba(92, 66, 40, 0.38)';
  pc.textAlign = 'center';
  pc.textBaseline = 'middle';
  for (const p of map.places) {
    if (p.kind !== 'land') continue;
    pc.font = `italic ${S * 6.5}px "IM Fell English", Georgia, serif`;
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
    let a = (1 - c) * 0.82;
    // Darker water close to the shore.
    const shore = Math.min(1, near[i] * 2.2);
    r -= shore * 22; g -= shore * 18; b -= shore * 12;
    // Ripple lines.
    const ripple1 = 1 - Math.min(1, Math.abs(near[i] - 0.16) / 0.03);
    const ripple2 = 1 - Math.min(1, Math.abs(far[i] - 0.1) / 0.018);
    const rip = (c < 0.5 ? Math.max(ripple1 * 0.35, ripple2 * 0.22) : 0);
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
  sc.globalCompositeOperation = 'multiply';
  sc.globalAlpha = 0.25;
  sc.fillStyle = sc.createPattern(grain, 'repeat')!;
  sc.fillRect(0, 0, W, H);
  sc.globalCompositeOperation = 'destination-in';
  sc.globalAlpha = 1;
  // Keep the grain only where the sea layer had paint.
  const [maskC, mc] = makeCanvas(W, H);
  mc.putImageData(img, 0, 0);
  sc.drawImage(maskC, 0, 0);
  sc.globalCompositeOperation = 'source-over';

  // Sea crossings as dotted routes.
  sc.strokeStyle = 'rgba(74,55,36,0.75)';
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
