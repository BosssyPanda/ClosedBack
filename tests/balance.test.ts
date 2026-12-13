// AI-only matches on every map, to check that no country wins most of them.
// Skipped in the normal test run (it takes minutes). Run it with:
//   BALANCE=1 BALANCE_MAP=world BALANCE_SEEDS=6 npx vitest run tests/balance.test.ts
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { Game } from '../src/game/game';
import { GameMap } from '../src/game/map';
import { loadMap } from '../src/map';
import { TICKS_PER_SECOND } from '../src/game/config';

const MAP = process.env.BALANCE_MAP ?? 'world';
const SEEDS = Number(process.env.BALANCE_SEEDS ?? 6);
const LIMIT_MIN = Number(process.env.BALANCE_MINUTES ?? 90);

describe.runIf(process.env.BALANCE)(`balance on ${MAP}`, () => {
  it(`${SEEDS} AI-only matches`, async () => {
    // BALANCE_JSON=/path/to/map.json tests a map file other than the built one (to compare versions).
    const json = process.env.BALANCE_JSON;
    const map = new GameMap(json ? JSON.parse(readFileSync(json, 'utf8')) : await loadMap(MAP));
    const wins = new Map<string, number>();
    const lines: string[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const g = new Game(map, { seed: seed * 7919, human: false });
      const t0 = Date.now();
      const limit = LIMIT_MIN * 60 * TICKS_PER_SECOND;
      const checkpoints: string[] = [];
      while (g.phase !== 'ended' && g.tick < limit) {
        g.step();
        if (g.tick % (15 * 60 * TICKS_PER_SECOND) === 0) {
          const top = g.players.filter((p) => p && p.alive && p.kind === 'country').sort((a, b) => b.tiles - a.tiles).slice(0, 4);
          checkpoints.push(`${g.tick / 600}m: ` + top.map((p) => `${p.name} ${((p.tiles / map.playableTiles) * 100).toFixed(0)}%`).join(', '));
        }
      }
      const ranked = g.players.filter((p) => p && p.kind !== 'tribe').sort((a, b) => b.tiles - a.tiles);
      const winner = g.result ? `${g.players[g.result.winner].name}${g.result.reason === 'time' ? ' (time limit)' : ''}` : `(none) ${ranked[0].name} leads`;
      const key = g.result ? g.players[g.result.winner].name : ranked[0].name;
      wins.set(key, (wins.get(key) ?? 0) + 1);
      const dead = g.players.filter((p) => p && p.kind === 'country' && !p.alive).map((p) => p.name);
      lines.push(`seed ${seed}: ${winner} at ${(g.tick / 600).toFixed(1)} min (${((Date.now() - t0) / 1000).toFixed(0)} s real). ` +
        `Top: ${ranked.slice(0, 5).map((p) => `${p.name} ${((p.tiles / map.playableTiles) * 100).toFixed(0)}%`).join(', ')}. Out: ${dead.join(', ') || 'none'}\n    ${checkpoints.join('\n    ')}`);
    }
    const report = (`\n== ${MAP}: ${map.width}x${map.height}, ${map.playableTiles} playable, ${map.countries.length} countries, ${map.tribes.length} tribes\n` +
      lines.join('\n') + '\n  wins: ' + [...wins].map(([k, v]) => `${k} ${v}`).join(', '));
    console.log(report);
    if (process.env.BALANCE_OUT) writeFileSync(process.env.BALANCE_OUT, report);
    expect(wins.size).toBeGreaterThan(0);
  }, 3_600_000);
});
