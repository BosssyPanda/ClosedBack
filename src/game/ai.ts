import type { Attack, Game, Player } from './game';
import type { Knowledge } from './knowledge';
import type { BuildingType, ResearchId, UnitType } from './protocol';
import { BUILDING_GAP, MAX_SHIPS, RESEARCH, SCOUT_GOLD, TICKS_PER_SECOND } from './config';
import { landmassOf, nearestBeach, seaSizeAt } from './ships';
import type { General } from './generals';

/**
 * Country AI. It decides only from its own Knowledge (what its capital, towers, scouts, riders and
 * own attacks have shown it) plus its own counters. Countries led by a famous general follow that
 * general's traits and signature tactic; the rest play the standard AI.
 */

/** What a country AI remembers between turns. */
interface Memory {
  /** Alexander: the cavalry blow that follows a pinning attack. */
  anvil: { enemy: number; tick: number; pin: number } | null;
  lastScout: number;
  /** Caesar: our marches still running last turn, and where their heads were. */
  marches: Map<number, { tip: number; taken: number; target: number }>;
  lastCounter: number;
  /** Our news showed empty land that turned out to be taken: do not try to settle again until then. */
  noWildUntil: number;
  /** The country we fought last: keep the pressure on it until it falls. */
  lastTarget: number;
  /** When we last sent a ship, and last looked for a spot for a port. */
  lastSail: number;
  lastPortTry: number;
}
const MEMORY = new WeakMap<Game, Map<number, Memory>>();
function memoryOf(g: Game, id: number): Memory {
  let all = MEMORY.get(g);
  if (!all) { all = new Map(); MEMORY.set(g, all); }
  let m = all.get(id);
  if (!m) { m = { anvil: null, lastScout: -1e9, marches: new Map(), lastCounter: -1e9, noWildUntil: 0, lastTarget: 0, lastSail: -1e9, lastPortTry: -1e9 }; all.set(id, m); }
  return m;
}

/** OpenFront's nations keep 10-20% of their troop cap at home when they take empty land or tribes. */
const EXPAND_KEEP = 0.15;

/** The standard AI's habits, used for countries without a famous general. */
const STANDARD: General = {
  name: '', tactic: '', signature: 'fast-garrison', boldness: 0.54, send: 0.45, speed: {}, riderSpeed: 1,
  garrisons: 1, scoutEvery: 0, favourite: 'infantry',
};

/**
 * How hard a country pushes as the match goes on. Wars get bolder after 12 minutes, and a
 * country that already holds a fifth of the map goes for the win, so matches reach 80% (no clock).
 */
function drive(g: Game, p: Player): { bolder: number; more: number; fronts: number } {
  const minutes = g.tick / TICKS_PER_SECOND / 60;
  const late = Math.min(1, Math.max(0, (minutes - 12) / 20));
  const share = p.tiles / Math.max(1, g.map.playableTiles);
  const leader = share > 0.2 ? Math.min(1, (share - 0.2) / 0.25) : 0;
  return {
    bolder: 0.12 * late + 0.2 * leader,
    more: 0.08 * late + 0.15 * leader,
    fronts: Math.floor(p.tiles / 12000) + (leader > 0 ? 1 : 0),
  };
}

interface Survey {
  ownKnown: number;
  own: number[]; // sample of our known tiles
  wild: number[]; // sample of empty land next to us
  enemies: Map<number, { count: number; tiles: number[] }>; // neighbour -> sample of their tiles touching us
}

function survey(g: Game, p: Player, k: Knowledge): Survey {
  const map = g.map, rng = g.rng, w = map.width;
  const s: Survey = { ownKnown: 0, own: [], wild: [], enemies: new Map() };
  let wildSeen = 0;
  for (let y = Math.max(0, p.y0); y <= Math.min(map.height - 1, p.y1); y++) {
    for (let x = Math.max(0, p.x0); x <= Math.min(w - 1, p.x1); x++) {
      const t = y * w + x;
      if (k.owner[t] !== p.id || k.time[t] < 0) continue;
      s.ownKnown++;
      if (s.own.length < 60) s.own.push(t);
      else if (rng.next() < 60 / s.ownKnown) s.own[rng.int(60)] = t;
      map.forNeighbors(t, (n) => {
        const o = k.owner[n];
        if (o === p.id) return;
        if (o === 0) {
          wildSeen++;
          if (s.wild.length < 40) s.wild.push(n);
          else if (rng.next() < 40 / wildSeen) s.wild[rng.int(40)] = n;
        } else {
          let e = s.enemies.get(o);
          if (!e) { e = { count: 0, tiles: [] }; s.enemies.set(o, e); }
          e.count++;
          if (e.tiles.length < 24) e.tiles.push(n);
          else if (rng.next() < 24 / e.count) e.tiles[rng.int(24)] = n;
        }
      });
    }
  }
  return s;
}

/** At the start, human players get a quiet time before the AI may attack them. */
function inPeace(g: Game, id: number): boolean {
  return g.inPeace() && g.players[id]?.kind === 'human';
}

export function thinkCountry(g: Game, p: Player, k: Knowledge): void {
  const gen = p.general ?? STANDARD;
  const mem = memoryOf(g, p.id);
  const s = survey(g, p, k);
  if (s.ownKnown === 0) return;
  if (p.kind !== 'human') for (const id of [...s.enemies.keys()]) if (inPeace(g, id)) s.enemies.delete(id);

  if (gen.signature === 'fast-garrison' && p.general) caesarFollowUp(g, p, k, mem);
  research(g, p, gen);
  build(g, p, k, s, gen);
  scout(g, p, k, s, gen, mem);
  fight(g, p, k, s, gen, mem);
  seafare(g, p, k, s, gen, mem);
}

// ------------------------------------------------------------------ research

const UPGRADE_ORDER: Record<string, ResearchId[]> = {
  'hammer-anvil': ['iron', 'relays', 'walls', 'longbows', 'castles', 'pigeons'],
  'fast-garrison': ['iron', 'walls', 'relays', 'castles', 'longbows', 'pigeons'],
  deception: ['relays', 'iron', 'walls', 'pigeons', 'longbows', 'castles'],
  raids: ['relays', 'iron', 'walls', 'pigeons', 'longbows', 'castles'],
  'counter-charge': ['walls', 'iron', 'relays', 'castles', 'longbows', 'pigeons'],
};

function research(g: Game, p: Player, gen: General): void {
  if (p.research) return;
  const minute = g.tick / TICKS_PER_SECOND / 60;
  const eraOpen = minute >= (RESEARCH.medieval.after ?? 0);
  if (p.era === 0 && eraOpen && p.tiles > 300 && p.gold >= RESEARCH.medieval.gold + 20_000) {
    g.handle(p.id, { type: 'research', item: 'medieval' });
    return;
  }
  if (p.tiles < 180) return;
  for (const item of UPGRADE_ORDER[gen.signature]) {
    const r = RESEARCH[item];
    if (p.done.has(item) || r.era > p.era) continue;
    // Save up for the medieval era once it is near.
    const reserve = p.era === 0 && minute > (RESEARCH.medieval.after ?? 0) - 1.5 && p.tiles > 260 ? RESEARCH.medieval.gold : 30_000;
    if (p.gold >= r.gold + reserve) g.handle(p.id, { type: 'research', item });
    return;
  }
}

// ------------------------------------------------------------------ building

function freeSpot(g: Game, k: Knowledge, candidates: number[], near: number, minD = 0, maxD = Infinity): number {
  let best = -1, bestD = Infinity;
  for (const t of candidates) {
    if ([...k.buildings.keys()].some((b) => g.map.dist(b, t) < BUILDING_GAP + 1)) continue;
    const d = near >= 0 ? g.map.dist(t, near) : 0;
    if (d < minD || d > maxD) continue;
    if (d < bestD) { bestD = d; best = t; }
  }
  return best;
}

function tryBuild(g: Game, p: Player, type: BuildingType, tile: number): boolean {
  if (tile < 0) return false;
  const before = p.counts[type];
  g.handle(p.id, { type: 'build', tile, building: type });
  return p.counts[type] > before;
}

function build(g: Game, p: Player, k: Knowledge, s: Survey, gen: General): void {
  const map = g.map;
  const costs = g.costs(p);
  // Save up for the medieval era in the last minute and a half before it opens.
  const minute = g.tick / TICKS_PER_SECOND / 60;
  const opens = RESEARCH.medieval.after ?? 0;
  if (p.era === 0 && !p.research && p.tiles > 260 && minute >= opens - 1.5 && p.gold < RESEARCH.medieval.gold + 20_000) return;
  const ratio = p.troops / g.cap(p);
  const countries = [...s.enemies].filter(([id]) => g.players[id].kind !== 'tribe');
  const interior = s.own.filter((t) => k.live[t]);

  // Cities first while there is room: they pay for everything else (every country, general or not).
  if (p.gold >= costs.city && ratio > 0.2 && p.counts.city < 2 + s.ownKnown / 1500) {
    const safe = interior.filter((t) => ![...k.buildings.keys()].some((b) => map.dist(b, t) < 6));
    if (safe.length && tryBuild(g, p, 'city', g.rng.pick(safe))) return;
  }
  // Stables early for cavalry lovers, workshop once a country with walls is next door.
  if (p.counts.stables === 0 && p.gold >= costs.stables && (gen.favourite === 'cavalry' || p.tiles > 260)) {
    if (tryBuild(g, p, 'stables', freeSpot(g, k, interior, p.capital, 3))) return;
  }
  if (p.counts.workshop === 0 && p.gold >= costs.workshop + 25_000 && countries.length && p.tiles > 300) {
    if (tryBuild(g, p, 'workshop', freeSpot(g, k, interior, p.capital, 3))) return;
  }
  // Watchtowers where we have been hurt.
  if (p.gold >= costs.tower && p.counts.tower < 1 + s.ownKnown / 2500) {
    const lastLoss = k.recentLosses[k.recentLosses.length - 1];
    let aim = lastLoss ? lastLoss.tile : -1;
    if (aim < 0) aim = countries.length ? countries[0][1].tiles[0] : s.wild.length ? s.wild[0] : s.own[0];
    const spots = s.own.filter((t) => !k.live[t] && !k.sightSources.some((src) => map.dist(src.tile, t) < 12));
    if (tryBuild(g, p, 'tower', freeSpot(g, k, spots, aim))) return;
  }
  // Garrisons on the border with other countries.
  const wantGarrisons = Math.min(12, Math.floor((s.ownKnown / 1200) * gen.garrisons) + (gen.garrisons > 1 ? 1 : 0));
  if (countries.length && p.gold >= costs.garrison && p.counts.garrison < wantGarrisons) {
    const [, e] = countries[g.rng.int(countries.length)];
    const front = e.tiles[g.rng.int(e.tiles.length)];
    if (tryBuild(g, p, 'garrison', freeSpot(g, k, s.own, front, 2, 8))) return;
  }
}

/** Caesar: once a march stops, a garrison goes up right behind where it ended. */
function caesarFollowUp(g: Game, p: Player, k: Knowledge, mem: Memory): void {
  const running = new Set(g.attacksBy(p.id).map((a) => a.id));
  for (const [id, m] of mem.marches) {
    if (running.has(id)) continue;
    mem.marches.delete(id);
    if (m.taken < 12 || m.tip < 0 || m.target === 0 || k.owner[m.tip] !== p.id) continue;
    if (p.gold < g.costs(p).garrison) continue;
    const spots: number[] = [];
    g.map.forRadius(m.tip, 4, (t) => { if (k.owner[t] === p.id) spots.push(t); });
    if (tryBuild(g, p, 'garrison', freeSpot(g, k, spots, m.tip, 1, 4))) break;
  }
  for (const a of g.attacksBy(p.id)) mem.marches.set(a.id, { tip: a.tip, taken: a.taken, target: a.target });
}

// ------------------------------------------------------------------ scouting

function scout(g: Game, p: Player, _k: Knowledge, s: Survey, gen: General, mem: Memory): void {
  if (!gen.scoutEvery || g.tick - mem.lastScout < gen.scoutEvery * TICKS_PER_SECOND) return;
  if (p.gold < SCOUT_GOLD * 3 || g.scoutsOf(p.id).length >= 2) return;
  // Look deep behind a neighbouring country's border, or into the unknown.
  const countries = [...s.enemies].filter(([id]) => g.players[id].kind !== 'tribe');
  let target = -1;
  if (countries.length) {
    const [id, e] = countries[g.rng.int(countries.length)];
    const from = e.tiles[g.rng.int(e.tiles.length)];
    const home = g.players[id].home;
    const ax = g.map.x(from), ay = g.map.y(from);
    const dx = home >= 0 ? g.map.x(home) - ax : g.rng.next() * 20 - 10;
    const dy = home >= 0 ? g.map.y(home) - ay : g.rng.next() * 20 - 10;
    const d = Math.max(1, Math.hypot(dx, dy));
    const x = Math.round(ax + (dx / d) * Math.min(d, 18)), y = Math.round(ay + (dy / d) * Math.min(d, 18));
    if (g.map.inside(x, y)) target = g.map.tile(x, y);
  } else if (s.wild.length) {
    target = g.rng.pick(s.wild);
  }
  if (target < 0) return;
  mem.lastScout = g.tick;
  g.handle(p.id, { type: 'scout', tile: target });
}

// ------------------------------------------------------------------ fighting

function pickUnit(g: Game, p: Player, k: Knowledge, _gen: General, target: number, tile: number, troops: number): UnitType {
  const affordable = (u: UnitType) => g.canUse(p, u) && p.gold >= g.unitGold(u, troops) + 5_000;
  if (target !== 0 && g.players[target].kind !== 'tribe' && affordable('siege')) {
    for (const [bt, b] of k.buildings) {
      if (b.owner === target && (b.type === 'garrison' || b.type === 'city') && g.map.dist(bt, tile) < 10) return 'siege';
    }
  }
  // A general's favourite troops are kept for his signature move (see fight), so they stay special.
  if (target === 0 && affordable('cavalry') && p.gold > 150_000) return 'cavalry';
  return 'infantry';
}

/**
 * Easier levels: a computer country never joins a pile-on. At most `warsOnPerson` countries march
 * on one person at a time, unless that person is marching on us.
 */
function mayFight(g: Game, p: Player, target: number): boolean {
  if (!target || p.kind !== 'country' || g.players[target]?.kind !== 'human') return true;
  if (g.inPeace()) return false;
  const busy = new Set(g.marchesOn(target).filter((a) => a.attacker !== p.id && g.players[a.attacker].kind === 'country').map((a) => a.attacker));
  const provoked = g.marchesOn(p.id).some((a) => a.attacker === target);
  return provoked || busy.size < g.level.warsOnPerson;
}

/** Orders a march; true if it set off (or joined a march), false if the troops held back. */
function attack(g: Game, p: Player, k: Knowledge, gen: General, tile: number, send: number, unit?: UnitType): boolean {
  const target = k.owner[tile];
  const before = p.troops;
  if (!mayFight(g, p, target)) return false;
  // Marches on each other meet in the field and the smaller one is destroyed. On Hard (and for a
  // person's seat run by the computer), a realm marched on sends enough to beat that march (it sees
  // it on its own land), or holds back and defends.
  if (target && (g.level.counter || p.kind === 'human')) {
    let incoming = 0, ours = 0;
    for (const a of g.marchesOn(p.id)) if (a.attacker === target) incoming += a.troops;
    for (const a of g.attacksBy(p.id)) if (a.target === target) ours += a.troops;
    const need = incoming * 1.15 - ours;
    if (incoming > 0 && need > p.troops * send) {
      if (need > p.troops * 0.85) return false;
      send = need / p.troops;
    }
  }
  const u = unit && g.canUse(p, unit) && p.gold >= g.unitGold(unit, p.troops * send) ? unit : pickUnit(g, p, k, gen, target, tile, p.troops * send);
  // The order names the owner we believe holds the land, from our own news.
  g.startAttack(p.id, tile, send, u, target);
  p.toast = undefined;
  return p.troops < before;
}

/** The enemy border tile farthest from the watchtowers and garrisons we know they have. */
function blindSpot(g: Game, k: Knowledge, enemy: number, tiles: number[]): number {
  const eyes: number[] = [];
  for (const [bt, b] of k.buildings) if (b.owner === enemy && (b.type === 'tower' || b.type === 'garrison' || b.type === 'city')) eyes.push(bt);
  if (!eyes.length) return g.rng.pick(tiles);
  let best = tiles[0], bestD = -1;
  for (const t of tiles) {
    const d = Math.min(...eyes.map((e) => g.map.dist(e, t)));
    if (d > bestD) { bestD = d; best = t; }
  }
  return best;
}

function fight(g: Game, p: Player, k: Knowledge, s: Survey, gen: General, mem: Memory): void {
  const ratio = p.troops / g.cap(p);
  const running: Attack[] = g.attacksBy(p.id);
  const push = drive(g, p);
  const maxRunning = (gen.signature === 'raids' && p.general ? 3 : 2) + Math.min(3, push.fronts);
  const boldness = Math.max(0.3, gen.boldness - push.bolder);
  const send = Math.min(0.7, gen.send + push.more);

  // Alexander's hammer blow lands a few seconds after the pinning attack.
  if (mem.anvil && g.tick >= mem.anvil.tick) {
    const plan = mem.anvil;
    mem.anvil = null;
    const e = s.enemies.get(plan.enemy);
    if (e && e.tiles.length) {
      let best = e.tiles[0], bestD = -1;
      for (const t of e.tiles) { const d = g.map.dist(t, plan.pin); if (d > bestD) { bestD = d; best = t; } }
      if (attack(g, p, k, gen, best, Math.min(0.6, send * 0.55), 'cavalry')) return;
    } else {
      // The pinned enemy already fell (small tribes do): the riders go on to the next land.
      const next = [...s.enemies.values()].find((x) => x.tiles.length)?.tiles ?? s.wild;
      if (next.length && attack(g, p, k, gen, g.rng.pick(next), Math.min(0.4, send * 0.55), 'cavalry')) return;
    }
  }

  // Counter-charge (Richard) and the Khan's answer to anyone who chases his raiders.
  const recent = k.recentLosses.filter((l) => g.tick - l.tick < 150 && l.attacker && s.enemies.has(l.attacker));
  if (p.general && (gen.signature === 'counter-charge' || gen.signature === 'raids') && recent.length && ratio > 0.3
    && g.tick - mem.lastCounter > 100) {
    const l = recent[recent.length - 1];
    const e = s.enemies.get(l.attacker)!;
    let best = e.tiles[0], bestD = Infinity;
    for (const t of e.tiles) { const d = g.map.dist(t, l.tile); if (d < bestD) { bestD = d; best = t; } }
    mem.lastCounter = g.tick;
    if (attack(g, p, k, gen, best, 0.55, 'cavalry')) return;
  }

  if (running.length >= maxRunning) return;

  // Grow into empty land (unless our news of empty land just proved old). As OpenFront's nations:
  // once troops reach half the cap, send all but EXPAND_KEEP of the cap.
  if (s.wild.length && ratio >= 0.5 && !running.some((a) => a.target === 0) && g.tick >= mem.noWildUntil) {
    if (attack(g, p, k, gen, g.rng.pick(s.wild), 1 - EXPAND_KEEP / ratio)) return;
    mem.noWildUntil = g.tick + 30 * TICKS_PER_SECOND;
  }
  // Standard revenge.
  if (ratio > 0.5 && recent.length) {
    const l = recent[recent.length - 1];
    if (attack(g, p, k, gen, s.enemies.get(l.attacker)!.tiles[0], 0.45)) return;
  }
  // Tribes are easy land; countries need more troops, as bold as the general is. Keep fighting the
  // country we fought last until it falls, so wars end instead of dragging on everywhere.
  // Weak neighbours first: their troops are known when we watch their border live (the same rule
  // that shows a person rivals' troops), and a big army falls on a small realm cheaply (odds).
  const options: { id: number; score: number }[] = [];
  for (const [id, e] of s.enemies) {
    if (running.some((a) => a.target === id)) continue;
    const tribe = g.players[id].kind === 'tribe';
    if (!tribe && ratio < boldness) continue;
    if (tribe && ratio < 0.3) continue;
    const seen = e.tiles.some((t) => k.live[t]);
    const odds = seen ? g.troopsOf(id) / Math.max(1, p.troops * send) : 1;
    const weak = odds < 0.6 ? 500 : odds < 1.2 ? 250 : odds > 2.5 ? -300 : 0;
    options.push({ id, score: (tribe ? 1000 : 0) + (id === mem.lastTarget ? 400 : 0) + weak + e.count });
  }
  options.sort((a, b) => b.score - a.score);
  for (const { id: pick } of options.slice(0, 3)) {
    if (strike(g, p, k, s, gen, mem, running, pick, send)) {
      if (g.players[pick].kind !== 'tribe') mem.lastTarget = pick;
      return;
    }
  }
}

/** One attack on a chosen neighbour, in the general's style. True if the troops set off. */
function strike(g: Game, p: Player, k: Knowledge, s: Survey, gen: General, mem: Memory, running: Attack[], pick: number, send: number): boolean {
  const e = s.enemies.get(pick)!;
  const tribe = g.players[pick].kind === 'tribe';
  // Generals show their style from the first minute: against tribes too, half the time.
  const ratio = p.troops / g.cap(p);
  const tribeSend = Math.max(0.2, 1 - EXPAND_KEEP / Math.max(0.01, ratio));
  if (!p.general || (tribe && g.rng.next() < 0.5)) return attack(g, p, k, gen, g.rng.pick(e.tiles), tribe ? tribeSend : send);
  if (tribe) send = tribeSend;
  switch (gen.signature) {
    case 'hammer-anvil': {
      // Pin with infantry, then strike the far side with cavalry a few seconds later.
      const pin = g.rng.pick(e.tiles);
      if (!attack(g, p, k, gen, pin, send * 0.3, 'infantry')) return false;
      mem.anvil = { enemy: pick, tick: g.tick + 60, pin };
      return true;
    }
    case 'deception':
      return attack(g, p, k, gen, blindSpot(g, k, pick, e.tiles), send);
    case 'raids': {
      // Lightning raids: small, fast, and on more than one front.
      const others = [...s.enemies.keys()].filter((id) => !running.some((a) => a.target === id));
      const id = others.length > 1 ? g.rng.pick(others) : pick;
      return attack(g, p, k, gen, g.rng.pick(s.enemies.get(id)!.tiles), send, 'cavalry');
    }
    default:
      return attack(g, p, k, gen, g.rng.pick(e.tiles), send);
  }
}

// ------------------------------------------------------------------ the sea

/**
 * Ports and ships. A country builds a port once nothing is left to take by land (an island such as
 * Britain), or once it is big, to reach islands and other continents. Its ships sail to the nearest
 * coast worth taking on land it does not hold: empty land and tribes first, then other realms.
 */
function seafare(g: Game, p: Player, k: Knowledge, s: Survey, gen: General, mem: Memory): void {
  const map = g.map;
  const minute = g.tick / TICKS_PER_SECOND / 60;
  const boxed = s.wild.length === 0 && s.enemies.size === 0;
  const big = p.tiles > 1200 && minute >= 8;
  if (!boxed && !big) return;
  const ports = g.portsOf(p.id);
  if (!ports.length) {
    if (g.tick - mem.lastPortTry < 20 * TICKS_PER_SECOND) return;
    mem.lastPortTry = g.tick;
    if (p.gold < g.costs(p).port + (boxed ? 0 : 50_000)) return;
    // A coast tile on open sea (not a lake), near the capital and clear of other buildings.
    const spots: number[] = [];
    const w = map.width;
    for (let y = Math.max(0, p.y0); y <= Math.min(map.height - 1, p.y1); y++) {
      for (let x = Math.max(0, p.x0); x <= Math.min(w - 1, p.x1); x++) {
        const t = y * w + x;
        if (k.owner[t] === p.id && map.isCoast(t) && seaSizeAt(map, t) >= 400) spots.push(t);
      }
    }
    tryBuild(g, p, 'port', freeSpot(g, k, spots, p.capital));
    return;
  }
  const ratio = p.troops / g.cap(p);
  const atSea = g.shipsOf(p.id).length;
  if (atSea >= (boxed ? 2 : 1) || atSea >= MAX_SHIPS) return;
  if (g.tick - mem.lastSail < (boxed ? 12 : 40) * TICKS_PER_SECOND) return;
  if (ratio < (boxed ? 0.4 : Math.max(0.45, gen.boldness - drive(g, p).bolder))) return;
  mem.lastSail = g.tick;
  // Pieces of land we already hold: our troops walk there, no need for a ship.
  const mass = landmassOf(map);
  const ours = new Set<number>();
  for (const t of s.own) ours.add(mass[t]);
  if (p.capital >= 0) ours.add(mass[p.capital]);
  const easy = (t: number) => {
    const o = k.owner[t];
    return o !== p.id && !ours.has(mass[t]) && (o === 0 || g.players[o]?.kind === 'tribe');
  };
  const any = (t: number) => {
    const o = k.owner[t];
    return o !== p.id && !ours.has(mass[t]) && (o === 0 || (g.players[o]?.alive === true && mayFight(g, p, o)));
  };
  const route = nearestBeach(map, ports, easy, 150000) ?? nearestBeach(map, ports, any);
  if (!route) return;
  const target = k.owner[route.landing];
  const send = target && g.players[target].kind !== 'tribe' ? Math.min(0.6, gen.send + 0.1) : 0.35;
  g.sail(p.id, route.landing, send, 'infantry', target);
  p.toast = undefined;
}

/** Tribes only look at the tiles right next to their own land. They grow, and rarely raid. */
export function thinkTribe(g: Game, p: Player): void {
  const ratio = p.troops / g.cap(p);
  if (ratio < 0.5 || g.attacksBy(p.id).length) return;
  const border = g.borderOwners(p);
  if (border.has(0)) {
    g.startAttack(p.id, border.get(0)!, 0.25);
    return;
  }
  for (const id of [...border.keys()]) if (inPeace(g, id)) border.delete(id);
  if (g.rng.next() < 0.12 && border.size) {
    const ids = [...border.keys()];
    g.startAttack(p.id, border.get(g.rng.pick(ids))!, 0.2);
  }
}
