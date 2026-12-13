import { GameMap } from '../game/map';
import type { InitMessage, KnownBuilding, PlayerInfo, Report, RiderView, SeenAttack, ShipView, ViewMessage } from '../game/protocol';
import { TICK_MS } from '../game/config';
import type { Palette } from './palette';

export interface Rgb { r: number; g: number; b: number }

function hex(c: string): Rgb {
  const n = parseInt(c.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** Everything the screen knows. Filled only from messages sent by the rules. */
export class ClientState {
  you = 1;
  players = new Map<number, PlayerInfo & { rgb: Rgb }>();
  playable = 1;
  owner: Uint16Array;
  time: Int32Array;
  live: Uint8Array<ArrayBufferLike>;
  sightSources: { tile: number; radius: number }[] = [];
  buildings: KnownBuilding[] = [];
  riders: RiderView[] = [];
  seen: SeenAttack[] = [];
  /** Our ships and the ones we can see at sea. */
  ships: ShipView[] = [];
  reports: Report[] = [];
  me: ViewMessage['me'] | null = null;
  tick = 0;
  tickAt = performance.now();
  phase: ViewMessage['phase'] = 'spawn';
  paused = false;
  result: ViewMessage['result'];
  /** Tick when the match clock runs out (World map), or undefined. */
  endTick: number | undefined;
  territoryDirty = true;
  /** Rows of the map whose drawing changed since the renderer last looked (inclusive; empty when y0 > y1). */
  dirtyY0 = 0;
  dirtyY1: number;
  /** Bumped whenever a view arrives, so the screen knows when to redraw markers. */
  version = 0;
  knownTiles = 0;
  /** Known tiles per owner (our belief), for the leaderboard and who leads. */
  ownerCount = new Int32Array(65536);
  /** Rivals' troops as last seen live, and the tick they were seen. */
  intel = new Map<number, { troops: number; tick: number }>();

  constructor(readonly map: GameMap, private pal: Palette) {
    this.owner = new Uint16Array(map.size);
    this.time = new Int32Array(map.size).fill(-1);
    this.live = new Uint8Array(map.size);
    this.dirtyY1 = map.height - 1;
  }

  private markRow(y: number): void {
    if (y < this.dirtyY0) this.dirtyY0 = y;
    if (y > this.dirtyY1) this.dirtyY1 = y;
  }

  /** The rows changed since the last call, or null when nothing changed. */
  takeDirtyRows(): [number, number] | null {
    if (this.dirtyY0 > this.dirtyY1) return null;
    const rows: [number, number] = [this.dirtyY0, this.dirtyY1];
    this.dirtyY0 = this.map.height;
    this.dirtyY1 = -1;
    return rows;
  }

  init(m: InitMessage): void {
    this.you = m.you;
    this.playable = m.playable;
    this.setPlayers(m.players);
  }

  private setPlayers(list: PlayerInfo[]): void {
    let tribe = 0;
    for (const p of list) {
      // You are always drawn in your own colour; other players (multiplayer) keep theirs.
      const color = p.kind === 'human' ? (p.id === this.you ? this.pal.human : p.color)
        : p.kind === 'country' ? this.pal.countries[p.name] ?? p.color
        : this.pal.tribes[tribe++ % this.pal.tribes.length];
      this.players.set(p.id, { ...p, color, rgb: hex(color) });
    }
  }

  /** Applies one view; returns the reports that just arrived. */
  apply(v: ViewMessage): Report[] {
    this.version++;
    if (v.players) { this.setPlayers(v.players); this.dirtyY0 = 0; this.dirtyY1 = this.map.height - 1; }
    const w = this.map.width;
    for (let i = 0; i < v.tiles.length; i++) {
      const t = v.tiles[i];
      this.markRow((t / w) | 0);
      const was = this.owner[t];
      if (was === this.you) this.knownTiles--;
      this.ownerCount[was]--;
      this.ownerCount[v.owners[i]]++;
      this.owner[t] = v.owners[i];
      if (v.owners[i] === this.you) this.knownTiles++;
      this.time[t] = v.times[i];
    }
    if (v.tiles.length) this.territoryDirty = true;
    if (v.live) {
      // Only the rows where live sight changed need drawing again (scouts move it every step).
      const old = this.live, nw = v.live;
      if (old.length !== nw.length) { this.dirtyY0 = 0; this.dirtyY1 = this.map.height - 1; }
      else {
        for (let y = 0; y < this.map.height; y++) {
          const r = y * w;
          for (let x = 0; x < w; x++) if (old[r + x] !== nw[r + x]) { this.markRow(y); break; }
        }
      }
      this.live = v.live;
      this.sightSources = v.sightSources ?? [];
      this.territoryDirty = true;
    }
    if (v.buildings) this.buildings = v.buildings;
    if (v.intel) for (const e of v.intel) this.intel.set(e.id, { troops: e.troops, tick: e.tick });
    this.riders = v.riders;
    this.seen = v.seen ?? [];
    this.ships = v.ships ?? [];
    this.me = v.me;
    if (v.tick !== this.tick) this.tickAt = performance.now();
    this.tick = v.tick;
    this.phase = v.phase;
    this.paused = v.paused;
    this.result = v.result;
    this.endTick = v.endTick;
    this.reports.push(...v.reports);
    if (this.reports.length > 80) this.reports.splice(0, this.reports.length - 80);
    return v.reports;
  }

  /** Smooth time in ticks, for animating riders between messages. */
  smoothTick(): number {
    if (this.phase !== 'playing' || this.paused) return this.tick;
    return this.tick + Math.min(1, (performance.now() - this.tickAt) / TICK_MS);
  }

  name(id: number): string {
    if (id === 0) return 'Empty land';
    if (id === this.you) return 'Your realm';
    const p = this.players.get(id);
    if (!p) return 'Unknown';
    return p.kind === 'tribe' ? `The ${p.name}` : p.name;
  }

  ageSec(t: number): number {
    return Math.max(0, Math.round((this.tick - this.time[t]) / 10));
  }
}

export function formatAge(sec: number): string {
  if (sec < 60) return `${sec} s`;
  const m = Math.floor(sec / 60);
  return `${m} min`;
}

/** Numbers as OpenFront shows them: three figures and a letter (6.05K, 12.1K, 121K, 1.21M). */
export function formatNumber(n: number): string {
  const a = Math.abs(n), sign = n < 0 ? '-' : '';
  const three = (v: number, unit: string) => `${sign}${v >= 100 ? Math.round(v) : v >= 10 ? v.toFixed(1) : v.toFixed(2)}${unit}`;
  if (a >= 999_500) return three(a / 1e6, 'M');
  if (a >= 1000) return three(a / 1000, 'K');
  return `${sign}${Math.round(a)}`;
}
