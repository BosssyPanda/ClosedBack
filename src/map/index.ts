import type { MapData } from '../game/map';
import raw from './europe.json';

/** The Europe test map, built by scripts/build-map.mjs from Natural Earth data. Always loaded (tests use it). */
export const EUROPE = raw as unknown as MapData;

export interface MapInfo {
  id: string;
  name: string;
  /** One line for the map picker. */
  blurb: string;
  /** Countries that start on it, for the picker. */
  countries: string[];
}

/** Every map the player can pick, in picker order. Keep in step with scripts/maps/config.mjs. */
export const MAPS: MapInfo[] = [
  { id: 'world', name: 'The World', blurb: 'Every continent but Antarctica. Twelve empires, from Rome to the Inca.',
    countries: ['Rome', 'Macedon', 'England', 'China', 'Mongols', 'Egypt', 'Persia', 'India', 'Japan', 'Mali', 'Maya', 'Inca'] },
  { id: 'mediterranean', name: 'Mediterranean', blurb: 'Rome, Macedon, Carthage and Egypt around the Middle Sea.',
    countries: ['Rome', 'Macedon', 'Carthage', 'Egypt'] },
  { id: 'mideast', name: 'Middle East', blurb: 'From Greece to the Indus: Macedon, Persia, Egypt, Babylon and Saba.',
    countries: ['Macedon', 'Persia', 'Egypt', 'Babylon', 'Saba'] },
  { id: 'seasia', name: 'Southeast Asia', blurb: 'Jungles, rivers and islands: China, Khmer, Dai Viet, Srivijaya and Pagan.',
    countries: ['China', 'Khmer', 'Dai Viet', 'Srivijaya', 'Pagan'] },
  { id: 'europe', name: 'Europe (test map)', blurb: 'The small test map: ancient Europe and its edges.',
    countries: ['Rome', 'Macedon', 'Britannia'] },
];

export const DEFAULT_MAP = 'world';

const LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  europe: async () => ({ default: raw }),
  world: () => import('./world.json'),
  mediterranean: () => import('./mediterranean.json'),
  mideast: () => import('./mideast.json'),
  seasia: () => import('./seasia.json'),
};

const cache = new Map<string, Promise<MapData>>();

/** Loads a map by id (the big ones are fetched only when picked). Unknown ids give the Europe test map. */
export function loadMap(id: string): Promise<MapData> {
  const key = LOADERS[id] ? id : 'europe';
  let p = cache.get(key);
  if (!p) {
    p = LOADERS[key]().then((m) => m.default as MapData);
    cache.set(key, p);
  }
  return p;
}
