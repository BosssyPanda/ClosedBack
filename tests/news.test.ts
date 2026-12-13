import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { CAPITAL_SIGHT, RIDER_SPEED, TICKS_PER_SECOND, NOTICE_TICKS } from '../src/game/config';
import { viewFor } from '../src/game/session';
import { Mirror, at, map } from './helpers';

const HUMAN = 1, ROME = 2;

function setup() {
  const g = new Game(map, { seed: 1, human: true, tribes: 0 });
  const capital = at(47.0, 2.0); // Gaul
  g.handle(HUMAN, { type: 'spawn', tile: capital });
  const mirror = new Mirror();
  mirror.apply(viewFor(g, HUMAN));
  return { g, capital, mirror };
}

describe('delayed news', () => {
  it('shows an enemy attack outside live sight only when the rider arrives, with the right age', () => {
    const { g, capital, mirror } = setup();
    // We hold some land far from the capital (about 40 tiles south), taken by our own march.
    const far = at(44.0, 2.0);
    expect(map.dist(far, capital)).toBeGreaterThan(CAPITAL_SIGHT + 5);
    // far is on the edge of our patch (a tile ringed by our land would fall back to us at once:
    // OpenFront's encirclement).
    map.forRadius(far - 3 * map.width, 3, (t) => { if (g.owner[t] === 0) g.claimTile(t, HUMAN); });
    g.step();
    mirror.apply(viewFor(g, HUMAN));
    expect(mirror.owner[far]).toBe(HUMAN); // our own advance is live
    expect(mirror.live[far]).toBe(0);

    // Rome takes it, out of our sight.
    g.claimTile(far, ROME);
    const takenAt = g.tick + 1; // the rules notice it during the next tick
    let rider: (typeof g.riders)[number] | undefined;
    const reports: { text: string; ageSec: number; tick: number }[] = [];
    for (let i = 0; i < 300; i++) {
      g.step();
      const v = viewFor(g, HUMAN);
      mirror.apply(v);
      reports.push(...v.reports.filter((r) => r.kind === 'rider').map((r) => ({ ...r })));
      rider ??= g.riders.find((r) => r.owner === HUMAN && r.from === far);
      if (!rider || g.tick < rider.arriveTick) {
        expect(mirror.owner[far], `tick ${g.tick}: screen must not know yet`).toBe(HUMAN);
        expect(reports.length).toBe(0);
      } else {
        break;
      }
    }
    expect(rider).toBeDefined();
    const r = rider!;
    // The rider waits a moment, then rides at a fixed speed to the capital.
    expect(r.departTick).toBe(takenAt + NOTICE_TICKS);
    const travel = Math.ceil((map.dist(far, capital) / RIDER_SPEED) * TICKS_PER_SECOND);
    expect(r.arriveTick - r.departTick).toBe(travel);
    expect(g.tick).toBe(r.arriveTick);
    // Now the screen knows, stamped with when the rider left.
    expect(mirror.owner[far]).toBe(ROME);
    expect(mirror.time[far]).toBe(r.departTick);
    expect(reports).toHaveLength(1);
    expect(reports[0].text).toContain('Rome took 1 tile of our land near');
    expect(reports[0].ageSec).toBe(travel / TICKS_PER_SECOND);
  });

  it('shows an enemy attack inside live sight at once', () => {
    const { g, capital, mirror } = setup();
    let edge = -1;
    map.forRadius(capital, 8, (t) => { if (edge < 0 && g.owner[t] === 0 && map.dist(t, capital) > 6) edge = t; });
    g.claimTile(edge, ROME);
    g.step();
    const v = viewFor(g, HUMAN);
    mirror.apply(v);
    expect(mirror.live[edge]).toBe(1);
    expect(mirror.owner[edge]).toBe(ROME);
  });

  it('never sends more than one rider per area at a time, and later news replaces older news', () => {
    const { g, mirror } = setup();
    const far = at(44.0, 2.0);
    map.forRadius(far, 4, (t) => { if (g.owner[t] === 0) g.claimTile(t, HUMAN); });
    g.step();
    // Rome takes tiles one by one over a few seconds.
    const tiles: number[] = [];
    map.forRadius(far, 4, (t) => { if (g.owner[t] === HUMAN) tiles.push(t); });
    for (let i = 0; i < 30; i++) {
      g.claimTile(tiles[i], ROME);
      g.step();
      mirror.apply(viewFor(g, HUMAN));
    }
    const mine = g.riders.filter((r) => r.owner === HUMAN);
    expect(mine.length).toBeLessThanOrEqual(1);
    for (let i = 0; i < 400; i++) { g.step(); mirror.apply(viewFor(g, HUMAN)); }
    for (let i = 0; i < 30; i++) expect(mirror.owner[tiles[i]]).toBe(ROME);
  });
});
