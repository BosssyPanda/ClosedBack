import { describe, it, expect } from 'vitest';
import { Game, Player, Rider } from '../src/game/game';
import { thinkCountry } from '../src/game/ai';
import { ATTACK_REVEAL, CAPITAL_SIGHT, SIGNAL_TOWER_SIGHT, TOWER_SIGHT } from '../src/game/config';
import type { Intent, UnitType } from '../src/game/protocol';
import { viewFor } from '../src/game/session';
import { Mirror, TruthLog, at, map } from './helpers';

const HUMAN = 1;

describe('fog of war', () => {
  it('the screen never receives land it is not allowed to know (10 minute match)', () => {
    const g = new Game(map, { seed: 3, human: true });
    const log = new TruthLog(g);
    g.handle(HUMAN, { type: 'spawn', tile: at(48.5, 10.0) });
    const mirror = new Mirror();
    let prevLive: Uint8Array<ArrayBufferLike> = new Uint8Array(map.size);
    let checked = 0, byRider = 0, byLive = 0, byOwnMarch = 0;
    let riders: Rider[] = [];

    for (let n = 0; n <= 6000 && g.phase !== 'ended'; n++) {
      if (n > 0) {
        log.claimsThisTick = [];
        // Drive our side with the same basic AI, through the normal rules. It acts before the tick,
        // like a player's click, so a tower it builds is part of the sight the tick sends.
        if (n % 20 === 5 && g.players[HUMAN].alive) thinkCountry(g, g.players[HUMAN], g.knowledge.get(HUMAN)!);
        // Now and then a neighbour bites off land we cannot see, so riders have news to bring.
        if (n >= 1800 && n % 600 === 0 && g.players[HUMAN].alive) {
          let bite = -1, by = 0;
          for (let t = 0; t < map.size && bite < 0; t++) {
            if (g.owner[t] !== HUMAN || mirror.live[t]) continue;
            map.forNeighbors(t, (x) => { const o = g.owner[x]; if (bite < 0 && o && o !== HUMAN && g.players[o].alive) { bite = t; by = o; } });
          }
          if (bite >= 0) g.startAttack(by, bite, 0.5, 'infantry', HUMAN);
        }
        riders = [...g.riders];
        g.step();
      }
      const v = viewFor(g, HUMAN);
      mirror.apply(v);
      const now = g.tick;
      const ownClaims = log.claimsThisTick.filter(([, , o]) => o === HUMAN).map(([t]) => t);
      const arrived = riders.filter((r) => r.owner === HUMAN && r.arriveTick <= now);

      for (let i = 0; i < v.tiles.length; i++) {
        const t = v.tiles[i], owner = v.owners[i], time = v.times[i];
        checked++;
        // 1. News is never from the future, and always true for the moment it describes.
        expect(time).toBeLessThanOrEqual(now);
        expect(owner, `tile ${t} at tick ${now}`).toBe(log.ownerAt(t, Math.max(0, time)));
        if (n === 0) continue; // start of match: where the great powers began
        // 2. Fresh news needs a reason: live sight, sight just lost, or our own march next to it.
        if (time === now) {
          const live = mirror.live[t] === 1 || prevLive[t] === 1;
          // Our own march next to it, or troops that held back because our news there was old.
          const own = ownClaims.some((c) => map.dist(c, t) <= ATTACK_REVEAL) || !!g.looked.get(HUMAN)?.has(t);
          expect(live || own, `tile ${t} learned at tick ${now} without sight`).toBe(true);
          if (live) byLive++; else byOwnMarch++;
        } else {
          // 3. Old news must have come with a rider that just arrived, stamped when it left.
          const r = arrived.find((x) => x.departTick === time && x.snapTiles.includes(t));
          expect(r, `tile ${t} news from tick ${time} arrived at ${now} without a rider`).toBeDefined();
          byRider++;
        }
      }
      // 4. Live sight is exactly what our own capital, towers and scouts can see.
      if (v.live) {
        const expected = new Uint8Array(map.size);
        const me = g.players[HUMAN];
        const tower = me.era >= 1 ? SIGNAL_TOWER_SIGHT : TOWER_SIGHT;
        if (me.capital >= 0) map.forRadius(me.capital, CAPITAL_SIGHT, (t) => { expected[t] = 1; });
        for (const [t, b] of g.buildings) if (b.owner === HUMAN && b.type === 'tower') map.forRadius(t, tower, (x) => { expected[x] = 1; });
        for (const s of g.scoutsOf(HUMAN)) map.forRadius(map.tile(Math.floor(s.x), Math.floor(s.y)), s.sight, (x) => { expected[x] = 1; });
        expect(v.live).toEqual(expected);
      }
      prevLive = mirror.live;
    }
    expect(byRider).toBeGreaterThan(0);
    expect(byLive).toBeGreaterThan(0);
    expect(byOwnMarch).toBeGreaterThan(0);
    expect(checked).toBeGreaterThan(10000);
  }, 120000);

  it('AI countries decide from their own knowledge only', () => {
    const g = new Game(map, { seed: 5, human: false });
    for (let i = 0; i < 1500; i++) g.step();
    // Hand the AI a stand-in for the game that has no true map at all.
    // If thinkCountry tried to look at the real owners or buildings, it would crash.
    for (const p of g.players.filter((x) => x && x.kind === 'country' && x.alive)) {
      const intents: Intent[] = [];
      const facade = {
        map: g.map, rng: g.rng, tick: g.tick, level: g.level,
        inPeace: () => g.inPeace(),
        players: g.players.map((x) => (x ? { id: x.id, kind: x.kind, home: x.home } : x)),
        cap: (q: Player) => g.cap(q),
        costs: (q: Player) => g.costs(q),
        canUse: (q: Player, u: UnitType) => g.canUse(q, u),
        unitGold: (u: UnitType, n: number) => g.unitGold(u, n),
        attacksBy: (id: number) => g.attacksBy(id),
        // Fair to know: enemy columns inside its own borders, and troops of neighbours it watches.
        marchesOn: (id: number) => { expect(id).toBe(p.id); return g.marchesOn(id); },
        troopsOf: (id: number) => { expect(k.live.some((v, t) => v && g.owner[t] === id)).toBe(true); return g.troopsOf(id); },
        scoutsOf: (id: number) => g.scoutsOf(id),
        handle: (_id: number, intent: Intent) => intents.push(intent),
        startAttack: (_id: number, tile: number, ratio: number, unit: UnitType) => intents.push({ type: 'attack', tile, ratio, unit }),
      };
      const k = g.knowledge.get(p.id)!;
      p.troops = g.cap(p) * 0.9; // make sure it wants to act
      p.gold = 1e6;
      thinkCountry(facade as unknown as Game, p, k);
      expect(intents.length).toBeGreaterThan(0);
      for (const it of intents) {
        if (it.type === 'attack') expect(k.owner[it.tile]).not.toBe(p.id); // aims at land it believes is not its own
        if (it.type === 'build') expect(k.owner[it.tile]).toBe(p.id); // builds where it believes it rules
      }
    }
  });
});
