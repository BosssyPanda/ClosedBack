import { describe, expect, it } from 'vitest';
import { Lobby } from '../../server/lobby';
import { parseClientMessage } from '../../server/validate';
import { decodeFrame, encodeFrame } from '../../src/net/codec';
import { NET_MAPS } from '../../src/net/maps';
import { CODE_ALPHABET } from '../../src/net/protocol';
import { FakeClient, makeMatch } from './harness';

const errors = (c: FakeClient) => c.texts('error').map((e) => (e as { code: string }).code);

describe('lobby', () => {
  it('creates a room with a readable code and lets friends join it by code', async () => {
    const lobby = new Lobby();
    const host = new FakeClient(lobby, 'Ana');
    await host.send({ type: 'create', name: 'Ana' });
    expect(host.code).toMatch(new RegExp(`^[${CODE_ALPHABET}]{5}$`));
    expect(host.token.length).toBeGreaterThanOrEqual(22);
    const ben = new FakeClient(lobby, 'Ben');
    await ben.send({ type: 'join', code: host.code.toLowerCase(), name: '  Ben  ' });
    const l = ben.lastLobby();
    expect(l.players.map((p) => [p.name, p.host])).toEqual([['Ana', true], ['Ben', false]]);
    expect(l.you).toBe(1);
    expect(new Set(l.players.map((p) => p.color)).size).toBe(2);
    expect(host.lastLobby().players.length).toBe(2);
  });

  it('refuses bad codes, full rooms, started matches and duplicate names', async () => {
    const lobby = new Lobby();
    const host = new FakeClient(lobby, 'Ana');
    await host.send({ type: 'create', name: 'Ana' });
    const x = new FakeClient(lobby, 'X');
    await x.send({ type: 'join', code: 'ZZZZZ', name: 'X' });
    expect(errors(x)).toContain('no_room');
    await host.send({ type: 'settings', settings: { maxPlayers: 2 } });
    const twin = new FakeClient(lobby, 'Ana');
    await twin.send({ type: 'join', code: host.code, name: 'ana' });
    expect(twin.lastLobby().players.map((p) => p.name)).toEqual(['Ana', 'ana 2']);
    const third = new FakeClient(lobby, 'C');
    await third.send({ type: 'join', code: host.code, name: 'C' });
    expect(errors(third)).toContain('room_full');
    await host.send({ type: 'startMatch' });
    await host.send({ type: 'leave' });
    const late = new FakeClient(lobby, 'Late');
    await late.send({ type: 'join', code: host.code, name: 'Late' });
    expect(errors(late)).toContain('started');
  });

  it('only the host changes settings or starts, and the host role passes on when they leave', async () => {
    const lobby = new Lobby();
    const host = new FakeClient(lobby, 'Ana');
    await host.send({ type: 'create', name: 'Ana' });
    const ben = new FakeClient(lobby, 'Ben');
    await ben.send({ type: 'join', code: host.code, name: 'Ben' });
    await ben.send({ type: 'settings', settings: { fillAI: false } });
    await ben.send({ type: 'startMatch' });
    expect(errors(ben)).toEqual(['not_host', 'not_host']);
    await host.send({ type: 'settings', settings: { map: 'nowhere' } });
    expect(errors(host)).toContain('unknown_map');
    await host.send({ type: 'settings', settings: { maxPlayers: 99, fillAI: false } });
    expect(ben.lastLobby().settings).toEqual({ map: NET_MAPS[0].id, maxPlayers: 8, fillAI: false, difficulty: 'normal' });
    await host.send({ type: 'settings', settings: { difficulty: 'easy' } });
    expect(ben.lastLobby().settings.difficulty).toBe('easy');
    await host.send({ type: 'leave' });
    expect(ben.lastLobby().players).toEqual([expect.objectContaining({ name: 'Ben', host: true })]);
    await ben.send({ type: 'startMatch' });
    expect(lobby.rooms.get(host.code)!.state).toBe('playing');
  });

  it("brings in the map's AI countries only when asked", async () => {
    const lobby = new Lobby({ seed: () => 1 });
    const filled = await makeMatch(lobby, ['A', 'B'], { maxPlayers: 4, fillAI: true });
    expect(filled.game.players.filter((p) => p && p.kind === 'country').length).toBe(3);
    expect(filled.game.players.filter((p) => p && p.kind === 'human').map((p) => p.name)).toEqual(['A', 'B']);
    const empty = await makeMatch(lobby, ['A', 'B'], { maxPlayers: 4, fillAI: false });
    expect(empty.game.players.filter((p) => p && p.kind === 'country').length).toBe(0);
  });

  it('places anyone who has not picked a start when the 30 s run out', async () => {
    const lobby = new Lobby({ seed: () => 2 });
    const { room, game: g, clients } = await makeMatch(lobby, ['A', 'B', 'C']);
    for (let i = 0; i < 299; i++) room.tick();
    expect(g.phase).toBe('spawn');
    const timers = clients[0].texts('spawnTimer').map((m) => (m as { seconds: number }).seconds);
    expect(timers[0]).toBe(30);
    expect(timers.slice(-1)[0]).toBe(1);
    room.tick();
    expect(g.phase).toBe('playing');
    const caps = g.humanIds.map((id) => g.players[id].capital);
    for (const c of caps) expect(c).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < caps.length; i++) for (let j = i + 1; j < caps.length; j++) expect(g.map.dist(caps[i], caps[j])).toBeGreaterThanOrEqual(20);
  });

  it('a reconnect with the token gets the same seat back; a wrong token gets nothing', async () => {
    const lobby = new Lobby();
    const host = new FakeClient(lobby, 'Ana');
    await host.send({ type: 'create', name: 'Ana' });
    host.drop();
    expect(lobby.rooms.get(host.code)!.members[0].peer).toBeNull();
    const thief = new FakeClient(lobby, 'Eve');
    await thief.send({ type: 'resume', code: host.code, token: 'A'.repeat(24) });
    expect(errors(thief)).toContain('bad_token');
    const again = new FakeClient(lobby, 'Ana');
    await again.send({ type: 'resume', code: host.code, token: host.token });
    expect(again.lastLobby().players[0]).toEqual(expect.objectContaining({ name: 'Ana', host: true, connected: true }));
    // A second tab with the same token takes over; the first is closed.
    const third = new FakeClient(lobby, 'Ana');
    await third.send({ type: 'resume', code: host.code, token: host.token });
    expect(again.closed?.code).toBe(4000);
  });

  it('goes back to the lobby after a match so the same group can play again', async () => {
    const lobby = new Lobby({ seed: () => 4 });
    const { room, game: g, clients } = await makeMatch(lobby, ['A', 'B']);
    await clients[0].send({ type: 'backToLobby' });
    expect(errors(clients[0])).toContain('started'); // not while the match runs
    g.phase = 'ended';
    await clients[1].send({ type: 'backToLobby' });
    expect(errors(clients[1])).toContain('not_host');
    await clients[0].send({ type: 'backToLobby' });
    expect(room.state).toBe('lobby');
    expect(room.game).toBeNull();
    expect(clients[1].lastLobby().state).toBe('lobby');
  });

  it('removes rooms nobody uses', async () => {
    const lobby = new Lobby();
    const a = new FakeClient(lobby, 'A');
    await a.send({ type: 'create', name: 'A' });
    await a.send({ type: 'leave' });
    lobby.housekeeping();
    expect(lobby.rooms.size).toBe(0);
    const b = new FakeClient(lobby, 'B');
    await b.send({ type: 'create', name: 'B' });
    b.drop();
    for (let i = 0; i < 600; i++) lobby.housekeeping();
    expect(lobby.rooms.size).toBe(0);
    expect(b.closed).toBeNull(); // it had already gone
  });

  it('refuses new rooms when the server is full', async () => {
    const lobby = new Lobby({ maxRooms: 1 });
    await new FakeClient(lobby, 'A').send({ type: 'create', name: 'A' });
    const b = new FakeClient(lobby, 'B');
    await b.send({ type: 'create', name: 'B' });
    expect(errors(b)).toContain('too_many_rooms');
  });
});

describe('input checks', () => {
  it('accepts well-formed messages and cleans names', () => {
    expect(parseClientMessage('{"type":"create","name":"  Zoë\\u0000 the\\tGreat!!  "}', 0)).toEqual({ type: 'create', name: 'Zoë the Great' });
    expect(parseClientMessage('{"type":"join","code":"abcde","name":"x"}', 0)).toEqual({ type: 'join', code: 'ABCDE', name: 'x' });
    expect(parseClientMessage('{"type":"intent","intent":{"type":"attack","tile":5,"ratio":3,"unit":"cavalry"}}', 100))
      .toEqual({ type: 'intent', intent: { type: 'attack', tile: 5, ratio: 1, unit: 'cavalry' } });
  });

  it('drops anything malformed', () => {
    const bad = [
      'not json', '[]', 'null', '{}', '{"type":"create"}', '{"type":"create","name":"!!!"}', '{"type":"join","code":"ABC","name":"x"}',
      '{"type":"join","code":"ABCD0","name":"x"}', '{"type":"resume","code":"ABCDE","token":"short"}',
      '{"type":"intent","intent":{"type":"attack","tile":-1}}', '{"type":"intent","intent":{"type":"attack","tile":100}}',
      '{"type":"intent","intent":{"type":"attack","tile":1.5}}', '{"type":"intent","intent":{"type":"attack","tile":{"a":1}}}',
      '{"type":"intent","intent":{"type":"__proto__"}}', '{"type":"intent","intent":{"type":"x","constructor":"y"}}',
      '{"type":"intent","intent":{"type":"attack","tile":1,"ratio":1e999}}', '{"type":"intent","intent":{"type":"a","s":"' + 'x'.repeat(40) + '"}}',
      '{"type":"settings","settings":{"maxPlayers":"8"}}', '{"type":"settings","settings":{"fillAI":1}}', '{"type":"rm -rf"}',
    ];
    for (const raw of bad) expect(parseClientMessage(raw, 100), raw).toBeNull();
    // Intents only make sense inside a match.
    expect(parseClientMessage('{"type":"intent","intent":{"type":"attack","tile":1}}', 0)).toBeNull();
  });

  it('survives a flood of random junk without crashing or changing anything', async () => {
    const lobby = new Lobby({ seed: () => 9 });
    const { room, clients, game: g } = await makeMatch(lobby, ['A', 'B']);
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const pieces = ['{', '}', '"type"', ':', '"intent"', '"tile"', '1e9', '-1', 'null', '[', ']', ',', '"attack"', '"spawn"', '"ratio"', 'true', '"\\u0000"'];
    for (let i = 0; i < 3000; i++) {
      let s = '';
      for (let j = 0; j < 1 + rnd() * 12; j++) s += pieces[Math.floor(rnd() * pieces.length)];
      await clients[1].conn.receive(s);
      if (i % 50 === 0) room.tick();
    }
    expect(g.players.length).toBeGreaterThan(2);
    expect(room.members.length).toBe(2);
  });

  it('slows down a browser that sends too much', async () => {
    const lobby = new Lobby();
    const a = new FakeClient(lobby, 'A');
    for (let i = 0; i < 100; i++) await a.send({ type: 'settings', settings: {} });
    expect(errors(a)).toContain('too_fast');
  });
});

describe('binary views', () => {
  it('round-trips typed arrays anywhere in a message', () => {
    const msg = {
      type: 'view', tick: 7, tiles: Int32Array.of(1, -2, 3), owners: Uint16Array.of(4, 5, 6), times: new Int32Array(0),
      live: Uint8Array.of(1, 0, 1, 1, 0), nested: { f: Float32Array.of(0.5), list: [Uint8Array.of(9)] }, text: 'ünïcode ✓',
    };
    const back = decodeFrame<typeof msg>(encodeFrame(msg));
    expect(back).toEqual(msg);
    expect(back.tiles).toBeInstanceOf(Int32Array);
    expect(back.nested.list[0]).toBeInstanceOf(Uint8Array);
    // Works from an unaligned slice of a bigger buffer too (as Node hands over socket data).
    const framed = encodeFrame(msg);
    const big = new Uint8Array(framed.length + 3);
    big.set(framed, 3);
    expect(decodeFrame<typeof msg>(big.subarray(3))).toEqual(msg);
  });
});
