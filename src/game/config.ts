/** Every tunable number in one place. One tick = 100 ms. */
export const TICKS_PER_SECOND = 10;
export const TICK_MS = 1000 / TICKS_PER_SECOND;

export const WIN_SHARE = 0.8;

export const START_TROOPS = 5000;
export const TRIBE_START_TROOPS = 1500;
export const SPAWN_RADIUS = 4;
export const TRIBE_SPAWN_RADIUS = 3;
/** Players may not start this close to a country's home (tiles). */
export const MIN_SPAWN_GAP = 20;

export const TRIBE_STRENGTH = 0.35; // share of a normal troop cap
export const TRIBE_GROWTH = 0.5;

export function troopCap(tiles: number, cities: number, tribe: boolean): number {
  const cap = 6000 + 300 * Math.pow(Math.max(tiles, 1), 0.6) + CITY_TROOPS * cities;
  return tribe ? cap * TRIBE_STRENGTH : cap;
}
/** Troops gained per second. Fastest around half the cap. */
export function troopGrowth(troops: number, cap: number, tribe: boolean): number {
  const g = (20 + troops * 0.05) * Math.max(0, 1 - troops / cap);
  return tribe ? g * TRIBE_GROWTH : g;
}
export function goldIncome(tiles: number, cities: number): number {
  return 10 + 1.2 * Math.sqrt(tiles) + CITY_GOLD * cities;
}

export const CITY_TROOPS = 10000;
export const CITY_GOLD = 20;
export function cityCost(owned: number): number {
  return Math.min(24000, 1500 * Math.pow(2, owned));
}
export function towerCost(owned: number): number {
  return Math.min(5000, 500 + 500 * owned);
}
export const BUILDING_GAP = 5;

/** Live sight radius in tiles (one tile is about 8 km). */
export const CAPITAL_SIGHT = 22;
export const TOWER_SIGHT = 16;
/** Your own attacks reveal this many tiles around each tile they take. */
export const ATTACK_REVEAL = 2;

/** Attacks. */
export const WILD_COST = 16; // troops lost per empty tile
export const ATTACK_LOSS = 1.6; // attacker loss per tile, times defender troops per tile
export const TRIBE_DEFENCE = 0.7; // tribes are easier to attack
export const WILD_SPEED = 0.6;
export const ENEMY_SPEED = 0.25;
export const MAX_TILES_PER_TICK = 60;

/** News. */
export const RIDER_SPEED = 6; // tiles per second
export const NOTICE_TICKS = 10; // time before a rider sets off
export const RIDER_COOLDOWN_TICKS = 80; // one rider per area this often
export const NEWS_CELL = 20; // news is grouped by areas of this many tiles
export const RIDER_SIGHT = 20; // a rider describes the land within this many tiles of where it set off
export const TOWER_ALARM_COOLDOWN_TICKS = 100;
export const MAX_REPORTS = 60;
