/**
 * Sea routes for ships (Cindy, 13 Dec 2026: no walking across the sea; build a port, and ships
 * sail anywhere from it). A breadth-first search over sea tiles from the water next to our ports
 * finds the closest beach to where the player clicked that a ship can reach.
 */
import type { GameMap } from './map';

/** Search buffers, reused between searches on the same map (big maps have over half a million tiles). */
interface Buffers { size: number; parent: Int32Array; stamp: Uint32Array; queue: Int32Array; goal: Int32Array; mark: number }
const buffers = new WeakMap<GameMap, Buffers>();
function buffersFor(map: GameMap): Buffers {
  let b = buffers.get(map);
  if (!b) {
    b = { size: map.size, parent: new Int32Array(map.size), stamp: new Uint32Array(map.size), queue: new Int32Array(map.size), goal: new Int32Array(map.size), mark: 0 };
    buffers.set(map, b);
  }
  return b;
}

/** Calls fn for each sea tile next to t (4 directions; the World map wraps east to west). */
export function forSeaNeighbors(map: GameMap, t: number, fn: (n: number) => void): void {
  const w = map.width, x = t % w, y = (t / w) | 0;
  const sea = (n: number) => { if (map.isSea(n)) fn(n); };
  if (x > 0) sea(t - 1); else if (map.wraps) sea(t + w - 1);
  if (x < w - 1) sea(t + 1); else if (map.wraps) sea(t - w + 1);
  if (y > 0) sea(t - w);
  if (y < map.height - 1) sea(t + w);
}

export interface SeaRoute {
  /** Sea tiles from the port's shore to the water off the beach. */
  path: number[];
  /** The land tile the ship lands on. */
  landing: number;
  /** The port it sails from. */
  port: number;
}

/**
 * The route from one of `ports` to the beach nearest `click` (within `radius` tiles) that a ship
 * can reach. `beachOk` says which land tiles may be landed on. Null when no beach can be reached.
 */
export function seaRoute(map: GameMap, ports: number[], click: number, radius: number, beachOk: (t: number) => boolean): SeaRoute | null {
  const b = buffersFor(map);
  b.mark++;
  if (b.mark === 0xffffffff) { b.stamp.fill(0); b.mark = 1; }
  const mark = b.mark;
  // Beaches near the click, nearest first. Each sea tile off a beach remembers its best beach.
  const beaches: number[] = [];
  map.forRadius(click, radius, (t) => { if (beachOk(t) && map.isCoast(t)) beaches.push(t); });
  if (!beaches.length) return null;
  beaches.sort((p, q) => map.dist(p, click) - map.dist(q, click));
  const goalMark = mark; // goal[] entries are valid only where stamp says this search set them
  const goalStamp = new Map<number, number>(); // sea tile -> rank of its best beach
  beaches.forEach((t, rank) => forSeaNeighbors(map, t, (s) => { if (!goalStamp.has(s)) { goalStamp.set(s, rank); b.goal[s] = t; } }));
  // Search outward from every port's shore at once.
  let head = 0, tail = 0;
  for (const port of ports) {
    forSeaNeighbors(map, port, (s) => {
      if (b.stamp[s] === goalMark) return;
      b.stamp[s] = goalMark;
      b.parent[s] = -1 - port; // a negative parent names the port
      b.queue[tail++] = s;
    });
  }
  let best = -1, bestRank = Infinity;
  while (head < tail) {
    const s = b.queue[head++];
    const rank = goalStamp.get(s);
    if (rank !== undefined && rank < bestRank) {
      best = s; bestRank = rank;
      if (rank === 0) break; // the beach nearest the click: done
    }
    forSeaNeighbors(map, s, (n) => {
      if (b.stamp[n] === goalMark) return;
      b.stamp[n] = goalMark;
      b.parent[n] = s;
      b.queue[tail++] = n;
    });
  }
  if (best < 0) return null;
  const path: number[] = [];
  let s = best;
  while (s >= 0) { path.push(s); s = b.parent[s]; }
  const port = -1 - s;
  path.reverse();
  return { path, landing: b.goal[best], port };
}

/** Which piece of land each tile belongs to (-1 for sea), worked out once per map. */
const landmasses = new WeakMap<GameMap, Int32Array>();
export function landmassOf(map: GameMap): Int32Array {
  let ids = landmasses.get(map);
  if (ids) return ids;
  ids = new Int32Array(map.size).fill(-1);
  const queue = new Int32Array(map.size);
  let next = 0;
  for (let t = 0; t < map.size; t++) {
    if (ids[t] >= 0 || !map.isLand(t)) continue;
    const id = next++;
    let head = 0, tail = 0;
    ids[t] = id;
    queue[tail++] = t;
    while (head < tail) {
      const c = queue[head++];
      map.forNeighbors(c, (n) => { if (ids![n] < 0) { ids![n] = id; queue[tail++] = n; } });
    }
  }
  landmasses.set(map, ids);
  return ids;
}

/** Which body of water each sea tile belongs to (-1 for land), and how big each body is. */
const seas = new WeakMap<GameMap, { ids: Int32Array; sizes: number[] }>();
export function seaBodies(map: GameMap): { ids: Int32Array; sizes: number[] } {
  let s = seas.get(map);
  if (s) return s;
  const ids = new Int32Array(map.size).fill(-1);
  const sizes: number[] = [];
  const queue = new Int32Array(map.size);
  for (let t = 0; t < map.size; t++) {
    if (ids[t] >= 0 || !map.isSea(t)) continue;
    const id = sizes.length;
    let head = 0, tail = 0;
    ids[t] = id;
    queue[tail++] = t;
    while (head < tail) {
      const c = queue[head++];
      forSeaNeighbors(map, c, (n) => { if (ids[n] < 0) { ids[n] = id; queue[tail++] = n; } });
    }
    sizes.push(tail);
  }
  s = { ids, sizes };
  seas.set(map, s);
  return s;
}

/** The size of the biggest body of water touching coast tile t (0 if none). */
export function seaSizeAt(map: GameMap, t: number): number {
  const { ids, sizes } = seaBodies(map);
  let best = 0;
  forSeaNeighbors(map, t, (s) => { best = Math.max(best, sizes[ids[s]]); });
  return best;
}

/**
 * The nearest beach a ship from `ports` can reach that satisfies `beachOk` (for the computer
 * countries: the closest land worth landing on). Searches outward over the sea from the ports.
 */
export function nearestBeach(map: GameMap, ports: number[], beachOk: (t: number) => boolean, maxSteps = Infinity): SeaRoute | null {
  const b = buffersFor(map);
  b.mark++;
  if (b.mark === 0xffffffff) { b.stamp.fill(0); b.mark = 1; }
  const mark = b.mark;
  let head = 0, tail = 0;
  for (const port of ports) {
    forSeaNeighbors(map, port, (s) => {
      if (b.stamp[s] === mark) return;
      b.stamp[s] = mark;
      b.parent[s] = -1 - port;
      b.queue[tail++] = s;
    });
  }
  const w = map.width;
  while (head < tail && head < maxSteps) {
    const s = b.queue[head++];
    // Land next to this water?
    const x = s % w;
    let landing = -1;
    const look = (n: number) => { if (landing < 0 && map.isLand(n) && beachOk(n)) landing = n; };
    if (x > 0) look(s - 1);
    if (x < w - 1) look(s + 1);
    if (s >= w) look(s - w);
    if (s < map.size - w) look(s + w);
    if (landing >= 0) {
      const path: number[] = [];
      let c = s;
      while (c >= 0) { path.push(c); c = b.parent[c]; }
      path.reverse();
      return { path, landing, port: -1 - c };
    }
    forSeaNeighbors(map, s, (n) => {
      if (b.stamp[n] === mark) return;
      b.stamp[n] = mark;
      b.parent[n] = s;
      b.queue[tail++] = n;
    });
  }
  return null;
}
