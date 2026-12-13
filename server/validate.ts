/**
 * Checks every message a browser sends before the server acts on it. Anything malformed is
 * dropped. Game intents are passed on to the rules as plain objects of simple values; the rules
 * decide what they mean (new intent types need no change here).
 */
import { DIFFICULTY, type Difficulty } from '../src/game/config';
import type { ClientNetMessage, RoomSettings } from '../src/net/protocol';
import { CODE_ALPHABET, CODE_LENGTH, MAX_PLAYERS, MIN_PLAYERS, NAME_MAX } from '../src/net/protocol';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

/** Letters, digits, spaces and a little punctuation; no control or invisible characters. */
export function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.normalize('NFKC').replace(/\s+/g, ' ').replace(/[^\p{L}\p{N} '._-]/gu, '').replace(/ +/g, ' ').trim().slice(0, NAME_MAX).trim();
  return s.length ? s : null;
}

export function cleanCode(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toUpperCase();
  if (s.length !== CODE_LENGTH) return null;
  for (const c of s) if (!CODE_ALPHABET.includes(c)) return null;
  return s;
}

const RESERVED = new Set(['constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf']);

function cleanIntent(v: unknown, mapSize: number): Record<string, number | string | boolean> | null {
  if (!isObj(v) || !str(v.type, 24) || !/^[a-zA-Z]+$/.test(v.type) || RESERVED.has(v.type)) return null;
  const out: Record<string, number | string | boolean> = { type: v.type };
  const keys = Object.keys(v);
  if (keys.length > 12) return null;
  for (const k of keys) {
    if (k === 'type') continue;
    if (!/^[a-zA-Z]{1,24}$/.test(k) || RESERVED.has(k)) return null;
    const x = v[k];
    if (typeof x === 'number') {
      if (!Number.isFinite(x)) return null;
      if (k === 'tile' && (!Number.isInteger(x) || x < 0 || x >= mapSize)) return null;
      out[k] = k === 'ratio' ? Math.min(1, Math.max(0, x)) : x;
    } else if (typeof x === 'string') {
      if (x.length > 32) return null;
      out[k] = x;
    } else if (typeof x === 'boolean') {
      out[k] = x;
    } else {
      return null;
    }
  }
  return out;
}

function cleanSettings(v: unknown): Partial<RoomSettings> | null {
  if (!isObj(v)) return null;
  const out: Partial<RoomSettings> = {};
  if ('map' in v) { if (!str(v.map, 32)) return null; out.map = v.map; }
  if ('maxPlayers' in v) {
    if (typeof v.maxPlayers !== 'number' || !Number.isInteger(v.maxPlayers)) return null;
    out.maxPlayers = Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, v.maxPlayers));
  }
  if ('fillAI' in v) { if (typeof v.fillAI !== 'boolean') return null; out.fillAI = v.fillAI; }
  if ('difficulty' in v) {
    if (typeof v.difficulty !== 'string' || !Object.hasOwn(DIFFICULTY, v.difficulty)) return null;
    out.difficulty = v.difficulty as Difficulty;
  }
  return out;
}

/** Parses one text frame. mapSize: tiles on the current match's map (0 when not in a match). */
export function parseClientMessage(raw: string, mapSize: number): ClientNetMessage | null {
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!isObj(v) || typeof v.type !== 'string') return null;
  switch (v.type) {
    case 'create': {
      const name = cleanName(v.name);
      return name ? { type: 'create', name } : null;
    }
    case 'join': {
      const name = cleanName(v.name), code = cleanCode(v.code);
      return name && code ? { type: 'join', code, name } : null;
    }
    case 'resume': {
      const code = cleanCode(v.code);
      return code && str(v.token, 64) && /^[A-Za-z0-9_-]{16,64}$/.test(v.token) ? { type: 'resume', code, token: v.token } : null;
    }
    case 'settings': {
      const settings = cleanSettings(v.settings);
      return settings ? { type: 'settings', settings } : null;
    }
    case 'intent': {
      if (!mapSize) return null;
      const intent = cleanIntent(v.intent, mapSize);
      return intent ? { type: 'intent', intent: intent as never } : null;
    }
    case 'startMatch': case 'leave': case 'backToLobby': case 'keepPlaying':
      return { type: v.type };
    default:
      return null;
  }
}
