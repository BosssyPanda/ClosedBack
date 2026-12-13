import { describe, it, expect } from 'vitest';
import { appendFileSync } from 'fs';
import { Game, Player } from '../src/game/game';
import { BUILDING_GAP, MAX_SHIPS, SHIP_SPEED, TICKS_PER_SECOND } from '../src/game/config';
import { viewFor } from '../src/game/session';
import { landmassOf } from '../src/game/ships';
import { at, map } from './helpers';

/**
 * Ports and ships (Cindy, 13 Dec 2026): troops never walk across the sea. A port on the coast lets
 * ships carry them to land across the sea, up to MAX_SHIPS at once.
 */
const HUMAN = 1;
const run = (g: Game, ticks: number) => { for (let i = 0; i < ticks; i++) g.step(); };
const mass = landmassOf(map);

/** We start on the coast of Gaul facing Britain (near Gesoriacum, now Boulogne). */
function onChannel(seed = 1): { g: Game; me: Player } {
  const g = new Game(map, { seed, human: true });
  g.handle(HUMAN, { type: 'spawn', tile: at(50.4, 1.9) });
  const me = g.players[HUMAN];
  me.troops = 30000;
  me.gold = 1e6;
  // Grow a little, so there is room for a port away from the capital.
  let wild = -1;
  for (let t = 0; t < map.size && wild < 0; t++) {
    if (g.owner[t] !== HUMAN) continue;
    map.forNeighbors(t, (n) => { if (g.owner[n] === 0) wild = n; });
  }
  g.handle(HUMAN, { type: 'attack', tile: wild, ratio: 0.2 });
  run(g, 100);
  for (const a of g.attacksBy(HUMAN)) g.handle(HUMAN, { type: 'retreat', attack: a.id });
  me.troops = 30000;
  me.gold = 1e6;
  return { g, me };
}

/** Our coast tile nearest a spot. */
function ourCoastNear(g: Game, me: Player, spot: number): number {
  let best = -1, bestD = Infinity;
  for (let t = 0; t < map.size; t++) {
    if (g.owner[t] !== me.id || !map.isCoast(t) || [...g.buildings.keys()].some((b) => map.dist(b, t) < BUILDING_GAP)) continue;
    const d = map.dist(t, spot);
    if (d < bestD) { bestD = d; best = t; }
  }
  return best;
}

const kent = at(51.25, 0.9);

describe('the sea', () => {
  it('Britain is its own piece of land: troops cannot walk there from Gaul', () => {
    expect(mass[kent]).toBeGreaterThanOrEqual(0);
    expect(mass[kent]).not.toBe(mass[at(48.8, 2.3)]);
    const { g, me } = onChannel();
    const troops = me.troops;
    g.handle(HUMAN, { type: 'attack', tile: kent, ratio: 0.3 });
    expect(g.attacksBy(HUMAN).length).toBe(0);
    expect(g.ships.length).toBe(0);
    expect(me.troops).toBe(troops);
    expect(viewFor(g, HUMAN).toast).toMatch(/port/);
  });

  it('ports go on the coast only', () => {
    const { g, me } = onChannel();
        g.handle(HUMAN, { type: 'build', tile: me.capital, building: 'port' });
    if (!map.isCoast(me.capital)) expect(me.counts.port).toBe(0);
    const coast = ourCoastNear(g, me, kent);
    expect(coast).toBeGreaterThanOrEqual(0);
    g.handle(HUMAN, { type: 'build', tile: coast, building: 'port' });
    expect(me.counts.port).toBe(1);
    expect(g.portsOf(HUMAN)).toEqual([coast]);
  });

  it('with a port, one click on land across the sea sends a ship that lands and marches inland', () => {
    const { g, me } = onChannel(2);
        g.handle(HUMAN, { type: 'build', tile: ourCoastNear(g, me, kent), building: 'port' });
    const before = me.troops;
    g.handle(HUMAN, { type: 'attack', tile: kent, ratio: 0.4 });
    expect(g.ships.length).toBe(1);
    const ship = g.ships[0];
    expect(ship.owner).toBe(HUMAN);
    expect(me.troops).toBeLessThan(before);
    expect(mass[ship.landing]).toBe(mass[kent]);
    expect(map.dist(ship.landing, kent)).toBeLessThanOrEqual(12);
    // Our own ship shows on our screen, with where it will land.
    const v = viewFor(g, HUMAN);
    expect(v.ships?.length).toBe(1);
    expect(v.ships![0].landing).toBe(ship.landing);
    // It sails at SHIP_SPEED tiles a second, then lands.
    const ticks = Math.ceil((ship.path.length / SHIP_SPEED) * TICKS_PER_SECOND) + 2;
    run(g, ticks);
    expect(g.ships.length).toBe(0);
    expect(g.owner[ship.landing]).toBe(HUMAN);
    run(g, 50);
    // The troops march on from the beach: we hold more of Britain than the beach.
    let inBritain = 0;
    for (let t = 0; t < map.size; t++) if (g.owner[t] === HUMAN && mass[t] === mass[kent]) inBritain++;
    expect(inBritain).toBeGreaterThan(5);
  });

  it('no surprise wars: a ship sent at empty land turns home from a realm\'s beach; one sent into the unknown lands', () => {
    const { g, me } = onChannel(4);
    g.handle(HUMAN, { type: 'build', tile: ourCoastNear(g, me, kent), building: 'port' });
    const brit = g.players.find((p) => p && p.name === 'Britannia')!;
    // Give Britannia the whole coast around Kent, while our news still says it is empty.
    map.forRadius(kent, 14, (t) => { if (map.isLand(t) && mass[t] === mass[kent] && g.owner[t] !== HUMAN) g.claimTile(t, brit.id); });
    const k = g.knowledge.get(HUMAN)!;
    map.forRadius(kent, 14, (t) => { if (!k.live[t]) k.set(t, 0, 0); });
    const sail = (owner?: number) => {
      const troops = me.troops;
      g.handle(HUMAN, { type: 'sail', tile: kent, ratio: 0.4, ...(owner !== undefined ? { expect: owner } : {}) });
      expect(g.shipsOf(HUMAN).length).toBe(1);
      const s = g.shipsOf(HUMAN)[0];
      run(g, Math.ceil((s.path.length / SHIP_SPEED) * TICKS_PER_SECOND) + 2);
      return { s, sent: troops - me.troops };
    };
    const first = sail(0);
    expect(g.owner[first.s.landing]).toBe(brit.id); // turned home: nothing taken
    expect(me.troops).toBeGreaterThan(29000); // and the troops came back
    expect(k.owner[first.s.landing]).toBe(brit.id); // but now we know who holds that coast
    const second = sail();
    expect(g.owner[second.s.landing]).toBe(HUMAN); // into the unknown: it lands on Britannia
    expect(g.attacksBy(HUMAN).some((a) => a.target === brit.id)).toBe(true);
  });

  it(`at most ${MAX_SHIPS} ships are at sea at once`, () => {
    const { g, me } = onChannel(3);
        g.handle(HUMAN, { type: 'build', tile: ourCoastNear(g, me, kent), building: 'port' });
    for (let i = 0; i < MAX_SHIPS + 1; i++) g.handle(HUMAN, { type: 'sail', tile: kent, ratio: 0.1 });
    expect(g.shipsOf(HUMAN).length).toBe(MAX_SHIPS);
    expect(viewFor(g, HUMAN).toast).toMatch(/at sea/);
  });

  it("other realms' ships show only inside our live sight", () => {
    const { g } = onChannel(5);
    run(g, 1200); // Britannia grows to the coast
    const k = g.knowledge.get(HUMAN)!;
    // Britannia sails to the coast near us, Rome sails far away in the Mediterranean.
    const give = (name: string, to: number) => {
      const p = g.players.find((x) => x && x.name === name)!;
      p.gold += 1e6;
      p.troops += 20000;
      for (let t = 0; t < map.size && !p.counts.port; t++) {
        if (g.owner[t] === p.id && map.isCoast(t)) g.handle(p.id, { type: 'build', tile: t, building: 'port' });
      }
      expect(g.sail(p.id, to, 0.1, 'infantry', g.owner[to]), name).toBe(true);
    };
    let near = -1, nearD = Infinity;
    for (let t = 0; t < map.size; t++) {
      const d = map.dist(t, g.players[HUMAN].capital);
      if (map.isCoast(t) && g.owner[t] === 0 && mass[t] !== mass[kent] && d < nearD) { near = t; nearD = d; }
    }
    give('Britannia', near);
    let far = -1;
    for (let t = 0; t < map.size && far < 0; t++) if (map.isCoast(t) && g.owner[t] === 0 && map.y(t) > 300 && map.dist(t, g.players[HUMAN].capital) > 150) far = t;
    give('Rome', far);
    let seen = 0, hidden = 0;
    for (let i = 0; i < 300 && g.ships.length; i++) {
      g.step();
      const view = viewFor(g, HUMAN);
      for (const s of g.ships) {
        const v = (view.ships ?? []).find((x) => x.id === s.id);
        const pos = map.tile(Math.floor(s.pos >= s.path.length - 1 ? map.x(s.path[s.path.length - 1]) : map.x(s.path[Math.floor(s.pos)])), map.y(s.path[Math.min(s.path.length - 1, Math.floor(s.pos))]));
        const inSight = k.sightSources.some((src) => map.dist(src.tile, pos) <= src.radius + 1.5);
        if (v) {
          seen++;
          expect(inSight).toBe(true);
          expect(v.landing).toBeUndefined();
        } else {
          hidden++;
          expect(k.sightSources.some((src) => map.dist(src.tile, pos) <= src.radius - 1.5)).toBe(false);
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
    expect(hidden).toBeGreaterThan(0);
  });
});

describe('computer countries at sea', () => {
  it('Britannia builds a port and lands across the sea once Britain is taken', () => {
    const g = new Game(map, { seed: 7, human: false });
    const brit = g.players.find((p) => p && p.name === 'Britannia')!;
    const home = mass[brit.home];
    let sailed = 0, abroad = 0;
    for (let i = 0; i < 25 * 60 * TICKS_PER_SECOND && brit.alive; i++) {
      g.step();
      if (i % 50 === 0) {
        sailed = Math.max(sailed, g.shipsOf(brit.id).length);
        abroad = 0;
        for (let t = 0; t < map.size; t += 3) if (g.owner[t] === brit.id && mass[t] !== home) abroad++;
        if (sailed && abroad > 10) { appendFileSync('/tmp/ships-brit.txt', `seed 7: Britannia abroad at minute ${(g.tick / 600).toFixed(1)}\n`); break; }
      }
    }
    expect(brit.counts.port + g.portsOf(brit.id).length).toBeGreaterThan(0);
    expect(sailed).toBeGreaterThan(0);
    expect(abroad).toBeGreaterThan(10);
  }, 120000);
});
