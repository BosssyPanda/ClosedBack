import type { BuildingType, KnownBuilding, Report } from './protocol';
import type { GameMap } from './map';
import { MAX_REPORTS } from './config';

export interface Building {
  type: BuildingType;
  owner: number;
}

/** News that a player's land was taken somewhere they can't see, waiting for a rider. */
export interface PendingNews {
  firstTick: number;
  origin: number;
  lost: Map<number, number>; // attacker id -> tiles taken
}

/**
 * What one player believes about the world. The screen is fed from this, never from the true map.
 * AI countries keep one too and decide only from it.
 */
export class Knowledge {
  readonly owner: Uint16Array;
  readonly time: Int32Array; // tick of the news, -1 = never seen
  live: Uint8Array;
  readonly buildings = new Map<number, Building>();
  sightSources: { tile: number; radius: number }[] = [];

  // Waiting for the screen (or the AI) to pick up.
  private dirtyFlag: Uint8Array;
  private dirtyList: number[] = [];
  liveChanged = true;
  buildingsChanged = true;
  newReports: Report[] = [];
  allReports: Report[] = [];

  readonly pending = new Map<number, PendingNews>();
  readonly lastRider = new Map<number, number>();
  readonly lastAlarm = new Map<number, number>();
  /** Losses we have heard about (by rider or watchtower), newest last. The AI uses these. */
  readonly recentLosses: { attacker: number; tile: number; tick: number }[] = [];
  /** Rivals' troops as last seen (while some of their land was in our live sight), and when. Screen only. */
  readonly intel = new Map<number, { troops: number; tick: number }>();
  intelTick = -1;

  constructor(readonly playerId: number, readonly map: GameMap) {
    this.owner = new Uint16Array(map.size);
    this.time = new Int32Array(map.size).fill(-1);
    this.live = new Uint8Array(map.size);
    this.dirtyFlag = new Uint8Array(map.size);
  }

  /** Record what is believed about tile t, as of the given tick. */
  set(t: number, owner: number, tick: number): void {
    if (this.owner[t] === owner && this.time[t] === tick) return;
    this.owner[t] = owner;
    this.time[t] = tick;
    if (!this.dirtyFlag[t]) {
      this.dirtyFlag[t] = 1;
      this.dirtyList.push(t);
    }
  }

  setBuilding(t: number, b: Building | undefined): void {
    const cur = this.buildings.get(t);
    if (!b) {
      if (cur) { this.buildings.delete(t); this.buildingsChanged = true; }
      return;
    }
    if (cur && cur.type === b.type && cur.owner === b.owner) return;
    this.buildings.set(t, { type: b.type, owner: b.owner });
    this.buildingsChanged = true;
  }

  /** Mark everything that is only sent when it changes as changed, so the next view carries all of it (reconnects). */
  markAllChanged(): void {
    this.liveChanged = true;
    this.buildingsChanged = true;
  }

  addReport(r: Report): void {
    this.newReports.push(r);
    this.allReports.push(r);
    if (this.allReports.length > MAX_REPORTS) this.allReports.shift();
  }

  /** Take the list of changed tiles since the last call. */
  drainDirty(): number[] {
    const list = this.dirtyList;
    for (const t of list) this.dirtyFlag[t] = 0;
    this.dirtyList = [];
    return list;
  }

  knownBuildings(): KnownBuilding[] {
    return [...this.buildings].map(([tile, b]) => ({ tile, type: b.type, owner: b.owner }));
  }

  countKnown(owner: number): number {
    let n = 0;
    for (let t = 0; t < this.owner.length; t++) if (this.owner[t] === owner) n++;
    return n;
  }
}
