/**
 * One multiplayer room: a lobby, then a match. The room owns the only copy of the true game
 * state. Every tick each connected player receives viewFor(game, theirId), which is built from
 * that player's own Knowledge only, so nobody is sent land or news they are not allowed to know.
 */
import { DEFAULT_DIFFICULTY } from '../src/game/config';
import { TICKS_PER_SECOND } from '../src/game/config';
import { Game } from '../src/game/game';
import { GameMap } from '../src/game/map';
import type { Intent, ViewMessage } from '../src/game/protocol';
import { viewFor } from '../src/game/session';
import { encodeFrame } from '../src/net/codec';
import { aiCountriesFor, loadNetMap, NET_MAPS } from '../src/net/maps';
import type { ErrorCode, LobbyPlayer, RoomSettings, RoomState, ServerNetMessage } from '../src/net/protocol';
import { AI_TAKEOVER_SECONDS, MAX_PLAYERS, SPAWN_SECONDS } from '../src/net/protocol';

/** A connection to one browser. */
export interface Peer {
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export interface Member {
  slot: number;
  token: string;
  name: string;
  color: string;
  host: boolean;
  peer: Peer | null;
  /** Player id in the current match, -1 before it starts. */
  playerId: number;
  offlineTicks: number;
  /** Left on purpose during a match: the AI keeps their realm and the token no longer works. */
  left: boolean;
}

/** Colours for players, one per slot. Distinct from your own blue, the countries and the tribes. */
export const PLAYER_COLORS = ['#8b5cc7', '#d0508a', '#5fa83a', '#e0782f', '#2aa6b8', '#8e5b34', '#9bc53d', '#b03ab0'];

const mapCache = new Map<string, GameMap>();
async function gameMap(id: string): Promise<GameMap | null> {
  const cached = mapCache.get(id);
  if (cached) return cached;
  const data = await loadNetMap(id);
  if (!data) return null;
  const m = new GameMap(data);
  mapCache.set(id, m);
  return m;
}

/** The full view for a player who (re)joins mid-match: everything they know, nothing more. */
export function fullViewFor(g: Game, id: number): ViewMessage {
  const k = g.knowledge.get(id)!;
  k.drainDirty();
  k.markAllChanged();
  k.newReports = k.allReports.slice();
  const v = viewFor(g, id);
  const known: number[] = [];
  for (let t = 0; t < k.time.length; t++) if (k.time[t] >= 0) known.push(t);
  v.tiles = Int32Array.from(known);
  v.owners = new Uint16Array(known.length);
  v.times = new Int32Array(known.length);
  for (let i = 0; i < known.length; i++) {
    v.owners[i] = k.owner[known[i]];
    v.times[i] = k.time[known[i]];
  }
  v.players = g.playerInfo();
  return v;
}

export class Room {
  readonly members: Member[] = [];
  state: RoomState = 'lobby';
  settings: RoomSettings = { map: NET_MAPS[0].id, maxPlayers: 4, fillAI: true, difficulty: DEFAULT_DIFFICULTY };
  game: Game | null = null;
  /** Seconds with nobody connected (the lobby removes the room after a while). */
  idleSeconds = 0;
  private spawnTicks = 0;
  private sentPlayers = 0;
  private starting = false;

  constructor(readonly code: string, private readonly makeToken: () => string, private readonly seed: () => number) {}

  // ------------------------------------------------------------------ lobby

  add(name: string, peer: Peer): Member | ErrorCode {
    if (this.state !== 'lobby' || this.starting) return 'started';
    if (this.members.length >= this.settings.maxPlayers) return 'room_full';
    let slot = 0;
    while (this.members.some((m) => m.slot === slot)) slot++;
    let unique = name, n = 2;
    while (this.members.some((m) => m.name.toLowerCase() === unique.toLowerCase())) unique = `${name.slice(0, 13)} ${n++}`;
    const m: Member = {
      slot, token: this.makeToken(), name: unique, color: PLAYER_COLORS[slot % PLAYER_COLORS.length],
      host: this.members.length === 0, peer, playerId: -1, offlineTicks: 0, left: false,
    };
    this.members.push(m);
    this.members.sort((a, b) => a.slot - b.slot);
    this.send(m, { type: 'joined', code: this.code, token: m.token, slot: m.slot });
    this.notice(`${m.name} joined.`, m);
    this.broadcastLobby();
    return m;
  }

  /** A player comes back with their token (new tab, reload or dropped connection). */
  resume(token: string, peer: Peer): Member | null {
    const m = this.members.find((x) => x.token === token && !x.left);
    if (!m) return null;
    if (m.peer && m.peer !== peer) m.peer.close(4000, 'Opened in another window');
    m.peer = peer;
    m.offlineTicks = 0;
    this.send(m, { type: 'joined', code: this.code, token: m.token, slot: m.slot });
    this.broadcastLobby();
    const g = this.game;
    if (g && m.playerId > 0) {
      const p = g.players[m.playerId];
      if (p.aiControl) { p.aiControl = false; this.notice(`${m.name} is back and gives the orders again.`, m); }
      this.send(m, { type: 'match', map: this.settings.map, init: this.init(m.playerId), resumed: true });
      peer.send(encodeFrame(fullViewFor(g, m.playerId)));
      if (g.phase === 'spawn') this.send(m, { type: 'spawnTimer', seconds: this.spawnSecondsLeft() });
    } else {
      this.notice(`${m.name} is back.`, m);
    }
    return m;
  }

  /** The socket closed. The member keeps their place and can come back with their token. */
  disconnect(m: Member, peer: Peer): void {
    if (m.peer !== peer) return;
    m.peer = null;
    this.notice(this.game && m.playerId > 0
      ? `${m.name} lost connection. The AI will hold their realm if they are gone ${AI_TAKEOVER_SECONDS} s.`
      : `${m.name} lost connection.`);
    this.broadcastLobby();
  }

  leave(m: Member): void {
    const peer = m.peer;
    m.peer = null;
    if (this.state === 'lobby') {
      this.members.splice(this.members.indexOf(m), 1);
      if (m.host && this.members.length) this.members[0].host = true;
    } else {
      m.left = true;
      if (m.host) this.passHost(m);
    }
    m.host = false;
    if (peer) this.sendTo(peer, { type: 'left' });
    this.notice(`${m.name} left.`);
    this.broadcastLobby();
  }

  /** Hands the host role to someone who is connected. */
  passHost(from: Member): void {
    const next = this.members.find((x) => x !== from && x.peer && !x.left);
    if (!next) return;
    from.host = false;
    next.host = true;
    this.notice(`${next.name} is now the host.`);
    this.broadcastLobby();
  }

  updateSettings(m: Member, s: Partial<RoomSettings>): ErrorCode | null {
    if (!m.host) return 'not_host';
    if (this.state !== 'lobby') return 'started';
    if (s.map !== undefined) {
      if (!NET_MAPS.some((x) => x.id === s.map)) return 'unknown_map';
      this.settings.map = s.map;
    }
    if (s.maxPlayers !== undefined) this.settings.maxPlayers = Math.max(this.members.length, Math.min(MAX_PLAYERS, s.maxPlayers));
    if (s.fillAI !== undefined) this.settings.fillAI = s.fillAI;
    if (s.difficulty !== undefined) this.settings.difficulty = s.difficulty;
    this.broadcastLobby();
    return null;
  }

  async start(m: Member): Promise<ErrorCode | null> {
    if (!m.host) return 'not_host';
    if (this.state !== 'lobby' || this.starting) return 'started';
    this.starting = true;
    const map = await gameMap(this.settings.map);
    this.starting = false;
    if (!map) return 'unknown_map';
    if (this.state !== 'lobby') return 'started';
    const humans = this.members.slice().sort((a, b) => a.slot - b.slot);
    // Every AI country on the map plays (as in solo) unless the host switched them off.
    const aiCountries = this.settings.fillAI ? aiCountriesFor(this.settings.map) : 0;
    const g = new Game(map, {
      seed: this.seed(), human: true, aiCountries, publicStarts: true, difficulty: this.settings.difficulty,
      humans: humans.map((x) => ({ name: x.name, color: x.color })),
    });
    humans.forEach((x, i) => { x.playerId = g.humanIds[i]; x.offlineTicks = 0; x.left = false; });
    this.game = g;
    this.state = 'playing';
    this.spawnTicks = 0;
    this.sentPlayers = g.players.length;
    for (const x of humans) {
      if (!x.peer) continue;
      this.send(x, { type: 'match', map: this.settings.map, init: this.init(x.playerId), resumed: false });
      this.send(x, { type: 'spawnTimer', seconds: SPAWN_SECONDS });
    }
    this.sendViews();
    this.broadcastLobby();
    return null;
  }

  /** After a match: everyone goes back to the lobby to play again. Players who left are removed. */
  backToLobby(m: Member): ErrorCode | null {
    if (!m.host) return 'not_host';
    if (!this.game || this.game.phase !== 'ended') return 'started';
    this.game = null;
    this.state = 'lobby';
    for (const x of this.members.filter((y) => y.left)) this.members.splice(this.members.indexOf(x), 1);
    for (const x of this.members) { x.playerId = -1; x.offlineTicks = 0; }
    this.broadcastLobby();
    return null;
  }

  // ------------------------------------------------------------------ match

  handleIntent(m: Member, intent: Intent): void {
    const g = this.game;
    if (!g || m.playerId < 0 || m.left) return;
    try {
      g.handle(m.playerId, intent);
    } catch (e) {
      console.error(`room ${this.code}: intent failed`, e);
    }
  }

  keepPlaying(m: Member): void {
    const g = this.game;
    if (!g || m.playerId < 0) return;
    g.keepPlaying(m.playerId);
    if (g.phase === 'playing') { this.state = 'playing'; this.broadcastLobby(); }
  }

  /** One game tick (100 ms). */
  tick(): void {
    const g = this.game;
    if (!g) return;
    if (g.phase === 'spawn') {
      this.spawnTicks++;
      if (this.spawnTicks >= SPAWN_SECONDS * TICKS_PER_SECOND) g.finishSpawn();
      else if (this.spawnTicks % TICKS_PER_SECOND === 0) this.broadcast({ type: 'spawnTimer', seconds: this.spawnSecondsLeft() });
    } else {
      g.step();
    }
    for (const m of this.members) {
      if (m.playerId < 0) continue;
      const p = g.players[m.playerId];
      if (m.peer) { m.offlineTicks = 0; continue; }
      m.offlineTicks++;
      if (g.phase === 'playing' && p.alive && !p.aiControl && (m.left || m.offlineTicks >= AI_TAKEOVER_SECONDS * TICKS_PER_SECOND)) {
        p.aiControl = true;
        this.notice(`The AI now holds ${m.name}'s realm until they return.`);
      }
    }
    this.sendViews();
    const ended = g.phase === 'ended';
    if (ended !== (this.state === 'ended')) {
      this.state = ended ? 'ended' : 'playing';
      this.broadcastLobby();
    }
  }

  private sendViews(): void {
    const g = this.game!;
    const playersChanged = g.players.length !== this.sentPlayers;
    if (playersChanged) this.sentPlayers = g.players.length;
    for (const m of this.members) {
      if (m.playerId < 0) continue;
      // Offline players' views are still built (and dropped) so nothing piles up for them.
      const v = viewFor(g, m.playerId);
      if (!m.peer) continue;
      if (playersChanged) v.players = g.playerInfo();
      m.peer.send(encodeFrame(v));
    }
  }

  private spawnSecondsLeft(): number {
    return Math.max(0, SPAWN_SECONDS - Math.floor(this.spawnTicks / TICKS_PER_SECOND));
  }

  private init(playerId: number) {
    const g = this.game!;
    return { type: 'init' as const, you: playerId, players: g.playerInfo(), playable: g.map.playableTiles };
  }

  // ------------------------------------------------------------------ messages

  connected(): number {
    return this.members.filter((m) => m.peer).length;
  }

  lobbyFor(m: Member): ServerNetMessage {
    const players: LobbyPlayer[] = this.members
      .filter((x) => !x.left)
      .map((x) => ({ slot: x.slot, name: x.name, color: x.color, host: x.host, connected: !!x.peer }));
    return {
      type: 'lobby', code: this.code, state: this.state, you: m.slot, players,
      settings: { ...this.settings }, maps: NET_MAPS, maxAI: aiCountriesFor(this.settings.map),
    };
  }

  broadcastLobby(): void {
    for (const m of this.members) if (m.peer) this.send(m, this.lobbyFor(m));
  }

  private broadcast(msg: ServerNetMessage): void {
    for (const m of this.members) if (m.peer) this.send(m, msg);
  }

  private notice(text: string, except?: Member): void {
    for (const m of this.members) if (m.peer && m !== except) this.send(m, { type: 'notice', text });
  }

  private send(m: Member, msg: ServerNetMessage): void {
    if (m.peer) this.sendTo(m.peer, msg);
  }

  private sendTo(peer: Peer, msg: ServerNetMessage): void {
    peer.send(JSON.stringify(msg));
  }
}
