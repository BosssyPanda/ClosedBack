/// <reference lib="webworker" />
// Runs the game rules off the main thread for solo play.
import { TICK_MS } from './game/config';
import type { ClientMessage } from './game/protocol';
import { Session } from './game/session';
import { EUROPE } from './map';
import { serve } from './host';

declare const self: DedicatedWorkerGlobalScope;

serve(new Session(EUROPE), TICK_MS, (msg, transfer) => self.postMessage(msg, transfer), (fn) => {
  self.onmessage = (e: MessageEvent<ClientMessage>) => fn(e.data);
});

self.postMessage({ type: 'ready' });
