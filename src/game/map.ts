/** The map: which tiles are land, sea crossings between land pieces, and place names. */
export interface MapData {
  name: string;
  width: number;
  height: number;
  bounds: { lon0: number; lon1: number; lat0: number; lat1: number };
  rle: number[];
  crossings: [number, number][];
  places: { name: string; x: number; y: number; kind: 'town' | 'land' }[];
}

export const SEA = 0;
export const LAND = 1;
/** Land that can't be reached from the main continent: drawn, never owned. */
export const CUT_OFF = 2;

export class GameMap {
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly terrain: Uint8Array;
  readonly playableTiles: number;
  /** Extra neighbours across a short stretch of sea. */
  readonly crossingLinks = new Map<number, number[]>();
  readonly crossings: [number, number][];
  readonly places: MapData['places'];
  readonly towns: MapData['places'];
  readonly name: string;
  readonly bounds: MapData['bounds'];

  constructor(data: MapData) {
    this.name = data.name;
    this.width = data.width;
    this.height = data.height;
    this.size = data.width * data.height;
    this.bounds = data.bounds;
    this.terrain = new Uint8Array(this.size);
    let i = 0;
    for (let r = 0; r < data.rle.length; r += 2) {
      this.terrain.fill(data.rle[r], i, i + data.rle[r + 1]);
      i += data.rle[r + 1];
    }
    let playable = 0;
    for (let t = 0; t < this.size; t++) if (this.terrain[t] === LAND) playable++;
    this.playableTiles = playable;
    this.crossings = data.crossings;
    for (const [a, b] of data.crossings) {
      if (!this.crossingLinks.has(a)) this.crossingLinks.set(a, []);
      if (!this.crossingLinks.has(b)) this.crossingLinks.set(b, []);
      this.crossingLinks.get(a)!.push(b);
      this.crossingLinks.get(b)!.push(a);
    }
    this.places = data.places;
    this.towns = data.places.filter((p) => p.kind === 'town');
  }

  isLand(t: number): boolean {
    return this.terrain[t] === LAND;
  }
  x(t: number): number {
    return t % this.width;
  }
  y(t: number): number {
    return (t / this.width) | 0;
  }
  tile(x: number, y: number): number {
    return y * this.width + x;
  }
  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  dist(a: number, b: number): number {
    return Math.hypot(this.x(a) - this.x(b), this.y(a) - this.y(b));
  }

  /** Calls fn for each playable neighbour of t (4 directions plus sea crossings). */
  forNeighbors(t: number, fn: (n: number) => void): void {
    const x = t % this.width;
    const w = this.width;
    if (x > 0 && this.terrain[t - 1] === LAND) fn(t - 1);
    if (x < w - 1 && this.terrain[t + 1] === LAND) fn(t + 1);
    if (t >= w && this.terrain[t - w] === LAND) fn(t - w);
    if (t < this.size - w && this.terrain[t + w] === LAND) fn(t + w);
    const links = this.crossingLinks.get(t);
    if (links) for (const n of links) fn(n);
  }

  /** Calls fn for every playable tile within radius r of tile t. */
  forRadius(t: number, r: number, fn: (n: number) => void): void {
    const cx = this.x(t), cy = this.y(t);
    const r2 = r * r;
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= this.height) continue;
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= this.width || dx * dx + dy * dy > r2) continue;
        const n = y * this.width + x;
        if (this.terrain[n] === LAND) fn(n);
      }
    }
  }

  /** Name of the nearest town, for news reports. */
  nearestTown(t: number): string {
    const x = this.x(t), y = this.y(t);
    let best = '', bestD = Infinity;
    for (const p of this.towns) {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bestD) { bestD = d; best = p.name; }
    }
    return best;
  }
}

/** Finds the playable land tile nearest a latitude and longitude, or -1. */
export function tileAtLatLon(map: GameMap, lat: number, lon: number, searchRadius = 6): number {
  const { lon0, lon1, lat0, lat1 } = map.bounds;
  const cos = Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180);
  const ppd = map.width / ((lon1 - lon0) * cos);
  const px = Math.round((lon - lon0) * cos * ppd - 0.5);
  const py = Math.round((lat1 - lat) * ppd - 0.5);
  let best = -1, bestD = Infinity;
  for (let dy = -searchRadius; dy <= searchRadius; dy++) {
    for (let dx = -searchRadius; dx <= searchRadius; dx++) {
      const x = px + dx, y = py + dy;
      if (!map.inside(x, y)) continue;
      const t = map.tile(x, y);
      if (!map.isLand(t)) continue;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = t; }
    }
  }
  return best;
}
