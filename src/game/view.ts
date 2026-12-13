import type { GameResult, Player, Rider } from './game';
import type { Knowledge } from './knowledge';
import type { ViewMessage } from './protocol';
import { cityCost, goldIncome, towerCost, troopCap } from './config';

/**
 * Builds what one player's screen receives. It reads ONLY that player's Knowledge, their own
 * counters and their own riders. It is never given the true map, so it can't leak hidden land.
 */
export function buildView(
  k: Knowledge,
  me: Player,
  myRiders: Rider[],
  attacks: { id: number; target: number; troops: number; taken: number }[],
  state: { tick: number; phase: ViewMessage['phase']; paused: boolean; result: GameResult | null; you: number },
): ViewMessage {
  const dirty = k.drainDirty();
  const tiles = Int32Array.from(dirty);
  const owners = new Uint16Array(dirty.length);
  const times = new Int32Array(dirty.length);
  for (let i = 0; i < dirty.length; i++) {
    owners[i] = k.owner[dirty[i]];
    times[i] = k.time[dirty[i]];
  }
  const msg: ViewMessage = {
    type: 'view',
    tick: state.tick,
    phase: state.phase,
    paused: state.paused,
    tiles, owners, times,
    me: {
      alive: me.alive,
      troops: Math.floor(me.troops),
      cap: Math.floor(troopCap(me.tiles, me.cities, false)),
      gold: Math.floor(me.gold),
      goldRate: goldIncome(me.tiles, me.cities),
      knownTiles: 0,
      capital: me.capital,
      attacks: attacks.map((a) => ({ id: a.id, target: a.target, troops: Math.floor(a.troops), taken: a.taken })),
      cityCost: cityCost(me.cities),
      towerCost: towerCost(me.towers),
    },
    riders: myRiders.map((r) => ({ id: r.id, from: r.from, to: r.to, departTick: r.departTick, arriveTick: r.arriveTick })),
    reports: k.newReports,
  };
  k.newReports = [];
  if (k.liveChanged) {
    msg.live = k.live.slice();
    msg.sightSources = k.sightSources.map((s) => ({ ...s }));
    k.liveChanged = false;
  }
  if (k.buildingsChanged) {
    msg.buildings = k.knownBuildings();
    k.buildingsChanged = false;
  }
  if (me.toast) {
    msg.toast = me.toast;
    me.toast = undefined;
  }
  if (state.result) {
    msg.result = { winner: state.result.winner, youWon: state.result.winner === state.you, keepPlaying: state.result.keepPlaying };
  }
  return msg;
}
