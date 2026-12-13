/**
 * Multiplayer messages between a browser and the game server.
 *
 * Text frames carry JSON lobby messages. Binary frames carry the game's own ViewMessage
 * (see codec.ts). Inside a match the server only ever sends a player what viewFor() built
 * from that player's own Knowledge, so a player can't receive land or news they may not know.
 */
import type { Difficulty } from '../game/config';
import type { InitMessage, Intent } from '../game/protocol';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const NAME_MAX = 16;
export const CODE_LENGTH = 5;
/** Letters and digits that can't be mixed up when read aloud or typed (no 0/O, 1/I/L). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Seconds everyone gets to pick a start before the server picks one for them. */
export const SPAWN_SECONDS = 30;
/** Seconds offline before the AI plays a realm (until its player returns). */
export const AI_TAKEOVER_SECONDS = 30;

export interface RoomSettings {
  map: string;
  /** Seats for people (2-8). */
  maxPlayers: number;
  /** The map's AI countries play too (all of them, as in solo). */
  fillAI: boolean;
  /** How strong those AI countries are. Optional for older clients (default: normal). */
  difficulty?: Difficulty;
}

export interface LobbyPlayer {
  slot: number;
  name: string;
  color: string;
  host: boolean;
  connected: boolean;
}

export type RoomState = 'lobby' | 'playing' | 'ended';

export type ClientNetMessage =
  | { type: 'create'; name: string }
  | { type: 'join'; code: string; name: string }
  | { type: 'resume'; code: string; token: string }
  | { type: 'settings'; settings: Partial<RoomSettings> }
  | { type: 'startMatch' }
  | { type: 'leave' }
  | { type: 'backToLobby' }
  | { type: 'intent'; intent: Intent }
  | { type: 'keepPlaying' };

export type ServerNetMessage =
  /** You are in a room. Keep the token: it is the only way back in after a disconnect. */
  | { type: 'joined'; code: string; token: string; slot: number }
  | {
      type: 'lobby';
      code: string;
      state: RoomState;
      you: number;
      players: LobbyPlayer[];
      settings: RoomSettings;
      maps: { id: string; name: string }[];
      /** How many AI countries the chosen map can field. */
      maxAI: number;
    }
  /** The match begins (or you rejoined one). Views follow as binary frames. */
  | { type: 'match'; map: string; init: InitMessage; resumed: boolean }
  /** Seconds left to pick a start. */
  | { type: 'spawnTimer'; seconds: number }
  /** Short notices: who joined, left, went offline, came back. */
  | { type: 'notice'; text: string }
  | { type: 'error'; code: ErrorCode; message: string }
  | { type: 'left' };

export type ErrorCode =
  | 'bad_message' | 'no_room' | 'room_full' | 'started' | 'bad_token' | 'not_host'
  | 'bad_name' | 'too_many_rooms' | 'too_fast' | 'unknown_map';
