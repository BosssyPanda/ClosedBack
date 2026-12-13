import type { Attack, Game, Player } from './game';
import type { Knowledge } from './knowledge';

/**
 * Basic AI for countries. It decides only from its own Knowledge (what its capital, towers,
 * riders and own attacks have shown it) plus its own troop and gold counters.
 */
export function thinkCountry(g: Game, p: Player, k: Knowledge): void {
  const map = g.map;
  const rng = g.rng;
  const ratio = p.troops / g.cap(p);
  const w = map.width;

  let ownKnown = 0;
  const own: number[] = [];
  const wild: number[] = [];
  let wildSeen = 0;
  const enemies = new Map<number, { count: number; tile: number }>();
  for (let y = Math.max(0, p.y0); y <= Math.min(map.height - 1, p.y1); y++) {
    for (let x = Math.max(0, p.x0); x <= Math.min(w - 1, p.x1); x++) {
      const t = y * w + x;
      if (k.owner[t] !== p.id || k.time[t] < 0) continue;
      ownKnown++;
      if (own.length < 60) own.push(t);
      else if (rng.next() < 60 / ownKnown) own[rng.int(60)] = t;
      map.forNeighbors(t, (n) => {
        const o = k.owner[n];
        if (o === p.id) return;
        if (o === 0) {
          wildSeen++;
          if (wild.length < 40) wild.push(n);
          else if (rng.next() < 40 / wildSeen) wild[rng.int(40)] = n;
        } else {
          const e = enemies.get(o);
          if (e) { e.count++; if (rng.next() < 0.05) e.tile = n; } else enemies.set(o, { count: 1, tile: n });
        }
      });
    }
  }
  if (ownKnown === 0) return;

  // Build: watchtowers where we have been hurt, cities where it's safe.
  const costs = g.costs(p);
  if (p.gold >= costs.tower && p.towers < 1 + ownKnown / 2500) {
    const lastLoss = k.recentLosses[k.recentLosses.length - 1];
    let aim = lastLoss ? lastLoss.tile : -1;
    if (aim < 0) {
      const threat = [...enemies].find(([id]) => g.players[id].kind !== 'tribe');
      aim = threat ? threat[1].tile : wild.length ? wild[0] : own[0];
    }
    let best = -1, bestD = Infinity;
    for (const t of own) {
      if (k.live[t]) continue;
      if (k.sightSources.some((s) => map.dist(s.tile, t) < 12)) continue;
      const d = map.dist(t, aim);
      if (d < bestD) { bestD = d; best = t; }
    }
    if (best >= 0) g.handle(p.id, { type: 'build', tile: best, building: 'tower' });
  } else if (p.gold >= costs.city && ratio > 0.7) {
    const safe = own.filter((t) => k.live[t] && ![...k.buildings.keys()].some((b) => map.dist(b, t) < 6));
    if (safe.length) g.handle(p.id, { type: 'build', tile: rng.pick(safe), building: 'city' });
  }

  // Attack.
  const running: Attack[] = g.attacksBy(p.id);
  if (running.length >= 2) return;
  if (wild.length && ratio > 0.4 && !running.some((a) => a.target === 0)) {
    g.startAttack(p.id, rng.pick(wild), 0.35);
    return;
  }
  const revenge = k.recentLosses.filter((l) => g.tick - l.tick < 300 && l.attacker && enemies.has(l.attacker));
  if (ratio > 0.5 && revenge.length) {
    const l = revenge[revenge.length - 1];
    g.startAttack(p.id, enemies.get(l.attacker)!.tile, 0.45);
    return;
  }
  if (ratio > 0.6 && enemies.size) {
    let pick = -1, score = -Infinity;
    for (const [id, e] of enemies) {
      const s = (g.players[id].kind === 'tribe' ? 1000 : 0) + e.count;
      if (s > score) { score = s; pick = id; }
    }
    g.startAttack(p.id, enemies.get(pick)!.tile, 0.4);
  }
}

/** Tribes only look at the tiles right next to their own land. They grow, and rarely raid. */
export function thinkTribe(g: Game, p: Player): void {
  const ratio = p.troops / g.cap(p);
  if (ratio < 0.5 || g.attacksBy(p.id).length) return;
  const border = g.borderOwners(p);
  if (border.has(0)) {
    g.startAttack(p.id, border.get(0)!, 0.25);
    return;
  }
  if (g.rng.next() < 0.15 && border.size) {
    const ids = [...border.keys()];
    g.startAttack(p.id, border.get(g.rng.pick(ids))!, 0.2);
  }
}
