import { describe, expect, it } from 'vitest';
import { ATTACK_REVEAL, SPAWN_RADIUS } from '../../src/game/config';
import { Lobby } from '../../server/lobby';
import { Bot, Referee, Screen, checkText, makeMatch, pickStarts } from './harness';
import { map } from '../helpers';

// Starting spots: Gaul, the Rhine and Aquitaine (all well away from Rome, Macedon and Britannia).
const STARTS: [number, number][] = [[48.8, 2.3], [49.5, 8.5], [45.6, 0.2]];

async function play(ticks: number, opts: { dropAt?: number; backAt?: number; classic?: boolean; map?: string; onTick?: (n: number, g: import('../../src/game/game').Game) => void } = {}) {
  const lobby = new Lobby({ seed: () => 7 });
  const { clients, room, game: g } = await makeMatch(lobby, ['Ana', 'Ben', 'Cleo'], { maxPlayers: 6, fillAI: true, ...(opts.map ? { map: opts.map } : {}) });
  const ids = room.members.map((m) => m.playerId);
  const ref = new Referee(g, ids);
  const starts: ([number, number] | number)[] = opts.map ? pickStarts(g, 3) : STARTS;
  expect(starts.length).toBe(3);
  let bots = clients.map((c, i) => new Bot(c, ids[i], starts[i], 100 + i, g.map));
  if (opts.classic) for (const b of bots) b.newRules = false;
  const screens = bots.map((b) => b.screen);
  const textsChecked = { n: 0 };
  const process = () => {
    clients.forEach((c, i) => {
      for (const r of c.take()) {
        if (r.kind === 'text') {
          checkText(r.msg, c.token, ids[i]);
          textsChecked.n++;
          if (r.msg.type === 'match' && r.msg.resumed) bots[i].screen = screens[i] = new Screen(ids[i]);
        } else {
          ref.checkView(ids[i], r.msg, r.tick, screens[i]);
        }
      }
    });
  };
  process();
  let reconnected = false;
  for (let n = 0; n < ticks; n++) {
    ref.before();
    room.tick();
    ref.record();
    process();
    opts.onTick?.(n, g);
    if (opts.dropAt === n) clients[1].drop();
    if (opts.backAt === n) {
      // Ben comes back in a fresh tab with his saved token.
      const { FakeClient } = await import('./harness');
      const fresh = new FakeClient(lobby, 'Ben');
      fresh.token = clients[1].token;
      clients[1] = fresh;
      bots[1] = new Bot(fresh, ids[1], starts[1], 999, g.map);
      if (opts.classic) bots[1].newRules = false;
      bots[1].spawned = true;
      await fresh.send({ type: 'resume', code: room.code, token: fresh.token });
      reconnected = true;
      process();
    }
    for (let i = 0; i < bots.length; i++) {
      if (opts.dropAt !== undefined && i === 1 && n >= opts.dropAt && !reconnected) continue;
      await bots[i].act(g.tick);
    }
    ref.record();
    if (g.phase === 'ended') break;
  }
  const used = new Set(bots.flatMap((b) => [...b.used]));
  return { lobby, room, g, ids, ref, clients, screens, textsChecked, used };
}

describe('multiplayer fog of war', () => {
  it('each of three players is only ever sent what their own sight, marches and riders told them (8 minutes)', async () => {
    const { g, ids, ref, screens, textsChecked, used } = await play(300 + 4800);
    expect(g.phase).not.toBe('spawn');
    // The bots used the newer rules too, so those news paths were refereed as well.
    for (const k of ['scout', 'post', 'research', 'attack:cavalry']) expect(used, k).toContain(k);
    // The checks above ran on every tile of every message; make sure every kind of news happened.
    expect(ref.counts.tiles).toBeGreaterThan(30000);
    expect(ref.counts.live).toBeGreaterThan(0);
    expect(ref.counts.march).toBeGreaterThan(0);
    expect(ref.counts.rider).toBeGreaterThan(0);
    expect(ref.counts.seen).toBeGreaterThan(0); // enemy marches seen live were checked too
    expect(textsChecked.n).toBeGreaterThan(10);
    // The players really fought each other, so there was something to hide.
    expect(ref.counts.humanVsHuman).toBeGreaterThan(0);
    // Each player's screen shows other players' current land only where it was allowed to see it:
    // count tiles of rival humans that are fresh on A's screen but not in A's live sight.
    for (let i = 0; i < ids.length; i++) {
      const s = screens[i];
      let freshHidden = 0;
      for (let t = 0; t < map.size; t++) {
        const o = s.owner[t];
        if (o && o !== ids[i] && ids.includes(o) && s.time[t] === g.tick && !s.live[t]) freshHidden++;
      }
      // Only the 2-tile edge of our own marches can be fresh outside sight (OpenFront-style marches
      // roll along the whole border, so that edge is longer than a column's).
      expect(freshHidden).toBeLessThan(60);
    }
  }, 240000);

  it('everyone knows where each player started, and nothing more about them at the start', async () => {
    const lobby = new Lobby({ seed: () => 11 });
    const { clients, room, game: g } = await makeMatch(lobby, ['Ana', 'Ben'], { fillAI: false });
    const [a, b] = room.members.map((m) => m.playerId);
    const bots = clients.map((c, i) => new Bot(c, room.members[i].playerId, STARTS[i], 5 + i));
    const ref = new Referee(g, [a, b]);
    const run = async (ticks: number) => {
      for (let i = 0; i < ticks; i++) {
        ref.before();
        room.tick();
        ref.record();
        clients.forEach((c, j) => { for (const r of c.take()) if (r.kind === 'view') ref.checkView(bots[j].screen.you, r.msg, r.tick, bots[j].screen); });
        for (const bot of bots) await bot.act(g.tick);
        ref.record();
      }
    };
    await run(3);
    expect(g.phase).toBe('playing');
    const bCapital = g.players[b].capital;
    expect(bCapital).toBeGreaterThanOrEqual(0);
    const ka = g.knowledge.get(a)!;
    map.forRadius(bCapital, SPAWN_RADIUS, (t) => {
      expect(ka.time[t]).toBe(0);
      expect(ka.owner[t]).toBe(b);
    });
    expect(ka.buildings.get(bCapital)?.type).toBe('city');
    // ...and Ana's screen got it.
    expect(bots[0].screen.owner[bCapital]).toBe(b);
    expect(bots[0].screen.time[bCapital]).toBe(0);
    // Ben's land beyond his start area is not fresh on Ana's screen unless her own news showed it.
    await run(900);
    let bLand = 0, bLandFreshForA = 0;
    for (let t = 0; t < map.size; t++) {
      if (g.owner[t] !== b || map.dist(t, bCapital) <= SPAWN_RADIUS + 1) continue;
      bLand++;
      if (ka.owner[t] !== b || ka.time[t] !== g.tick || ka.live[t]) continue;
      // Her own marches show the land right next to the tiles they take; that is allowed.
      let nearAna = false;
      map.forRadius(t, ATTACK_REVEAL, (n) => { if (g.owner[n] === a) nearAna = true; });
      if (!nearAna) bLandFreshForA++;
    }
    expect(bLand).toBeGreaterThan(50);
    expect(bLandFreshForA).toBe(0);
  }, 60000);

  it('a player who drops is played by the AI after 30 s, and gets back exactly their own knowledge', async () => {
    const dropAt = 1500, backAt = 2400;
    const tilesAt: Record<string, number> = {};
    // Classic bots: with scouts and posts in play, Ben can fall before the drop, and then there is no realm to hand over.
    const { g, room, ids, clients, ref } = await play(2700, {
      dropAt, backAt, classic: true,
      onTick: (n, game) => {
        if (n === dropAt + 300) { tilesAt.takeover = game.players[2].tiles; tilesAt.ai = game.players[2].aiControl ? 1 : 0; }
        if (n === dropAt + 299) tilesAt.before = game.players[2].aiControl ? 1 : 0;
        if (n === backAt) tilesAt.back = game.players[2].tiles;
      },
    });
    // Not before 30 s, then the AI: Ben's realm kept growing or fighting while he was away.
    expect(ids[1]).toBe(2);
    expect(tilesAt.before).toBe(0);
    expect(tilesAt.ai).toBe(1);
    expect(tilesAt.back).not.toBe(tilesAt.takeover);
    const ben = room.members[1];
    expect(ben.peer).not.toBeNull();
    expect(g.players[ids[1]].aiControl).toBeFalsy();
    const notices = clients[0].texts('notice').map((m) => (m as { text: string }).text);
    expect(notices.some((t) => t.includes('lost connection'))).toBe(true);
    expect(notices.some((t) => t.includes('The AI now holds Ben'))).toBe(true);
    expect(notices.some((t) => t.includes('Ben is back'))).toBe(true);
    // The rejoin view held every tile Ben knows (all checked by the referee above), and only those.
    const first = clients[1].all.find((r) => r.kind === 'view')!;
    expect(first.kind).toBe('view');
    const v = first.msg as import('../../src/game/protocol').ViewMessage;
    const k = g.knowledge.get(ids[1])!;
    expect(v.players?.length).toBe(g.players.length - 1);
    expect(v.live).toBeDefined();
    expect(v.buildings).toBeDefined();
    let known = 0;
    for (let t = 0; t < map.size; t++) if (k.time[t] >= 0) known++;
    expect(v.tiles.length).toBeGreaterThan(500);
    expect(v.tiles.length).toBeLessThanOrEqual(known);
    expect(ref.counts.rider).toBeGreaterThan(0);
  }, 240000);

  it.each(['mediterranean', 'mideast', 'seasia'])('on the %s map, too, players are only sent what they may know (4 minutes)', async (id) => {
    const { g, ref, textsChecked, used } = await play(300 + 2400, { map: id });
    expect(g.map.width).not.toBe(map.width); // really another map than the Europe test map
    expect(g.phase).not.toBe('spawn');
    expect(ref.counts.tiles).toBeGreaterThan(10000);
    expect(ref.counts.live).toBeGreaterThan(0);
    expect(ref.counts.march).toBeGreaterThan(0);
    expect(textsChecked.n).toBeGreaterThan(5);
    expect(used).toContain('scout');
  }, 240000);

  it('the referee really catches a leak', async () => {
    const lobby = new Lobby({ seed: () => 3 });
    const { clients, room, game: g } = await makeMatch(lobby, ['Ana', 'Ben'], { fillAI: false });
    const [a, b] = room.members.map((m) => m.playerId);
    const bots = clients.map((c, i) => new Bot(c, room.members[i].playerId, STARTS[i], 1 + i));
    const ref = new Referee(g, [a, b]);
    for (let i = 0; i < 400; i++) {
      ref.before(); room.tick(); ref.record();
      clients.forEach((c, j) => { for (const r of c.take()) if (r.kind === 'view') ref.checkView(bots[j].screen.you, r.msg, r.tick, bots[j].screen); });
      for (const bot of bots) await bot.act(g.tick);
      ref.record();
    }
    // Hand Ana one tile of Ben's land she can't see, stamped now: exactly what a leak would look like.
    const ka = g.knowledge.get(a)!;
    let secret = -1;
    for (let t = 0; t < map.size && secret < 0; t++) if (g.owner[t] === b && !ka.live[t] && ka.time[t] < g.tick) secret = t;
    expect(secret).toBeGreaterThanOrEqual(0);
    const leak = { ...bots[0].screen.me, };
    const view = {
      type: 'view', tick: g.tick, phase: g.phase, paused: false,
      tiles: Int32Array.of(secret), owners: Uint16Array.of(b), times: Int32Array.of(g.tick),
      me: { ...leak, troops: Math.floor(g.players[a].troops), attacks: [] }, riders: [], reports: [],
    } as unknown as import('../../src/game/protocol').ViewMessage;
    expect(() => ref.checkView(a, view, g.tick, new Screen(a))).toThrow(/no reason to be known/);
  }, 60000);
});
