import { Game } from './game';
import { GameMap, MapData } from './map';
import type { ClientMessage, InitMessage, ViewMessage } from './protocol';
import type { Knowledge } from './knowledge';
import { buildView } from './view';

/**
 * One solo match as the screen sees it: messages in, messages out.
 * The Web Worker wraps this today; a multiplayer server would wrap the same thing per player.
 */
export class Session {
  game: Game | null = null;
  private sentPlayers = 0;
  constructor(private mapData: MapData) {}

  /** Switches the map used by the next 'start' (the worker loads it first). */
  useMap(data: MapData): void {
    this.mapData = data;
  }

  receive(msg: ClientMessage): InitMessage | null {
    switch (msg.type) {
      case 'start': {
        this.game = new Game(new GameMap(this.mapData), { seed: msg.seed, human: true, difficulty: msg.difficulty });
        return { type: 'init', you: this.game.humanId, players: this.game.playerInfo(), playable: this.game.map.playableTiles };
      }
      case 'intent':
        this.game?.handle(this.game.humanId, msg.intent);
        return null;
      case 'pause':
        if (this.game) this.game.paused = msg.paused;
        return null;
      case 'keepPlaying':
        this.game?.keepPlaying();
        return null;
      case 'speed': // the clock that runs the session handles it (src/host.ts)
        return null;
    }
  }

  step(): void {
    this.game?.step();
  }

  view(): ViewMessage | null {
    const g = this.game;
    if (!g) return null;
    const msg = viewFor(g, g.humanId);
    if (g.players.length !== this.sentPlayers) {
      this.sentPlayers = g.players.length;
      msg.players = g.playerInfo();
    }
    return msg;
  }
}

/** The view one player is allowed to receive this tick. */
export function viewFor(g: Game, id: number): ViewMessage {
  const k = g.knowledge.get(id)!;
  const msg = buildView(
    k,
    g.players[id],
    g.riders.filter((r) => r.owner === id),
    g.attacksBy(id),
    {
      tick: g.tick, phase: g.phase, paused: g.paused, result: g.result, you: id, endTick: g.endTick,
      cap: g.cap(g.players[id]), goldRate: g.income(g.players[id]), costs: g.costs(g.players[id]),
    },
    { scouts: g.scoutsOf(id), posts: g.postsOf(id), postRadius: g.postRadius(g.players[id]), seen: g.seenBy(k), ships: g.shipsSeenBy(k) },
  );
  if (refreshIntel(g, k, id)) msg.intel = [...k.intel].map(([pid, v]) => ({ id: pid, troops: v.troops, tick: v.tick }));
  return msg;
}

const INTEL_TICKS = 10;

/**
 * Rivals' troop counts as the player last saw them (Cindy, 13 Dec: shown as old news with their age).
 * A rival's count is learned only while some of their land is in our live sight (capital, towers,
 * scouts, posts, march heads), and then keeps its age. Refreshed once a second.
 * Returns true when the screen should get the list again.
 */
function refreshIntel(g: Game, k: Knowledge, id: number): boolean {
  if (g.phase === 'spawn' || g.tick === k.intelTick) return false;
  if (k.intelTick >= 0 && g.tick - k.intelTick < INTEL_TICKS) return false;
  k.intelTick = g.tick;
  const seen = new Set<number>();
  const live = k.live, owner = k.owner;
  for (let t = 0; t < live.length; t++) if (live[t] && owner[t] && owner[t] !== id) seen.add(owner[t]);
  for (const o of seen) {
    const p = g.players[o];
    if (p?.alive) k.intel.set(o, { troops: Math.floor(p.troops), tick: g.tick });
  }
  return k.intel.size > 0;
}
