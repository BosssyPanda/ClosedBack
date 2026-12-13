import type { ClientMessage, ServerMessage } from '../game/protocol';
import { Session } from '../game/session';
import { EUROPE } from '../map';
import { withMapLoading } from '../map/session-maps';
import { serve } from '../host';
import { TICK_MS } from '../game/config';

/** How the screen talks to the rules. Solo uses a Web Worker; multiplayer uses a WebSocket (net.ts). */
export interface Connection {
  send(msg: ClientMessage): void;
  onMessage(fn: (msg: ServerMessage) => void): void;
  mode: 'worker' | 'page' | 'server';
}

function tryWorker(): Promise<Connection | null> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    let handler: (msg: ServerMessage) => void = () => {};
    const fail = () => { clearTimeout(timer); worker.terminate(); resolve(null); };
    const timer = setTimeout(fail, 5000);
    worker.onerror = fail;
    worker.onmessage = (e: MessageEvent<ServerMessage>) => {
      if (e.data.type === 'ready') {
        clearTimeout(timer);
        worker.onerror = null;
        resolve({ send: (m) => worker.postMessage(m), onMessage: (fn) => { handler = fn; }, mode: 'worker' });
      } else {
        handler(e.data);
      }
    };
  });
}

export async function connectSolo(): Promise<Connection> {
  const viaWorker = await tryWorker();
  if (viaWorker) return viaWorker;
  // Some sandboxes refuse workers: run the same rules on the page instead.
  let handler: (msg: ServerMessage) => void = () => {};
  let inbound: (msg: ClientMessage) => void = () => {};
  const session = new Session(EUROPE);
  serve(session, TICK_MS, (msg) => handler(msg), (fn) => { inbound = withMapLoading(session, fn); });
  return { send: (m) => setTimeout(() => inbound(m), 0), onMessage: (fn) => { handler = fn; }, mode: 'page' };
}
