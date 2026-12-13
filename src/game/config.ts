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

// Pace, income and attack flow copy OpenFront (Cindy, 13 Dec 2026, 13:14: "as closely as possible").
// Numbers come from OpenFront's own code, v0.37.5 (the version she played). Troop numbers are
// OpenFront's as shown on its screen (its code keeps them 10 times bigger). Our tiles are bigger than
// OpenFront's, so each of ours stands for several of theirs (see OF_LAND); every formula that
// counts tiles uses that. tests/pace.test.ts measures the result against her recorded match.

/**
 * Land tiles of the matching OpenFront map. One of our tiles stands for OF_LAND / (our land tiles)
 * of OpenFront's, so troop caps, losses and speeds come out as on that map.
 */
export const OF_LAND: Record<string, number> = {
  europe: 2_345_907, // OpenFront "Europe"
  world: 620_903, // "World"
  mediterranean: 2_644_620, // "Mare Nostrum"
  mideast: 3_449_078, // "Middle East"
  seasia: 977_094, // "Southeast Asia"
};

export const START_TROOPS = 2500; // OpenFront: 25,000 in its code
export const START_GOLD = 0;
export const TRIBE_START_TROOPS = 1000;
export const SPAWN_RADIUS = 2;
export const TRIBE_SPAWN_RADIUS = 3;
/** Players may not start this close to a country's home (tiles). */
export const MIN_SPAWN_GAP = 20;
/** AI countries and tribes leave human players alone this long at the start, on Hard (see DIFFICULTY). */
export const PEACE_SECONDS = 120;

/**
 * Difficulty (Cindy, 13 Dec 2026: computer countries were unbeatable; she asked for a setting).
 * Only computer countries change. Troop cap, regrowth and start are OpenFront's Easy / Medium /
 * Hard nations; they also think less often, leave people alone longer, do not gang up on one
 * person, and do not answer every march at once with a bigger one.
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
  easy: { name: 'Easy', cap: 0.5, growth: 0.9, start: 0.5, thinkTicks: 40, peaceSeconds: 300, warsOnPerson: 1, counter: false, oddsMax: 2 },
  normal: { name: 'Normal', cap: 0.75, growth: 0.95, start: 0.75, thinkTicks: 30, peaceSeconds: 180, warsOnPerson: 2, counter: false, oddsMax: 2 },
  hard: { name: 'Hard', cap: 1, growth: 1, start: 1, thinkTicks: 20, peaceSeconds: PEACE_SECONDS, warsOnPerson: 99, counter: true, oddsMax: 2 },
};
export const DEFAULT_DIFFICULTY: Difficulty = 'normal';

/** Tribes (OpenFront's bots): a third of the troop cap, half the regrowth and half the gold. */
export const TRIBE_STRENGTH = 1 / 3;
export const TRIBE_GROWTH = 0.5;

/**
 * Troop cap (OpenFront): grows with land to the power 0.6, plus CITY_TROOPS for each city.
 * ofTiles = our tiles times the map's scale (see OF_LAND). The capital's own city adds nothing.
 */
export function troopCap(ofTiles: number, cities: number, tribe: boolean, bonus = 1): number {
  const cap = (0.2 * (Math.pow(Math.max(ofTiles, 1), 0.6) * 1000 + 50000) + CITY_TROOPS * cities) * bonus;
  return tribe ? cap * TRIBE_STRENGTH : cap;
}
/** Troops gained per second (OpenFront). Fastest well below the cap; nothing at the cap. */
export function troopGrowth(troops: number, cap: number, tribe: boolean): number {
  const t = Math.max(0, troops);
  const g = (10 + Math.pow(t * 10, 0.73) / 4) * Math.max(0, 1 - t / cap);
  return tribe ? g * TRIBE_GROWTH : g;
}
/** Gold per second (OpenFront): the same for every realm, whatever its size. */
export function goldIncome(tribe: boolean, bonus = 1): number {
  return (tribe ? 500 : 1000) * bonus;
}

export const CITY_TROOPS = 25000; // OpenFront: 250,000 in its code
/**
 * Whoever takes a realm's last tile takes its treasury (OpenFront): all of a computer realm's
 * gold, half of a person's.
 */
export const LOOT_PERSON = 0.5;
export const BUILDING_GAP = 4;

/**
 * Gold cost of the next building of a type, given how many you own (the capital's own city does
 * not count). City and port as in OpenFront; garrison = OpenFront's defense post.
 */
export function buildingCost(type: BuildingType, owned: number): number {
  switch (type) {
    case 'city': return Math.min(1_000_000, 125_000 * Math.pow(2, owned));
    case 'port': return Math.min(1_000_000, 125_000 * Math.pow(2, owned));
    case 'garrison': return Math.min(250_000, 50_000 + 50_000 * owned);
    case 'tower': return Math.min(150_000, 25_000 + 25_000 * owned);
    case 'stables': return 125_000;
    case 'workshop': return 200_000;
  }
}
/** Stables and workshops: one is enough (if it is captured, build another). */
export const ONE_ONLY: BuildingType[] = ['stables', 'workshop'];

/**
 * Land near a garrison (OpenFront's defense post: attackers lose 5 times the troops and move 3 times
 * slower) or a city is harder to take. Multiplies the attacker's losses.
 */
export const GARRISON_RADIUS = 7;
export const GARRISON_DEFENCE = 5;
export const GARRISON_SLOW = 3;
export const CITY_RADIUS = 4;
export const CITY_DEFENCE = 1.4;
export const WALLS_BONUS = 1; // Stone walls upgrade: added to garrison defence (city defence gets WALLS_CITY)
export const WALLS_CITY = 0.4;
export const CASTLE_BONUS = 1.5; // Castles upgrade: added to garrison defence, and +3 radius

/** Live sight radius in tiles (one tile is about 8 km). */
export const CAPITAL_SIGHT = 22;
export const TOWER_SIGHT = 16;
export const SIGNAL_TOWER_SIGHT = 20; // medieval watchtowers
/** Your own attacks reveal this many tiles around each tile they take. */
export const ATTACK_REVEAL = 2;

/**
 * Attacks, as in OpenFront. Each tile has a "bloodiness" (attacker losses) and a cost (time). Every
 * tick an attack takes tiles until their costs fill one tick; the cost of a tile is divided by the
 * length of the front, so a long front moves fast.
 */
export const TERRAIN = {
  plains: { mag: 80, cost: 16.5 },
  highland: { mag: 100, cost: 20 }, // our hills and forest
  mountain: { mag: 120, cost: 25 },
};
/** Empty land: attackers lose mag / 50 troops per OpenFront tile (tribes mag / 100). */
export const WILD_LOSS = 1 / 50;
export const TRIBE_WILD_LOSS = 1 / 100;
/** Empty land speed: clamp(WILD_COST_SCALE * cost / troops, WILD_MIN, WILD_MAX) / (2 * front). */
export const WILD_COST_SCALE = 200;
export const WILD_MIN = 5;
export const WILD_MAX = 100;
/** Countries and people lose 30% fewer troops on tribal land. */
export const TRIBE_TARGET_LOSS = 0.7;
/**
 * Odds: attacker losses grow with defender troops / attack troops, kept between ODDS_MIN and
 * ODDS_MAX. Loss per tile = mag * odds * (LOSS_BASE * big-realm bonuses * scale + LOSS_DENSITY *
 * defender troops per tile).
 */
export const ODDS_MIN = 0.6;
export const ODDS_MAX = 2;
export const LOSS_BASE = 0.0463;
export const LOSS_DENSITY = 0.0039;
/** Speed against a realm: clamp(odds, 0.82, 7.5) * clamp(odds / 20, 1, 50) / 8.55 of a tile's cost. */
export const SPEED_ODDS_MIN = 0.82;
export const SPEED_ODDS_MAX = 7.5;
export const SPEED_DIVISOR = 8.55;
/** Big realms attack and are attacked more cheaply and faster (OpenFront's large-territory bonus). */
export const LARGE_MIDPOINT = 300_000; // OpenFront tiles
export const LARGE_STEEPNESS = 2.5;
export const LARGE_ATTACKER_DEPTH = 0.7;
export const LARGE_DEFENDER_DEPTH = 0.3;
export const LARGE_ATTACKER_SPEED_DEPTH = 0.73;
/** A realm left with fewer than this many OpenFront tiles falls whole to the attack. */
export const INSTANT_CONQUEST = 100;
/** Pockets of land cut off from the rest are checked this often (ticks) and fall to the encircler. */
export const CLUSTER_TICKS = 20;
/**
 * Which front tile an attack takes next (OpenFront): tiles our land already wraps around go first,
 * hills and mountains later, with a little chance. FRONT_LEAN adds a pull toward the spot clicked
 * (0 = OpenFront's whole-border front).
 */
export const FRONT_LEAN = 0;
/** Safety limit on tiles one attack takes in one tick. */
export const MAX_TILES_PER_TICK = 400;
/** Share of a march's troops that come home when it is pulled back from a realm (all from empty land). */
export const RETREAT_KEEP = 0.75;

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
  cavalry: { name: 'Cavalry', medieval: 'Knights', speed: 2.2, loss: 1.25, fort: 1.6, goldPer1000: 1000, needs: 'stables' },
  siege: { name: 'Siege', medieval: 'Trebuchets', speed: 0.55, loss: 1.15, fort: 0.25, goldPer1000: 800, needs: 'workshop' },
  scouts: { name: 'Scouts', medieval: 'Fast scouts', speed: 1, loss: 1, fort: 1, goldPer1000: 0, needs: null },
};
/** Medieval troops: men-at-arms lose fewer troops, knights ride faster, trebuchets ignore more walls. */
export const MEDIEVAL_INFANTRY_LOSS = 0.85;
export const MEDIEVAL_CAVALRY_SPEED = 2.6;
export const MEDIEVAL_SIEGE_FORT = 0.12;
/** Cavalry and siege struggle in rough country (when the map has terrain). */
/** Share of a fast unit's extra speed it keeps when taking land someone defends. */
export const HELD_LAND_SPEED = 0.35;
/** Extra losses in hills, forest and mountains, on top of the terrain's own (cavalry and siege struggle there). */
export const ROUGH_UNIT: Record<UnitType, number> = { infantry: 1, archers: 1, cavalry: 1.4, siege: 1.2, scouts: 1 };

/** Archer guard posts: troops you park on your own border. */
export const MAX_POSTS = 4;
export const MIN_POST_TROOPS = 200;
export const POST_RADIUS = 6;
export const POST_DEFENCE = 2; // attacker losses near a post
export const CROSSBOW_DEFENCE = 2.4; // medieval
export const LONGBOW_BONUS = 0.6; // Longbows upgrade: added to post defence, and +2 radius

/** Scouts: a small party that rides into the fog and shows the land around it live. */
export const MAX_SCOUTS = 3;
export const SCOUT_GOLD = 5000;
export const SCOUT_TROOPS = 100;
export const SCOUT_SPEED = 4; // tiles per second
export const FAST_SCOUT_SPEED = 6;
export const SCOUT_SIGHT = 7;
export const FAST_SCOUT_SIGHT = 9;
export const SCOUT_LINGER_TICKS = 150; // how long they watch once there
export const SCOUT_SIGHT_EVERY = 5; // ticks between sight updates while riding

/** Research: one button to reach the medieval era, and three upgrades per era. One at a time. */
/** after: an optional match minute from which it can be started (none use it now). */
export interface ResearchStats { name: string; era: number; gold: number; seconds: number; text: string; after?: number }
/**
 * Technology comes late. Cindy (13 Dec 2026): a realm advances to the medieval era whenever it can
 * pay for it, with no fixed minute. 400K gold is about 6.7 minutes of OpenFront's 1,000 a second, so
 * nobody gets there before minute 5 or 6 without taking gold from fallen realms; on Europe Normal the
 * test players reach it at about minute 5.5 (steady) to 7 (casual), countries at 6 to 8.
 */
export const RESEARCH: Record<ResearchId, ResearchStats> = {
  medieval: { name: 'Medieval era', era: 0, gold: 400_000, seconds: 60, text: 'Knights, crossbows, trebuchets and signal towers. More gold and troops.' },
  iron: { name: 'Iron weapons', era: 0, gold: 150_000, seconds: 40, text: 'Our attacks lose 20% fewer troops.' },
  relays: { name: 'Horse relays', era: 0, gold: 100_000, seconds: 40, text: 'Our riders bring news 60% faster.' },
  walls: { name: 'Stone walls', era: 0, gold: 150_000, seconds: 40, text: 'Cities and garrisons defend harder.' },
  castles: { name: 'Castles', era: 1, gold: 300_000, seconds: 45, text: 'Garrisons become castles: stronger, and guard a wider area.' },
  pigeons: { name: 'Carrier pigeons', era: 1, gold: 200_000, seconds: 45, text: 'News from land near our cities arrives at once.' },
  longbows: { name: 'Longbows', era: 1, gold: 200_000, seconds: 45, text: 'Archer posts defend harder and cover more land.' },
};
export const IRON_LOSS = 0.8;
export const RELAY_SPEED = 1.6;
export const PIGEON_RANGE = 14; // tiles from one of our cities
export const MEDIEVAL_GOLD = 1.25;
export const MEDIEVAL_CAP = 1.15;
/** Medieval signal towers: news of an attack near one reaches the capital at once, as a short alarm. */
export const SIGNAL_RANGE = 24;
