/**
 * All rooms on this server, and what each browser connection is doing. Transport-free: the
 * WebSocket layer (index.ts) and the tests both drive it through Peer objects.
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { ClientNetMessage, ErrorCode, ServerNetMessage } from '../src/net/protocol';
import { CODE_ALPHABET, CODE_LENGTH } from '../src/net/protocol';
import { Member, Peer, Room } from './room';
import { parseClientMessage } from './validate';

export interface LobbyOptions {
  maxRooms?: number;
  /** Fixed seed for matches (tests). Default: random. */
  seed?: () => number;
}

const MESSAGES: Record<ErrorCode, string> = {
  bad_message: 'The server did not understand that.',
  no_room: 'No game with that code. Check the code with your host.',
  room_full: 'That game is full.',
  started: 'That game has already started.',
  bad_token: 'Your place in that game is gone.',
  not_host: 'Only the host can do that.',
  bad_name: 'Pick a name with letters or numbers (up to 16).',
  too_many_rooms: 'The server is full right now. Try again in a few minutes.',
  too_fast: 'Slow down a little.',
  unknown_map: 'That map is not available.',
};

/** Rooms with nobody connected are removed after this long. */
const IDLE_LOBBY_SECONDS = 10 * 60;
const IDLE_MATCH_SECONDS = 5 * 60;
/** Messages a browser may send per second (burst allowance on top). */
const RATE = 20;
const BURST = 40;

export class Connection {
  room: Room | null = null;
  member: Member | null = null;
  private tokens = BURST;
  private last = Date.now();
  private dropped = 0;
  private warned = 0;

  constructor(private readonly lobby: Lobby, readonly peer: Peer) {}

  /** One text frame from the browser. */
  async receive(raw: string): Promise<void> {
    if (!this.allow()) return;
    const msg = parseClientMessage(raw, this.room?.game?.map.size ?? 0);
    if (!msg) return this.error('bad_message');
    try {
      await this.lobby.handle(this, msg);
    } catch (e) {
      console.error('message failed', e);
    }
  }

  closed(): void {
    if (this.room && this.member) this.room.disconnect(this.member, this.peer);
  }

  error(code: ErrorCode): void {
    this.send({ type: 'error', code, message: MESSAGES[code] });
  }

  send(msg: ServerNetMessage): void {
    this.peer.send(JSON.stringify(msg));
  }

  private allow(): boolean {
    const now = Date.now();
    this.tokens = Math.min(BURST, this.tokens + ((now - this.last) / 1000) * RATE);
    this.last = now;
    if (this.tokens >= 1) { this.tokens--; return true; }
    this.dropped++;
    if (this.dropped > 400) this.peer.close(4008, 'Too many messages');
    else if (now - this.warned > 1000) { this.warned = now; this.error('too_fast'); }
    return false;
  }
}

export class Lobby {
  readonly rooms = new Map<string, Room>();
  private readonly maxRooms: number;
  private readonly seed: () => number;

  constructor(opts: LobbyOptions = {}) {
    this.maxRooms = opts.maxRooms ?? 200;
    this.seed = opts.seed ?? (() => randomInt(1, 2 ** 31 - 1));
  }

  connect(peer: Peer): Connection {
    return new Connection(this, peer);
  }

  async handle(c: Connection, msg: ClientNetMessage): Promise<void> {
    const { room, member } = c;
    switch (msg.type) {
      case 'create': {
        if (member) this.detach(c);
        if (this.rooms.size >= this.maxRooms) return c.error('too_many_rooms');
        const r = new Room(this.newCode(), () => randomBytes(18).toString('base64url'), this.seed);
        this.rooms.set(r.code, r);
        const m = r.add(msg.name, c.peer);
        if (typeof m === 'string') return c.error(m);
        c.room = r; c.member = m;
        return;
      }
      case 'join': {
        if (member) this.detach(c);
        const r = this.rooms.get(msg.code);
        if (!r) return c.error('no_room');
        const m = r.add(msg.name, c.peer);
        if (typeof m === 'string') return c.error(m);
        c.room = r; c.member = m;
        return;
      }
      case 'resume': {
        const r = this.rooms.get(msg.code);
        if (!r) return c.error('no_room');
        if (member && room === r && member.token === msg.token) return;
        if (member) this.detach(c);
        const m = r.resume(msg.token, c.peer);
        if (!m) return c.error('bad_token');
        c.room = r; c.member = m;
        return;
      }
    }
    if (!room || !member) return c.error('bad_message');
    let err: ErrorCode | null = null;
    switch (msg.type) {
      case 'settings': err = room.updateSettings(member, msg.settings); break;
      case 'startMatch': err = await room.start(member); break;
      case 'backToLobby': err = room.backToLobby(member); break;
      case 'intent': room.handleIntent(member, msg.intent); break;
      case 'keepPlaying': room.keepPlaying(member); break;
      case 'leave':
        room.leave(member);
        c.room = null; c.member = null;
        break;
    }
    if (err) c.error(err);
  }

  /** The connection switches to another room: it leaves the one it was in. */
  private detach(c: Connection): void {
    if (c.room && c.member) c.room.leave(c.member);
    c.room = null; c.member = null;
  }

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  /** One game tick for every running match. */
  tick(): void {
    for (const r of this.rooms.values()) r.tick();
  }

  /** Once a second: hand over host roles and remove rooms nobody uses any more. */
  housekeeping(): void {
    for (const [code, r] of this.rooms) {
      const live = r.members.filter((m) => !m.left);
      if (r.connected() === 0) r.idleSeconds++;
      else r.idleSeconds = 0;
      const limit = r.state === 'lobby' ? IDLE_LOBBY_SECONDS : IDLE_MATCH_SECONDS;
      if (live.length === 0 || r.idleSeconds >= limit) {
        for (const m of r.members) m.peer?.close(4001, 'Room closed');
        this.rooms.delete(code);
        continue;
      }
      const host = r.members.find((m) => m.host);
      if (!host || (!host.peer && r.connected() > 0)) r.passHost(host ?? r.members[0]);
    }
  }
}
