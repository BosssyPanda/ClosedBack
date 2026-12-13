// Pace probe: how fast troops, gold and land move in a match, to compare with OpenFront.
// Skipped in the normal test run. Run it with:
//   PACE=1 PACE_MAP=europe PACE_SEEDS=3 PACE_MINUTES=30 npx vitest run tests/pace.test.ts
// Writes a report to PACE_OUT (default /tmp/pace-<map>.txt); vitest hides console.log here.
import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Game, Player } from '../src/game/game';
import { GameMap } from '../src/game/map';
import { loadMap } from '../src/map';
import { TICKS_PER_SECOND } from '../src/game/config';

const MAP = process.env.PACE_MAP ?? 'europe';
const SEEDS = Number(process.env.PACE_SEEDS ?? 3);
const LIMIT_MIN = Number(process.env.PACE_MINUTES ?? 30);
const MARKS = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 20, 25, 30, 45, 60].filter((m) => m <= LIMIT_MIN);
/** Cindy's winning OpenFront match (Europe, Medium, v0.37.5, 13 Dec 2026): her share of the land by minute. */
const OPENFRONT_CINDY: Record<number, number> = { 0.5: 0.25, 1: 0.57, 2: 1.28, 3: 2.47, 4: 4.81, 5: 7.03, 6: 9.89, 7: 15.8, 8: 21.7, 9: 28.5, 10: 39.0, 11: 46.9, 12: 73.3 };

interface Track { earned: number; lastGold: number; firstCity: number; firstAfford: number; medieval: number; maxGain1s: number; tiles1sAgo: number }

describe.runIf(process.env.PACE)(`pace on ${MAP}`, () => {
  it(`${SEEDS} matches`, async () => {
    const map = new GameMap(await loadMap(MAP));
    const out: string[] = [`== ${MAP}: ${map.playableTiles} playable tiles, ${map.countries.length} countries, ${map.tribes.length} tribes, ${LIMIT_MIN} min limit, no clock`];
    for (let seed = 1; seed <= SEEDS; seed++) {
      // A human seat played by the basic AI stands in for an average player.
      const g = new Game(map, { seed: seed * 104729, human: true, minutes: 0 });
      g.finishSpawn();
      const me = g.players[g.humanId];
      me.aiControl = true;
      const track = new Map<number, Track>();
      const tr = (p: Player) => {
        let t = track.get(p.id);
        if (!t) { t = { earned: 0, lastGold: p.gold, firstCity: -1, firstAfford: -1, medieval: -1, maxGain1s: 0, tiles1sAgo: p.tiles }; track.set(p.id, t); }
        return t;
      };
      const rows: string[] = [];
      let reached80 = -1;
      const limit = LIMIT_MIN * 60 * TICKS_PER_SECOND;
      let fell = -1;
      while (g.phase !== 'ended' && g.tick < limit && reached80 < 0) {
        g.step();
        // When the stand-in player falls, watch on to see when someone reaches 80%.
        if (g.result?.reason === 'fallen' && fell < 0) { fell = g.tick; g.result.keepPlaying = true; g.phase = 'playing'; }
        for (const p of g.players) {
          if (!p || !p.alive || p.kind === 'tribe') continue;
          const t = tr(p);
          if (p.gold > t.lastGold) t.earned += p.gold - t.lastGold;
          t.lastGold = p.gold;
          if (t.firstAfford < 0 && p.gold >= g.costs(p).city) t.firstAfford = g.tick;
          if (t.firstCity < 0 && g.paidCities(p) >= 1) t.firstCity = g.tick;
          if (t.medieval < 0 && p.era >= 1) t.medieval = g.tick;
          if (g.tick % TICKS_PER_SECOND === 0) {
            t.maxGain1s = Math.max(t.maxGain1s, p.tiles - t.tiles1sAgo);
            t.tiles1sAgo = p.tiles;
          }
        }
        const lead = g.players.filter((p) => p && p.alive && p.kind !== 'tribe').sort((a, b) => b.tiles - a.tiles)[0];
        if (reached80 < 0 && lead && lead.tiles / map.playableTiles >= 0.8) reached80 = g.tick;
        const min = g.tick / (60 * TICKS_PER_SECOND);
        if (MARKS.some((m) => Math.abs(m - min) < 1e-9)) {
          const pct = (p: Player) => ((p.tiles / map.playableTiles) * 100).toFixed(1) + '%';
          const desc = (p: Player) => `${pct(p)} ${p.tiles}t troops ${Math.round(p.troops)}/${Math.round(g.cap(p))} gold ${Math.round(p.gold)} earned ${Math.round(tr(p).earned)} inc ${g.income(p).toFixed(0)}/s cities ${p.counts.city}`;
          const countries = g.players.filter((p) => p && p.alive && p.kind === 'country');
          const tribesLeft = g.players.filter((p) => p && p.alive && p.kind === 'tribe').length;
          const wild = map.playableTiles - g.players.reduce((s, p) => s + (p && p.alive ? p.tiles : 0), 0);
          const of = OPENFRONT_CINDY[min] !== undefined ? ` | Cindy in OpenFront ${OPENFRONT_CINDY[min]}%` : '';
          rows.push(`  ${min}m  lead ${lead.name} ${desc(lead)}\n        you ${me.alive ? desc(me) : 'OUT'} | countries alive ${countries.length}, tribes ${tribesLeft}, wild ${((wild / map.playableTiles) * 100).toFixed(0)}%${of}`);
        }
      }
      const s = (tick: number) => (tick < 0 ? 'never' : `${(tick / TICKS_PER_SECOND).toFixed(0)} s`);
      const mt = tr(me);
      const ct = g.players.filter((p) => p && p.kind === 'country').map((p) => tr(p));
      const med = (xs: number[]) => { const v = xs.filter((x) => x >= 0).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : -1; };
      const lead = g.players.filter((p) => p && p.alive && p.kind !== 'tribe').sort((a, b) => b.tiles - a.tiles)[0];
      out.push(`seed ${seed}: ${reached80 >= 0 ? `${lead.name} reached 80% at ${(reached80 / 600).toFixed(1)} min` : `no one at 80% by ${LIMIT_MIN} min (lead ${lead.name} ${((lead.tiles / map.playableTiles) * 100).toFixed(0)}%)`}${fell >= 0 ? `; stand-in player fell at ${(fell / 600).toFixed(1)} min` : ''}`);
      out.push(`  you: can afford 2nd city at ${s(mt.firstAfford)}, built it at ${s(mt.firstCity)}, medieval at ${s(mt.medieval)}, most land in 1 s: ${mt.maxGain1s} tiles`);
      out.push(`  countries (median): afford city ${s(med(ct.map((t) => t.firstAfford)))}, built ${s(med(ct.map((t) => t.firstCity)))}, medieval ${s(med(ct.map((t) => t.medieval)))}, most land in 1 s ${med(ct.map((t) => t.maxGain1s))} tiles`);
      out.push(...rows);
    }
    const report = out.join('\n');
    writeFileSync(process.env.PACE_OUT ?? `/tmp/pace-${MAP}.txt`, report);
    expect(out.length).toBeGreaterThan(1);
  }, 3_600_000);
});
