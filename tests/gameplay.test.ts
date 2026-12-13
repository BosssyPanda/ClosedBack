import { describe, it, expect } from 'vitest';
import { Game, Player } from '../src/game/game';
import {
  CROSSBOW_DEFENCE, DEFAULT_MATCH_MINUTES, GARRISON_DEFENCE, MATCH_MINUTES, POST_DEFENCE, RESEARCH, RETREAT_KEEP, ROUGH_LOSS, SCOUT_LINGER_TICKS, SIGNAL_TOWER_SIGHT, TOWER_SIGHT,
  UNITS, buildingCost,
} from '../src/game/config';
import { GROUND } from '../src/game/map';
import { viewFor } from '../src/game/session';
import type { UnitType } from '../src/game/protocol';
import { at, map } from './helpers';

const HUMAN = 1;
const run = (g: Game, ticks: number) => { for (let i = 0; i < ticks; i++) g.step(); };
/** Extra cost of attacking over forest, hills or mountains (the map's real ground). */
const rough = (t: number, u: UnitType) => ([GROUND.FOREST, GROUND.HILLS, GROUND.MOUNTAINS] as number[]).includes(map.ground[t]) ? ROUGH_LOSS[u] : 1;

/** A fresh solo match with our capital in central Gaul. */
function solo(seed = 1, lat = 47, lon = 2): { g: Game; me: Player } {
  const g = new Game(map, { seed, human: true });
  g.handle(HUMAN, { type: 'spawn', tile: at(lat, lon) });
  return { g, me: g.players[HUMAN] };
}

/** Grows our land into the empty land around us, so there is room to build. */
function grow(g: Game, me: Player): void {
  g.handle(HUMAN, { type: 'attack', tile: borderTileOf(g, me, 'wild'), ratio: 0.5 });
  run(g, 150);
}

/** A tile of ours deep inside our land. */
function inner(g: Game, me: Player, avoid: number[] = []): number {
  let best = -1, bestD = Infinity;
  for (let t = 0; t < map.size; t++) {
    if (g.owner[t] !== me.id || avoid.some((a) => map.dist(a, t) < 5)) continue;
    const d = map.dist(t, me.capital);
    if (d >= 6 && d < bestD) { bestD = d; best = t; }
  }
  return best;
}

/** A neighbour's tile touching our land, or -1. */
function borderTileOf(g: Game, me: Player, kind: Player['kind'] | 'wild'): number {
  for (let t = 0; t < map.size; t++) {
    if (g.owner[t] !== me.id) continue;
    let hit = -1;
    map.forNeighbors(t, (n) => {
      const o = g.owner[n];
      if (o === me.id || hit >= 0) return;
      if (kind === 'wild' ? o === 0 : o !== 0 && g.players[o].kind === kind) hit = n;
    });
    if (hit >= 0) return hit;
  }
  return -1;
}

describe('early game', () => {
  it('a new player can afford a city in about a minute and attack right away', () => {
    const { g, me } = solo(4);
    expect(me.troops).toBeGreaterThanOrEqual(8000);
    run(g, 150);
    // Gold is scarce (OpenFront-like pace, Cindy 13 Dec): the first new city takes about a minute.
    expect(me.gold).toBeLessThan(buildingCost('city', me.counts.city));

    // At 15 s: half the army settles empty land.
    const before = me.tiles;
    g.handle(HUMAN, { type: 'attack', tile: borderTileOf(g, me, 'wild'), ratio: 0.5 });
    run(g, 300);
    expect(me.tiles - before).toBeGreaterThan(150);

    // By 60 s the army has regrown enough for a real attack on a tribe next door.
    run(g, 150);
    expect(g.tick).toBeLessThanOrEqual(610);
    expect(me.troops).toBeGreaterThan(9000);
    run(g, 50);
    expect(me.gold).toBeGreaterThanOrEqual(buildingCost('city', me.counts.city)); // by 65 s
    let tribeTile = borderTileOf(g, me, 'tribe');
    for (let i = 0; tribeTile < 0 && i < 6; i++) {
      g.handle(HUMAN, { type: 'attack', tile: borderTileOf(g, me, 'wild'), ratio: 0.4 });
      run(g, 100);
      tribeTile = borderTileOf(g, me, 'tribe');
    }
    expect(tribeTile).toBeGreaterThanOrEqual(0);
    const tribe = g.players[g.owner[tribeTile]];
    const tribeTiles = tribe.tiles;
    g.handle(HUMAN, { type: 'attack', tile: tribeTile, ratio: 0.5 });
    run(g, 200);
    // Tribes fold quickly: half our army takes most of a small tribe.
    expect(tribe.tiles).toBeLessThan(tribeTiles * 0.5);
  });
});

describe('troop types', () => {
  it('cavalry needs stables, costs gold and marches faster than infantry', () => {
    const results: Record<string, number> = {};
    for (const unit of ['infantry', 'cavalry'] as UnitType[]) {
      const { g, me } = solo(7);
      grow(g, me);
      run(g, 300);
      me.troops = 100000; // enough that the 3 s race measures speed, not running out of troops
      const target = borderTileOf(g, me, 'wild');
      if (unit === 'cavalry') {
        g.handle(HUMAN, { type: 'attack', tile: target, ratio: 0.3, unit });
        expect(g.attacksBy(HUMAN).length).toBe(0); // no stables yet
        me.gold = 5000;
        g.handle(HUMAN, { type: 'build', tile: inner(g, me), building: 'stables' });
        expect(me.counts.stables).toBe(1);
        g.handle(HUMAN, { type: 'build', tile: inner(g, me), building: 'stables' });
        expect(me.counts.stables).toBe(1); // one is enough
      }
      me.gold = 5000;
      const troops = Math.floor(me.troops * 0.3);
      g.handle(HUMAN, { type: 'attack', tile: target, ratio: 0.3, unit });
      expect(g.attacksBy(HUMAN)[0].unit).toBe(unit);
      expect(5000 - me.gold).toBeCloseTo((troops / 1000) * UNITS[unit].goldPer1000, 0);
      const start = me.tiles;
      run(g, 30);
      results[unit] = me.tiles - start;
    }
    expect(results.cavalry).toBeGreaterThan(results.infantry * 1.5);
  });

  it('garrisons make land harder to take; siege ignores most of it, cavalry suffers', () => {
    const { g, me } = solo(2);
    grow(g, me);
    me.gold = 1e5;
    const spot = inner(g, me);
    g.handle(HUMAN, { type: 'build', tile: spot, building: 'garrison' });
    expect(me.counts.garrison).toBe(1);
    const enemy = g.players.find((p) => p && p.kind === 'country')!;
    const near = (u: UnitType) => g.defenceAt(spot, HUMAN, u, enemy).mult / rough(spot, u);
    expect(near('infantry')).toBeCloseTo(GARRISON_DEFENCE, 5);
    expect(near('siege')).toBeLessThan(1.25);
    expect(near('cavalry')).toBeGreaterThan(GARRISON_DEFENCE);
    // Stone walls make it stronger still.
    me.done.add('walls');
    expect(near('infantry')).toBeGreaterThan(GARRISON_DEFENCE);
  });

  it('archer posts guard a border, take the blows, and can be recalled', () => {
    const { g, me } = solo(3);
    grow(g, me);
    const spot = inner(g, me);
    const troops = me.troops;
    g.handle(HUMAN, { type: 'post', tile: spot, ratio: 0.25 });
    expect(g.postsOf(HUMAN).length).toBe(1);
    const post = g.postsOf(HUMAN)[0];
    expect(post.troops).toBe(Math.floor(troops * 0.25));
    expect(me.troops).toBeCloseTo(troops - post.troops, 0);
    const enemy = g.players.find((p) => p && p.kind === 'country')!;
    expect(g.defenceAt(spot, HUMAN, 'infantry', enemy).mult).toBeCloseTo(POST_DEFENCE * rough(spot, 'infantry'), 5);
    expect(g.defenceAt(spot, HUMAN, 'infantry', enemy).post).toBe(post);
    // Archers cannot be posted on someone else's land.
    g.handle(HUMAN, { type: 'post', tile: borderTileOf(g, me, 'wild'), ratio: 0.2 });
    expect(g.postsOf(HUMAN).length).toBe(1);
    // Recall brings every archer home.
    const t0 = me.troops;
    g.handle(HUMAN, { type: 'recall', post: post.id });
    expect(g.postsOf(HUMAN).length).toBe(0);
    expect(me.troops).toBeCloseTo(t0 + post.troops, 0);
    // A post whose spot is taken is lost.
    g.handle(HUMAN, { type: 'post', tile: spot, ratio: 0.25 });
    g.claimTile(spot, enemy.id);
    expect(g.postsOf(HUMAN).length).toBe(0);
  });

  it('scouts show the land around them live, then go home', () => {
    const { g } = solo(5);
    run(g, 10);
    const far = at(47, 9); // the Alps, well outside our sight
    const k = g.knowledge.get(HUMAN)!;
    expect(k.live[far]).toBe(0);
    g.handle(HUMAN, { type: 'scout', tile: far });
    expect(g.scoutsOf(HUMAN).length).toBe(1);
    let saw = false;
    for (let i = 0; i < 400 && g.scoutsOf(HUMAN).length; i++) {
      g.step();
      if (k.live[far]) saw = true;
    }
    expect(saw).toBe(true);
    run(g, SCOUT_LINGER_TICKS + 10);
    expect(g.scoutsOf(HUMAN).length).toBe(0);
    expect(k.live[far]).toBe(0);
    // The screen is told where our scouts are.
    g.handle(HUMAN, { type: 'scout', tile: far });
    g.step();
    expect(viewFor(g, HUMAN).me.scouts.length).toBe(1);
  });

  it('enemy garrisons catch scouts', () => {
    const { g } = solo(5);
    run(g, 10);
    const rome = g.players.find((p) => p && p.name === 'Rome')!;
    rome.gold = 1e5;
    let spot = -1;
    map.forRadius(rome.capital, 4, (t) => { if (spot < 0 && g.owner[t] === rome.id && map.dist(t, rome.capital) >= 4) spot = t; });
    g.handle(rome.id, { type: 'build', tile: spot, building: 'garrison' });
    expect(rome.counts.garrison).toBe(1);
    g.handle(HUMAN, { type: 'scout', tile: spot });
    run(g, 600);
    expect(g.scoutsOf(HUMAN).length).toBe(0);
    expect(g.knowledge.get(HUMAN)!.allReports.some((r) => r.text.includes('scouts were caught'))).toBe(true);
  });
});

describe('research', () => {
  it('gold buys the medieval era after a wait, with stronger troops and signal towers', () => {
    const { g, me } = solo(6);
    grow(g, me);
    me.gold = 1e5;
    g.handle(HUMAN, { type: 'research', item: 'castles' });
    expect(me.research).toBeNull(); // medieval upgrades need the medieval era
    // The era opens late in the match (around minute 8, done around minute 10).
    g.handle(HUMAN, { type: 'research', item: 'medieval' });
    expect(me.research).toBeNull();
    expect(me.toast).toMatch(/minute 8/);
    expect(RESEARCH.medieval.after! * 60 + RESEARCH.medieval.seconds).toBeGreaterThanOrEqual(9 * 60);
    expect(RESEARCH.medieval.after! * 60 + RESEARCH.medieval.seconds).toBeLessThanOrEqual(11 * 60);
    g.tick = RESEARCH.medieval.after! * 600; // skip ahead to when the era opens
    g.handle(HUMAN, { type: 'research', item: 'medieval' });
    expect(me.research?.item).toBe('medieval');
    expect(1e5 - me.gold).toBe(RESEARCH.medieval.gold);
    g.handle(HUMAN, { type: 'research', item: 'iron' });
    expect(me.research?.item).toBe('medieval'); // one at a time
    g.handle(HUMAN, { type: 'build', tile: inner(g, me), building: 'tower' });
    run(g, 1); // a new tower sees from the next tick
    const k = g.knowledge.get(HUMAN)!;
    expect(k.sightSources.find((s) => s.radius === TOWER_SIGHT)).toBeDefined();
    run(g, RESEARCH.medieval.seconds * 10 - 6);
    expect(me.era).toBe(0);
    const v = viewFor(g, HUMAN);
    expect(v.me.research?.progress).toBeGreaterThan(0.9);
    run(g, 10);
    expect(me.era).toBe(1);
    expect(g.unitName(me, 'cavalry')).toBe('Knights');
    expect(k.sightSources.find((s) => s.radius === SIGNAL_TOWER_SIGHT)).toBeDefined();
    expect(viewFor(g, HUMAN).me.era).toBe(1);
    // Medieval archer posts hold harder.
    g.handle(HUMAN, { type: 'post', tile: inner(g, me), ratio: 0.2 });
    const enemy = g.players.find((p) => p && p.kind === 'country')!;
    const postTile = g.postsOf(HUMAN)[0].tile;
    expect(g.defenceAt(postTile, HUMAN, 'infantry', enemy).mult).toBeCloseTo(CROSSBOW_DEFENCE * rough(postTile, 'infantry'), 5);
    // Now medieval upgrades are open.
    g.handle(HUMAN, { type: 'research', item: 'castles' });
    expect(me.research?.item).toBe('castles');
  });

  it('horse relays make riders faster', () => {
    const travel = (relays: boolean) => {
      const { g, me } = solo(8);
      if (relays) me.done.add('relays');
      run(g, 5);
      const rome = g.players.find((p) => p && p.name === 'Rome')!;
      // An outpost of ours far from the capital, out of sight, that Rome quietly takes.
      let far = -1;
      for (let t = 0; t < map.size && far < 0; t++) {
        if (map.isLand(t) && g.owner[t] === 0 && Math.abs(map.dist(t, me.capital) - 45) < 1) far = t;
      }
      g.claimTile(far, HUMAN);
      g.step();
      g.claimTile(far, rome.id);
      for (let i = 0; i < 100 && !g.riders.some((x) => x.owner === HUMAN); i++) g.step();
      const r = g.riders.find((x) => x.owner === HUMAN)!;
      return r.arriveTick - r.departTick;
    };
    expect(travel(true)).toBeLessThan(travel(false) * 0.75);
  });
});

describe('generals', () => {
  it('each country has its famous general, announced at the start', () => {
    const { g } = solo(9);
    const byName = Object.fromEntries(g.players.filter((p) => p && p.kind === 'country').map((p) => [p.name, p.general?.name]));
    expect(byName).toEqual({ Rome: 'Julius Caesar', Macedon: 'Alexander the Great', Britannia: 'Richard the Lionheart' });
    expect(g.playerInfo().find((p) => p.name === 'Rome')?.general).toBe('Julius Caesar');
    g.step();
    const news = g.knowledge.get(HUMAN)!.allReports.map((r) => r.text).join(' ');
    expect(news).toContain('Alexander the Great (Macedon)');
    expect(g.playerInfo().find((p) => p.name === 'Macedon')?.tactic).toContain('Hammer and anvil');
  });

  it('generals play their style: Caesar garrisons, Alexander rides, everyone researches', () => {
    const g = new Game(map, { seed: 12, human: false });
    const used = new Map<string, Set<UnitType>>();
    const orig = g.startAttack.bind(g);
    g.startAttack = (id, tile, ratio, unit = 'infantry', expect) => {
      const p = g.players[id];
      if (p.kind === 'country') {
        if (!used.has(p.name)) used.set(p.name, new Set());
        used.get(p.name)!.add(unit);
      }
      orig(id, tile, ratio, unit, expect);
    };
    run(g, 6000); // 10 minutes
    const by = (name: string) => g.players.find((p) => p && p.name === name)!;
    const rome = by('Rome'), mac = by('Macedon'), brit = by('Britannia');
    if (rome.alive) expect(rome.counts.garrison + rome.done.size).toBeGreaterThan(0);
    if (mac.alive) expect(used.get('Macedon')?.has('cavalry')).toBe(true);
    const alive = [rome, mac, brit].filter((p) => p.alive);
    expect(alive.length).toBeGreaterThan(0);
    expect(alive.some((p) => p.done.size > 0)).toBe(true);
  }, 60000);
});

describe('spearhead marches', () => {
  it('an attack drives a column toward the spot it was sent to', () => {
    const { g, me } = solo(10);
    run(g, 5);
    // Send a march at empty land far to the east of our capital.
    const cx = map.x(me.capital), cy = map.y(me.capital);
    let target = -1;
    for (let dx = 40; dx > 10 && target < 0; dx--) {
      const t = map.tile(cx + dx, cy);
      if (map.isLand(t) && g.owner[t] === 0) target = t;
    }
    const border = borderTileOf(g, me, 'wild');
    me.troops = 60000; // still marching when we look at the screen below
    g.handle(HUMAN, { type: 'attack', tile: target, ratio: 0.5 });
    expect(border).toBeGreaterThanOrEqual(0);
    const a = g.attacksBy(HUMAN)[0];
    const startD = map.dist(me.capital, target);
    run(g, 80); // marches are slow (halved 13 Dec): 8 s
    // The head of the march has covered most of the way, far more than the march widened.
    expect(a.tip).toBeGreaterThanOrEqual(0);
    expect(map.dist(a.tip, target)).toBeLessThan(startD * 0.6);
    const view = viewFor(g, HUMAN);
    expect(view.me.attacks[0].tip).toBe(a.tip);
  });
});

describe('ground', () => {
  it('forests, hills and mountains cost attackers more, cavalry most of all', () => {
    const { g } = solo(11);
    const enemy = g.players.find((p) => p && p.kind === 'country')!;
    let hill = -1, plain = -1;
    for (let t = 0; t < map.size && (hill < 0 || plain < 0); t++) {
      if (!map.isLand(t) || g.owner[t] !== 0) continue;
      if (hill < 0 && map.ground[t] === GROUND.HILLS) hill = t;
      if (plain < 0 && map.ground[t] === GROUND.PLAINS) plain = t;
    }
    expect(hill).toBeGreaterThanOrEqual(0);
    expect(plain).toBeGreaterThanOrEqual(0);
    const at = (t: number, u: UnitType) => g.defenceAt(t, 0, u, enemy).mult;
    expect(at(hill, 'infantry')).toBeGreaterThan(at(plain, 'infantry'));
    expect(at(hill, 'cavalry') / at(plain, 'cavalry')).toBeGreaterThan(at(hill, 'infantry') / at(plain, 'infantry'));
  });
});

describe('match clock', () => {
  it('no map has a clock: a match ends only when a realm holds 80% (Cindy, 13 Dec)', () => {
    expect(Object.keys(MATCH_MINUTES)).toEqual([]);
    expect(DEFAULT_MATCH_MINUTES).toBe(0);
    expect(new Game(map, { seed: 1, human: true }).endTick).toBe(-1);
    expect(viewFor(new Game(map, { seed: 1, human: true }), HUMAN).endTick).toBeUndefined();
  });

  it('a clock, if a mode ever sets one, ends with the biggest realm winning and play can go on', () => {
    const g = new Game(map, { seed: 23, human: true, minutes: 1.5 });
    g.handle(HUMAN, { type: 'spawn', tile: at(47, 2) });
    expect(g.endTick).toBe(900);
    run(g, 300);
    expect(g.knowledge.get(HUMAN)!.allReports.some((r) => r.text.startsWith('One minute left'))).toBe(true);
    expect(viewFor(g, HUMAN).endTick).toBe(900);
    run(g, 700);
    expect(g.phase).toBe('ended');
    expect(g.tick).toBe(900);
    expect(g.result?.reason).toBe('time');
    const biggest = g.players.filter((p) => p && p.alive).sort((a, b) => b.tiles - a.tiles)[0];
    expect(g.result?.winner).toBe(biggest.id);
    expect(viewFor(g, HUMAN).result?.reason).toBe('time');
    // Anyone still standing may play on after the clock, winner or not.
    g.keepPlaying(HUMAN);
    expect(g.phase).toBe('playing');
    run(g, 10);
    expect(g.tick).toBe(910);
  });
});

describe('orders', () => {
  it('a second click with the same troops turns the march toward the new spot', () => {
    const { g, me } = solo(21);
    run(g, 5);
    const cx = map.x(me.capital), cy = map.y(me.capital);
    const wildAt = (dx: number) => {
      for (let d = dx; Math.abs(d) > 8; d -= Math.sign(dx)) {
        const t = map.tile(cx + d, cy);
        if (map.isLand(t) && g.owner[t] === 0) return t;
      }
      return -1;
    };
    const east = wildAt(40), west = wildAt(-40);
    expect(east).toBeGreaterThanOrEqual(0);
    expect(west).toBeGreaterThanOrEqual(0);
    g.handle(HUMAN, { type: 'attack', tile: east, ratio: 0.5, expect: 0 });
    run(g, 10);
    g.handle(HUMAN, { type: 'attack', tile: west, ratio: 0.2, expect: 0 });
    const a = g.attacksBy(HUMAN);
    expect(a.length).toBe(1);
    expect(a[0].focus).toBe(west);
    let westTaken = 0;
    const orig = g.claimTile.bind(g);
    g.claimTile = (t, o) => { if (o === HUMAN && map.x(t) < cx - 4) westTaken++; orig(t, o); };
    run(g, 40);
    expect(westTaken).toBeGreaterThan(50);
  });

  it('a march can be pulled back: it stops and most of its troops come home', () => {
    const { g, me } = solo(23);
    run(g, 5);
    const target = borderTileOf(g, me, 'wild');
    g.handle(HUMAN, { type: 'attack', tile: target, ratio: 0.5, expect: 0 });
    run(g, 3);
    const [a] = g.attacksBy(HUMAN);
    expect(a).toBeTruthy();
    const before = me.troops, marching = a.troops;
    g.handle(2, { type: 'retreat', attack: a.id }); // someone else's march: ignored
    expect(g.attacksBy(HUMAN).length).toBe(1);
    g.handle(HUMAN, { type: 'retreat', attack: a.id });
    expect(g.attacksBy(HUMAN).length).toBe(0);
    expect(me.troops).toBeCloseTo(before + Math.floor(marching * RETREAT_KEEP), 5);
  });

  it('an order goes against the owner the player saw, never one it could not know about', () => {
    const { g, me } = solo(22);
    run(g, 5);
    // A country tile, while our screen says the land there is empty.
    const rome = g.players.find((p) => p && p.name === 'Rome')!;
    let romeTile = -1;
    for (let t = 0; t < map.size && romeTile < 0; t++) if (g.owner[t] === rome.id) romeTile = t;
    const troops = me.troops;
    g.handle(HUMAN, { type: 'attack', tile: romeTile, ratio: 0.5, expect: 0 });
    for (const a of g.attacksBy(HUMAN)) expect(a.target).toBe(0); // settles empty land, never marches on Rome
    // And an order against a country we believe is there goes against that country only.
    g.handle(HUMAN, { type: 'attack', tile: romeTile, ratio: 0.5, expect: rome.id });
    expect(g.attacksBy(HUMAN).some((a) => a.target !== 0 && a.target !== rome.id)).toBe(false);
    expect(me.troops).toBeLessThan(troops);
  });
});

describe('intents from the network', () => {
  it('bad troop types, buildings, research and tiles are ignored without breaking the game', () => {
    const { g } = solo(11);
    run(g, 5);
    const bad = [
      { type: 'attack', tile: 5, ratio: 0.5, unit: 'dragons' },
      { type: 'attack', tile: -3, ratio: 0.5 },
      { type: 'attack', tile: 1.5, ratio: 0.5 },
      { type: 'attack', tile: 100, ratio: NaN },
      { type: 'build', tile: 100, building: 'castle' },
      { type: 'build', tile: 100, building: 'constructor' },
      { type: 'research', item: 'gunpowder' },
      { type: 'research', item: 'toString' },
      { type: 'scout', tile: 1e12 },
      { type: 'post', tile: 100, ratio: Infinity },
      { type: 'recall', post: 999 },
      // Names every object answers to must not reach the rules (on our own land, where building is allowed).
      { type: 'build', tile: g.players[HUMAN].capital, building: 'toString' },
      { type: 'build', tile: g.players[HUMAN].capital, building: '__proto__' },
      { type: 'attack', tile: 100, ratio: 0.5, unit: 'constructor' },
      { type: 'research', item: 'valueOf' },
    ];
    for (const intent of bad) expect(() => g.handle(HUMAN, intent as never)).not.toThrow();
    expect(() => run(g, 20)).not.toThrow();
    expect(Number.isFinite(g.players[HUMAN].gold)).toBe(true);
    expect(Number.isFinite(g.players[HUMAN].troops)).toBe(true);
    expect(g.attacksBy(HUMAN).length).toBe(0);
    expect(g.players[HUMAN].research).toBeNull();
  });

  it('countries leave a new player alone during the peace at the start, even with old news', () => {
    // Starts next to Rome and next to Britannia, the worst places to be (the playtest saw
    // Britannia break the peace in 3 of 8 matches, by marching on land it thought was empty).
    for (const [seed, lat, lon] of [[13, 44.3, 11.0], [14, 49.3, 0.2], [15, 50.8, 2.4], [16, 44.3, 11.0], [17, 49.3, 0.2], [18, 43.5, 4.5]]) {
      const g = new Game(map, { seed, human: true });
      g.handle(HUMAN, { type: 'spawn', tile: at(lat, lon) });
      const lost: string[] = [];
      const orig = g.claimTile.bind(g);
      g.claimTile = (t, newOwner) => {
        if (g.owner[t] === HUMAN && newOwner !== HUMAN && g.players[newOwner]?.kind !== 'human') lost.push(`${g.players[newOwner].name} at ${g.tick}`);
        orig(t, newOwner);
      };
      // We keep growing toward them, like a busy player.
      for (let i = 0; i < 1195; i++) {
        if (i % 25 === 3 && !g.attacksBy(HUMAN).length) {
          const t = borderTileOf(g, g.players[HUMAN], 'wild');
          if (t >= 0) g.handle(HUMAN, { type: 'attack', tile: t, ratio: 0.4, expect: 0 });
        }
        g.step();
      }
      expect(lost.slice(0, 3), `seed ${seed}`).toEqual([]);
    }
  });
});
