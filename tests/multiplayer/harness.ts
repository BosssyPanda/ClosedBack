/**
 * Test tools for the multiplayer server: fake browser connections, bots that play using only
 * what they were sent, and a checker that proves every tile a player receives was something
 * that player was allowed to know.
 */
import { expect } from 'vitest';
import { ATTACK_REVEAL, MIN_POST_TROOPS, RESEARCH, SCOUT_GOLD, SPAWN_RADIUS } from '../../src/game/config';
import type { GameMap } from '../../src/game/map';
import type { Game, Rider } from '../../src/game/game';
import type { Intent, ViewMessage } from '../../src/game/protocol';
import { Rng } from '../../src/game/rng';
import { decodeFrame } from '../../src/net/codec';
import type { ClientNetMessage, ServerNetMessage } from '../../src/net/protocol';
import type { Connection, Lobby } from '../../server/lobby';
import type { Room } from '../../server/room';
import { TruthLog, at, map } from '../helpers';

export type Received = { kind: 'text'; msg: ServerNetMessage; tick: number } | { kind: 'view'; msg: ViewMessage; tick: number };

/** A browser tab, without a socket. */
export class FakeClient {
  inbox: Received[] = [];
  all: Received[] = [];
  closed: { code?: number; reason?: string } | null = null;
  conn: Connection;
  token = '';
  code = '';
  constructor(readonly lobby: Lobby, readonly label: string) {
    this.conn = lobby.connect({
      send: (data) => {
        const tick = this.conn.room?.game?.tick ?? this.lobby.rooms.get(this.code)?.game?.tick ?? -1;
        const r: Received = typeof data === 'string'
          ? { kind: 'text', msg: JSON.parse(data), tick }
          : { kind: 'view', msg: decodeFrame<ViewMessage>(data.slice()), tick };
        if (r.kind === 'text' && r.msg.type === 'joined') { this.token = r.msg.token; this.code = r.msg.code; }
        this.inbox.push(r);
        this.all.push(r);
      },
      close: (code, reason) => { this.closed = { code, reason }; },
    });
  }
  async send(msg: ClientNetMessage | Record<string, unknown>): Promise<void> {
    await this.conn.receive(JSON.stringify(msg));
  }
  take(): Received[] {
    const out = this.inbox;
    this.inbox = [];
    return out;
  }
  texts(type?: string): ServerNetMessage[] {
    return this.all.filter((r) => r.kind === 'text' && (!type || r.msg.type === type)).map((r) => r.msg as ServerNetMessage);
  }
  lastLobby() {
    const l = this.texts('lobby');
    return l[l.length - 1] as Extract<ServerNetMessage, { type: 'lobby' }>;
  }
  /** The socket drops. */
  drop(): void {
    this.conn.closed();
  }
}

/** What one screen holds after applying every view it received. */
export class Screen {
  owner: Uint16Array;
  time: Int32Array;
  live: Uint8Array<ArrayBufferLike>;
  own = new Set<number>();
  me: ViewMessage['me'] | null = null;
  phase: ViewMessage['phase'] = 'spawn';
  constructor(public you: number, size = map.size) {
    this.owner = new Uint16Array(size);
    this.time = new Int32Array(size).fill(-1);
    this.live = new Uint8Array(size);
  }
  apply(v: ViewMessage): void {
    for (let i = 0; i < v.tiles.length; i++) {
      const t = v.tiles[i];
      this.owner[t] = v.owners[i];
      this.time[t] = v.times[i];
      if (v.owners[i] === this.you) this.own.add(t); else this.own.delete(t);
    }
    if (v.live) this.live = v.live;
    this.me = v.me;
    this.phase = v.phase;
  }
}

/**
 * Plays like a person would: only from its own screen. Besides marching and towers it uses the
 * newer rules now and then (scouts, archer posts, stables and cavalry, research), so their
 * news paths are checked by the referee too.
 */
export class Bot {
  screen: Screen;
  rng: Rng;
  spawned = false;
  /** start: latitude/longitude on the Europe test map, or a tile on `gmap`. */
  /** Off: march and build towers only, like the first prototype's players (steadier for long survival tests). */
  newRules = true;
  constructor(readonly client: FakeClient, you: number, readonly start: [number, number] | number, seed: number, readonly gmap: GameMap = map) {
    this.screen = new Screen(you, gmap.size);
    this.rng = new Rng(seed);
  }
  async act(tick: number): Promise<void> {
    const s = this.screen, me = s.me;
    if (!me || !me.alive) return;
    if (s.phase === 'spawn') {
      if (!this.spawned) {
        this.spawned = true;
        const tile = typeof this.start === 'number' ? this.start : at(...this.start);
        await this.client.send({ type: 'intent', intent: { type: 'spawn', tile } });
      }
      return;
    }
    if (s.phase !== 'playing' || tick % 15 !== 0) return;
    const own = [...s.own];
    if (!own.length) return;
    const m = this.gmap, roll = this.rng.next();
    // Gold is scarce now (OpenFront-like pace): stables first, so cavalry gets tried in time.
    if (this.newRules && !me.counts.stables && me.gold >= me.costs.stables && roll < 0.3) {
      await this.send({ type: 'build', tile: this.rng.pick(own), building: 'stables' });
      return;
    }
    if (me.gold >= me.costs.tower && roll < 0.2) {
      await this.send({ type: 'build', tile: this.rng.pick(own), building: 'tower' });
      return;
    }
    if (!this.newRules) return this.march(0.4);
    if (!me.research && !me.done.includes('relays') && me.gold >= RESEARCH.relays.gold && roll < 0.35) {
      await this.send({ type: 'research', item: 'relays' });
      return;
    }
    if (me.gold >= SCOUT_GOLD && me.scouts.length === 0 && roll < 0.45) {
      // A spot a little beyond our land, maybe somewhere we have never seen.
      const from = this.rng.pick(own);
      const x = m.x(from) + this.rng.int(31) - 15, y = m.y(from) + this.rng.int(31) - 15;
      if (x >= 0 && y >= 0 && x < m.width && y < m.height) {
        const t = y * m.width + x;
        if (m.isLand(t) && s.owner[t] !== s.you) { await this.send({ type: 'scout', tile: t }); return; }
      }
    }
    // One post is enough to try the rule (more would keep feeding the same post and starve the bot).
    if (me.posts.length < 1 && me.troops > MIN_POST_TROOPS * 3 && roll < 0.5) {
      const edge = own.find((t) => { let e = false; m.forNeighbors(t, (n) => { if (m.isLand(n) && s.owner[n] !== s.you) e = true; }); return e; });
      if (edge !== undefined) { await this.send({ type: 'post', tile: edge, ratio: 0.1 }); return; }
    }
    await this.march(0.4);
  }
  private async march(minShare: number): Promise<void> {
    const s = this.screen, me = s.me!, m = this.gmap, own = [...s.own];
    if (me.troops / me.cap < minShare || me.attacks.length >= 2) return;
    const unit = this.newRules && me.units.cavalry && this.rng.next() < 0.3 ? 'cavalry' : 'infantry';
    for (let i = 0; i < 40; i++) {
      const t = this.rng.pick(own);
      let target = -1;
      m.forNeighbors(t, (n) => { if (s.owner[n] !== s.you || s.time[n] < 0) target = n; });
      if (target >= 0) { await this.send({ type: 'attack', tile: target, ratio: 0.35, unit }); return; }
    }
  }
  /** Kinds of intent this bot has sent (attacks by troop type), so tests can see the new rules were used. */
  used = new Set<string>();
  private send(intent: Intent): Promise<void> {
    this.used.add(intent.type === 'attack' ? `attack:${intent.unit ?? 'infantry'}` : intent.type);
    return this.client.send({ type: 'intent', intent });
  }
}

/**
 * Records, tick by tick, everything that would justify a player knowing a tile: their live
 * sight, their own conquests, riders that reached them, and the public starts. check() fails
 * the test if a player was sent a tile they had no right to know.
 */
export class Referee {
  truth: TruthLog;
  private liveHistory = new Map<number, { tick: number; mask: Uint8Array<ArrayBufferLike> }[]>();
  private delivered = new Map<number, Rider[]>();
  private ridersBefore: Rider[] = [];
  private starts: number[] = [];
  private startOf = new Map<number, number>();
  counts = { live: 0, march: 0, rider: 0, start: 0, tiles: 0, humanVsHuman: 0, seen: 0 };
  /** "id:tile:tick" for land a player's troops looked at when an order found old news (Game.looked). */
  private lookedAt = new Set<string>();

  constructor(readonly g: Game, readonly players: number[]) {
    this.truth = new TruthLog(g);
    for (const id of players) this.liveHistory.set(id, [{ tick: -1, mask: new Uint8Array(g.map.size) }]);
    this.record();
  }

  before(): void {
    this.truth.claimsThisTick = [];
    this.ridersBefore = [...this.g.riders];
  }

  /** Call after each room tick (and after anything that may change sight). */
  record(): void {
    const g = this.g;
    for (const [id, tiles] of g.looked) for (const t of tiles) this.lookedAt.add(`${id}:${t}:${g.tick}`);
    for (const id of this.players) {
      const h = this.liveHistory.get(id)!;
      const mask = g.knowledge.get(id)!.live;
      if (h[h.length - 1].mask !== mask) h.push({ tick: g.tick, mask });
    }
    for (const [, old, now] of this.truth.claimsThisTick) {
      if (old && now && old !== now && this.players.includes(old) && this.players.includes(now)) this.counts.humanVsHuman++;
    }
    this.truth.claimsThisTick = [];
    const still = new Set(g.riders);
    for (const r of this.ridersBefore) {
      if (still.has(r)) continue;
      if (!this.delivered.has(r.owner)) this.delivered.set(r.owner, []);
      this.delivered.get(r.owner)!.push(r);
    }
    this.ridersBefore = [...g.riders];
    // Starts are public and fixed: a capital that later falls or moves doesn't change where it began.
    for (const p of g.players) {
      if (!p || p.kind === 'tribe' || !p.spawned) continue;
      const at = p.home >= 0 ? p.home : p.capital;
      if (at >= 0 && !this.starts.includes(at) && !this.startOf.has(p.id)) { this.starts.push(at); this.startOf.set(p.id, at); }
    }
  }

  private liveAt(id: number, tick: number): Uint8Array<ArrayBufferLike> {
    const h = this.liveHistory.get(id)!;
    let m = h[0].mask;
    for (const e of h) { if (e.tick <= tick) m = e.mask; else break; }
    return m;
  }

  private claimedNear(id: number, t: number, tick: number): boolean {
    let yes = false;
    this.g.map.forRadius(t, ATTACK_REVEAL, (n) => {
      if (!yes && this.truth.claimedAt(n, tick, id)) yes = true;
    });
    return yes;
  }

  /** Every tile a view hands to player `id` at tick `now` must be true and must have a reason. */
  checkView(id: number, v: ViewMessage, now: number, screen: Screen): void {
    const g = this.g;
    for (let i = 0; i < v.tiles.length; i++) {
      const t = v.tiles[i], owner = v.owners[i], time = v.times[i];
      this.counts.tiles++;
      expect(time, `player ${id} tile ${t}: news from the future`).toBeLessThanOrEqual(now);
      expect(time, `player ${id} tile ${t}: sent a tile it never saw`).toBeGreaterThanOrEqual(0);
      expect(owner, `player ${id} tile ${t}: wrong owner for tick ${time}`).toBe(this.truth.ownerAt(t, time));
      if (time === 0 && this.starts.some((s) => g.map.dist(s, t) <= SPAWN_RADIUS + 1)) { this.counts.start++; continue; }
      if (this.liveAt(id, time)[t] || this.liveAt(id, time - 1)[t]) { this.counts.live++; continue; }
      if (this.claimedNear(id, t, time) || this.lookedAt.has(`${id}:${t}:${time}`)) { this.counts.march++; continue; }
      const r = (this.delivered.get(id) ?? []).find((x) => x.departTick === time && x.arriveTick <= now && x.snapTiles.includes(t));
      expect(r, `player ${id} tile ${t} (owner ${owner}, news from tick ${time}, sent at ${now}) has no reason to be known`).toBeDefined();
      this.counts.rider++;
    }
    // Riders and marches shown are this player's own.
    const myRiders = new Set(g.riders.filter((r) => r.owner === id).map((r) => r.id));
    for (const r of v.riders) expect(myRiders.has(r.id), `player ${id} was shown someone else's rider`).toBe(true);
    const myAttacks = new Set(g.attacksBy(id).map((a) => a.id));
    for (const a of v.me.attacks) expect(myAttacks.has(a.id), `player ${id} was shown someone else's march`).toBe(true);
    expect(v.me.troops).toBe(Math.floor(g.players[id].troops));
    // Scouts and archer posts shown are this player's own.
    const myScouts = new Set(g.scoutsOf(id).map((x) => x.id));
    for (const x of v.me.scouts) expect(myScouts.has(x.id), `player ${id} was shown someone else's scout`).toBe(true);
    const myPosts = new Set(g.postsOf(id).map((x) => x.id));
    for (const x of v.me.posts) expect(myPosts.has(x.id), `player ${id} was shown someone else's post`).toBe(true);
    // Enemy marches may only be shown while their head is inside our live sight right now.
    const live = this.liveAt(id, now);
    for (const a of v.seen) {
      this.counts.seen++;
      expect(a.attacker, `player ${id} was shown its own march as an enemy one`).not.toBe(id);
      expect(live[a.tip], `player ${id} saw a march at ${a.tip} outside its sight`).toBe(1);
      const real = g.attacks.find((x) => x.id === a.id);
      expect(real?.attacker, `player ${id} was shown a march that does not exist`).toBe(a.attacker);
      expect(real?.tip, `player ${id} was shown a march in the wrong place`).toBe(a.tip);
    }
    screen.apply(v);
    // Buildings: they must exist, and match what the screen believes about their tile.
    if (v.buildings) {
      for (const b of v.buildings) {
        expect(g.buildings.get(b.tile)?.type, `player ${id} was shown a building that does not exist`).toBe(b.type);
        expect(b.owner, `player ${id} building at ${b.tile} disagrees with its tile news`).toBe(screen.owner[b.tile]);
      }
    }
  }
}

/** Text messages may only carry these fields, so a new field can't quietly leak game state. */
const TEXT_FIELDS: Record<string, string[]> = {
  joined: ['type', 'code', 'token', 'slot'],
  lobby: ['type', 'code', 'state', 'you', 'players', 'settings', 'maps', 'maxAI'],
  match: ['type', 'map', 'init', 'resumed'],
  spawnTimer: ['type', 'seconds'],
  notice: ['type', 'text'],
  error: ['type', 'code', 'message'],
  left: ['type'],
};

const PUBLIC_PLAYER_FIELDS = ['id', 'name', 'color', 'kind', 'general', 'tactic'];

export function checkText(msg: ServerNetMessage, ownToken: string, ownPlayerId: number): void {
  const allowed = TEXT_FIELDS[msg.type];
  expect(allowed, `unknown message type ${msg.type}`).toBeDefined();
  for (const k of Object.keys(msg)) expect(allowed, `${msg.type} carries unexpected field ${k}`).toContain(k);
  if (msg.type === 'joined') expect(msg.token).toBe(ownToken);
  if (msg.type === 'lobby') for (const p of msg.players) expect(Object.keys(p).sort()).toEqual(['color', 'connected', 'host', 'name', 'slot']);
  if (msg.type === 'match') {
    expect(msg.init.you).toBe(ownPlayerId);
    expect(Object.keys(msg.init).sort()).toEqual(['playable', 'players', 'type', 'you']);
    // Player cards are public: who they are, never where they are or how strong.
    for (const p of msg.init.players) for (const k of Object.keys(p)) expect(PUBLIC_PLAYER_FIELDS).toContain(k);
  }
}

/**
 * Start tiles for bots on any map: open land with room around it, clear of the countries'
 * capitals and of each other. Chosen before anyone spawns, from what every player may know
 * (the map itself and the public country starts).
 */
export function pickStarts(g: Game, n: number): number[] {
  const m = g.map, out: number[] = [];
  const homes = g.players.filter((p) => p && p.kind === 'country' && p.home >= 0).map((p) => p.home);
  const step = 7919; // walks the whole map in a scattered order
  for (let i = 0, t = 0; i < m.size && out.length < n; i++, t = (t + step) % m.size) {
    if (!m.isLand(t) || g.owner[t] !== 0) continue;
    if (homes.some((h) => m.dist(h, t) < 45) || out.some((o) => m.dist(o, t) < 40)) continue;
    let land = 0;
    m.forRadius(t, 8, (x) => { if (m.isLand(x) && g.owner[x] === 0) land++; });
    if (land >= 180) out.push(t);
  }
  return out;
}

/** Sets up a room with `n` players through the lobby and starts the match. */
export async function makeMatch(lobby: Lobby, names: string[], settings?: Record<string, unknown>) {
  const clients = names.map((n) => new FakeClient(lobby, n));
  await clients[0].send({ type: 'create', name: names[0] });
  const code = clients[0].code;
  // Unless a test names another map, players are placed by latitude and longitude on the Europe test map.
  await clients[0].send({ type: 'settings', settings: { map: typeof settings?.map === 'string' ? settings.map : 'europe' } });
  if (settings && typeof settings.maxPlayers === 'number') await clients[0].send({ type: 'settings', settings: { maxPlayers: Math.max(settings.maxPlayers, names.length) } });
  for (const c of clients.slice(1)) await c.send({ type: 'join', code, name: c.label });
  if (settings) await clients[0].send({ type: 'settings', settings });
  const room: Room = lobby.rooms.get(code)!;
  await clients[0].send({ type: 'startMatch' });
  return { clients, room, code, game: room.game! };
}
