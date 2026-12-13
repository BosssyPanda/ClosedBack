import { Game } from '../src/game/game';
import { GameMap, tileAtLatLon } from '../src/game/map';
import type { ViewMessage } from '../src/game/protocol';
import { EUROPE } from '../src/map';

export const map = new GameMap(EUROPE);
export const at = (lat: number, lon: number) => tileAtLatLon(map, lat, lon);

/** What a screen would hold after applying every view message it received. */
export class Mirror {
  owner = new Uint16Array(map.size);
  time = new Int32Array(map.size).fill(-1);
  live: Uint8Array<ArrayBufferLike> = new Uint8Array(map.size);
  apply(v: ViewMessage): void {
    for (let i = 0; i < v.tiles.length; i++) {
      this.owner[v.tiles[i]] = v.owners[i];
      this.time[v.tiles[i]] = v.times[i];
    }
    if (v.live) this.live = v.live;
  }
}

/** Records every true ownership change, so tests can ask who really owned a tile at any tick. */
export class TruthLog {
  private history = new Map<number, [number, number][]>();
  claimsThisTick: [number, number, number][] = [];
  constructor(g: Game) {
    const start = new Uint16Array(g.owner);
    for (let t = 0; t < start.length; t++) if (start[t]) this.history.set(t, [[-1, start[t]]]);
    const orig = g.claimTile.bind(g);
    g.claimTile = (t: number, owner: number) => {
      const old = g.owner[t];
      orig(t, owner);
      if (old === owner) return;
      this.claimsThisTick.push([t, old, owner]);
      const tick = g.phase === 'spawn' ? 0 : g.tick;
      if (!this.history.has(t)) this.history.set(t, []);
      this.history.get(t)!.push([tick, owner]);
    };
  }
  /** Did this player take tile t during the given tick? */
  claimedAt(t: number, tick: number, owner: number): boolean {
    const h = this.history.get(t);
    return !!h && h.some(([k, o]) => k === tick && o === owner);
  }
  ownerAt(t: number, tick: number): number {
    const h = this.history.get(t);
    if (!h) return 0;
    let o = 0;
    for (const [k, owner] of h) {
      if (k <= tick) o = owner;
      else break;
    }
    return o;
  }
}
