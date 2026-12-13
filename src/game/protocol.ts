/**
 * Messages between the screen and the game rules.
 * Solo: the rules run in a Web Worker. Multiplayer later: the same messages go over a WebSocket.
 * The rules only ever send a player what that player is allowed to know.
 */
import type { Difficulty } from './config';
export type BuildingType = 'city' | 'tower' | 'garrison' | 'stables' | 'workshop' | 'port';
export type PlayerKind = 'human' | 'country' | 'tribe';
/** Troop types. Infantry, cavalry and siege march; archers guard posts; scouts look. */
export type UnitType = 'infantry' | 'archers' | 'cavalry' | 'siege' | 'scouts';
/** 'medieval' advances the era; the rest are upgrades (three per era). */
export type ResearchId = 'medieval' | 'iron' | 'relays' | 'walls' | 'castles' | 'pigeons' | 'longbows';

export type Intent =
  | { type: 'spawn'; tile: number }
  /** expect: who the player believed owns the tile (0 = empty land); the march goes against them. */
  | { type: 'attack'; tile: number; ratio: number; unit?: UnitType; expect?: number }
  | { type: 'build'; tile: number; building: BuildingType }
  | { type: 'scout'; tile: number }
  | { type: 'post'; tile: number; ratio: number }
  | { type: 'recall'; post: number }
  /** Ship troops from one of our ports to the coast nearest tile; they land and march inland. */
  | { type: 'sail'; tile: number; ratio: number; unit?: UnitType; expect?: number }
  /** Pull a march back: it stops, and most of its remaining troops come home (RETREAT_KEEP). */
  | { type: 'retreat'; attack: number }
  | { type: 'research'; item: ResearchId };

export type ClientMessage =
  | { type: 'start'; seed: number; speed?: number; /** Map id from src/map/index.ts (default 'europe'). */ map?: string; /** Computer countries' strength (default normal). */ difficulty?: Difficulty }
  | { type: 'intent'; intent: Intent }
  | { type: 'pause'; paused: boolean }
  | { type: 'keepPlaying' }
  /** Solo only: how many rule steps run per clock tick (1 = normal, 2 = double speed). */
  | { type: 'speed'; speed: number };

export interface PlayerInfo {
  id: number;
  name: string;
  color: string;
  kind: PlayerKind;
  /** Countries led by a famous general. */
  general?: string;
  tactic?: string;
}

export type ReportKind = 'rider' | 'tower' | 'self' | 'alarm' | 'info';

export interface Report {
  id: number;
  tick: number; // when it reached you
  kind: ReportKind;
  text: string;
  tile: number; // where it happened (-1 if nowhere)
  /** How old the news was when it reached you, in seconds. 0 = live. */
  ageSec: number;
  /** Rider reports: who took the land, how many tiles, and the nearest town. */
  attacker?: number;
  tiles?: number;
  place?: string;
}

export interface RiderView {
  id: number;
  from: number;
  to: number;
  departTick: number;
  arriveTick: number;
}

export interface KnownBuilding {
  tile: number;
  type: BuildingType;
  owner: number;
}

export interface AttackView {
  id: number;
  target: number; // 0 = empty land
  troops: number;
  taken: number;
  unit: UnitType;
  /** Where the head of the march is now (the tile it took nearest to where it was sent). */
  tip: number;
  focus: number;
}

/** A march by someone else whose head is inside our live sight. */
export interface SeenAttack {
  id: number;
  attacker: number;
  target: number;
  troops: number;
  unit: UnitType;
  tip: number;
}

export interface ScoutView {
  id: number;
  x: number; // tile coordinates, can be between tiles
  y: number;
  targetX: number;
  targetY: number;
  sight: number;
  leaveTick: number; // when they head home (0 = still riding out)
}

/** A ship at sea: always our own; someone else's while it is inside our live sight. */
export interface ShipView {
  id: number;
  owner: number;
  /** Where it is now, in tiles (between tiles while sailing). */
  x: number;
  y: number;
  troops: number;
  unit: UnitType;
  /** Our own ships only: the beach it will land on. */
  landing?: number;
}

export interface PostView {
  id: number;
  tile: number;
  troops: number;
  radius: number;
}

export interface InitMessage {
  type: 'init';
  you: number;
  players: PlayerInfo[];
  playable: number;
}

export interface ViewMessage {
  type: 'view';
  tick: number;
  phase: 'spawn' | 'playing' | 'ended';
  paused: boolean;
  /** Tiles whose known owner or news age changed. times: tick of the news, -1 = never seen. */
  tiles: Int32Array;
  owners: Uint16Array;
  times: Int32Array;
  /** Full live-sight mask, only sent when it changed. */
  live?: Uint8Array;
  sightSources?: { tile: number; radius: number }[];
  me: {
    alive: boolean;
    troops: number;
    cap: number;
    gold: number;
    goldRate: number;
    knownTiles: number;
    capital: number;
    attacks: AttackView[];
    era: number;
    /** What is being researched now, and how far along (0..1). */
    research: { item: ResearchId; progress: number } | null;
    done: ResearchId[];
    costs: Record<BuildingType, number>;
    counts: Record<BuildingType, number>;
    /** Which troop types we can use right now. */
    units: Record<UnitType, boolean>;
    scouts: ScoutView[];
    posts: PostView[];
  };
  /** Other players' marches we can see live. */
  seen: SeenAttack[];
  /** Ships at sea: all of ours, and others' inside our live sight. */
  ships?: ShipView[];
  riders: RiderView[];
  /** Full list of buildings you know about, only sent when it changed. */
  buildings?: KnownBuilding[];
  reports: Report[];
  toast?: string;
  /** Sent when the list of players changed (tribes settle after you pick your start). */
  players?: PlayerInfo[];
  result?: { winner: number; youWon: boolean; keepPlaying: boolean; reason: 'share' | 'time' | 'fallen' };
  /** Tick when the match clock runs out and the biggest realm wins (absent: no time limit). */
  endTick?: number;
  /** Rivals' troops as last seen live, with the tick they were seen (sent about once a second when known). */
  intel?: { id: number; troops: number; tick: number }[];
}

export type ServerMessage = InitMessage | ViewMessage | { type: 'ready' };
