import type { ClientMessage, ServerMessage } from './game/protocol';
import type { Session } from './game/session';

/** Runs a session's clock and passes messages in and out. Used by the worker and the in-page fallback. */
export function serve(
  session: Session,
  tickMs: number,
  post: (msg: ServerMessage, transfer: Transferable[]) => void,
  listen: (fn: (msg: ClientMessage) => void) => void,
): void {
  let timer: ReturnType<typeof setInterval> | null = null;
  let speed = 1;
  const sendView = () => {
    const v = session.view();
    if (!v) return;
    const transfer: Transferable[] = [v.tiles.buffer, v.owners.buffer, v.times.buffer];
    if (v.live) transfer.push(v.live.buffer);
    post(v, transfer);
  };
  listen((msg) => {
    if (msg.type === 'speed') { speed = Math.min(20, Math.max(1, Math.round(msg.speed))); return; }
    const init = session.receive(msg);
    if (init) {
      post(init, []);
      sendView();
      if (timer) clearInterval(timer);
      speed = msg.type === 'start' ? Math.min(20, Math.max(1, msg.speed ?? 1)) : 1;
      timer = setInterval(() => {
        for (let i = 0; i < speed; i++) session.step();
        sendView();
      }, tickMs);
    } else {
      sendView();
    }
  });
}
