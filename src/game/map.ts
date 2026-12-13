/** Ground types, one per tile (sea tiles are 0). Built from real heights and land cover. */
export const GROUND = { PLAINS: 0, FOREST: 1, HILLS: 2, MOUNTAINS: 3, DESERT: 4 } as const;
export type GroundType = (typeof GROUND)[keyof typeof GROUND];

/** Place names change when a player reaches the medieval era. */
export type Era = 'ancient' | 'medieval';

export interface MapPlace {
  /** Ancient name ('' = not there in the ancient era). */
  name: string;
  /** Medieval name, only when it differs ('' = gone by the medieval era). */
  medieval?: string;
  x: number;
  y: number;
  kind: 'town' | 'land';
}

/** A country's start, resolved to a tile when the map was built. */
export interface MapCountry { name: string; color: string; tile: number; lat?: number; lon?: number }
export interface MapTribe { name: string; tile: number }
/** A sea name label, in tiles (size = letter height in tiles, angle in radians). */
export interface MapSea { name: string; medieval?: string; x: number; y: number; size: number; angle: number }

export type MapProjection =
  | { type: 'equirect'; lon0: number; lat1: number; cos: number; ppd: number }
  | { type: 'equalearth'; center: number; scale: number; x0: number; y0: number };

/** The map: which tiles are land, sea crossings between land pieces, and place names. */
export interface MapData {
  id?: string;
  name: string;
  width: number;
  height: number;
  bounds: { lon0: number; lon1: number; lat0: number; lat1: number };
  projection?: MapProjection;
  rle: number[];
  /** Ground type per tile, run-length encoded like rle. */
  ground?: number[];
  crossings: [number, number][];
  places: MapPlace[];
  seas?: MapSea[];
  countries?: MapCountry[];
  tribes?: MapTribe[];
  /** Smooth coastlines for drawing: each ring is [x0, y0, x1, y1, ...] in tiles. */
  coast?: number[][];
}

export const SEA = 0;
export const LAND = 1;
/** Land that can't be reached from the main continent: drawn, never owned. */
export const CUT_OFF = 2;

const EE = { A1: 1.340264, A2: -0.081106, A3: 0.000893, A4: 0.003796, M: Math.sqrt(3) / 2 };

/** Turns a latitude and longitude into map coordinates in tiles (same maths as scripts/maps/projection.mjs). */
export function project(data: Pick<MapData, 'bounds' | 'width' | 'projection'>, lat: number, lon: number): [number, number] {
  const p = data.projection;
  if (p && p.type === 'equalearth') {
    let rel = lon - p.center;
    while (rel < -180) rel += 360;
    while (rel >= 180) rel -= 360;
    const th = Math.asin(EE.M * Math.sin((lat * Math.PI) / 180));
    const t2 = th * th, t6 = t2 * t2 * t2;
    const x = ((rel * Math.PI) / 180) * Math.cos(th) / (EE.M * (EE.A1 + 3 * EE.A2 * t2 + t6 * (7 * EE.A3 + 9 * EE.A4 * t2)));
    const y = th * (EE.A1 + EE.A2 * t2 + t6 * (EE.A3 + EE.A4 * t2));
    return [p.x0 + x * p.scale, p.y0 - y * p.scale];
  }
  if (p && p.type === 'equirect') return [(lon - p.lon0) * p.cos * p.ppd, (p.lat1 - lat) * p.ppd];
  // Maps built before projections were stored: equirectangular over the bounds.
  const { lon0, lon1, lat0, lat1 } = data.bounds;
  const cos = Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180);
  const ppd = data.width / ((lon1 - lon0) * cos);
  return [(lon - lon0) * cos * ppd, (lat1 - lat) * ppd];
}

function unRle(rle: number[] | undefined, size: number): Uint8Array {
  const out = new Uint8Array(size);
  if (!rle) return out;
  let i = 0;
  for (let r = 0; r < rle.length; r += 2) {
    out.fill(rle[r], i, i + rle[r + 1]);
    i += rle[r + 1];
  }
  return out;
}

export class GameMap {
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly terrain: Uint8Array;
  readonly playableTiles: number;
  /**
   * Short stretches of sea between land pieces. Troops no longer walk across them (Cindy, 13 Dec
   * 2026: crossing the sea needs a port and ships); they show which land a ship can reach.
   */
  readonly crossingLinks = new Map<number, number[]>();
  /** The map wraps east to west for ships (the World map: the Pacific joins at the edges). */
  readonly wraps: boolean;
  readonly crossings: [number, number][];
  readonly places: MapPlace[];
  readonly towns: MapPlace[];
  readonly name: string;
  readonly id: string;
  readonly bounds: MapData['bounds'];
  readonly projection: MapProjection | undefined;
  /** Ground type per tile (GROUND values; all plains on maps built without it). */
  readonly ground: Uint8Array;
  /** Countries and tribes, in start order, with their start tiles. */
  readonly countries: MapCountry[];
  readonly tribes: MapTribe[];
  readonly seas: MapSea[];
  readonly coast: number[][];

  constructor(data: MapData) {
    this.name = data.name;
    this.id = data.id ?? 'europe';
    this.width = data.width;
    this.height = data.height;
    this.size = data.width * data.height;
    this.bounds = data.bounds;
    this.projection = data.projection;
    this.terrain = unRle(data.rle, this.size);
    this.ground = unRle(data.ground, this.size);
    this.countries = data.countries ?? [];
    this.tribes = data.tribes ?? [];
    this.seas = data.seas ?? [];
    this.coast = data.coast ?? [];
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
    this.wraps = data.crossings.some(([a, b]) => this.wrapsAround(a, b));
    this.places = data.places;
    this.towns = data.places.filter((p) => p.kind === 'town');
  }

  /** A place's name in an era ('' when it has none then). */
  placeName(p: MapPlace, era: Era = 'ancient'): string {
    return era === 'medieval' && p.medieval !== undefined ? p.medieval : p.name;
  }

  /** True for a crossing that leaves one edge of the world map and comes back at the other (the Bering Strait). */
  wrapsAround(a: number, b: number): boolean {
    return Math.abs(this.x(a) - this.x(b)) > this.width / 2;
  }

  isLand(t: number): boolean {
    return this.terrain[t] === LAND;
  }
  isSea(t: number): boolean {
    return this.terrain[t] === SEA;
  }
  /** Land with sea next to it (where ports go and ships land). */
  isCoast(t: number): boolean {
    if (this.terrain[t] !== LAND) return false;
    const w = this.width, x = t % w;
    return (x > 0 && this.terrain[t - 1] === SEA) || (x < w - 1 && this.terrain[t + 1] === SEA)
      || (t >= w && this.terrain[t - w] === SEA) || (t < this.size - w && this.terrain[t + w] === SEA);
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

  /** Calls fn for each playable neighbour of t over land (4 directions). Sea needs ships. */
  forNeighbors(t: number, fn: (n: number) => void): void {
    const x = t % this.width;
    const w = this.width;
    if (x > 0 && this.terrain[t - 1] === LAND) fn(t - 1);
    if (x < w - 1 && this.terrain[t + 1] === LAND) fn(t + 1);
    if (t >= w && this.terrain[t - w] === LAND) fn(t - w);
    if (t < this.size - w && this.terrain[t + w] === LAND) fn(t + w);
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

  /** Name of the nearest town in that era, for news reports. */
  nearestTown(t: number, era: Era = 'ancient'): string {
    const x = this.x(t), y = this.y(t);
    let best = '', bestD = Infinity;
    for (const p of this.towns) {
      const name = this.placeName(p, era);
      if (!name) continue;
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bestD) { bestD = d; best = name; }
    }
    return best;
  }
}

/** Finds the playable land tile nearest a latitude and longitude, or -1. */
export function tileAtLatLon(map: GameMap, lat: number, lon: number, searchRadius = 6): number {
  const [fx, fy] = project(map, lat, lon);
  const px = Math.floor(fx), py = Math.floor(fy);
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
