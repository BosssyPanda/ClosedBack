import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { thinkCountry } from '../src/game/ai';
import { Session } from '../src/game/session';
import { EUROPE } from '../src/map';
import { at, map } from './helpers';

describe('full match', () => {
  it('20 minutes against tribes and 3 countries run without breaking the rules', () => {
    const g = new Game(map, { seed: 11, human: true });
    g.handle(1, { type: 'spawn', tile: at(50.0, 20.0) });
    for (let i = 0; i < 12000 && g.phase !== 'ended'; i++) {
      g.step();
      if (i % 20 === 5 && g.players[1].alive) thinkCountry(g, g.players[1], g.knowledge.get(1)!);
      if (i % 1000 === 0) {
        const counts = new Map<number, number>();
        for (let t = 0; t < map.size; t++) if (g.owner[t]) counts.set(g.owner[t], (counts.get(g.owner[t]) ?? 0) + 1);
        for (const p of g.players) {
          if (!p) continue;
          expect(p.tiles).toBe(counts.get(p.id) ?? 0);
          expect(p.troops).toBeGreaterThanOrEqual(0);
          expect(p.alive).toBe(p.tiles > 0);
        }
      }
    }
    const tribesLeft = g.players.filter((p) => p && p.kind === 'tribe' && p.alive).length;
    const tribes = g.players.filter((p) => p && p.kind === 'tribe').length;
    expect(tribesLeft).toBeLessThan(tribes); // tribes get absorbed
  }, 60000);

  it('the screen-facing session starts, accepts a start spot and sends views', () => {
    const s = new Session(EUROPE);
    const init = s.receive({ type: 'start', seed: 2 });
    expect(init?.you).toBe(1);
    expect(s.view()?.phase).toBe('spawn');
    s.receive({ type: 'intent', intent: { type: 'spawn', tile: at(47, 2) } });
    s.step();
    const v = s.view()!;
    expect(v.phase).toBe('playing');
    expect(v.players!.length).toBeGreaterThan(10);
    expect(v.live).toBeDefined();
  });
});
