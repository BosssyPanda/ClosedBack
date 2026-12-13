// Difficulty check: a test player that plays like a person, against the computer countries.
// Skipped in the normal test run. Run it with:
//   PERSON=1 PERSON_MAP=europe PERSON_LEVEL=normal PERSON_SEEDS=4 npx vitest run tests/person.test.ts
// Writes a report to PERSON_OUT (default /tmp/person-<map>-<level>.txt); vitest hides console.log.
//
// The test player clicks like a person would with the game's screen: one click per action, every
// few seconds, the default 20% slider ("casual") or 35% ("steady"), cities when it can afford one,
// the medieval era as soon as it can pay for it. It never answers a march at once and never reads hidden state:
// it decides from its own news (Knowledge) and the troops a person sees for rivals they watch live.
import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Game, Player } from '../src/game/game';
import { GameMap } from '../src/game/map';
import { loadMap } from '../src/map';
import { landmassOf, nearestBeach, seaSizeAt } from '../src/game/ships';
import { BUILDING_GAP, RESEARCH, TICKS_PER_SECOND, type Difficulty } from '../src/game/config';

const MAP = process.env.PERSON_MAP ?? 'europe';
const LEVEL = (process.env.PERSON_LEVEL ?? 'normal') as Difficulty;
const SEEDS = Number(process.env.PERSON_SEEDS ?? 4);
const FIRST = Number(process.env.PERSON_FIRST ?? 1);
const LIMIT_MIN = Number(process.env.PERSON_MINUTES ?? 40);
const STYLE = process.env.PERSON_STYLE ?? 'casual';
/** PERSON_RUSH=1: buys no city before the medieval era (saves every coin for it). */
const RUSH = !!process.env.PERSON_RUSH;

const PROFILE = STYLE === 'steady' ? { every: 20, ratio: 0.35, minShare: 0.35 } : { every: 30, ratio: 0.2, minShare: 0.25 };

const SIZES = new WeakMap<GameMap, Map<number, number>>();
/** Tiles in each piece of land. */
function massSizes(map: GameMap): Map<number, number> {
  let m = SIZES.get(map);
  if (!m) {
    m = new Map();
    const mass = landmassOf(map);
    for (let t = 0; t < map.size; t++) if (mass[t] >= 0) m.set(mass[t], (m.get(mass[t]) ?? 0) + 1);
    SIZES.set(map, m);
  }
  return m;
}

/** One decision, the way a person would make it on the screen. */
function play(g: Game, me: Player): void {
  const k = g.knowledge.get(me.id)!;
  const map = g.map;
  // Gold first: the medieval era as soon as it can pay for it, else a city when affordable.
  const minute = g.tick / TICKS_PER_SECOND / 60;
  if (me.era === 0 && !me.research && me.gold >= RESEARCH.medieval.gold) {
    g.handle(me.id, { type: 'research', item: 'medieval' });
    return;
  }
  const own: number[] = [];
  const wild: number[] = [];
  const enemies = new Map<number, number[]>();
  for (let y = Math.max(0, me.y0); y <= Math.min(map.height - 1, me.y1); y++) {
    for (let x = Math.max(0, me.x0); x <= Math.min(map.width - 1, me.x1); x++) {
      const t = y * map.width + x;
      if (k.owner[t] !== me.id) continue;
      own.push(t);
      map.forNeighbors(t, (n) => {
        const o = k.owner[n];
        if (o === me.id || !map.isLand(n)) return;
        if (o === 0) wild.push(n);
        else if (g.players[o].alive) { let e = enemies.get(o); if (!e) { e = []; enemies.set(o, e); } e.push(n); }
        else wild.push(n); // a fallen realm's old land (the leaderboard shows who has fallen)
      });
    }
  }
  if (me.gold >= g.costs(me).city && own.length > 60 && !(RUSH && me.era === 0)) {
    const spot = own[(g.tick * 7919) % own.length];
    if (![...k.buildings.keys()].some((b) => map.dist(b, spot) < BUILDING_GAP + 2)) {
      g.handle(me.id, { type: 'build', tile: spot, building: 'city' });
      return;
    }
  }
  if (me.troops / g.cap(me) < PROFILE.minShare) return;
  // The sea: once nothing is left to take next to us (an island), or late on to reach islands and
  // other shores, a port on the open sea and then one click on land across the water.
  const boxed = !wild.length && !enemies.size;
  if (boxed || (!wild.length && minute > 12)) {
    const ports = g.portsOf(me.id);
    if (!ports.length) {
      if (me.gold >= g.costs(me).port) {
        const coast = own.filter((t) => map.isCoast(t) && seaSizeAt(map, t) >= 400 && ![...k.buildings.keys()].some((b) => map.dist(b, t) < BUILDING_GAP + 1));
        if (coast.length) { g.handle(me.id, { type: 'build', tile: coast[(g.tick * 13) % coast.length], building: 'port' }); return; }
      }
    } else if (!g.shipsOf(me.id).length && (boxed || g.tick % (PROFILE.every * 6) === 0)) {
      const mass = landmassOf(map);
      const ours = new Set(own.map((t) => mass[t]));
      // A person aims at the big lands across the sea first (a continent, not the nearest islet).
      const sizes = massSizes(map);
      const worth = (t: number) => {
        const o = k.owner[t];
        return o !== me.id && !ours.has(mass[t]) && (o === 0 || g.players[o].alive);
      };
      const route = nearestBeach(map, ports, (t) => worth(t) && sizes.get(mass[t])! >= 2000) ?? nearestBeach(map, ports, worth);
      // Like the screen: land never seen is an order into the unknown (no expected owner).
      if (route) {
        g.handle(me.id, { type: 'attack', tile: route.landing, ratio: PROFILE.ratio * 1.5, ...(k.time[route.landing] >= 0 ? { expect: k.owner[route.landing] } : {}) });
        return;
      }
    }
  }
  // One click on the map: empty land first, then tribes, then the weakest country it can see.
  let tile = -1;
  if (wild.length) tile = wild[(g.tick * 31) % wild.length];
  else {
    const seenTroops = (id: number) => (enemies.get(id)!.some((t) => k.live[t]) ? g.troopsOf(id) : Infinity);
    const ids = [...enemies.keys()].sort((a, b) => {
      const ta = g.players[a].kind === 'tribe' ? -1 : seenTroops(a), tb = g.players[b].kind === 'tribe' ? -1 : seenTroops(b);
      return ta - tb || enemies.get(b)!.length - enemies.get(a)!.length;
    });
    if (ids.length) { const e = enemies.get(ids[0])!; tile = e[(g.tick * 31) % e.length]; }
  }
  if (tile >= 0) g.handle(me.id, { type: 'attack', tile, ratio: PROFILE.ratio, ...(k.time[tile] >= 0 ? { expect: k.owner[tile] } : {}) });
}

describe.runIf(process.env.PERSON)(`a person on ${MAP}, ${LEVEL}`, () => {
  it(`${SEEDS} matches`, async () => {
    const map = new GameMap(await loadMap(MAP));
    const out: string[] = [`== ${MAP}, ${LEVEL}, ${STYLE} player, ${SEEDS} matches, ${LIMIT_MIN} min limit`];
    let wins = 0;
    const times: number[] = [];
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
      const g = new Game(map, { seed: seed * 7727, human: true, minutes: 0, difficulty: LEVEL });
      g.finishSpawn();
      const me = g.players[g.humanId];
      const limit = LIMIT_MIN * 60 * TICKS_PER_SECOND;
      const marks: string[] = [];
      const eraAt = new Map<number, number>();
      while (g.phase !== 'ended' && g.tick < limit) {
        g.step();
        if (g.tick % PROFILE.every === 0 && me.alive) play(g, me);
        if (g.tick % 10 === 0) for (const p of g.players) if (p && p.kind !== 'tribe' && p.era >= 1 && !eraAt.has(p.id)) eraAt.set(p.id, g.tick / 600);
        if (g.tick % (2 * 60 * TICKS_PER_SECOND) === 0) {
          const lead = g.players.filter((p) => p && p.alive && p.kind !== 'tribe').sort((a, b) => b.tiles - a.tiles)[0];
          marks.push(`${g.tick / 600}m you ${((me.tiles / map.playableTiles) * 100).toFixed(0)}% (${Math.round(me.troops / 1000)}k) lead ${lead.name} ${((lead.tiles / map.playableTiles) * 100).toFixed(0)}%`);
        }
      }
      const won = g.result?.winner === me.id;
      if (won) { wins++; times.push(g.tick / 600); }
      const end = !g.result ? `nobody at 80% by ${LIMIT_MIN} min` : won ? `YOU WON at ${(g.tick / 600).toFixed(1)} min` : `${g.players[g.result.winner].name} won (${g.result.reason}) at ${(g.tick / 600).toFixed(1)} min`;
      const others = g.players.filter((p) => p && p.kind === 'country' && p.id !== me.id).map((p) => eraAt.get(p.id) ?? Infinity).sort((a, b) => a - b);
      const fmt = (m: number | undefined) => (m === undefined || !isFinite(m) ? 'never' : m.toFixed(1));
      out.push(`seed ${seed}: ${end} | medieval: you ${fmt(eraAt.get(me.id))}, countries first ${fmt(others[0])} median ${fmt(others[Math.floor(others.length / 2)])} (${others.filter(isFinite).length}/${others.length}) | ${marks.join(' | ')} | ports ${me.counts.port}`);
    }
    times.sort((a, b) => a - b);
    out.push(`wins ${wins}/${SEEDS}${times.length ? `, median win at ${times[Math.floor(times.length / 2)].toFixed(1)} min` : ''}`);
    writeFileSync(process.env.PERSON_OUT ?? `/tmp/person-${MAP}-${LEVEL}.txt`, out.join('\n'));
    expect(out.length).toBeGreaterThan(1);
  }, 3_600_000);
});
