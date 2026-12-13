import { GameMap } from '../game/map';
import type { InitMessage, KnownBuilding, PlayerInfo, Report, RiderView, SeenAttack, ViewMessage } from '../game/protocol';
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
  knownTiles = 0;

  constructor(readonly map: GameMap, private pal: Palette) {
    this.owner = new Uint16Array(map.size);
    this.time = new Int32Array(map.size).fill(-1);
    this.live = new Uint8Array(map.size);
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
    if (v.players) this.setPlayers(v.players);
    for (let i = 0; i < v.tiles.length; i++) {
      const t = v.tiles[i];
      const was = this.owner[t];
      if (was === this.you) this.knownTiles--;
      this.owner[t] = v.owners[i];
      if (v.owners[i] === this.you) this.knownTiles++;
      this.time[t] = v.times[i];
    }
    if (v.tiles.length) this.territoryDirty = true;
    if (v.live) {
      this.live = v.live;
      this.sightSources = v.sightSources ?? [];
      this.territoryDirty = true;
    }
    if (v.buildings) this.buildings = v.buildings;
    this.riders = v.riders;
    this.seen = v.seen ?? [];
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

export function formatNumber(n: number): string {
  if (n >= 100000) return `${Math.round(n / 1000)}k`;
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return Math.round(n).toLocaleString('en-US');
}
