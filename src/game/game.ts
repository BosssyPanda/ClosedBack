import type { Difficulty, DifficultyStats } from './config';
import {
  ATTACK_REVEAL, BUILDING_GAP, CAPITAL_SIGHT, CASTLE_BONUS, CITY_DEFENCE, CITY_RADIUS, CLUSTER_TICKS,
  CROSSBOW_DEFENCE, FAST_SCOUT_SIGHT, FAST_SCOUT_SPEED, FRONT_LEAN, GARRISON_DEFENCE, GARRISON_RADIUS, GARRISON_SLOW, INSTANT_CONQUEST, IRON_LOSS,
  LARGE_ATTACKER_DEPTH, LARGE_ATTACKER_SPEED_DEPTH, LARGE_DEFENDER_DEPTH, LARGE_MIDPOINT, LARGE_STEEPNESS, LOOT_PERSON, LOSS_BASE, LOSS_DENSITY,
  LONGBOW_BONUS, MAX_POSTS, MAX_SCOUTS, MAX_TILES_PER_TICK, ODDS_MAX, ODDS_MIN, MEDIEVAL_CAP, MEDIEVAL_CAVALRY_SPEED, MEDIEVAL_GOLD,
  MEDIEVAL_INFANTRY_LOSS, MEDIEVAL_SIEGE_FORT, MIN_POST_TROOPS, MIN_SPAWN_GAP, NEWS_CELL, NOTICE_TICKS, OF_LAND, ONE_ONLY,
  PIGEON_RANGE, POST_DEFENCE, POST_RADIUS, RELAY_SPEED, RESEARCH, RETREAT_KEEP, RIDER_COOLDOWN_TICKS, RIDER_SIGHT, RIDER_SPEED,
  HELD_LAND_SPEED, ROUGH_UNIT, SCOUT_GOLD, SCOUT_LINGER_TICKS, SCOUT_SIGHT, SCOUT_SIGHT_EVERY, SCOUT_SPEED, SCOUT_TROOPS, SIGNAL_RANGE,
  DEFAULT_DIFFICULTY, DIFFICULTY, SIGNAL_TOWER_SIGHT, SPAWN_RADIUS, SPEED_DIVISOR, SPEED_ODDS_MAX, SPEED_ODDS_MIN, START_GOLD, START_TROOPS, TICKS_PER_SECOND,
  TERRAIN, TOWER_ALARM_COOLDOWN_TICKS, TOWER_SIGHT, TRIBE_SPAWN_RADIUS, TRIBE_START_TROOPS, TRIBE_TARGET_LOSS, TRIBE_WILD_LOSS, UNITS, WALLS_BONUS, WALLS_CITY,
  TIME_WARNINGS, DEFAULT_MATCH_MINUTES, MATCH_MINUTES, WILD_COST_SCALE, WILD_LOSS, WILD_MAX, WILD_MIN, WIN_SHARE, buildingCost, goldIncome, troopCap, troopGrowth,
  LANDING_LOSS, LANDING_RADIUS, MAX_SHIPS, SHIP_MIN_TROOPS, SHIP_SPEED,
} from './config';
import { TileHeap } from './heap';
import { Building, Knowledge } from './knowledge';
import { GameMap, GROUND } from './map';
import type { BuildingType, Intent, PlayerInfo, PlayerKind, Report, ReportKind, ResearchId, SeenAttack, ShipView, UnitType } from './protocol';
import { Rng } from './rng';
import { HUMAN_COLOR, TRIBE_COLORS } from './setup';
import { thinkCountry, thinkTribe } from './ai';
import { General, generalFor } from './generals';
import { landmassOf, seaRoute } from './ships';

/** Rough ground: forest, hills and mountains cost attackers more troops. */
const ROUGH = new Set<number>([GROUND.FOREST, GROUND.HILLS, GROUND.MOUNTAINS]);

/** OpenFront's large-territory bonus: about 1 for small realms, down to 1 - depth for huge ones. */
function largeBonus(ofTiles: number, depth: number): number {
  return 1 - depth / (1 + Math.exp(-LARGE_STEEPNESS * (Math.log(Math.max(1, ofTiles)) - Math.log(LARGE_MIDPOINT))));
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Numbers in messages the OpenFront way: 950, 12.5K, 1.25M. */
export function short(n: number): string {
  const a = Math.abs(n);
  const cut = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)).replace(/\.?0+$/, '');
  return a >= 1e6 ? `${cut(n / 1e6)}M` : a >= 1e3 ? `${cut(n / 1e3)}K` : `${Math.ceil(n)}`;
}
const NO_BUILDINGS = (): Record<BuildingType, number> => ({ city: 0, tower: 0, garrison: 0, stables: 0, workshop: 0, port: 0 });

export interface Player {
  id: number;
  name: string;
  color: string;
  kind: PlayerKind;
  alive: boolean;
  spawned: boolean;
  /** Tick the capital last moved (one "capital has fallen" report per tick at most). */
  capitalMovedTick?: number;
  /** Spots where an order found our news was old; the troops look there on the next tick. */
  looks?: number[];
  troops: number;
  gold: number;
  tiles: number;
  /** How many buildings of each type we own. */
  counts: Record<BuildingType, number>;
  era: number; // 0 ancient, 1 medieval
  done: Set<ResearchId>;
  research: { item: ResearchId; startTick: number; endTick: number } | null;
  /** Countries only: the famous general who leads them (undefined = standard AI). */
  general?: General;
  capital: number;
  /** The city founded with the capital: free, so it adds no troop cap and does not raise city prices. */
  startCity: number;
  home: number; // where a country starts
  /** Last tick our land changed (encirclement checks skip realms whose land did not change). */
  landTick: number;
  // Bounding box of every tile ever owned (only used to speed up scans).
  x0: number; y0: number; x1: number; y1: number;
  sightDirty: boolean;
  toast?: string;
  /** Tribes: set when there was no empty land left next to them. */
  noWild?: boolean;
  /** Humans: the basic AI gives this realm's orders (its player is offline). */
  aiControl?: boolean;
}

export interface Attack {
  id: number;
  attacker: number;
  target: number; // 0 = empty land
  troops: number;
  taken: number;
  focus: number;
  unit: UnitType;
  /** Tick budget carried over (OpenFront: tiles that cost more than a tick are paid over several). */
  carry?: number;
  /** Tiles of the target on this attack's front (OpenFront's attack border). */
  front: Set<number>;
  /** Troops that came ashore from a ship: they spread from their beach and are not merged with other marches. */
  landing?: boolean;
  /** Head of the march: the tile taken nearest to the focus so far (-1 = none yet). */
  tip: number;
  tipD: number;
  heap: TileHeap;
}

/** A scouting party riding into the fog. */
export interface Scout {
  id: number;
  owner: number;
  x: number; y: number; // tile coordinates (centre of a tile = +0.5)
  tx: number; ty: number;
  speed: number; // tiles per tick
  sight: number;
  leaveTick: number; // 0 while riding out
  lastSight: number; // tile the sight was last drawn around
}

/** Troops at sea, sailing from one of our ports to a beach (see sail). */
export interface Ship {
  id: number;
  owner: number;
  troops: number;
  unit: UnitType;
  /** Sea tiles from the port's shore to the water off the beach. */
  path: number[];
  /** How far along the path, in tiles. */
  pos: number;
  landing: number;
  /** The spot that was clicked: the troops march toward it once ashore. */
  focus: number;
  /** Who the sender believed holds the beach (0 = empty land). */
  target: number;
  /** The sender named who holds the land (they had news of it); false = sent into the unknown. */
  named: boolean;
}

/** Archers guarding a spot on our own land. */
export interface Post {
  id: number;
  owner: number;
  tile: number;
  troops: number;
}

export interface Rider {
  id: number;
  owner: number; // who the news is for
  from: number;
  to: number;
  firstTick: number;
  departTick: number;
  arriveTick: number;
  place: string;
  lost: Map<number, number>;
  snapTiles: Int32Array;
  snapOwners: Uint16Array;
  snapBuildings: Map<number, Building>;
}

export interface GameOptions {
  seed: number;
  /** Include a human player (id 1). They pick a start with a spawn intent. */
  human: boolean;
  /** Multiplayer: several humans (ids 1..n in this order). Overrides `human`. */
  humans?: { name: string; color: string }[];
  /** How many AI countries take part (the first N of the list). Default: all. */
  aiCountries?: number;
  /** Multiplayer: everyone learns where each human starts, as with the great powers. */
  publicStarts?: boolean;
  /** Limit the number of tribes (default: all). */
  tribes?: number;
  /** Match length in minutes (default: MATCH_MINUTES for the map; 0 = no limit). */
  minutes?: number;
  /** How strong the computer countries are (default: DEFAULT_DIFFICULTY). */
  difficulty?: Difficulty;
}

export interface GameResult {
  winner: number;
  keepPlaying: boolean;
  /** share: someone reached WIN_SHARE; time: the clock ran out; fallen: every person's realm fell. */
  reason: 'share' | 'time' | 'fallen';
}

export class Game {
  readonly map: GameMap;
  readonly rng: Rng;
  /** How strong the computer countries are this match. */
  readonly level: DifficultyStats;
  /** OpenFront tiles per tile of ours on this map (see OF_LAND), and its square root (for lengths). */
  readonly scale: number;
  readonly rootScale: number;
  tick = 0;
  phase: 'spawn' | 'playing' | 'ended' = 'spawn';
  paused = false;
  readonly players: Player[] = [];
  readonly owner: Uint16Array;
  readonly buildings = new Map<number, Building>();
  attacks: Attack[] = [];
  riders: Rider[] = [];
  scouts: Scout[] = [];
  ships: Ship[] = [];
  posts: Post[] = [];
  readonly knowledge = new Map<number, Knowledge>();
  readonly humanId: number;
  readonly humanIds: number[] = [];
  result: GameResult | null = null;
  /** Tick when the match clock runs out and the biggest realm wins (-1: no time limit on this map). */
  readonly endTick: number;
  private changes: number[] = []; // tile, old owner, new owner
  private reportSeq = 1;
  private attackSeq = 1;
  private riderSeq = 1;
  private unitSeq = 1;
  private readonly cellsX: number;
  private readonly opts: GameOptions;

  constructor(map: GameMap, opts: GameOptions) {
    this.map = map;
    this.opts = opts;
    this.rng = new Rng(opts.seed);
    this.level = DIFFICULTY[opts.difficulty && Object.hasOwn(DIFFICULTY, opts.difficulty) ? opts.difficulty : DEFAULT_DIFFICULTY];
    const minutes = opts.minutes ?? MATCH_MINUTES[map.id] ?? DEFAULT_MATCH_MINUTES;
    this.endTick = minutes ? Math.round(minutes * 60 * TICKS_PER_SECOND) : -1;
    this.owner = new Uint16Array(map.size);
    this.cellsX = Math.ceil(map.width / NEWS_CELL);
    // Each of our tiles stands for this many of the matching OpenFront map's (Europe's density on
    // maps OpenFront has no match for).
    this.scale = OF_LAND[map.id] ? OF_LAND[map.id] / Math.max(1, map.playableTiles) : OF_LAND.europe / 109136;
    this.rootScale = Math.sqrt(this.scale);
    this.players.push(null as unknown as Player); // ids start at 1; 0 means nobody

    const humans = opts.humans ?? (opts.human ? [{ name: 'Your realm', color: HUMAN_COLOR }] : []);
    for (const h of humans) this.humanIds.push(this.addPlayer(h.name, h.color, 'human'));
    this.humanId = this.humanIds.length ? this.humanIds[0] : -1;
    for (const c of map.countries.slice(0, opts.aiCountries ?? map.countries.length)) {
      const id = this.addPlayer(c.name, c.color, 'country');
      this.players[id].home = c.tile;
    }
    for (const p of this.players) if (p && p.kind !== 'tribe') this.knowledge.set(p.id, new Knowledge(p.id, map));

    // Countries start at once. Everyone knows where the great powers began.
    for (const p of this.players) {
      if (!p || p.kind !== 'country' || p.home < 0) continue;
      this.spawnAt(p, p.home, SPAWN_RADIUS);
    }
    this.flushChanges();
    for (const k of this.knowledge.values()) {
      for (const p of this.players) {
        if (!p || p.kind !== 'country') continue;
        this.map.forRadius(p.home, SPAWN_RADIUS + 1, (t) => {
          if (k.time[t] < 0) k.set(t, this.owner[t], 0);
          k.setBuilding(t, this.buildings.get(t));
        });
      }
    }
    if (!this.humanIds.length) this.startPlaying();
  }

  private addPlayer(name: string, color: string, kind: PlayerKind): number {
    const id = this.players.length;
    this.players.push({
      id, name, color, kind, alive: true, spawned: false,
      troops: kind === 'tribe' ? TRIBE_START_TROOPS : kind === 'country' ? START_TROOPS * this.level.start : START_TROOPS,
      gold: START_GOLD, tiles: 0, counts: NO_BUILDINGS(), era: 0, done: new Set(), research: null,
      general: kind === 'country' ? generalFor(name) : undefined, capital: -1, startCity: -1, home: -1, landTick: 0,
      x0: 1e9, y0: 1e9, x1: -1, y1: -1, sightDirty: true,
    });
    return id;
  }

  playerInfo(): PlayerInfo[] {
    return this.players.filter(Boolean).map((p) => ({
      id: p.id, name: p.name, color: p.color, kind: p.kind,
      ...(p.general ? { general: p.general.name, tactic: p.general.tactic } : {}),
    }));
  }

  /** Display name, as used in news ("Rome", "the Suebi", "you"). */
  displayName(id: number, forPlayer: number): string {
    if (id === 0) return 'empty land';
    if (id === forPlayer) return 'we';
    const p = this.players[id];
    if (p.kind === 'tribe') return 'the ' + p.name;
    if (p.kind === 'human') return p.name;
    return p.name;
  }

  // ---------------------------------------------------------------- setup

  private spawnAt(p: Player, center: number, radius: number): void {
    this.map.forRadius(center, radius, (t) => {
      if (this.owner[t] === 0) this.claimTile(t, p.id);
    });
    p.spawned = true;
    p.capital = center;
    if (p.kind !== 'tribe' && this.owner[center] === p.id) {
      this.buildings.set(center, { type: 'city', owner: p.id });
      p.counts.city++;
      p.startCity = center;
    }
    p.sightDirty = true;
  }

  private startPlaying(): void {
    // Tribes settle their historical homes, if nobody is there yet.
    const taken: number[] = this.players.filter((p) => p && p.spawned).map((p) => p.capital);
    const limit = this.opts.tribes ?? this.map.tribes.length;
    let colour = 0;
    for (const { name, tile: t } of this.map.tribes) {
      if (colour >= limit) break;
      if (t < 0 || this.owner[t] !== 0) continue;
      const near = taken.some((o) => this.map.dist(o, t) < (this.players[this.owner[o]]?.kind === 'tribe' ? 9 : 14));
      if (near) continue;
      const id = this.addPlayer(name, TRIBE_COLORS[colour % TRIBE_COLORS.length], 'tribe');
      colour++;
      this.spawnAt(this.players[id], t, TRIBE_SPAWN_RADIUS);
      taken.push(t);
    }
    this.flushChanges();
    this.phase = 'playing';
  }

  // ---------------------------------------------------------------- intents

  handle(playerId: number, intent: Intent): void {
    const p = this.players[playerId];
    if (!p) return;
    // Intents can come over the network: check every field before using it.
    const tileOk = (t: unknown) => Number.isInteger(t) && (t as number) >= 0 && (t as number) < this.map.size;
    if ('tile' in intent && !tileOk(intent.tile)) return;
    if ('ratio' in intent && !(Number.isFinite(intent.ratio))) return;
    // Own keys only: names like 'toString' or 'constructor' are "in" every object.
    const march = intent.type === 'attack' || intent.type === 'sail';
    if (march && intent.unit !== undefined && !Object.hasOwn(UNITS, intent.unit)) return;
    if (intent.type === 'build' && !Object.hasOwn(p.counts, intent.building)) return;
    if (intent.type === 'research' && !Object.hasOwn(RESEARCH, intent.item)) return;
    if (march && intent.expect !== undefined
      && !(Number.isInteger(intent.expect) && intent.expect >= 0 && intent.expect < this.players.length)) return;
    switch (intent.type) {
      case 'spawn': return this.spawnHuman(p, intent.tile);
      case 'attack': return this.startAttack(playerId, intent.tile, intent.ratio, intent.unit ?? 'infantry', intent.expect);
      case 'sail': { this.sail(playerId, intent.tile, intent.ratio, intent.unit ?? 'infantry', intent.expect); return; }
      case 'build': return this.build(playerId, intent.tile, intent.building);
      case 'scout': return this.sendScouts(playerId, intent.tile);
      case 'post': return this.postArchers(playerId, intent.tile, intent.ratio);
      case 'recall': return this.recallPost(playerId, intent.post);
      case 'retreat': return this.retreat(playerId, intent.attack);
      case 'research': return this.startResearch(playerId, intent.item);
    }
  }

  private spawnHuman(p: Player, tile: number): void {
    if (this.phase !== 'spawn' || p.kind !== 'human' || p.spawned) return;
    if (!this.map.isLand(tile) || this.owner[tile] !== 0) {
      p.toast = 'Pick a spot on open land.';
      return;
    }
    for (const c of this.players) {
      if (c && c.kind === 'country' && c.home >= 0 && this.map.dist(c.home, tile) < MIN_SPAWN_GAP) {
        p.toast = `Too close to ${c.name}. Pick a spot farther away.`;
        return;
      }
      // Other players' starts are only checked when starts are public, so this can't give away a hidden realm.
      if (c && c !== p && c.kind === 'human' && c.spawned && this.opts.publicStarts && this.map.dist(c.capital, tile) < MIN_SPAWN_GAP) {
        p.toast = `Too close to ${c.name}. Pick a spot farther away.`;
        return;
      }
    }
    this.foundCapital(p, tile, 'Your capital is founded. Riders will bring news from lands you cannot see.');
    if (this.humanIds.every((id) => this.players[id].spawned)) this.startPlaying();
  }

  private foundCapital(p: Player, tile: number, text: string): void {
    this.spawnAt(p, tile, SPAWN_RADIUS);
    if (this.opts.publicStarts) {
      for (const k of this.knowledge.values()) {
        this.map.forRadius(tile, SPAWN_RADIUS + 1, (t) => {
          k.set(t, this.owner[t], 0);
          k.setBuilding(t, this.buildings.get(t));
        });
      }
    }
    this.report(p.id, 'info', text, tile, 0);
  }

  /** Multiplayer: the time to pick a start is up. Anyone who hasn't picked gets a random open spot. */
  finishSpawn(): void {
    if (this.phase !== 'spawn') return;
    for (const id of this.humanIds) {
      const p = this.players[id];
      if (p.spawned) continue;
      const tile = this.randomStart();
      if (tile < 0) { p.alive = false; continue; }
      this.foundCapital(p, tile, `Time ran out, so your capital was founded near ${this.map.nearestTown(tile)}.`);
    }
    this.startPlaying();
  }

  private randomStart(): number {
    for (let gap = MIN_SPAWN_GAP; gap >= 0; gap -= 5) {
      for (let i = 0; i < 4000; i++) {
        const t = this.rng.int(this.map.size);
        if (!this.map.isLand(t) || this.owner[t] !== 0) continue;
        const crowded = this.players.some((q) => q && q.kind !== 'tribe' && q.spawned && q.capital >= 0 && this.map.dist(q.capital, t) < gap);
        if (!crowded) return t;
      }
    }
    return -1;
  }

  /**
   * Sends a march toward tile. expect is who the player (or AI) believed owns that tile, from its own
   * news; the march goes against them, never against an owner it could not know about (playtest
   * 13 Dec: "Settle" turned into an attack on England). Without expect, the true owner is used.
   */
  startAttack(attackerId: number, tile: number, ratio: number, unit: UnitType = 'infantry', expect?: number): void {
    const p = this.players[attackerId];
    if (this.phase === 'spawn' || !p?.alive || !p.spawned) return;
    if (unit === 'scouts') return this.sendScouts(attackerId, tile);
    if (unit === 'archers') {
      if (this.owner[tile] === attackerId) return this.postArchers(attackerId, tile, ratio);
      p.toast = 'Archers guard our own land. Click near our border to post them.';
      return;
    }
    if (!this.map.isLand(tile)) { p.toast = 'Troops can only march on land.'; return; }
    let target = expect !== undefined && expect !== attackerId && (expect === 0 || this.players[expect]) ? expect : this.owner[tile];
    // Empty land and tribes are fair game: troops who find one there instead take it on. Only a
    // realm the player did not know about stops them (that could start a war nobody chose).
    const truth = this.owner[tile];
    if (target !== truth && truth !== attackerId && (truth === 0 || this.players[truth].kind === 'tribe')) target = truth;
    if (target === attackerId) { p.toast = 'Our troops could not find an enemy there.'; return; }
    const tp = target ? this.players[target] : null;
    if (tp && !tp.alive) {
      // That realm has fallen, so our news of the land is old: look again.
      if (expect !== undefined) (p.looks ??= []).push(tile);
      p.toast = 'Our troops found that land in other hands and held back. Look again.';
      return;
    }
    // The quiet start: computer players never march on a person in the first minutes.
    if (tp && p.kind !== 'human' && tp.kind === 'human' && this.inPeace()) return;
    if (!this.canUse(p, unit)) { p.toast = `Build ${UNITS[unit].needs === 'stables' ? 'stables' : 'a workshop'} first to train ${this.unitName(p, unit).toLowerCase()}.`; return; }
    const troops = Math.floor(p.troops * Math.min(1, Math.max(0.01, ratio)));
    if (troops < 1) { p.toast = 'Not enough troops.'; return; }
    const gold = this.unitGold(unit, troops);
    if (p.gold < gold) { p.toast = `Not enough gold: ${this.unitName(p, unit).toLowerCase()} cost ${short(gold)} gold for ${short(troops)} troops.`; return; }

    // Land across the sea: the troops go by ship from one of our ports (one click, as in OpenFront).
    if (p.kind === 'human' && !this.holdsLandOn(attackerId, tile)) {
      if (p.counts.port > 0) { this.sail(attackerId, tile, ratio, unit, expect); return; }
      p.toast = 'Our troops cannot walk across the sea. Build a port on our coast, then click land across the sea.';
      return;
    }
    // A second order with the same troops against the same land turns the march toward the new
    // spot (and adds the new troops), instead of only feeding the old column.
    const existing = this.attacks.find((a) => a.attacker === attackerId && a.target === target && a.unit === unit && !a.landing);
    if (existing) {
      existing.focus = tile;
      existing.tip = -1;
      existing.tipD = Infinity;
      this.fillFront(existing, p);
      existing.troops += troops;
      p.troops -= troops;
      p.gold -= gold;
      return;
    }
    const a: Attack = {
      id: this.attackSeq++, attacker: attackerId, target, troops, taken: 0, focus: tile, unit, tip: -1, tipD: Infinity,
      heap: new TileHeap(), front: new Set(),
    };
    this.fillFront(a, p);
    if (a.heap.size === 0) {
      // Our news was old: the troops go to what we believe is our border there, see who holds
      // the land, and come back.
      if (expect !== undefined) (p.looks ??= []).push(tile);
      p.toast = expect !== undefined && this.owner[tile] !== expect
        ? 'Our troops found that land in other hands and held back. Look again.'
        : 'Our troops could not reach that land from our borders.';
      return;
    }
    p.troops -= troops;
    p.gold -= gold;
    this.attacks.push(a);
  }

  /** Tiles each player learned this tick from troops that held back (for tests and the referee). */
  readonly looked = new Map<number, Set<number>>();

  /**
   * Orders that found old news: the troops look near the spot, at land the player has a reason to
   * see there (land they believe is theirs, and land touching what really is theirs).
   */
  private lookAround(): void {
    this.looked.clear();
    for (const p of this.players) {
      if (!p?.looks) continue;
      const k = this.knowledge.get(p.id);
      const seen = new Set<number>();
      for (const tile of p.looks) {
        if (!k || !p.alive) break;
        this.map.forRadius(tile, 4, (t) => {
          if (this.owner[t] === p.id) return;
          let see = k.owner[t] === p.id;
          if (!see) this.map.forNeighbors(t, (n) => { if (this.owner[n] === p.id) see = true; });
          if (see) { k.set(t, this.owner[t], this.tick); seen.add(t); }
        });
      }
      p.looks = undefined;
      if (seen.size) this.looked.set(p.id, seen);
    }
  }

  /**
   * (Re)builds a march's front: every tile of its target touching our land (OpenFront: the attack
   * moves along the whole shared border). A landing starts from its beach only.
   */
  private fillFront(a: Attack, p: Player, from = -1): void {
    a.heap = new TileHeap();
    a.front = new Set();
    if (from >= 0) { this.pushFront(a, from); return; }
    const w = this.map.width;
    for (let y = Math.max(0, p.y0); y <= Math.min(this.map.height - 1, p.y1); y++) {
      for (let x = Math.max(0, p.x0); x <= Math.min(w - 1, p.x1); x++) {
        const t = y * w + x;
        if (this.owner[t] !== p.id) continue;
        this.map.forNeighbors(t, (n) => {
          if (this.owner[n] === a.target && !a.front.has(n)) { a.front.add(n); a.heap.push(n, this.priority(a, n)); }
        });
      }
    }
  }

  /** Adds the target's tiles next to t (just taken) to the march's front. */
  private pushFront(a: Attack, t: number): void {
    this.map.forNeighbors(t, (n) => {
      if (this.owner[n] !== a.target) return;
      a.front.add(n);
      a.heap.push(n, this.priority(a, n));
    });
  }

  /** Marches on a player's land right now. A realm always sees the enemy columns inside its borders. */
  marchesOn(playerId: number): Attack[] {
    return this.attacks.filter((a) => a.target === playerId);
  }

  /** A realm's troops. Computer players only ask about neighbours whose border they watch live. */
  troopsOf(playerId: number): number {
    return this.players[playerId]?.troops ?? 0;
  }

  /** True during the quiet start, when computer players leave people alone. */
  inPeace(): boolean {
    return this.tick < this.level.peaceSeconds * TICKS_PER_SECOND;
  }

  /**
   * Which front tile a march takes next (OpenFront): the oldest first, tiles our land wraps around
   * sooner, hills and mountains later, with a little chance, so the whole border rolls forward.
   * FRONT_LEAN can add a pull toward the clicked spot. Our heap pops the highest, hence the minus.
   */
  private priority(a: Attack, t: number): number {
    let own = 0;
    this.map.forNeighbors(t, (n) => { if (this.owner[n] === a.attacker) own++; });
    const g = this.map.ground[t];
    const mag = g === GROUND.MOUNTAINS ? 2 : g === GROUND.HILLS || g === GROUND.FOREST ? 1.5 : 1;
    const due = (10 + this.rng.int(7)) * (1 - 0.5 * own + mag / 2) + this.tick;
    return -(FRONT_LEAN ? due + FRONT_LEAN * this.map.dist(t, a.focus) : due);
  }

  // ---------------------------------------------------------------- troop types

  canUse(p: Player, unit: UnitType): boolean {
    const needs = UNITS[unit].needs;
    return !needs || p.counts[needs] > 0;
  }
  unitName(p: Player, unit: UnitType): string {
    return p.era >= 1 ? UNITS[unit].medieval : UNITS[unit].name;
  }
  unitGold(unit: UnitType, troops: number): number {
    return (troops / 1000) * UNITS[unit].goldPer1000;
  }
  private unitSpeed(p: Player, unit: UnitType): number {
    let s = unit === 'cavalry' && p.era >= 1 ? MEDIEVAL_CAVALRY_SPEED : UNITS[unit].speed;
    if (p.general) s *= p.general.speed[unit] ?? 1;
    return s;
  }
  /** Multiplies every troop the attacker loses per tile. */
  private unitLoss(p: Player, unit: UnitType): number {
    let l = UNITS[unit].loss;
    if (unit === 'infantry' && p.era >= 1) l *= MEDIEVAL_INFANTRY_LOSS;
    if (p.done.has('iron')) l *= IRON_LOSS;
    return l;
  }
  private unitFort(p: Player, unit: UnitType): number {
    return unit === 'siege' && p.era >= 1 ? MEDIEVAL_SIEGE_FORT : UNITS[unit].fort;
  }

  /**
   * How much harder tile t is to take: mult multiplies the attacker's losses (garrisons as
   * OpenFront's defense posts, cities, archer posts), slow multiplies the time (garrisons).
   */
  defenceAt(t: number, defender: number, unit: UnitType, attacker: Player): { mult: number; slow: number; post: Post | null } {
    const d = this.players[defender];
    if (!d) return { mult: 1, slow: 1, post: null }; // empty land
    let fort = 1, slow = 1;
    const walls = d.done.has('walls');
    const castles = d.done.has('castles');
    const gr = GARRISON_RADIUS + (castles ? 3 : 0);
    for (const [bt, b] of this.buildings) {
      if (b.owner !== defender) continue;
      if (b.type === 'garrison') {
        if (this.map.dist(bt, t) <= gr) {
          fort = Math.max(fort, GARRISON_DEFENCE + (walls ? WALLS_BONUS : 0) + (castles ? CASTLE_BONUS : 0));
          slow = GARRISON_SLOW;
        }
      } else if (b.type === 'city') {
        if (this.map.dist(bt, t) <= CITY_RADIUS) fort = Math.max(fort, CITY_DEFENCE + (walls ? WALLS_CITY : 0));
      }
    }
    const f = this.unitFort(attacker, unit);
    let mult = 1 + (fort - 1) * f;
    slow = 1 + (slow - 1) * f;
    let post: Post | null = null;
    for (const ps of this.posts) {
      if (ps.owner !== defender || ps.troops <= 0) continue;
      if (this.map.dist(ps.tile, t) <= this.postRadius(d)) { post = ps; break; }
    }
    if (post) mult *= this.postDefence(d);
    return { mult, slow, post };
  }
  postRadius(p: Player): number {
    return POST_RADIUS + (p.done.has('longbows') ? 2 : 0);
  }
  private postDefence(p: Player): number {
    return (p.era >= 1 ? CROSSBOW_DEFENCE : POST_DEFENCE) + (p.done.has('longbows') ? LONGBOW_BONUS : 0);
  }

  // ---------------------------------------------------------------- archers and scouts

  private postArchers(playerId: number, tile: number, ratio: number): void {
    const p = this.players[playerId];
    if (this.phase === 'spawn' || !p?.alive) return;
    if (!this.map.isLand(tile) || this.owner[tile] !== playerId) { p.toast = 'Archers can only guard our own land.'; return; }
    const troops = Math.floor(p.troops * Math.min(1, Math.max(0.01, ratio)));
    const near = this.posts.find((x) => x.owner === playerId && this.map.dist(x.tile, tile) <= 3);
    if (troops < (near ? 1 : MIN_POST_TROOPS)) { p.toast = `Archer posts need at least ${MIN_POST_TROOPS} troops.`; return; }
    if (near) {
      near.troops += troops;
    } else {
      if (this.posts.filter((x) => x.owner === playerId).length >= MAX_POSTS) {
        p.toast = `We can hold ${MAX_POSTS} archer posts at most. Recall one first.`;
        return;
      }
      this.posts.push({ id: this.unitSeq++, owner: playerId, tile, troops });
    }
    p.troops -= troops;
  }

  private recallPost(playerId: number, postId: number): void {
    const p = this.players[playerId];
    const ps = this.posts.find((x) => x.id === postId && x.owner === playerId);
    if (!p || !ps) return;
    p.troops += ps.troops;
    this.removePost(ps);
  }

  /** The player pulls a march back. Troops still marching come home, less what is lost on the way. */
  private retreat(playerId: number, attackId: number): void {
    const p = this.players[playerId];
    const a = this.attacks.find((x) => x.id === attackId && x.attacker === playerId);
    if (!p?.alive || !a) return;
    // OpenFront: pulling back from a realm costs a quarter of the troops; from empty land, nothing.
    const home = Math.floor(Math.max(0, a.troops) * (a.target ? RETREAT_KEEP : 1));
    p.troops += home;
    this.removeAttack(a);
    if (p.kind === 'human') {
      const where = a.target ? this.displayName(a.target, p.id) : 'empty land';
      this.report(p.id, 'self', `Our march into ${where} near ${this.map.nearestTown(a.focus)} turned back. ${short(home)} troops came home.`, a.focus, 0);
    }
  }

  private removePost(ps: Post): void {
    this.posts = this.posts.filter((x) => x !== ps);
  }

  private sendScouts(playerId: number, tile: number): void {
    const p = this.players[playerId];
    if (this.phase === 'spawn' || !p?.alive || !p.spawned) return;
    if (tile < 0 || tile >= this.map.size) return;
    if (this.scouts.filter((s) => s.owner === playerId).length >= MAX_SCOUTS) { p.toast = `Our ${MAX_SCOUTS} scout parties are all out.`; return; }
    if (p.gold < SCOUT_GOLD) { p.toast = `Scouts cost ${short(SCOUT_GOLD)} gold.`; return; }
    if (p.troops < SCOUT_TROOPS * 2) { p.toast = 'Not enough troops to spare for scouts.'; return; }
    // They set off from our land nearest the target.
    const tx = this.map.x(tile), ty = this.map.y(tile);
    let from = p.capital, bestD = from >= 0 ? this.map.dist(from, tile) : Infinity;
    const w = this.map.width;
    for (let y = Math.max(0, p.y0); y <= Math.min(this.map.height - 1, p.y1); y += 2) {
      for (let x = Math.max(0, p.x0); x <= Math.min(w - 1, p.x1); x += 2) {
        const t = y * w + x;
        if (this.owner[t] !== playerId) continue;
        const d = Math.hypot(x - tx, y - ty);
        if (d < bestD) { bestD = d; from = t; }
      }
    }
    if (from < 0) return;
    p.gold -= SCOUT_GOLD;
    p.troops -= SCOUT_TROOPS;
    const fast = p.era >= 1;
    this.scouts.push({
      id: this.unitSeq++, owner: playerId, x: this.map.x(from) + 0.5, y: this.map.y(from) + 0.5, tx: tx + 0.5, ty: ty + 0.5,
      speed: (fast ? FAST_SCOUT_SPEED : SCOUT_SPEED) / TICKS_PER_SECOND, sight: fast ? FAST_SCOUT_SIGHT : SCOUT_SIGHT,
      leaveTick: 0, lastSight: -1,
    });
    p.sightDirty = true;
  }

  private moveScouts(): void {
    for (const s of [...this.scouts]) {
      const p = this.players[s.owner];
      if (!p.alive) { this.removeScout(s); continue; }
      if (s.leaveTick === 0) {
        const dx = s.tx - s.x, dy = s.ty - s.y, d = Math.hypot(dx, dy);
        if (d <= s.speed) { s.x = s.tx; s.y = s.ty; s.leaveTick = this.tick + SCOUT_LINGER_TICKS; }
        else { s.x += (dx / d) * s.speed; s.y += (dy / d) * s.speed; }
      } else if (this.tick >= s.leaveTick) {
        this.removeScout(s);
        continue;
      }
      const t = this.map.tile(Math.min(this.map.width - 1, Math.floor(s.x)), Math.min(this.map.height - 1, Math.floor(s.y)));
      // Scouts are weak at fighting: an enemy garrison or archer post catches them.
      const catcher = this.catcherAt(t, s.owner);
      if (catcher) {
        const town = this.map.nearestTown(t);
        this.report(s.owner, 'alarm', `Our scouts were caught near ${town} by ${this.displayName(catcher, s.owner)}.`, t, 0);
        this.report(catcher, 'info', `We caught scouts from ${this.displayName(s.owner, catcher)} near ${town}.`, t, 0);
        this.removeScout(s);
        continue;
      }
      if ((this.tick + s.id) % SCOUT_SIGHT_EVERY === 0 && t !== s.lastSight) {
        s.lastSight = t;
        p.sightDirty = true;
      }
    }
  }

  private catcherAt(t: number, owner: number): number {
    for (const [bt, b] of this.buildings) {
      if (b.type === 'garrison' && b.owner !== owner && this.map.dist(bt, t) <= GARRISON_RADIUS * 0.6) return b.owner;
    }
    for (const ps of this.posts) {
      if (ps.owner !== owner && this.map.dist(ps.tile, t) <= POST_RADIUS * 0.6) return ps.owner;
    }
    return 0;
  }

  private removeScout(s: Scout): void {
    this.scouts = this.scouts.filter((x) => x !== s);
    const p = this.players[s.owner];
    p.sightDirty = true;
  }

  // ---------------------------------------------------------------- research

  private startResearch(playerId: number, item: ResearchId): void {
    const p = this.players[playerId];
    if (this.phase === 'spawn' || !p?.alive || p.kind === 'tribe') return;
    const r = RESEARCH[item];
    if (!r) return;
    if (p.research) { p.toast = `Our scholars are busy with ${RESEARCH[p.research.item].name}.`; return; }
    if (p.done.has(item)) { p.toast = `We already know ${r.name}.`; return; }
    if (r.era > p.era) { p.toast = 'Reach the medieval era first.'; return; }
    if (r.after && this.tick < r.after * 60 * TICKS_PER_SECOND) { p.toast = `Our scholars are not ready yet: ${r.name} opens at minute ${r.after}.`; return; }
    if (p.gold < r.gold) { p.toast = `Not enough gold (${short(r.gold)} needed).`; return; }
    p.gold -= r.gold;
    p.research = { item, startTick: this.tick, endTick: this.tick + r.seconds * TICKS_PER_SECOND };
  }

  private advanceResearch(p: Player): void {
    const r = p.research;
    if (!r || this.tick < r.endTick) return;
    p.research = null;
    p.done.add(r.item);
    if (r.item === 'medieval') {
      p.era = 1;
      p.sightDirty = true; // watchtowers become signal towers
      this.report(p.id, 'info', 'We enter the medieval era! Men-at-arms, crossbowmen, knights and trebuchets join us, and our watchtowers become signal towers.', p.capital, 0);
    } else {
      this.report(p.id, 'info', `Research done: ${RESEARCH[r.item].name}. ${RESEARCH[r.item].text}`, -1, 0);
    }
  }

  /** The great powers' generals are announced once, at the start. */
  private announceGenerals(): void {
    const led = this.players.filter((p) => p && p.general).map((p) => `${p.general!.name} (${p.name})`);
    if (!led.length) return;
    const list = led.length > 1 ? `${led.slice(0, -1).join(', ')} and ${led[led.length - 1]}` : led[0];
    for (const k of this.knowledge.values()) {
      if (this.players[k.playerId].kind !== 'human') continue;
      this.report(k.playerId, 'info', `Famous generals lead the great powers: ${list}. Click their land to learn how each one fights.`, -1, 0);
    }
  }

  private build(playerId: number, tile: number, type: BuildingType): void {
    const p = this.players[playerId];
    if (this.phase === 'spawn' || !p?.alive) return;
    if (!this.map.isLand(tile) || this.owner[tile] !== playerId) { p.toast = 'Builders could not reach that spot.'; return; }
    if (!Object.hasOwn(p.counts, type)) return;
    if (ONE_ONLY.includes(type) && p.counts[type] > 0) { p.toast = `We already have ${type === 'stables' ? 'stables' : 'a workshop'}. One is enough.`; return; }
    if (type === 'port' && !this.map.isCoast(tile)) { p.toast = 'Ports go on the coast, right next to the sea.'; return; }
    const cost = this.costs(p)[type];
    if (p.gold < cost) { p.toast = `Not enough gold (${short(cost)} needed).`; return; }
    for (const [t] of this.buildings) {
      if (this.map.dist(t, tile) < BUILDING_GAP) { p.toast = 'Too close to another building.'; return; }
    }
    p.gold -= cost;
    const b: Building = { type, owner: playerId };
    this.buildings.set(tile, b);
    p.counts[type]++;
    if (type === 'tower') p.sightDirty = true; // it sees from the next tick
    for (const k of this.knowledge.values()) {
      // A fallen realm's knowledge is frozen, as in flushChanges (its old sight no longer looks).
      const viewer = this.players[k.playerId];
      if (!viewer.alive && viewer.spawned) continue;
      if (k.live[tile] || k.playerId === playerId) k.setBuilding(tile, b);
    }
  }

  // ---------------------------------------------------------------- tick

  step(): void {
    if (this.phase !== 'playing' || this.paused) return;
    this.tick++;
    if (this.tick === 1) this.announceGenerals();
    this.economy();
    this.moveScouts();
    this.moveShips();
    this.runAttacks();
    this.encircle();
    this.flushChanges();
    this.lookAround();
    this.news();
    for (const p of this.players) {
      if (!p || !p.alive) continue;
      const ai = p.kind === 'country' || (p.kind === 'human' && p.aiControl);
      const every = p.kind === 'country' ? this.level.thinkTicks : 20;
      if (ai && (this.tick + p.id * 3) % every === 0) thinkCountry(this, p, this.knowledge.get(p.id)!);
      if (p.kind === 'tribe' && (this.tick + p.id * 7) % 25 === 0) thinkTribe(this, p);
    }
    this.checkEnd();
  }

  private economy(): void {
    const posted = new Map<number, number>();
    for (const ps of this.posts) posted.set(ps.owner, (posted.get(ps.owner) ?? 0) + ps.troops);
    for (const p of this.players) {
      if (!p || !p.alive || !p.spawned) continue;
      const tribe = p.kind === 'tribe';
      const cap = this.cap(p);
      // Troops on guard at archer posts count toward the cap.
      const held = p.troops + (posted.get(p.id) ?? 0);
      if (held > cap) p.troops = Math.max(0, p.troops - (held - cap) * 0.01);
      else p.troops = Math.min(cap, p.troops + (troopGrowth(held, cap, tribe) * (p.kind === 'country' ? this.level.growth : 1)) / TICKS_PER_SECOND);
      p.gold += this.income(p) / TICKS_PER_SECOND;
      if (p.research) this.advanceResearch(p);
    }
  }

  /** Gold per second (OpenFront: the same for every realm; tribes half). */
  income(p: Player): number {
    return goldIncome(p.kind === 'tribe', p.era >= 1 ? MEDIEVAL_GOLD : 1);
  }

  /**
   * Two realms marching on each other meet in the field (as in OpenFront): the smaller march is
   * destroyed and the bigger one loses as many troops. Ends tug-of-war wars between giants.
   */
  private clash(): void {
    for (const a of [...this.attacks]) {
      if (!a.target || a.troops <= 0) continue;
      const b = this.attacks.find((x) => x.attacker === a.target && x.target === a.attacker && x.troops > 0);
      if (!b) continue;
      const m = Math.min(a.troops, b.troops);
      a.troops -= m;
      b.troops -= m;
      for (const [x, y] of [[a, b], [b, a]] as const) {
        const p = this.players[x.attacker];
        if (p.kind !== 'human' || !p.alive) continue;
        const them = this.displayName(y.attacker, p.id), town = this.map.nearestTown(x.focus);
        const text = x.troops > 0
          ? `Our army near ${town} met a march from ${them} and destroyed it. ${short(x.troops)} troops march on.`
          : `Our march near ${town} met a bigger army from ${them} and was destroyed.`;
        this.report(p.id, 'self', text, x.focus, 0);
      }
      for (const x of [a, b]) if (x.troops <= 0) this.removeAttack(x);
    }
  }

  /**
   * Every march takes tiles as in OpenFront: each tile uses up part of the tick (more on a short
   * front, against bigger armies, behind garrisons), until the tick is used up.
   */
  private runAttacks(): void {
    this.clash();
    for (const a of [...this.attacks]) {
      if (!this.attacks.includes(a)) continue; // ended by a realm falling this tick
      const att = this.players[a.attacker];
      if (!att.alive) { this.removeAttack(a); continue; }
      const def = a.target ? this.players[a.target] : null;
      if (def && !def.alive) { this.endAttack(a); continue; }
      // Fast troops ride quickly through empty land; against defended land most of that lead is lost.
      let unitSp = this.unitSpeed(att, a.unit);
      if (def && unitSp > 1) unitSp = 1 + (unitSp - 1) * HELD_LAND_SPEED;
      const lossMult = this.unitLoss(att, a.unit);
      // OpenFront: the front's length, plus 0 to 4 of its (smaller) tiles by chance, sets the pace.
      const border = Math.max(1, a.front.size) + this.rng.int(5) / this.rootScale;
      let budget = (a.carry ?? 0) + 1, got = 0, ended = false;
      while (budget > 0 && got < MAX_TILES_PER_TICK) {
        if (a.troops < 1 || a.heap.size === 0) { ended = true; break; }
        const t = a.heap.pop();
        a.front.delete(t);
        if (this.owner[t] !== a.target || !this.touches(t, a.attacker)) continue;
        const f = this.fight(t, att, def, a.troops, a.unit, border);
        budget -= f.time / unitSp;
        a.troops -= f.loss * lossMult;
        this.defenderLoses(def, f.post, f.defLoss);
        this.claimTile(t, a.attacker);
        a.taken++;
        got++;
        const dt = this.map.dist(t, a.focus);
        if (dt < a.tipD) { a.tip = t; a.tipD = dt; }
        this.pushFront(a, t);
        if (def && def.alive && def.tiles * this.scale < INSTANT_CONQUEST) {
          this.conquerRest(att, def);
          ended = true;
          break;
        }
      }
      a.carry = budget < 0 ? budget : 0;
      if (ended || a.heap.size === 0 || a.troops < 1) this.endAttack(a);
    }
  }

  /**
   * Taking one tile (OpenFront's attack logic, scaled to our bigger tiles): troops the attacker
   * loses, troops the defender loses, and the share of a tick it takes on a front this long.
   */
  fight(t: number, att: Player, def: Player | null, troops: number, unit: UnitType, border: number): { loss: number; defLoss: number; time: number; post: Post | null } {
    const S = this.scale, g = this.map.ground[t];
    const terr = g === GROUND.MOUNTAINS ? TERRAIN.mountain : g === GROUND.HILLS || g === GROUND.FOREST ? TERRAIN.highland : TERRAIN.plains;
    let mag = terr.mag * (ROUGH.has(g) ? ROUGH_UNIT[unit] : 1), cost = terr.cost;
    if (!def) {
      return {
        loss: mag * (att.kind === 'tribe' ? TRIBE_WILD_LOSS : WILD_LOSS) * S,
        defLoss: 0,
        time: (this.rootScale * clamp((WILD_COST_SCALE * cost) / Math.max(1, troops), WILD_MIN, WILD_MAX)) / (2 * border),
        post: null,
      };
    }
    const d = this.defenceAt(t, def.id, unit, att);
    mag *= d.mult;
    cost *= d.slow;
    if (att.kind !== 'tribe' && def.kind === 'tribe') mag *= TRIBE_TARGET_LOSS;
    const aTiles = att.tiles * S, bigDefender = largeBonus(def.tiles * S, LARGE_DEFENDER_DEPTH);
    const ratio = def.troops / Math.max(1, troops);
    const worst = att.kind === 'human' && def.kind === 'country' ? this.level.oddsMax : ODDS_MAX;
    const defLoss = def.troops / Math.max(1, def.tiles);
    const loss = mag * clamp(ratio, ODDS_MIN, worst)
      * (LOSS_BASE * largeBonus(aTiles, LARGE_ATTACKER_DEPTH) * bigDefender * S + LOSS_DENSITY * defLoss);
    const speed = (clamp(ratio, SPEED_ODDS_MIN, SPEED_ODDS_MAX) * clamp(ratio / 20, 1, 50)) / SPEED_DIVISOR;
    const time = (this.rootScale * speed * cost * largeBonus(aTiles, LARGE_ATTACKER_SPEED_DEPTH) * bigDefender) / border;
    return { loss, defLoss, time, post: d.post };
  }

  /** OpenFront: a realm down to its last few tiles falls whole to the attacker. */
  private conquerRest(att: Player, def: Player): void {
    const w = this.map.width;
    for (let y = Math.max(0, def.y0); y <= Math.min(this.map.height - 1, def.y1) && def.alive; y++) {
      for (let x = Math.max(0, def.x0); x <= Math.min(w - 1, def.x1) && def.alive; x++) {
        const t = y * w + x;
        if (this.owner[t] === def.id) this.claimTile(t, att.id);
      }
    }
  }

  /**
   * OpenFront's encirclement, checked every CLUSTER_TICKS for realms whose land changed: a piece of
   * a realm cut off from the rest, with no coast, no map edge and no empty land around it, falls to
   * the enemy around it; a realm whose main land is ringed by one single enemy falls to that enemy.
   */
  private encircle(): void {
    for (const p of this.players) {
      if (!p || !p.alive || !p.spawned) continue;
      if ((this.tick + p.id) % CLUSTER_TICKS !== 0 || p.landTick < this.tick - CLUSTER_TICKS) continue;
      this.checkPockets(p);
    }
  }

  private checkPockets(p: Player): void {
    const m = this.map, w = m.width, h = m.height;
    const x0 = Math.max(0, p.x0), x1 = Math.min(w - 1, p.x1), y0 = Math.max(0, p.y0), y1 = Math.min(h - 1, p.y1);
    const bw = x1 - x0 + 1;
    if (bw <= 0 || y1 < y0) return;
    const seen = new Uint8Array(bw * (y1 - y0 + 1));
    const pieces: { tiles: number[]; open: boolean; foes: Map<number, number> }[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const start = y * w + x;
      if (this.owner[start] !== p.id || seen[(y - y0) * bw + (x - x0)]) continue;
      const piece = { tiles: [start], open: false, foes: new Map<number, number>() };
      seen[(y - y0) * bw + (x - x0)] = 1;
      for (let i = 0; i < piece.tiles.length; i++) {
        const t = piece.tiles[i], tx = t % w, ty = (t / w) | 0;
        if (tx === 0 || ty === 0 || tx === w - 1 || ty === h - 1 || m.isCoast(t)) piece.open = true;
        m.forNeighbors(t, (n) => {
          const o = this.owner[n];
          if (o === p.id) {
            const j = (((n / w) | 0) - y0) * bw + ((n % w) - x0);
            if (!seen[j]) { seen[j] = 1; piece.tiles.push(n); }
          } else if (o === 0) piece.open = true;
          else piece.foes.set(o, (piece.foes.get(o) ?? 0) + 1);
        });
      }
      pieces.push(piece);
    }
    if (!pieces.length) return;
    let main = 0;
    for (let i = 1; i < pieces.length; i++) if (pieces[i].tiles.length > pieces[main].tiles.length) main = i;
    pieces.forEach((piece, i) => {
      if (piece.open || piece.foes.size === 0 || (i === main && piece.foes.size !== 1)) return;
      let foe = 0, most = -1;
      for (const [o, c] of piece.foes) if (c > most) { most = c; foe = o; }
      // The quiet start: computer players take nothing from a person yet.
      if (p.kind === 'human' && this.players[foe].kind !== 'human' && this.inPeace()) return;
      for (const t of piece.tiles) if (this.owner[t] === p.id && p.alive) this.claimTile(t, foe);
    });
  }

  /** The defender's troops lost for one tile. Archers on guard take the blow instead of the main army. */
  private defenderLoses(def: Player | null, post: Post | null, loss: number): void {
    if (post) {
      post.troops -= loss;
      if (post.troops <= 0) {
        this.report(post.owner, 'alarm', `Our archers near ${this.map.nearestTown(post.tile)} have fallen.`, post.tile, 0);
        this.removePost(post);
      }
    } else if (def) def.troops = Math.max(0, def.troops - loss);
  }

  private touches(t: number, playerId: number): boolean {
    let yes = false;
    this.map.forNeighbors(t, (n) => { if (this.owner[n] === playerId) yes = true; });
    return yes;
  }

  private endAttack(a: Attack): void {
    const p = this.players[a.attacker];
    if (p.alive) p.troops += Math.max(0, a.troops);
    this.removeAttack(a);
    if (p.kind === 'human' && p.alive && (a.target !== 0 || a.taken === 0)) {
      const where = a.target ? this.displayName(a.target, p.id) : 'empty land';
      const town = this.map.nearestTown(a.focus);
      const text = a.taken > 0
        ? `Our march into ${where} near ${town} has stopped after taking ${a.taken} ${a.taken === 1 ? 'tile' : 'tiles'}.`
        : `Our march into ${where} near ${town} gained nothing.`;
      this.report(p.id, 'self', text, a.focus, 0);
    }
  }

  private removeAttack(a: Attack): void {
    this.attacks = this.attacks.filter((x) => x !== a);
  }

  /** Changes who owns a tile. Every ownership change goes through here. */
  claimTile(t: number, newOwner: number): void {
    const old = this.owner[t];
    if (old === newOwner) return;
    this.owner[t] = newOwner;
    this.changes.push(t, old, newOwner);
    const np = this.players[newOwner];
    np.tiles++;
    np.landTick = this.tick;
    const x = this.map.x(t), y = this.map.y(t);
    if (x < np.x0) np.x0 = x;
    if (x > np.x1) np.x1 = x;
    if (y < np.y0) np.y0 = y;
    if (y > np.y1) np.y1 = y;

    const b = this.buildings.get(t);
    if (b) {
      if (old) {
        const op = this.players[old];
        op.counts[b.type]--;
        if (b.type === 'tower') op.sightDirty = true;
      }
      b.owner = newOwner;
      np.counts[b.type]++;
      if (b.type === 'tower') np.sightDirty = true;
    }
    if (old) {
      for (const ps of this.posts) {
        if (ps.tile === t && ps.owner === old) {
          this.report(old, 'alarm', `Our archer post near ${this.map.nearestTown(t)} was overrun.`, t, 0);
          this.removePost(ps);
          break;
        }
      }
    }
    if (!old) return;
    const op = this.players[old];
    op.tiles--;
    op.landTick = this.tick;
    if (op.tiles <= 0) {
      // OpenFront: whoever takes the last tile takes the treasury (half of a person's).
      np.gold += Math.max(0, op.gold) * (op.kind === 'human' ? LOOT_PERSON : 1);
      op.gold = 0;
      op.alive = false;
      op.capital = -1;
      op.troops = 0;
      for (const a of this.attacks.filter((x) => x.attacker === old)) this.removeAttack(a);
      this.posts = this.posts.filter((x) => x.owner !== old);
      this.scouts = this.scouts.filter((x) => x.owner !== old);
      this.ships = this.ships.filter((x) => x.owner !== old);
      return;
    }
    if (op.capital === t) this.moveCapital(op, t);
  }

  /**
   * The court flees to a city well away from the fighting (the nearest one at least 8 tiles off),
   * or else to the land farthest from it, so one big attack cannot take the capital twice.
   */
  private moveCapital(p: Player, lost: number): void {
    let best = -1, bestD = Infinity, far = -1, farD = -1;
    for (const [t, b] of this.buildings) {
      if (b.owner !== p.id || b.type !== 'city' || this.owner[t] !== p.id) continue;
      const d = this.map.dist(t, lost);
      if (d >= 8 && d < bestD) { bestD = d; best = t; }
      if (d > farD) { farD = d; far = t; }
    }
    if (best < 0 && far >= 0 && farD >= 3) best = far;
    if (best < 0) best = this.heartOf(p, lost);
    p.capital = best;
    p.sightDirty = true;
    if (best >= 0 && p.capitalMovedTick !== this.tick) {
      this.report(p.id, 'alarm', `Our capital has fallen! The court flees to ${this.map.nearestTown(best)}.`, lost, 0);
    }
    p.capitalMovedTick = this.tick;
  }

  /**
   * The tile deepest inside a player's land (farthest from any border), so a new capital sits in the
   * heart of the biggest piece, not on a far outpost. Ties go to the tile farthest from `away`.
   */
  private heartOf(p: Player, away: number): number {
    const m = this.map, w = m.width;
    const x0 = Math.max(0, p.x0), x1 = Math.min(w - 1, p.x1), y0 = Math.max(0, p.y0), y1 = Math.min(m.height - 1, p.y1);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw <= 0 || bh <= 0) return -1;
    const depth = new Int32Array(bw * bh);
    const queue: number[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const t = y * w + x;
      if (this.owner[t] !== p.id) continue;
      let edge = false;
      m.forNeighbors(t, (n) => { if (this.owner[n] !== p.id) edge = true; });
      if (x === 0 || y === 0 || x === w - 1 || y === m.height - 1) edge = true;
      if (edge) { depth[(y - y0) * bw + (x - x0)] = 1; queue.push(t); }
    }
    let best = -1, bestDepth = 0, bestAway = -1;
    for (let i = 0; i < queue.length; i++) {
      const t = queue[i];
      const d = depth[(m.y(t) - y0) * bw + (m.x(t) - x0)];
      const da = away >= 0 ? m.dist(t, away) : 0;
      if (d > bestDepth || (d === bestDepth && da > bestAway)) { best = t; bestDepth = d; bestAway = da; }
      m.forNeighbors(t, (n) => {
        const nx = m.x(n), ny = m.y(n);
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1 || this.owner[n] !== p.id) return;
        const j = (ny - y0) * bw + (nx - x0);
        if (depth[j]) return;
        depth[j] = d + 1;
        queue.push(n);
      });
    }
    return best;
  }

  // ---------------------------------------------------------------- ships

  /** True if the player holds land on the same piece of land as tile t (so troops can walk there). */
  holdsLandOn(id: number, t: number): boolean {
    const mass = landmassOf(this.map), want = mass[t], p = this.players[id], w = this.map.width;
    if (want < 0) return false;
    if (p.capital >= 0 && mass[p.capital] === want && this.owner[p.capital] === id) return true;
    for (let y = Math.max(0, p.y0); y <= Math.min(this.map.height - 1, p.y1); y++) {
      for (let x = Math.max(0, p.x0); x <= Math.min(w - 1, p.x1); x++) {
        const c = y * w + x;
        if (mass[c] === want && this.owner[c] === id) return true;
      }
    }
    return false;
  }

  /** Our ports that are still ours. */
  portsOf(id: number): number[] {
    const out: number[] = [];
    for (const [t, b] of this.buildings) if (b.type === 'port' && b.owner === id && this.owner[t] === id) out.push(t);
    return out;
  }
  shipsOf(id: number): Ship[] {
    return this.ships.filter((s) => s.owner === id);
  }

  /**
   * Ships troops from one of our ports to the coast nearest tile (Cindy, 13 Dec 2026: no walking
   * across the sea; ships sail anywhere from a port). The ship takes the shortest sea route; on
   * arrival the troops take the beach and march inland. As with marches, the ship lands on coast the
   * sender believes `expect` holds, from their own news. True if the ship set sail.
   */
  sail(attackerId: number, tile: number, ratio: number, unit: UnitType = 'infantry', expect?: number): boolean {
    const p = this.players[attackerId];
    if (this.phase !== 'playing' || !p?.alive || !p.spawned || p.kind === 'tribe') return false;
    if (unit === 'scouts' || unit === 'archers') { p.toast = 'Only marching troops sail: infantry, cavalry or siege.'; return false; }
    if (!this.map.isLand(tile)) { p.toast = 'Click land across the sea for the ship to land on.'; return false; }
    const ports = this.portsOf(attackerId);
    if (!ports.length) { p.toast = 'Build a port on our coast first. Ships sail from ports.'; return false; }
    if (this.shipsOf(attackerId).length >= MAX_SHIPS) { p.toast = `All our ${MAX_SHIPS} ships are at sea. Wait for one to land.`; return false; }
    if (!this.canUse(p, unit)) { p.toast = `Build ${UNITS[unit].needs === 'stables' ? 'stables' : 'a workshop'} first to train ${this.unitName(p, unit).toLowerCase()}.`; return false; }
    const k = this.knowledge.get(attackerId);
    const believed = (t: number) => (k ? k.owner[t] : this.owner[t]);
    const target = expect !== undefined && expect !== attackerId && (expect === 0 || this.players[expect]) ? expect : believed(tile);
    if (target === attackerId) { p.toast = 'That land is already ours.'; return false; }
    const tp = target ? this.players[target] : null;
    if (tp && !tp.alive) { p.toast = 'That realm has fallen, so our news of the land is old. Look again.'; return false; }
    if (tp && p.kind !== 'human' && tp.kind === 'human' && this.inPeace()) return false;
    const troops = Math.floor(p.troops * Math.min(1, Math.max(0.01, ratio)));
    if (troops < SHIP_MIN_TROOPS) { p.toast = `A ship needs at least ${SHIP_MIN_TROOPS} troops.`; return false; }
    const gold = this.unitGold(unit, troops);
    if (p.gold < gold) { p.toast = `Not enough gold: ${this.unitName(p, unit).toLowerCase()} cost ${short(gold)} gold for ${short(troops)} troops.`; return false; }
    // Into the unknown (a person clicking land never seen): any coast that is not ours will do.
    const named = expect !== undefined;
    const route = seaRoute(this.map, ports, tile, LANDING_RADIUS, (t) => (named ? believed(t) === target : believed(t) !== attackerId));
    if (!route) {
      p.toast = target ? `Our ships cannot reach a coast of ${this.displayName(target, attackerId)} near there.` : 'Our ships cannot reach a coast near there.';
      return false;
    }
    p.troops -= troops;
    p.gold -= gold;
    this.ships.push({ id: this.unitSeq++, owner: attackerId, troops, unit, path: route.path, pos: 0, landing: route.landing, focus: tile, target, named });
    return true;
  }

  private moveShips(): void {
    const step = SHIP_SPEED / TICKS_PER_SECOND;
    for (const s of [...this.ships]) {
      if (!this.players[s.owner].alive) { this.removeShip(s); continue; }
      s.pos += step;
      if (s.pos >= s.path.length - 1) this.land(s);
    }
  }

  private removeShip(s: Ship): void {
    this.ships = this.ships.filter((x) => x !== s);
  }

  /**
   * A ship reaches its beach. The troops see who holds it. No surprise wars: a person's ship sent
   * against someone they named turns home from another realm's beach, and a computer country's ship
   * never lands on a person it was not sent against. Otherwise the troops storm the beach, which
   * costs LANDING_LOSS times a normal tile, and march inland. A ship sent into the unknown lands
   * on whoever is there.
   */
  private land(s: Ship): void {
    this.removeShip(s);
    const p = this.players[s.owner];
    if (!p.alive) return;
    const beach = s.landing, now = this.owner[beach], town = this.map.nearestTown(beach);
    const k = this.knowledge.get(p.id);
    if (k) {
      // "I see what I do": the troops see the coast they come to.
      this.map.forRadius(beach, ATTACK_REVEAL, (t) => { k.set(t, this.owner[t], this.tick); k.setBuilding(t, this.buildings.get(t)); });
    }
    const say = (text: string) => { if (p.kind === 'human') this.report(p.id, 'self', text, beach, 0); };
    const comeHome = (text: string) => { p.troops += s.troops; say(text); };
    if (now === p.id) return comeHome(`Our ship reached our own coast near ${town}. ${short(s.troops)} troops rejoined the army.`);
    const def = now ? this.players[now] : null;
    const person = p.kind === 'human' && !p.aiControl;
    if (def && now !== s.target && def.kind !== 'tribe' && (person ? s.named : def.kind === 'human')) {
      // The sailors saw that stretch of coast on their way home.
      if (k) this.map.forRadius(beach, 8, (t) => { if (!k.live[t]) { k.set(t, this.owner[t], this.tick); k.setBuilding(t, this.buildings.get(t)); } });
      return comeHome(`Our ship found the coast near ${town} held by ${this.displayName(now, p.id)} and sailed home.`);
    }
    if (def && p.kind !== 'human' && def.kind === 'human' && this.inPeace()) return comeHome('');
    const hold = this.fight(beach, p, def, s.troops, s.unit, 1);
    const cost = hold.loss * this.unitLoss(p, s.unit) * LANDING_LOSS;
    if (s.troops < cost) {
      say(`Our landing near ${town} was thrown back into the sea. ${short(s.troops)} troops were lost.`);
      if (def && def.kind !== 'tribe') {
        const dk = this.knowledge.get(def.id);
        if (dk?.live[beach]) this.report(def.id, 'tower', `We threw back a landing by ${this.displayName(p.id, def.id)} near ${town}.`, beach, 0);
      }
      return;
    }
    s.troops -= cost;
    this.defenderLoses(def, hold.post, hold.defLoss);
    this.claimTile(beach, p.id);
    if (def && !def.alive) return comeHome(`Our ship landed near ${town}, and ${this.displayName(now, p.id)} fell.`);
    // March inland from the beach (OpenFront: a landing spreads from its beach, apart from other marches).
    const a: Attack = {
      id: this.attackSeq++, attacker: p.id, target: now, troops: s.troops, taken: 1, focus: s.focus, unit: s.unit, tip: beach,
      tipD: this.map.dist(beach, s.focus), heap: new TileHeap(), front: new Set(), landing: true,
    };
    this.fillFront(a, p, beach);
    if (a.heap.size === 0) return comeHome(`Our ship landed near ${town}. There was no more land to take there, so the troops rejoined the army.`);
    this.attacks.push(a);
    say(`Our ship landed near ${town}. ${short(s.troops)} troops march inland.`);
  }

  /** Where a ship is now, in tiles. */
  private shipXY(s: Ship): [number, number] {
    const i = Math.min(s.path.length - 1, Math.floor(s.pos)), f = s.pos - i;
    const a = s.path[i], b = s.path[Math.min(s.path.length - 1, i + 1)];
    const ax = this.map.x(a) + 0.5, ay = this.map.y(a) + 0.5, bx = this.map.x(b) + 0.5, by = this.map.y(b) + 0.5;
    if (Math.abs(bx - ax) > 1) return [ax, ay]; // across the edge of the World map
    return [ax + (bx - ax) * f, ay + (by - ay) * f];
  }

  /** Ships a player may see: all of their own, and others' while inside their live sight. */
  shipsSeenBy(k: Knowledge): ShipView[] {
    const out: ShipView[] = [];
    for (const s of this.ships) {
      const [x, y] = this.shipXY(s);
      const mine = s.owner === k.playerId;
      if (!mine) {
        const t = this.map.tile(Math.min(this.map.width - 1, Math.floor(x)), Math.min(this.map.height - 1, Math.floor(y)));
        if (!k.sightSources.some((src) => this.map.dist(src.tile, t) <= src.radius)) continue;
      }
      out.push({ id: s.id, owner: s.owner, x, y, troops: Math.floor(s.troops), unit: s.unit, ...(mine ? { landing: s.landing } : {}) });
    }
    return out;
  }

  // ---------------------------------------------------------------- knowledge and news

  private sightSources(p: Player): { tile: number; radius: number }[] {
    const out: { tile: number; radius: number }[] = [];
    if (p.capital >= 0) out.push({ tile: p.capital, radius: CAPITAL_SIGHT });
    const tower = p.era >= 1 ? SIGNAL_TOWER_SIGHT : TOWER_SIGHT;
    for (const [t, b] of this.buildings) if (b.owner === p.id && b.type === 'tower') out.push({ tile: t, radius: tower });
    for (const s of this.scouts) {
      if (s.owner !== p.id) continue;
      const t = this.map.tile(Math.min(this.map.width - 1, Math.floor(s.x)), Math.min(this.map.height - 1, Math.floor(s.y)));
      out.push({ tile: t, radius: s.sight });
    }
    return out;
  }

  private refreshSight(p: Player, k: Knowledge): void {
    p.sightDirty = false;
    const sources = this.sightSources(p);
    const next = new Uint8Array(this.map.size);
    for (const s of sources) this.map.forRadius(s.tile, s.radius, (t) => { next[t] = 1; });
    const old = k.live;
    for (let t = 0; t < next.length; t++) {
      if (next[t] && !old[t]) {
        k.set(t, this.owner[t], this.tick);
        k.setBuilding(t, this.buildings.get(t));
      } else if (!next[t] && old[t]) {
        k.set(t, k.owner[t], this.tick); // news from here starts to age now
      }
    }
    k.live = next;
    k.sightSources = sources;
    k.liveChanged = true;
  }

  private cellOf(t: number): number {
    return Math.floor(this.map.x(t) / NEWS_CELL) + Math.floor(this.map.y(t) / NEWS_CELL) * this.cellsX;
  }

  /** Tells every player what they are allowed to learn about this tick's changes. */
  private flushChanges(): void {
    const ch = this.changes;
    this.changes = [];
    for (const k of this.knowledge.values()) {
      const me = this.players[k.playerId];
      if (!me.alive && me.spawned) continue;
      for (let i = 0; i < ch.length; i += 3) {
        const t = ch[i], old = ch[i + 1], now = ch[i + 2];
        if (k.live[t]) {
          k.set(t, now, this.tick);
          k.setBuilding(t, this.buildings.get(t));
          if (old === k.playerId && now !== k.playerId) this.alarm(k, t, now);
        } else if (now === k.playerId) {
          // "I see what I do": our own advance is always live, with a little around it.
          this.map.forRadius(t, ATTACK_REVEAL, (n) => {
            k.set(n, this.owner[n], this.tick);
            k.setBuilding(n, this.buildings.get(n));
          });
        } else if (old === k.playerId) {
          // "I hear late what others do": a rider will have to bring this.
          const cell = this.cellOf(t);
          let pn = k.pending.get(cell);
          if (!pn) { pn = { firstTick: this.tick, origin: t, lost: new Map() }; k.pending.set(cell, pn); }
          pn.lost.set(now, (pn.lost.get(now) ?? 0) + 1);
        }
      }
      if (me.sightDirty) this.refreshSight(me, k);
    }
  }

  private alarm(k: Knowledge, t: number, attacker: number): void {
    const cell = this.cellOf(t);
    const last = k.lastAlarm.get(cell) ?? -Infinity;
    if (this.tick - last < TOWER_ALARM_COOLDOWN_TICKS) return;
    k.lastAlarm.set(cell, this.tick);
    const who = this.displayName(attacker, k.playerId);
    const whoCap = who.charAt(0).toUpperCase() + who.slice(1);
    this.report(k.playerId, 'tower', `${whoCap} ${attacker && this.players[attacker].kind === 'tribe' ? 'are' : 'is'} attacking our land near ${this.map.nearestTown(t)}.`, t, 0);
    k.recentLosses.push({ attacker, tile: t, tick: this.tick });
  }

  private news(): void {
    for (const k of this.knowledge.values()) {
      const me = this.players[k.playerId];
      if (!me.alive) { k.pending.clear(); continue; }
      for (const [cell, pn] of k.pending) {
        if (this.tick - pn.firstTick < NOTICE_TICKS) continue;
        if (this.tick - (k.lastRider.get(cell) ?? -Infinity) < RIDER_COOLDOWN_TICKS) continue;
        k.pending.delete(cell);
        k.lastRider.set(cell, this.tick);
        if (me.capital < 0) continue;
        this.dispatchRider(k, pn.origin, pn.firstTick, pn.lost, me.capital);
      }
    }
    const arrived = this.riders.filter((r) => r.arriveTick <= this.tick);
    if (arrived.length) {
      this.riders = this.riders.filter((r) => r.arriveTick > this.tick);
      for (const r of arrived) this.deliver(r);
    }
  }

  private dispatchRider(k: Knowledge, origin: number, firstTick: number, lost: Map<number, number>, capital: number): void {
    // The rider tells what the land around where it set off looked like at that moment.
    const tiles: number[] = [];
    const snapBuildings = new Map<number, Building>();
    this.map.forRadius(origin, RIDER_SIGHT, (t) => {
      tiles.push(t);
      const b = this.buildings.get(t);
      if (b) snapBuildings.set(t, { ...b });
    });
    const snapTiles = Int32Array.from(tiles);
    const snapOwners = new Uint16Array(snapTiles.length);
    for (let i = 0; i < snapTiles.length; i++) snapOwners[i] = this.owner[snapTiles[i]];
    const me = this.players[k.playerId];
    let speed = RIDER_SPEED * Math.max(me.done.has('relays') ? RELAY_SPEED : 1, me.general?.riderSpeed ?? 1);
    // Carrier pigeons: news from land near one of our cities flies home at once.
    if (me.done.has('pigeons') && this.ownBuildingNear(me.id, 'city', origin, PIGEON_RANGE)) speed = Infinity;
    // Signal towers: a short alarm reaches the capital at once; the rider still brings the details.
    if (me.era >= 1 && speed !== Infinity && this.ownBuildingNear(me.id, 'tower', origin, SIGNAL_RANGE)) {
      const who = [...lost.keys()].map((id) => this.displayName(id, me.id)).join(' and ');
      this.report(me.id, 'tower', `Signal fire from near ${this.map.nearestTown(origin)}: ${who} attacking our land. A rider follows with details.`, origin, (this.tick - firstTick) / TICKS_PER_SECOND);
    }
    const travel = Math.max(1, Math.ceil((this.map.dist(origin, capital) / speed) * TICKS_PER_SECOND));
    this.riders.push({
      id: this.riderSeq++, owner: k.playerId, from: origin, to: capital, firstTick,
      departTick: this.tick, arriveTick: this.tick + travel, place: this.map.nearestTown(origin),
      lost: new Map(lost), snapTiles, snapOwners, snapBuildings,
    });
  }

  private deliver(r: Rider): void {
    const k = this.knowledge.get(r.owner)!;
    if (!this.players[r.owner].alive) return;
    for (let i = 0; i < r.snapTiles.length; i++) {
      const t = r.snapTiles[i];
      if (k.live[t] || k.time[t] >= r.departTick) continue; // we already know something newer
      k.set(t, r.snapOwners[i], r.departTick);
      k.setBuilding(t, r.snapBuildings.get(t));
    }
    const parts: string[] = [];
    let total = 0;
    let mainAttacker = 0, most = 0;
    for (const [who, n] of r.lost) {
      total += n;
      if (n > most) { most = n; mainAttacker = who; }
      parts.push(this.displayName(who, r.owner));
    }
    const who = parts.join(' and ');
    const whoCap = who.charAt(0).toUpperCase() + who.slice(1);
    const age = (this.tick - r.departTick) / TICKS_PER_SECOND;
    this.report(r.owner, 'rider', `${whoCap} took ${total} ${total === 1 ? 'tile' : 'tiles'} of our land near ${r.place}.`, r.from, age, { attacker: mainAttacker, tiles: total, place: r.place });
    k.recentLosses.push({ attacker: mainAttacker, tile: r.from, tick: this.tick });
    if (k.recentLosses.length > 20) k.recentLosses.shift();
  }

  report(playerId: number, kind: ReportKind, text: string, tile: number, ageSec: number, extra?: Partial<Report>): void {
    const k = this.knowledge.get(playerId);
    if (!k) return;
    k.addReport({ id: this.reportSeq++, tick: this.tick, kind, text, tile, ageSec, ...extra });
  }

  // ---------------------------------------------------------------- end of match

  private checkEnd(): void {
    if (this.result && this.result.keepPlaying) return;
    const need = this.map.playableTiles * WIN_SHARE;
    for (const p of this.players) {
      if (p && p.alive && p.tiles >= need) {
        this.result = { winner: p.id, keepPlaying: false, reason: 'share' };
        this.phase = 'ended';
        return;
      }
    }
    if (this.humanIds.length && this.humanIds.every((id) => !this.players[id].alive)) {
      this.result = { winner: this.biggest(), keepPlaying: false, reason: 'fallen' };
      this.phase = 'ended';
      return;
    }
    if (this.endTick > 0) {
      const left = this.endTick - this.tick;
      for (const m of TIME_WARNINGS) {
        if (left !== m * 60 * TICKS_PER_SECOND) continue;
        const text = `${m === 1 ? 'One minute' : `${m} minutes`} left: the realm with the most land when time runs out wins.`;
        for (const id of this.humanIds) if (this.players[id].alive) this.report(id, 'info', text, -1, 0);
      }
      if (left <= 0) {
        this.result = { winner: this.biggest(), keepPlaying: false, reason: 'time' };
        this.phase = 'ended';
      }
    }
  }

  /** The realm with the most land. */
  private biggest(): number {
    let best = 0, bestTiles = -1;
    for (const p of this.players) if (p && p.alive && p.tiles > bestTiles) { best = p.id; bestTiles = p.tiles; }
    return best;
  }

  /**
   * Lets a person play on after the match is decided: the winner always; after the clock runs out,
   * anyone whose realm still stands.
   */
  keepPlaying(playerId = this.humanId): void {
    const r = this.result;
    if (!r || !this.humanIds.includes(playerId) || !this.players[playerId].alive) return;
    if (r.winner === playerId || r.reason === 'time') {
      r.keepPlaying = true;
      this.phase = 'playing';
    }
  }

  // ---------------------------------------------------------------- helpers for the AI

  private ownBuildingNear(id: number, type: BuildingType, t: number, r: number): boolean {
    for (const [bt, b] of this.buildings) if (b.owner === id && b.type === type && this.map.dist(bt, t) <= r) return true;
    return false;
  }

  /** What the next building of each type costs a player. */
  costs(p: Player): Record<BuildingType, number> {
    const out = NO_BUILDINGS();
    for (const k of Object.keys(out) as BuildingType[]) out[k] = buildingCost(k, k === 'city' ? this.paidCities(p) : p.counts[k]);
    return out;
  }
  /** Cities that count for troops and prices: all but the one founded with the capital. */
  paidCities(p: Player): number {
    const b = p.startCity >= 0 ? this.buildings.get(p.startCity) : undefined;
    return Math.max(0, p.counts.city - (b && b.type === 'city' && b.owner === p.id ? 1 : 0));
  }
  cap(p: Player): number {
    const level = p.kind === 'country' ? this.level.cap : 1;
    return troopCap(p.tiles * this.scale, this.paidCities(p), p.kind === 'tribe', p.era >= 1 ? MEDIEVAL_CAP : 1) * level;
  }
  /** Other players' marches whose head is inside this player's live sight. */
  seenBy(k: Knowledge): SeenAttack[] {
    const out: SeenAttack[] = [];
    for (const a of this.attacks) {
      if (a.attacker === k.playerId || a.tip < 0 || !k.live[a.tip]) continue;
      out.push({ id: a.id, attacker: a.attacker, target: a.target, troops: Math.floor(a.troops), unit: a.unit, tip: a.tip });
    }
    return out;
  }
  postsOf(id: number): Post[] {
    return this.posts.filter((x) => x.owner === id);
  }
  scoutsOf(id: number): Scout[] {
    return this.scouts.filter((x) => x.owner === id);
  }
  attacksBy(id: number): Attack[] {
    return this.attacks.filter((a) => a.attacker === id);
  }
  /** A tribe looks only at the tiles right next to its own land. */
  borderOwners(p: Player): Map<number, number> {
    const out = new Map<number, number>();
    const w = this.map.width;
    for (let y = Math.max(0, p.y0); y <= p.y1; y++) for (let x = Math.max(0, p.x0); x <= p.x1; x++) {
      const t = y * w + x;
      if (this.owner[t] !== p.id) continue;
      this.map.forNeighbors(t, (n) => {
        const o = this.owner[n];
        if (o !== p.id) out.set(o, n);
      });
    }
    return out;
  }
}
