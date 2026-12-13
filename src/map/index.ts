import type { MapData } from '../game/map';
import raw from './europe.json';

/** The Europe test map, built by scripts/build-map.mjs from Natural Earth data. */
export const EUROPE = raw as unknown as MapData;
