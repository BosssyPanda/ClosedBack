import { describe, it, expect } from 'vitest';
import { GameMap, GROUND, LAND, tileAtLatLon } from '../src/game/map';
import { forSeaNeighbors } from '../src/game/ships';
import { Game } from '../src/game/game';
import { Session } from '../src/game/session';
import { EUROPE, MAPS, loadMap } from '../src/map';
import { withMapLoading } from '../src/map/session-maps';
import type { ClientMessage, InitMessage } from '../src/game/protocol';

const maps = await Promise.all(MAPS.map(async (m) => ({ info: m, map: new GameMap(await loadMap(m.id)) })));

/** Every playable tile reachable from `start` over land and sea crossings. */
/** Tiles reachable from start by marching over land and sailing over the sea (ports go on any coast). */
function reachable(map: GameMap, start: number): Uint8Array {
  const seen = new Uint8Array(map.size);
  const stack = [start];
  seen[start] = 1;
  const visit = (n: number) => { if (!seen[n]) { seen[n] = 1; stack.push(n); } };
  while (stack.length) {
    const t = stack.pop()!;
    if (map.isLand(t)) {
      map.forNeighbors(t, visit);
      forSeaNeighbors(map, t, visit); // a ship can leave from this coast
    } else {
      forSeaNeighbors(map, t, visit);
      map.forNeighbors(t, visit); // and land here
    }
  }
  return seen;
}

describe.each(maps)('map $info.id', ({ info, map }) => {
  it('matches the picker entry', () => {
    expect(map.id).toBe(info.id);
    expect(map.name).toBe(info.name);
    expect(map.countries.map((c) => c.name)).toEqual(info.countries);
  });

  it('every playable tile can be reached from every country, over land or by ship', () => {
    const seen = reachable(map, map.countries[0].tile);
    let missing = 0;
    for (let t = 0; t < map.size; t++) if (map.terrain[t] === LAND && !seen[t]) missing++;
    expect(missing).toBe(0);
    for (const c of map.countries) expect(seen[c.tile], c.name).toBe(1);
  });

  it('puts countries on playable land at their real capitals, well apart', () => {
    for (const c of map.countries) {
      expect(map.isLand(c.tile), c.name).toBe(true);
      const t = tileAtLatLon(map, c.lat!, c.lon!);
      expect(map.dist(t, c.tile), `${c.name} drifted from its capital`).toBeLessThanOrEqual(2);
    }
    for (const a of map.countries) for (const b of map.countries) {
      if (a !== b) expect(map.dist(a.tile, b.tile), `${a.name} and ${b.name}`).toBeGreaterThan(20);
    }
  });

  it('puts tribes on playable land, away from countries and each other', () => {
    expect(map.tribes.length).toBeGreaterThan(20);
    for (const tr of map.tribes) {
      expect(map.isLand(tr.tile), tr.name).toBe(true);
      for (const c of map.countries) expect(map.dist(tr.tile, c.tile), `${tr.name} near ${c.name}`).toBeGreaterThanOrEqual(14);
    }
    expect(new Set(map.tribes.map((t) => t.name)).size).toBe(map.tribes.length);
  });

  it('has ground types only on land, with real variety', () => {
    const count = [0, 0, 0, 0, 0];
    for (let t = 0; t < map.size; t++) {
      const g = map.ground[t];
      expect(g).toBeLessThanOrEqual(GROUND.DESERT);
      if (map.terrain[t] === 0) expect(g).toBe(0);
      else if (map.terrain[t] === LAND) count[g]++;
    }
    expect(count[GROUND.PLAINS] + count[GROUND.HILLS]).toBeGreaterThan(map.playableTiles * 0.25);
    expect(count[GROUND.MOUNTAINS]).toBeGreaterThan(0);
  });

  it('has town names for both eras, and some that change between them', () => {
    const towns = map.towns;
    const ancient = towns.filter((p) => map.placeName(p, 'ancient'));
    const medieval = towns.filter((p) => map.placeName(p, 'medieval'));
    expect(ancient.length).toBeGreaterThan(10);
    expect(medieval.length).toBeGreaterThan(10);
    expect(towns.some((p) => p.medieval && p.name && p.medieval !== p.name)).toBe(true);
    for (const p of towns) expect(map.placeName(p, 'ancient') || map.placeName(p, 'medieval')).not.toBe('');
    const t = map.countries[0].tile;
    expect(map.nearestTown(t, 'ancient')).not.toBe('');
    expect(map.nearestTown(t, 'medieval')).not.toBe('');
  });

  it('has sea crossings between land tiles and sea names inside the map', () => {
    for (const [a, b] of map.crossings) { expect(map.isLand(a)).toBe(true); expect(map.isLand(b)).toBe(true); }
    expect(map.seas.length).toBeGreaterThan(3);
    for (const s of map.seas) { expect(map.inside(Math.floor(s.x), Math.floor(s.y))).toBe(true); }
    expect(map.coast.length).toBeGreaterThan(10);
  });

  it('runs a short AI-only match with every country alive at the start', () => {
    const g = new Game(map, { seed: 4, human: false });
    for (let i = 0; i < 300; i++) g.step();
    const countries = g.players.filter((p) => p && p.kind === 'country');
    expect(countries.length).toBe(map.countries.length);
    for (const p of countries) expect(p.tiles, p.name).toBeGreaterThan(20);
    expect(g.players.filter((p) => p && p.kind === 'tribe').length).toBeGreaterThan(15);
  }, 30000);
});

describe('world map', () => {
  const world = maps.find((m) => m.info.id === 'world')!.map;
  it("has the five generals' countries under the names the AI expects", () => {
    for (const n of ['Macedon', 'Rome', 'China', 'Mongols', 'England']) expect(world.countries.some((c) => c.name === n), n).toBe(true);
  });
  it('joins Asia and America across the Bering Strait, wrapping around the map edge', () => {
    const wraps = world.crossings.filter(([a, b]) => world.wrapsAround(a, b));
    expect(wraps.length).toBe(1);
  });
  it('has no Antarctica', () => {
    const southmost = tileAtLatLon(world, -58, 0, 2);
    expect(southmost).toBe(-1);
    for (const c of world.countries) expect(world.y(c.tile)).toBeLessThan(world.height - 5);
  });
});

describe('choosing a map', () => {
  it('the session loads the map named in the start message before the match begins', async () => {
    const s = new Session(EUROPE);
    let init: InitMessage | null = null;
    const handle = withMapLoading(s, (msg: ClientMessage) => { const r = s.receive(msg); if (r) init = r; });
    handle({ type: 'start', seed: 1, map: 'mediterranean' });
    handle({ type: 'pause', paused: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(s.game?.map.id).toBe('mediterranean');
    expect(s.game?.paused).toBe(true); // messages stay in order while the map loads
    expect(init!.playable).toBe(s.game!.map.playableTiles);
  });
});
