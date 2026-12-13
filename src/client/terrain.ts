import { GROUND, LAND, type GameMap } from '../game/map';

/**
 * Atlas symbols for the ground: little trees for forest, bumps for hills, shaded peaks for
 * mountains and stipple for desert, like the engraved maps of old atlases. They show where
 * marches will be costly (rough ground costs more troops), and make the land read as real
 * geography rather than flat colour. Drawn crisp on top of the map when zoomed in; they fade out
 * as you zoom away, where the hill shading already tells the story.
 */

interface Mark { x: number; y: number; type: number; v: number; s: number }

const CELL = 32; // tiles per bucket, for quick culling

export class TerrainMarks {
  private buckets = new Map<number, Mark[]>();
  private bx: number;
  private sprites = new Map<string, HTMLCanvasElement>();

  constructor(private map: GameMap) {
    this.bx = Math.ceil(map.width / CELL);
    // One possible mark every few tiles, nudged off the grid so it never looks like a pattern.
    for (let y = 1; y < map.height - 1; y += 2) {
      for (let x = (y >> 1) & 1 ? 1 : 2; x < map.width - 1; x += 3) {
        const jx = hash(x, y, 1), jy = hash(x, y, 2);
        const tx = Math.min(map.width - 1, Math.floor(x + (jx - 0.5) * 2.2)), ty = Math.min(map.height - 1, Math.floor(y + (jy - 0.5) * 1.6));
        const t = map.tile(tx, ty);
        const g = map.ground[t];
        if (map.terrain[t] !== LAND || g === GROUND.PLAINS) continue;
        // Thin out: mountains are big symbols, forests and desert need fewer.
        // (Thinner since the ground is painted everywhere: the colour already says forest or hills.)
        const keep = g === GROUND.MOUNTAINS ? 0.55 : g === GROUND.HILLS ? 0.28 : g === GROUND.FOREST ? 0.32 : 0.25;
        if (hash(x, y, 3) > keep) continue;
        // Keep symbols off the coast.
        if (!this.inland(tx, ty)) continue;
        const m: Mark = { x: tx + jx, y: ty + jy, type: g, v: Math.floor(hash(x, y, 4) * 3), s: 0.85 + hash(x, y, 5) * 0.35 };
        const k = Math.floor(m.x / CELL) + Math.floor(m.y / CELL) * this.bx;
        let list = this.buckets.get(k);
        if (!list) this.buckets.set(k, (list = []));
        list.push(m);
      }
    }
  }

  private inland(x: number, y: number): boolean {
    const m = this.map;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (!m.inside(xx, yy) || m.terrain[m.tile(xx, yy)] !== LAND) return false;
    }
    return true;
  }

  /**
   * Draws the marks in view. `seen(t)` hides them on land never seen (the mist covers it).
   * cam: tile at screen centre and pixels per tile.
   */
  draw(ctx: CanvasRenderingContext2D, cam: { x: number; y: number; zoom: number }, W: number, H: number, dpr: number, seen: (t: number) => boolean): void {
    const z = cam.zoom;
    const alpha = Math.min(1, Math.max(0, (z - 2.4) / 1.6));
    if (alpha <= 0) return;
    const x0 = cam.x - W / 2 / z - 2, x1 = cam.x + W / 2 / z + 2, y0 = cam.y - H / 2 / z - 2, y1 = cam.y + H / 2 / z + 2;
    const size = Math.round(Math.min(28, Math.max(9, z * 2.3)));
    ctx.globalAlpha = alpha;
    for (let by = Math.max(0, Math.floor(y0 / CELL)); by <= Math.floor(y1 / CELL); by++) {
      for (let bx = Math.max(0, Math.floor(x0 / CELL)); bx <= Math.min(this.bx - 1, Math.floor(x1 / CELL)); bx++) {
        const list = this.buckets.get(bx + by * this.bx);
        if (!list) continue;
        for (const m of list) {
          if (m.x < x0 || m.x > x1 || m.y < y0 || m.y > y1) continue;
          if (!seen(this.map.tile(Math.floor(m.x), Math.floor(m.y)))) continue;
          const sz = Math.round(size * m.s);
          const img = this.sprite(m.type, m.v, sz, dpr);
          const sx = (m.x - cam.x) * z + W / 2, sy = (m.y - cam.y) * z + H / 2;
          const w = img.width / dpr, h = img.height / dpr;
          ctx.drawImage(img, sx - w / 2, sy - h * 0.7, w, h);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  private sprite(type: number, v: number, size: number, dpr: number): HTMLCanvasElement {
    const key = `${type}|${v}|${size}|${dpr}`;
    let c = this.sprites.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    const box = Math.ceil(size * 1.5);
    c.width = c.height = Math.ceil(box * dpr);
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    g.translate(box / 2, box * 0.7);
    drawMark(g, type, v, size);
    this.sprites.set(key, c);
    return c;
  }
}

const INK = 'rgba(52,44,34,0.62)';
const INK_SOFT = 'rgba(52,44,34,0.32)';
const LIGHT = 'rgba(250,244,230,0.55)';

/** One symbol, standing on (0, 0), about `s` pixels tall. */
function drawMark(g: CanvasRenderingContext2D, type: number, v: number, s: number): void {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(0.8, s / 14);
  if (type === GROUND.MOUNTAINS) {
    // A peak with a lit west face and a shaded east face, sometimes with a smaller one beside it.
    const peak = (cx: number, h: number, w: number) => {
      g.beginPath(); g.moveTo(cx - w, 0); g.lineTo(cx, -h); g.lineTo(cx, 0); g.closePath();
      g.fillStyle = LIGHT; g.fill();
      g.beginPath(); g.moveTo(cx, -h); g.lineTo(cx + w, 0); g.lineTo(cx, 0); g.closePath();
      g.fillStyle = INK_SOFT; g.fill();
      g.beginPath(); g.moveTo(cx - w, 0); g.lineTo(cx, -h); g.lineTo(cx + w, 0);
      g.strokeStyle = INK; g.stroke();
    };
    if (v === 2) { peak(-s * 0.28, s * 0.55, s * 0.32); peak(s * 0.18, s * 0.8, s * 0.42); }
    else peak(0, s * (v === 1 ? 0.7 : 0.82), s * 0.46);
  } else if (type === GROUND.HILLS) {
    // Two or three soft bumps with a little hatching on their shaded side.
    const bump = (cx: number, w: number, h: number) => {
      g.beginPath(); g.moveTo(cx - w, 0); g.quadraticCurveTo(cx, -h * 2, cx + w, 0);
      g.strokeStyle = INK; g.stroke();
      g.beginPath(); g.moveTo(cx + w * 0.25, -h * 0.55); g.lineTo(cx + w * 0.45, -h * 0.1);
      g.strokeStyle = INK_SOFT; g.stroke();
    };
    bump(-s * 0.22, s * 0.3, s * 0.22);
    bump(s * 0.2, s * 0.34, s * 0.28);
    if (v === 1) bump(0, s * 0.22, s * 0.16);
  } else if (type === GROUND.FOREST) {
    // A small stand of round-crowned trees.
    const tree = (cx: number, cy: number, r: number) => {
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx, cy - r * 1.1);
      g.strokeStyle = INK; g.stroke();
      g.beginPath(); g.arc(cx, cy - r * 1.5, r, 0, Math.PI * 2);
      g.fillStyle = 'rgba(78,92,58,0.42)'; g.fill();
      g.strokeStyle = INK; g.stroke();
    };
    const r = s * 0.17;
    if (v === 0) { tree(-s * 0.2, 0, r); tree(s * 0.18, -s * 0.05, r * 1.1); }
    else if (v === 1) { tree(-s * 0.26, 0, r * 0.9); tree(0, -s * 0.12, r * 1.1); tree(s * 0.26, 0, r * 0.95); }
    else tree(0, 0, r * 1.2);
  } else if (type === GROUND.DESERT) {
    // A dune line and a few grains of sand.
    g.beginPath(); g.moveTo(-s * 0.4, 0); g.quadraticCurveTo(-s * 0.1, -s * 0.22, s * 0.4, -s * 0.02);
    g.strokeStyle = 'rgba(120,92,52,0.5)'; g.stroke();
    g.fillStyle = 'rgba(120,92,52,0.45)';
    for (let i = 0; i < 4; i++) {
      const a = hash(i, v, 9) - 0.5, b = hash(i, v, 10);
      g.beginPath(); g.arc(a * s * 0.7, -b * s * 0.35 - s * 0.05, Math.max(0.6, s / 22), 0, Math.PI * 2); g.fill();
    }
  }
}

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
