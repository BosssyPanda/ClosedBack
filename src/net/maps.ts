/** Maps a multiplayer room can use: the same list and loader the solo map picker uses. */
import type { MapData } from '../game/map';
import { MAPS, loadMap } from '../map';

export const NET_MAPS: { id: string; name: string }[] = MAPS.map((m) => ({ id: m.id, name: m.name }));

export async function loadNetMap(id: string): Promise<MapData | null> {
  return MAPS.some((m) => m.id === id) ? loadMap(id) : null;
}

/** How many AI countries a map can field. */
export function aiCountriesFor(id: string): number {
  return MAPS.find((m) => m.id === id)?.countries.length ?? 0;
}
