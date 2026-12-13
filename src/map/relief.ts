// Height images for hill shading, one per map (browser only: the rules never need them).
import europe from './relief.png';
import world from './world-relief.png';
import mediterranean from './mediterranean-relief.png';
import mideast from './mideast-relief.png';
import seasia from './seasia-relief.png';

const URLS: Record<string, string> = { europe, world, mediterranean, mideast, seasia };

export function reliefUrl(mapId: string): string {
  return URLS[mapId] ?? europe;
}
