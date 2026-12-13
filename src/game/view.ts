import type { Attack, GameResult, Player, Post, Rider, Scout } from './game';
import type { Knowledge } from './knowledge';
import type { BuildingType, SeenAttack, ShipView, UnitType, ViewMessage } from './protocol';
import { ONE_ONLY, POST_RADIUS, UNITS } from './config';

/** Things outside Knowledge that one player may see: their own scouts and posts, and marches in their live sight. */
export interface ViewExtras {
  scouts: Scout[];
  posts: Post[];
  postRadius: number;
  seen: SeenAttack[];
  ships?: ShipView[];
}

/**
 * Builds what one player's screen receives. It reads ONLY that player's Knowledge, their own
 * counters and their own riders. It is never given the true map, so it can't leak hidden land.
 */
export function buildView(
  k: Knowledge,
  me: Player,
  myRiders: Rider[],
  attacks: Attack[],
  state: {
    tick: number; phase: ViewMessage['phase']; paused: boolean; result: GameResult | null; you: number; endTick?: number;
    /** The player's troop cap, gold per second and building prices (worked out by the game). */
    cap: number; goldRate: number; costs: Record<BuildingType, number>;
  },
  extras: ViewExtras = { scouts: [], posts: [], postRadius: POST_RADIUS, seen: [] },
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
      cap: Math.floor(state.cap),
      gold: Math.floor(me.gold),
      goldRate: state.goldRate,
      knownTiles: 0,
      capital: me.capital,
      attacks: attacks.map((a) => ({
        id: a.id, target: a.target, troops: Math.floor(a.troops), taken: a.taken, unit: a.unit, tip: a.tip, focus: a.focus,
      })),
      era: me.era,
      research: me.research ? {
        item: me.research.item,
        progress: Math.min(1, (state.tick - me.research.startTick) / Math.max(1, me.research.endTick - me.research.startTick)),
      } : null,
      done: [...me.done],
      costs: costsOf(me, state.costs),
      counts: { ...me.counts },
      units: unitsOf(me),
      scouts: extras.scouts.map((s) => ({
        id: s.id, x: s.x, y: s.y, targetX: s.tx, targetY: s.ty, sight: s.sight, leaveTick: s.leaveTick,
      })),
      posts: extras.posts.map((p) => ({ id: p.id, tile: p.tile, troops: Math.floor(p.troops), radius: extras.postRadius })),
    },
    seen: extras.seen,
    ships: extras.ships ?? [],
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
    msg.result = {
      winner: state.result.winner, youWon: state.result.winner === state.you, keepPlaying: state.result.keepPlaying, reason: state.result.reason,
    };
  }
  if (state.endTick !== undefined && state.endTick > 0) msg.endTick = state.endTick;
  return msg;
}

function costsOf(p: Player, costs: Record<BuildingType, number>): Record<BuildingType, number> {
  const out = {} as Record<BuildingType, number>;
  for (const k of Object.keys(p.counts) as BuildingType[]) {
    out[k] = ONE_ONLY.includes(k) && p.counts[k] > 0 ? 0 : costs[k];
  }
  return out;
}

function unitsOf(p: Player): Record<UnitType, boolean> {
  const out = {} as Record<UnitType, boolean>;
  for (const k of Object.keys(UNITS) as UnitType[]) {
    const needs = UNITS[k].needs;
    out[k] = !needs || p.counts[needs] > 0;
  }
  return out;
}


