/** Every tunable number in one place. One tick = 100 ms. */
import type { BuildingType, ResearchId, UnitType } from './protocol';

export const TICKS_PER_SECOND = 10;
export const TICK_MS = 1000 / TICKS_PER_SECOND;

export const WIN_SHARE = 0.8;
/**
 * Match clock per map. Cindy, 13 Dec 2026 (09:37): no clock on any map; a match ends only when a
 * realm holds 80% (play can go on after). The clock stays available for tests and later modes.
 */
export const MATCH_MINUTES: Record<string, number> = {};
/** Clock for maps not listed above (0 = no clock). */
export const DEFAULT_MATCH_MINUTES = 0;
/** Minutes before the end when everyone gets a warning. */
export const TIME_WARNINGS = [5, 1];

// Pace, 13 Dec 2026: Cindy found the game too fast with gold too easy, and picked an OpenFront-like
// pace (numbers measured against her OpenFront match): little starting gold, gold income a third of
// before, slower troop regrowth, empty land three times dearer. tests/pace.test.ts measures it.
export const START_TROOPS = 8000;
export const START_GOLD = 300;
export const TRIBE_START_TROOPS = 900;
export const SPAWN_RADIUS = 4;
export const TRIBE_SPAWN_RADIUS = 3;
/** Players may not start this close to a country's home (tiles). */
export const MIN_SPAWN_GAP = 20;
/** AI countries and tribes leave human players alone this long at the start, on Hard (see DIFFICULTY). */
export const PEACE_SECONDS = 120;

/**
 * Difficulty (Cindy, 13 Dec 2026: computer countries were unbeatable; she asked for a setting).
 * Only computer countries change. As in OpenFront, easier levels give them a smaller troop cap,
 * slower regrowth and a smaller start; they also think less often, leave people alone longer, do
 * not gang up on one person, and do not answer every march at once with a bigger one.
 */
export type Difficulty = 'easy' | 'normal' | 'hard';
export interface DifficultyStats {
  name: string;
  cap: number; // computer countries' troop cap, times a person's
  growth: number; // their troop regrowth, times a person's
  start: number; // their starting troops, times a person's
  thinkTicks: number; // how often they decide what to do
  peaceSeconds: number; // they leave people alone this long at the start
  warsOnPerson: number; // at most this many computer countries march on one person at a time
  counter: boolean; // they see a march on their land and answer with a bigger one
  oddsMax: number; // worst odds a person's march can face against a computer country
}
export const DIFFICULTY: Record<Difficulty, DifficultyStats> = {
  easy: { name: 'Easy', cap: 0.55, growth: 0.6, start: 0.75, thinkTicks: 40, peaceSeconds: 300, warsOnPerson: 1, counter: false, oddsMax: 1.2 },
  normal: { name: 'Normal', cap: 0.75, growth: 0.8, start: 1, thinkTicks: 30, peaceSeconds: 180, warsOnPerson: 2, counter: false, oddsMax: 1.5 },
  hard: { name: 'Hard', cap: 1, growth: 1, start: 1, thinkTicks: 20, peaceSeconds: PEACE_SECONDS, warsOnPerson: 99, counter: true, oddsMax: 2 },
};
export const DEFAULT_DIFFICULTY: Difficulty = 'normal';

export const TRIBE_STRENGTH = 0.3; // share of a normal troop cap
export const TRIBE_GROWTH = 0.45;

export function troopCap(tiles: number, cities: number, tribe: boolean, bonus = 1): number {
  const cap = (8000 + 400 * Math.pow(Math.max(tiles, 1), 0.6) + CITY_TROOPS * cities) * bonus;
  return tribe ? cap * TRIBE_STRENGTH : cap;
}
/** Troops gained per second. Fastest around half the cap. */
export function troopGrowth(troops: number, cap: number, tribe: boolean): number {
  const g = (32 + troops * 0.052) * Math.max(0, 1 - troops / cap);
  return tribe ? g * TRIBE_GROWTH : g;
}
export function goldIncome(tiles: number, cities: number, bonus = 1): number {
  return ((25 + 2 * Math.sqrt(tiles) + CITY_GOLD * cities) * bonus) / 3;
}

export const CITY_TROOPS = 9000;
export const CITY_GOLD = 25;
/** Share of the loser's gold taken when you capture one of their cities. */
export const CITY_PLUNDER = 0.25;
export const BUILDING_GAP = 4;

/** Gold cost of the next building of a type, given how many you own. */
export function buildingCost(type: BuildingType, owned: number): number {
  switch (type) {
    case 'city': return Math.min(20000, 800 * Math.pow(2, owned)); // capital counts: first new city 1600
    case 'tower': return Math.min(4000, 400 + 400 * owned);
    case 'garrison': return Math.min(4000, 600 + 500 * owned);
    case 'stables': return 1500;
    case 'workshop': return 2500;
    case 'port': return Math.min(5000, 1500 + 1000 * owned);
  }
}
/** Stables and workshops: one is enough (if it is captured, build another). */
export const ONE_ONLY: BuildingType[] = ['stables', 'workshop'];

/** Land near a garrison or city is harder to take. Multiplies the attacker's losses. */
export const GARRISON_RADIUS = 7;
export const GARRISON_DEFENCE = 1.8;
export const CITY_RADIUS = 4;
export const CITY_DEFENCE = 1.4;
export const WALLS_BONUS = 0.4; // Stone walls upgrade: added to garrison and city defence
export const CASTLE_BONUS = 0.5; // Castles upgrade: added to garrison defence, and +3 radius

/** Live sight radius in tiles (one tile is about 8 km). */
export const CAPITAL_SIGHT = 22;
export const TOWER_SIGHT = 16;
export const SIGNAL_TOWER_SIGHT = 20; // medieval watchtowers
/** Your own attacks reveal this many tiles around each tile they take. */
export const ATTACK_REVEAL = 2;

/** Attacks. */
export const WILD_COST = 30; // troops lost per empty tile
export const ATTACK_LOSS = 1.6; // attacker loss per tile, times defender troops per tile
/** Base loss per tile when taking someone's land, as a share of WILD_COST (before odds and forts). */
export const HELD_BASE = 0.3;
export const TRIBE_DEFENCE = 0.45; // tribes are easier to attack
/**
 * March speed (tiles per tick grow with the square root of the front). Halved on 13 Dec 2026
 * (Cindy: there is only so fast you can react and click; she picked "marches move slower").
 */
export const WILD_SPEED = 0.3;
export const ENEMY_SPEED = 0.125;
export const MAX_TILES_PER_TICK = 60;
/**
 * Odds (as in OpenFront): against a realm, the attacker's losses per tile are multiplied by
 * (defender's troops / troops in the march), kept between ODDS_MIN and ODDS_MAX. A big army falls
 * on a small realm cheaply; a small march into a big realm bleeds.
 */
export const ODDS_MIN = 0.5;
export const ODDS_MAX = 2;
/** A march that outnumbers the defender moves faster (up to RUSH_MAX), a much smaller one slower. */
export const RUSH_MIN = 0.67;
export const RUSH_MAX = 2.5;
/** Share of a march's remaining troops that come home when it is pulled back. */
export const RETREAT_KEEP = 0.8;

/**
 * Ships (Cindy, 13 Dec 2026: crossing the sea needs a port, and ships sail anywhere from it, as in
 * OpenFront). A ship carries troops from a port to the coast nearest the spot clicked, then they
 * march inland. Landing is costly, as in Hearts of Iron (landing troops fight at a disadvantage).
 */
export const MAX_SHIPS = 3; // ships at sea at once, per realm (OpenFront: 3)
export const SHIP_SPEED = 3; // sea tiles per second
export const SHIP_MIN_TROOPS = 50;
/** A ship lands on the coast nearest the spot clicked, at most this many tiles from it. */
export const LANDING_RADIUS = 12;
/** Taking the beach costs this many times what a tile normally costs. */
export const LANDING_LOSS = 2;
/**
 * Spearhead marches: how hard an attack pulls toward the spot you clicked (per tile of distance).
 * Kept low against COMPACT_*, so a march advances as a broad wedge, not a thin snaking strip
 * (13 Dec 2026: was 0.45 with 0.5/0.35, which left strips about 9 times longer than wide).
 */
export const SPEARHEAD_PULL = 0.25;
/** How much a march prefers tiles our land already wraps around (keeps conquests compact). */
export const COMPACT_ORTHO = 1.5;
export const COMPACT_DIAG = 0.8;
/** Randomness in which tile a march takes next (ragged but natural borders). */
export const MARCH_JITTER = 0.6;

/** News. */
export const RIDER_SPEED = 6; // tiles per second
export const NOTICE_TICKS = 10; // time before a rider sets off
export const RIDER_COOLDOWN_TICKS = 80; // one rider per area this often
export const NEWS_CELL = 20; // news is grouped by areas of this many tiles
export const RIDER_SIGHT = 20; // a rider describes the land within this many tiles of where it set off
export const TOWER_ALARM_COOLDOWN_TICKS = 100;
export const MAX_REPORTS = 60;

/** Troop types. One troop pool; each order picks a type. */
export interface UnitStats {
  name: string; medieval: string;
  speed: number; // times the normal march speed
  loss: number; // times the normal troop loss per tile
  fort: number; // how much of garrison and city defence still applies (1 = all)
  goldPer1000: number; // gold paid per 1000 troops sent
  needs: BuildingType | null;
}
export const UNITS: Record<UnitType, UnitStats> = {
  infantry: { name: 'Infantry', medieval: 'Men-at-arms', speed: 1, loss: 1, fort: 1, goldPer1000: 0, needs: null },
  archers: { name: 'Archers', medieval: 'Crossbowmen', speed: 1, loss: 1, fort: 1, goldPer1000: 0, needs: null },
  cavalry: { name: 'Cavalry', medieval: 'Knights', speed: 2.2, loss: 1.25, fort: 1.6, goldPer1000: 35, needs: 'stables' },
  siege: { name: 'Siege', medieval: 'Trebuchets', speed: 0.55, loss: 1.15, fort: 0.25, goldPer1000: 30, needs: 'workshop' },
  scouts: { name: 'Scouts', medieval: 'Fast scouts', speed: 1, loss: 1, fort: 1, goldPer1000: 0, needs: null },
};
/** Medieval troops: men-at-arms lose fewer troops, knights ride faster, trebuchets ignore more walls. */
export const MEDIEVAL_INFANTRY_LOSS = 0.85;
export const MEDIEVAL_CAVALRY_SPEED = 2.6;
export const MEDIEVAL_SIEGE_FORT = 0.12;
/** Cavalry and siege struggle in rough country (when the map has terrain). */
/** Share of a fast unit's extra speed it keeps when taking land someone defends. */
export const HELD_LAND_SPEED = 0.35;
export const ROUGH_LOSS: Record<UnitType, number> = { infantry: 1.15, archers: 1.15, cavalry: 1.6, siege: 1.4, scouts: 1 };

/** Archer guard posts: troops you park on your own border. */
export const MAX_POSTS = 4;
export const MIN_POST_TROOPS = 200;
export const POST_RADIUS = 6;
export const POST_DEFENCE = 2; // attacker losses near a post
export const CROSSBOW_DEFENCE = 2.4; // medieval
export const LONGBOW_BONUS = 0.6; // Longbows upgrade: added to post defence, and +2 radius

/** Scouts: a small party that rides into the fog and shows the land around it live. */
export const MAX_SCOUTS = 3;
export const SCOUT_GOLD = 60;
export const SCOUT_TROOPS = 100;
export const SCOUT_SPEED = 4; // tiles per second
export const FAST_SCOUT_SPEED = 6;
export const SCOUT_SIGHT = 7;
export const FAST_SCOUT_SIGHT = 9;
export const SCOUT_LINGER_TICKS = 150; // how long they watch once there
export const SCOUT_SIGHT_EVERY = 5; // ticks between sight updates while riding

/** Research: one button to reach the medieval era, and three upgrades per era. One at a time. */
/** after: the match minute from which it can be started. */
export interface ResearchStats { name: string; era: number; gold: number; seconds: number; text: string; after?: number }
/**
 * Technology comes late (Cindy, 13 Dec 2026: players should usually reach the medieval era around
 * minute 10). The era opens for research at minute 8 and takes 90 s; ancient upgrades fill the
 * first minutes, medieval upgrades follow the new era.
 */
export const RESEARCH: Record<ResearchId, ResearchStats> = {
  medieval: { name: 'Medieval era', era: 0, gold: 5000, seconds: 90, after: 8, text: 'Knights, crossbows, trebuchets and signal towers. More gold and troops.' },
  iron: { name: 'Iron weapons', era: 0, gold: 2500, seconds: 45, text: 'Our attacks lose 20% fewer troops.' },
  relays: { name: 'Horse relays', era: 0, gold: 2000, seconds: 45, text: 'Our riders bring news 60% faster.' },
  walls: { name: 'Stone walls', era: 0, gold: 2500, seconds: 45, text: 'Cities and garrisons defend harder.' },
  castles: { name: 'Castles', era: 1, gold: 5000, seconds: 60, text: 'Garrisons become castles: stronger, and guard a wider area.' },
  pigeons: { name: 'Carrier pigeons', era: 1, gold: 4000, seconds: 60, text: 'News from land near our cities arrives at once.' },
  longbows: { name: 'Longbows', era: 1, gold: 4000, seconds: 60, text: 'Archer posts defend harder and cover more land.' },
};
export const IRON_LOSS = 0.8;
export const RELAY_SPEED = 1.6;
export const PIGEON_RANGE = 14; // tiles from one of our cities
export const MEDIEVAL_GOLD = 1.25;
export const MEDIEVAL_CAP = 1.15;
/** Medieval signal towers: news of an attack near one reaches the capital at once, as a short alarm. */
export const SIGNAL_RANGE = 24;
