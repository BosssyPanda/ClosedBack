import { Game } from './game';
import { GameMap, MapData } from './map';
import type { ClientMessage, InitMessage, ViewMessage } from './protocol';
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
  return buildView(
    k,
    g.players[id],
    g.riders.filter((r) => r.owner === id),
    g.attacksBy(id),
    { tick: g.tick, phase: g.phase, paused: g.paused, result: g.result, you: id, endTick: g.endTick },
    { scouts: g.scoutsOf(id), posts: g.postsOf(id), postRadius: g.postRadius(g.players[id]), seen: g.seenBy(k) },
  );
}
