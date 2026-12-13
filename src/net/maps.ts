/**
 * Maps a multiplayer room can use. The maps work adds a registry in src/map/index.ts
 * (MAPS + loadMap); until then this lists the Europe test map with the same shape.
 */
import type { MapData } from '../game/map';
import { COUNTRIES } from '../game/setup';
import { EUROPE } from '../map';

export const NET_MAPS: { id: string; name: string }[] = [{ id: 'europe', name: 'Ancient Europe' }];

export async function loadNetMap(id: string): Promise<MapData | null> {
  return id === 'europe' ? EUROPE : null;
}

/** How many AI countries a map can field. */
export function aiCountriesFor(_id: string): number {
  return COUNTRIES.length;
}
