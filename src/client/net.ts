/**
 * The browser side of multiplayer: one WebSocket to the game server, reconnecting by itself.
 * Lobby messages go to the lobby screen; match messages go to the game screen through the same
 * Connection interface solo play uses, so main.ts doesn't care where the rules run.
 */
import type { ClientMessage, ServerMessage, ViewMessage } from '../game/protocol';
import { decodeFrame } from '../net/codec';
import type { ClientNetMessage, ServerNetMessage } from '../net/protocol';
import type { Connection } from './connection';

const SESSION_KEY = 'closedback.session';

/** Where the game server is: ?server=wss://… or VITE_SERVER_URL, else the site that served this page. */
export function serverUrl(): string | null {
  // Solo-only builds (the playable Claude artifact has no game server behind it) hide "Play with friends".
  if (import.meta.env.VITE_SOLO_ONLY) return null;
  const q = new URLSearchParams(location.search).get('server');
  if (q && /^wss?:\/\//.test(q)) return q;
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env) return env;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return null;
  // The Vite dev server proxies /ws to the game server (vite.config.ts).
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

export interface SavedSeat { code: string; token: string }

/** Kept per browser tab, so two windows on one computer are two different players. */
export function savedSeat(): SavedSeat | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null');
    return s && typeof s.code === 'string' && typeof s.token === 'string' ? s : null;
  } catch {
    return null;
  }
}
function saveSeat(s: SavedSeat | null): void {
  try {
    if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch { /* private mode: no reconnect after reload, still playable */ }
}

export type LinkStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export class ServerLink {
  status: LinkStatus = 'closed';
  onText: (msg: ServerNetMessage) => void = () => {};
  onStatus: (s: LinkStatus) => void = () => {};
  onView: (v: ViewMessage) => void = () => {};
  private ws: WebSocket | null = null;
  private gameHandler: ((m: ServerMessage) => void) | null = null;
  private queued: ServerMessage[] = [];
  private outbox: ClientNetMessage[] = [];
  private lastReport = 0;
  private retries = 0;
  private wanted = false;
  private timer = 0;

  constructor(readonly url: string) {}

  open(): void {
    this.wanted = true;
    if (this.ws) return;
    this.setStatus(this.retries ? 'reconnecting' : 'connecting');
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.retries = 0;
      this.setStatus('open');
      const seat = savedSeat();
      if (seat) this.send({ type: 'resume', code: seat.code, token: seat.token });
      for (const m of this.outbox.splice(0)) this.send(m);
    };
    ws.onmessage = (e) => (typeof e.data === 'string' ? this.text(e.data) : this.binary(e.data as ArrayBuffer));
    ws.onclose = () => {
      this.ws = null;
      if (!this.wanted) { this.setStatus('closed'); return; }
      this.setStatus('reconnecting');
      const wait = Math.min(5000, 400 * 2 ** this.retries++);
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.open(), wait);
    };
  }

  close(): void {
    this.wanted = false;
    clearTimeout(this.timer);
    this.ws?.close();
  }

  /** Sends now, or as soon as the connection opens. Game orders are dropped while offline (they'd be stale). */
  send(msg: ClientNetMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else if (msg.type !== 'intent' && msg.type !== 'resume') this.outbox.push(msg);
  }

  forget(): void {
    saveSeat(null);
  }

  /** What main.ts plays through. */
  game(): Connection {
    return {
      mode: 'server',
      send: (m: ClientMessage) => {
        if (m.type === 'intent') this.send({ type: 'intent', intent: m.intent });
        else if (m.type === 'keepPlaying') this.send({ type: 'keepPlaying' });
        // 'pause' and 'start' don't exist in multiplayer.
      },
      onMessage: (fn) => {
        this.gameHandler = fn;
        for (const m of this.queued.splice(0)) fn(m);
      },
    };
  }

  private toGame(m: ServerMessage): void {
    if (this.gameHandler) this.gameHandler(m);
    else this.queued.push(m);
  }

  private text(raw: string): void {
    let msg: ServerNetMessage;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'joined') saveSeat({ code: msg.code, token: msg.token });
    if (msg.type === 'left') saveSeat(null);
    if (msg.type === 'error' && (msg.code === 'bad_token' || msg.code === 'no_room') && savedSeat()) saveSeat(null);
    this.onText(msg);
    if (msg.type === 'match') this.toGame(msg.init);
  }

  private binary(data: ArrayBuffer): void {
    let v: ViewMessage;
    try { v = decodeFrame<ViewMessage>(data); } catch { return; }
    // After a reconnect the server re-sends recent news; drop what this page already showed.
    v.reports = v.reports.filter((r) => r.id > this.lastReport);
    for (const r of v.reports) this.lastReport = Math.max(this.lastReport, r.id);
    this.onView(v);
    this.toGame(v);
  }

  private setStatus(s: LinkStatus): void {
    this.status = s;
    this.onStatus(s);
  }
}
