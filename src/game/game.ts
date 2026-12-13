import {
  ATTACK_LOSS, ATTACK_REVEAL, BUILDING_GAP, CAPITAL_SIGHT, ENEMY_SPEED, MAX_TILES_PER_TICK, MIN_SPAWN_GAP,
  NEWS_CELL, NOTICE_TICKS, RIDER_COOLDOWN_TICKS, RIDER_SIGHT, RIDER_SPEED, SPAWN_RADIUS, START_TROOPS,
  TICKS_PER_SECOND, TOWER_ALARM_COOLDOWN_TICKS, TOWER_SIGHT, TRIBE_DEFENCE, TRIBE_SPAWN_RADIUS,
  TRIBE_START_TROOPS, WILD_COST, WILD_SPEED, WIN_SHARE, cityCost, goldIncome, towerCost, troopCap, troopGrowth,
} from './config';
import { TileHeap } from './heap';
import { Building, Knowledge } from './knowledge';
import { GameMap, tileAtLatLon } from './map';
import type { BuildingType, Intent, PlayerInfo, PlayerKind, Report, ReportKind } from './protocol';
import { Rng } from './rng';
import { COUNTRIES, HUMAN_COLOR, TRIBES, TRIBE_COLORS } from './setup';
import { thinkCountry, thinkTribe } from './ai';

export interface Player {
  id: number;
  name: string;
  color: string;
  kind: PlayerKind;
  alive: boolean;
  spawned: boolean;
  troops: number;
  gold: number;
  tiles: number;
  cities: number;
  towers: number;
  capital: number;
  home: number; // where a country starts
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
  heap: TileHeap;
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
}

export interface GameResult {
  winner: number;
  keepPlaying: boolean;
}

export class Game {
  readonly map: GameMap;
  readonly rng: Rng;
  tick = 0;
  phase: 'spawn' | 'playing' | 'ended' = 'spawn';
  paused = false;
  readonly players: Player[] = [];
  readonly owner: Uint16Array;
  readonly buildings = new Map<number, Building>();
  attacks: Attack[] = [];
  riders: Rider[] = [];
  readonly knowledge = new Map<number, Knowledge>();
  readonly humanId: number;
  readonly humanIds: number[] = [];
  result: GameResult | null = null;
  private changes: number[] = []; // tile, old owner, new owner
  private reportSeq = 1;
  private attackSeq = 1;
  private riderSeq = 1;
  private readonly cellsX: number;
  private readonly opts: GameOptions;

  constructor(map: GameMap, opts: GameOptions) {
    this.map = map;
    this.opts = opts;
    this.rng = new Rng(opts.seed);
    this.owner = new Uint16Array(map.size);
    this.cellsX = Math.ceil(map.width / NEWS_CELL);
    this.players.push(null as unknown as Player); // ids start at 1; 0 means nobody

    const humans = opts.humans ?? (opts.human ? [{ name: 'Your realm', color: HUMAN_COLOR }] : []);
    for (const h of humans) this.humanIds.push(this.addPlayer(h.name, h.color, 'human'));
    this.humanId = this.humanIds.length ? this.humanIds[0] : -1;
    for (const c of COUNTRIES.slice(0, opts.aiCountries ?? COUNTRIES.length)) {
      const id = this.addPlayer(c.name, c.color, 'country');
      this.players[id].home = tileAtLatLon(map, c.lat, c.lon);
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
      troops: kind === 'tribe' ? TRIBE_START_TROOPS : START_TROOPS,
      gold: kind === 'tribe' ? 0 : 500, tiles: 0, cities: 0, towers: 0, capital: -1, home: -1,
      x0: 1e9, y0: 1e9, x1: -1, y1: -1, sightDirty: true,
    });
    return id;
  }

  playerInfo(): PlayerInfo[] {
    return this.players.filter(Boolean).map((p) => ({ id: p.id, name: p.name, color: p.color, kind: p.kind }));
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
      p.cities++;
    }
    p.sightDirty = true;
  }

  private startPlaying(): void {
    // Tribes settle their historical homes, if nobody is there yet.
    const taken: number[] = this.players.filter((p) => p && p.spawned).map((p) => p.capital);
    const limit = this.opts.tribes ?? TRIBES.length;
    let colour = 0;
    for (const [name, lat, lon] of TRIBES) {
      if (colour >= limit) break;
      const t = tileAtLatLon(this.map, lat, lon, 4);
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
    switch (intent.type) {
      case 'spawn': return this.spawnHuman(p, intent.tile);
      case 'attack': return this.startAttack(playerId, intent.tile, intent.ratio);
      case 'build': return this.build(playerId, intent.tile, intent.building);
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

  startAttack(attackerId: number, tile: number, ratio: number): void {
    const p = this.players[attackerId];
    if (this.phase === 'spawn' || !p?.alive || !p.spawned) return;
    if (!this.map.isLand(tile)) { p.toast = 'Troops can only march on land.'; return; }
    const target = this.owner[tile];
    if (target === attackerId) { p.toast = 'That land is already ours.'; return; }
    const troops = Math.floor(p.troops * Math.min(1, Math.max(0.05, ratio)));
    if (troops < 1) { p.toast = 'Not enough troops.'; return; }

    const existing = this.attacks.find((a) => a.attacker === attackerId && a.target === target);
    if (existing) {
      existing.troops += troops;
      existing.focus = tile;
      p.troops -= troops;
      return;
    }
    const a: Attack = { id: this.attackSeq++, attacker: attackerId, target, troops, taken: 0, focus: tile, heap: new TileHeap() };
    const w = this.map.width;
    for (let y = Math.max(0, p.y0); y <= Math.min(this.map.height - 1, p.y1); y++) {
      for (let x = Math.max(0, p.x0); x <= Math.min(w - 1, p.x1); x++) {
        const t = y * w + x;
        if (this.owner[t] !== attackerId) continue;
        this.map.forNeighbors(t, (n) => {
          if (this.owner[n] === target) a.heap.push(n, this.priority(a, n));
        });
      }
    }
    if (a.heap.size === 0) {
      p.toast = 'Our troops have no border with that land.';
      return;
    }
    p.troops -= troops;
    this.attacks.push(a);
  }

  /** Which border tile a march takes next: tiles hugged by our land first, a bit of chance, and a pull toward where we clicked. */
  private priority(a: Attack, t: number): number {
    const m = this.map, w = m.width, x = t % w, y = (t / w) | 0;
    let adj = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= m.height) continue;
      if (this.owner[ny * w + nx] === a.attacker) adj += dx && dy ? 0.7 : 1;
    }
    return adj + this.rng.next() * 3 - m.dist(t, a.focus) * 0.04;
  }

  private build(playerId: number, tile: number, type: BuildingType): void {
    const p = this.players[playerId];
    if (this.phase === 'spawn' || !p?.alive) return;
    if (!this.map.isLand(tile) || this.owner[tile] !== playerId) { p.toast = 'Builders could not reach that spot.'; return; }
    const cost = type === 'city' ? cityCost(p.cities) : towerCost(p.towers);
    if (p.gold < cost) { p.toast = `Not enough gold (${Math.ceil(cost)} needed).`; return; }
    for (const [t] of this.buildings) {
      if (this.map.dist(t, tile) < BUILDING_GAP) { p.toast = 'Too close to another building.'; return; }
    }
    p.gold -= cost;
    const b: Building = { type, owner: playerId };
    this.buildings.set(tile, b);
    if (type === 'city') p.cities++; else { p.towers++; p.sightDirty = true; }
    for (const k of this.knowledge.values()) {
      if (k.live[tile] || k.playerId === playerId) k.setBuilding(tile, b);
    }
  }

  // ---------------------------------------------------------------- tick

  step(): void {
    if (this.phase !== 'playing' || this.paused) return;
    this.tick++;
    this.economy();
    this.runAttacks();
    this.flushChanges();
    this.news();
    for (const p of this.players) {
      if (!p || !p.alive) continue;
      const ai = p.kind === 'country' || (p.kind === 'human' && p.aiControl);
      if (ai && (this.tick + p.id * 3) % 20 === 0) thinkCountry(this, p, this.knowledge.get(p.id)!);
      if (p.kind === 'tribe' && (this.tick + p.id * 7) % 25 === 0) thinkTribe(this, p);
    }
    this.checkEnd();
  }

  private economy(): void {
    for (const p of this.players) {
      if (!p || !p.alive || !p.spawned) continue;
      const tribe = p.kind === 'tribe';
      const cap = troopCap(p.tiles, p.cities, tribe);
      if (p.troops > cap) p.troops -= (p.troops - cap) * 0.01;
      else p.troops = Math.min(cap, p.troops + troopGrowth(p.troops, cap, tribe) / TICKS_PER_SECOND);
      if (!tribe) p.gold += goldIncome(p.tiles, p.cities) / TICKS_PER_SECOND;
    }
  }

  private runAttacks(): void {
    for (const a of [...this.attacks]) {
      const att = this.players[a.attacker];
      if (!att.alive) { this.removeAttack(a); continue; }
      const def = a.target ? this.players[a.target] : null;
      const speed = !def ? WILD_SPEED : def.kind === 'tribe' ? (WILD_SPEED + ENEMY_SPEED) / 2 : ENEMY_SPEED;
      const want = Math.min(MAX_TILES_PER_TICK, Math.max(1, Math.ceil(Math.sqrt(a.heap.size) * speed)));
      let got = 0, tries = want * 4, ended = false;
      while (got < want && tries-- > 0) {
        if (a.heap.size === 0) { ended = true; break; }
        const t = a.heap.pop();
        if (this.owner[t] !== a.target || !this.touches(t, a.attacker)) continue;
        let cost = WILD_COST, defLoss = 0;
        if (def) {
          const density = def.troops / Math.max(1, def.tiles);
          cost = WILD_COST * 0.5 + density * ATTACK_LOSS * (def.kind === 'tribe' ? TRIBE_DEFENCE : 1);
          defLoss = density;
        }
        if (a.troops < cost) { ended = true; break; }
        a.troops -= cost;
        if (def) def.troops = Math.max(0, def.troops - defLoss);
        this.claimTile(t, a.attacker);
        a.taken++;
        got++;
        this.map.forNeighbors(t, (n) => {
          if (this.owner[n] === a.target) a.heap.push(n, this.priority(a, n));
        });
      }
      if (a.heap.size === 0) ended = true;
      if (ended || a.troops < 1) this.endAttack(a);
    }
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
    const x = this.map.x(t), y = this.map.y(t);
    if (x < np.x0) np.x0 = x;
    if (x > np.x1) np.x1 = x;
    if (y < np.y0) np.y0 = y;
    if (y > np.y1) np.y1 = y;

    const b = this.buildings.get(t);
    if (b) {
      if (old) {
        const op = this.players[old];
        if (b.type === 'city') op.cities--; else { op.towers--; op.sightDirty = true; }
      }
      b.owner = newOwner;
      if (b.type === 'city') np.cities++; else { np.towers++; np.sightDirty = true; }
    }
    if (!old) return;
    const op = this.players[old];
    op.tiles--;
    if (op.tiles <= 0) {
      op.alive = false;
      op.capital = -1;
      op.troops = 0;
      for (const a of this.attacks.filter((x) => x.attacker === old)) this.removeAttack(a);
      return;
    }
    if (op.capital === t) this.moveCapital(op, t);
  }

  private moveCapital(p: Player, lost: number): void {
    let best = -1, bestD = Infinity;
    for (const [t, b] of this.buildings) {
      if (b.owner !== p.id || b.type !== 'city') continue;
      const d = this.map.dist(t, lost);
      if (d < bestD) { bestD = d; best = t; }
    }
    if (best < 0) {
      const w = this.map.width;
      for (let y = p.y0; y <= p.y1; y++) for (let x = p.x0; x <= p.x1; x++) {
        const t = y * w + x;
        if (this.owner[t] !== p.id) continue;
        const d = this.map.dist(t, lost);
        if (d < bestD) { bestD = d; best = t; }
      }
    }
    p.capital = best;
    p.sightDirty = true;
    if (best >= 0) {
      this.report(p.id, 'alarm', `Our capital has fallen! The court flees to ${this.map.nearestTown(best)}.`, lost, 0);
    }
  }

  // ---------------------------------------------------------------- knowledge and news

  private sightSources(p: Player): { tile: number; radius: number }[] {
    const out: { tile: number; radius: number }[] = [];
    if (p.capital >= 0) out.push({ tile: p.capital, radius: CAPITAL_SIGHT });
    for (const [t, b] of this.buildings) if (b.owner === p.id && b.type === 'tower') out.push({ tile: t, radius: TOWER_SIGHT });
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
    const travel = Math.max(1, Math.ceil((this.map.dist(origin, capital) / RIDER_SPEED) * TICKS_PER_SECOND));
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
        this.result = { winner: p.id, keepPlaying: false };
        this.phase = 'ended';
        return;
      }
    }
    if (this.humanIds.length && this.humanIds.every((id) => !this.players[id].alive)) {
      let best = 0, bestTiles = -1;
      for (const p of this.players) if (p && p.alive && p.tiles > bestTiles) { best = p.id; bestTiles = p.tiles; }
      this.result = { winner: best, keepPlaying: false };
      this.phase = 'ended';
    }
  }

  keepPlaying(playerId = this.humanId): void {
    if (this.result && this.result.winner === playerId && this.humanIds.includes(playerId)) {
      this.result.keepPlaying = true;
      this.phase = 'playing';
    }
  }

  // ---------------------------------------------------------------- helpers for the AI

  /** Counts of each kind for a player, as of now. */
  costs(p: Player): { city: number; tower: number } {
    return { city: cityCost(p.cities), tower: towerCost(p.towers) };
  }
  cap(p: Player): number {
    return troopCap(p.tiles, p.cities, p.kind === 'tribe');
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
