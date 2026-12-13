/**
 * Messages between the screen and the game rules.
 * Solo: the rules run in a Web Worker. Multiplayer later: the same messages go over a WebSocket.
 * The rules only ever send a player what that player is allowed to know.
 */
export type BuildingType = 'city' | 'tower';
export type PlayerKind = 'human' | 'country' | 'tribe';

export type Intent =
  | { type: 'spawn'; tile: number }
  | { type: 'attack'; tile: number; ratio: number }
  | { type: 'build'; tile: number; building: BuildingType };

export type ClientMessage =
  | { type: 'start'; seed: number; speed?: number; /** Map id from src/map/index.ts (default 'europe'). */ map?: string }
  | { type: 'intent'; intent: Intent }
  | { type: 'pause'; paused: boolean }
  | { type: 'keepPlaying' };

export interface PlayerInfo {
  id: number;
  name: string;
  color: string;
  kind: PlayerKind;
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
    cityCost: number;
    towerCost: number;
  };
  riders: RiderView[];
  /** Full list of buildings you know about, only sent when it changed. */
  buildings?: KnownBuilding[];
  reports: Report[];
  toast?: string;
  /** Sent when the list of players changed (tribes settle after you pick your start). */
  players?: PlayerInfo[];
  result?: { winner: number; youWon: boolean; keepPlaying: boolean };
}

export type ServerMessage = InitMessage | ViewMessage | { type: 'ready' };
