/// <reference lib="webworker" />
// Runs the game rules off the main thread for solo play.
import { TICK_MS } from './game/config';
import type { ClientMessage } from './game/protocol';
import { Session } from './game/session';
import { EUROPE } from './map';
import { serve } from './host';
import { withMapLoading } from './map/session-maps';

declare const self: DedicatedWorkerGlobalScope;

const session = new Session(EUROPE);
serve(session, TICK_MS, (msg, transfer) => self.postMessage(msg, transfer), (fn) => {
  const handle = withMapLoading(session, fn);
  self.onmessage = (e: MessageEvent<ClientMessage>) => handle(e.data);
});

self.postMessage({ type: 'ready' });
