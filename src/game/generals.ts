import type { UnitType } from './protocol';

/**
 * Famous generals (decided by Cindy, 13 Dec 2026): each country AI copies a style, made of a few
 * traits and one signature tactic from the general's real history. It does not replay battles.
 * Countries without one play the standard AI.
 */
export type Signature = 'hammer-anvil' | 'fast-garrison' | 'deception' | 'raids' | 'counter-charge';

export interface General {
  name: string;
  /** One sentence the player reads in the news when the match starts. */
  tactic: string;
  signature: Signature;
  /** Share of the cap troops must reach before attacking a country (lower = bolder). */
  boldness: number;
  /** Share of troops sent per attack. */
  send: number;
  /** Times the normal march speed, per troop type. */
  speed: Partial<Record<UnitType, number>>;
  /** Times the normal rider speed (Genghis Khan's relay riders). */
  riderSpeed: number;
  /** Builds garrisons this often compared with the standard AI. */
  garrisons: number;
  /** Seconds between scouting parties (0 = only when needed). */
  scoutEvery: number;
  /** Favourite troop type for attacks once it is available. */
  favourite: UnitType;
}

export const GENERALS: Record<string, General> = {
  Macedon: {
    name: 'Alexander the Great',
    tactic: 'Hammer and anvil: he pins your border with one attack, then hits the side with cavalry.',
    signature: 'hammer-anvil', boldness: 0.6, send: 0.4, speed: { cavalry: 1.05 }, riderSpeed: 1,
    garrisons: 0.5, scoutEvery: 40, favourite: 'cavalry',
  },
  Rome: {
    name: 'Julius Caesar',
    tactic: 'Fast marches, then garrisons right behind the front to hold every gain.',
    signature: 'fast-garrison', boldness: 0.55, send: 0.45, speed: { infantry: 1.3 }, riderSpeed: 1,
    garrisons: 1.5, scoutEvery: 50, favourite: 'infantry',
  },
  China: {
    name: 'Sun Tzu',
    tactic: 'Deception: he scouts heavily and strikes where you have no watchtower.',
    signature: 'deception', boldness: 0.65, send: 0.45, speed: {}, riderSpeed: 1.2,
    garrisons: 1, scoutEvery: 14, favourite: 'infantry',
  },
  Mongols: {
    name: 'Genghis Khan',
    tactic: 'Relay riders bring his news faster; lightning cavalry raids on several fronts at once.',
    signature: 'raids', boldness: 0.45, send: 0.25, speed: { cavalry: 1.25 }, riderSpeed: 1.8,
    garrisons: 0.3, scoutEvery: 30, favourite: 'cavalry',
  },
  England: {
    name: 'Richard the Lionheart',
    tactic: 'Holds a solid line, then counter-charges when you overreach.',
    signature: 'counter-charge', boldness: 0.62, send: 0.5, speed: {}, riderSpeed: 1,
    garrisons: 1.8, scoutEvery: 45, favourite: 'cavalry',
  },
};
// The Europe test map calls England by its Roman name.
GENERALS.Britannia = GENERALS.England;

export function generalFor(country: string): General | undefined {
  return GENERALS[country];
}
