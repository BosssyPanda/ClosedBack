import type { ClientMessage } from '../game/protocol';
import type { Session } from '../game/session';
import { loadMap } from './index';

/**
 * Wraps a session's message handler so a 'start' first loads the chosen map. Messages are kept in
 * order while a map loads.
 */
export function withMapLoading(session: Session, fn: (msg: ClientMessage) => void): (msg: ClientMessage) => void {
  let queue: Promise<void> = Promise.resolve();
  return (msg) => {
    queue = queue.then(async () => {
      if (msg.type === 'start') session.useMap(await loadMap(msg.map ?? 'europe'));
      fn(msg);
    });
  };
}
