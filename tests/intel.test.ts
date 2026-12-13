import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import { viewFor } from '../src/game/session';
import { at, map } from './helpers';

const HUMAN = 1;

/** Rivals' troops reach the screen only as last seen live, with the tick they were seen (Cindy, 13 Dec). */
describe('rivals\' troops on screen', () => {
  it('reports a rival\'s troops only while we see their land live, then keeps the old number and its age', () => {
    const g = new Game(map, { seed: 2, human: true });
    g.handle(HUMAN, { type: 'spawn', tile: at(47.0, 2.0) });
    g.players[HUMAN].aiControl = true;
    const k = g.knowledge.get(HUMAN)!;
    const everLive = new Set<number>();
    const lastSeen = new Map<number, { troops: number; tick: number }>();
    let messages = 0, stale = 0;
    for (let i = 0; i < 3000; i++) {
      g.step();
      const v = viewFor(g, HUMAN);
      const liveNow = new Set<number>();
      for (let t = 0; t < k.live.length; t++) if (k.live[t] && g.owner[t] && g.owner[t] !== HUMAN) liveNow.add(g.owner[t]);
      for (const o of liveNow) everLive.add(o);
      if (!v.intel) continue;
      messages++;
      for (const e of v.intel) {
        expect(everLive.has(e.id), `player ${e.id} was never in live sight`).toBe(true);
        if (e.tick === g.tick) {
          // Fresh: the true count right now, and we really see them.
          expect(liveNow.has(e.id)).toBe(true);
          expect(e.troops).toBe(Math.floor(g.players[e.id].troops));
        } else {
          // Old news: exactly what we saw last time, never updated out of sight.
          expect(lastSeen.get(e.id)).toEqual({ troops: e.troops, tick: e.tick });
          stale++;
        }
        lastSeen.set(e.id, { troops: e.troops, tick: e.tick });
      }
    }
    expect(messages).toBeGreaterThan(100);
    expect(lastSeen.size).toBeGreaterThanOrEqual(2);
    expect(stale).toBeGreaterThan(0);
    // About once a second, not every tick.
    expect(messages).toBeLessThanOrEqual(3000 / 10 + 1);
  }, 60_000);
});
