import { RESEARCH } from '../game/config';
import type { ResearchId } from '../game/protocol';
import type { ClientState } from './state';
import { ICONS } from './icons';

/**
 * Goals that teach the game while you play, three at a time (Cindy, 13 Dec), and short alerts in
 * the style of Hearts of Iron's: a pill that says what needs doing now, which does it on a click.
 * Everything here is worked out from the player's own view, so it needs nothing from the rules.
 */

interface Goal {
  id: string;
  text: string;
  how: string;
  done: (s: ClientState, g: GoalMemory) => boolean;
}

/** What the goals remember across views (a march seen once counts even after it ended). */
interface GoalMemory {
  marched: boolean;
  scouted: boolean;
  tookTribe: boolean;
  tookCountry: boolean;
  cityBase: number;
}

const share = (s: ClientState) => (s.ownerCount[s.you] / Math.max(1, s.playable)) * 100;

/** In teaching order. The first three not yet done are shown. */
const GOALS: Goal[] = [
  { id: 'march', text: 'March into empty land', how: 'Click land next to yours', done: (_s, g) => g.marched },
  { id: 'city', text: 'Build a city', how: 'Press Z, then click your land', done: (s, g) => (s.me?.counts.city ?? 0) > g.cityBase },
  { id: 'tribe', text: 'Take land from a tribe', how: 'Click a tribe’s land to attack it', done: (_s, g) => g.tookTribe },
  { id: 'grow1', text: 'Hold 1% of the map', how: 'Keep marching into open land', done: (s) => share(s) >= 1 },
  { id: 'tower', text: 'Build a watchtower', how: 'Press X: it sees far, live, with no rider', done: (s) => (s.me?.counts.tower ?? 0) > 0 },
  { id: 'research', text: 'Start a research', how: 'Open Research at the top right', done: (s) => !!s.me && (!!s.me.research || s.me.done.length > 0) },
  { id: 'scout', text: 'Send scouts to a rival', how: 'Press T, then click their land', done: (_s, g) => g.scouted },
  { id: 'grow5', text: 'Hold 5% of the map', how: 'Small marches, many of them', done: (s) => share(s) >= 5 },
  { id: 'country', text: 'Take land from a country', how: 'Strike where they look weak', done: (_s, g) => g.tookCountry },
  { id: 'medieval', text: 'Reach the medieval era', how: 'Research it when it opens', done: (s) => (s.me?.era ?? 0) >= 1 },
  { id: 'grow25', text: 'Hold a quarter of the map', how: 'Big marches on weak neighbours', done: (s) => share(s) >= 25 },
  { id: 'win', text: 'Hold 80% of the map', how: 'That wins the match', done: (s) => share(s) >= 80 },
];

export interface AlertActions {
  buildCity: () => void;
  openResearch: () => void;
  troopsFull: () => void;
}

interface Alert { id: string; icon: string; text: string; title: string; act: () => void }

export class Goals {
  private mem: GoalMemory = { marched: false, scouted: false, tookTribe: false, tookCountry: false, cityBase: -1 };
  private finished = new Set<string>();
  /** Goals just done, kept on screen a moment with a tick. */
  private leaving = new Map<string, number>();
  private at = 0;
  private alertList: Alert[] = [];
  /** Called when a goal is done (for a sound and a note). */
  onDone: (text: string) => void = () => {};

  constructor(private box: HTMLElement, private list: HTMLElement, private alertBox: HTMLElement, private actions: AlertActions) {
    alertBox.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-alert]');
      this.alertList.find((a) => a.id === b?.dataset.alert)?.act();
    });
  }

  update(s: ClientState, placing: boolean): void {
    const now = performance.now();
    if (now - this.at < 400) return;
    this.at = now;
    const me = s.me;
    if (!me || s.phase !== 'playing' || !me.alive) { this.box.hidden = true; this.alertBox.hidden = true; return; }
    this.remember(s);
    for (const g of GOALS) {
      if (this.finished.has(g.id) || !g.done(s, this.mem)) continue;
      this.finished.add(g.id);
      // Goals met before they were shown (a fast start) are ticked quietly.
      if (this.shown().some((x) => x.id === g.id)) { this.leaving.set(g.id, now); this.onDone(g.text); }
    }
    for (const [id, t] of this.leaving) if (now - t > 1600) this.leaving.delete(id);
    this.render();
    this.renderAlerts(s, placing);
  }

  private remember(s: ClientState): void {
    const me = s.me!, m = this.mem;
    if (m.cityBase < 0) m.cityBase = me.counts.city;
    if (me.attacks.length) m.marched = true;
    if (me.scouts.length) m.scouted = true;
    for (const a of me.attacks) {
      if (!a.target || a.taken <= 0) continue;
      const kind = s.players.get(a.target)?.kind;
      if (kind === 'tribe') m.tookTribe = true;
      else if (kind === 'country' || kind === 'human') m.tookCountry = true;
    }
  }

  /** The goals on screen: ones just done (still showing their tick), then the next ones not done. */
  private shown(): Goal[] {
    const out: Goal[] = [];
    for (const g of GOALS) {
      if (this.leaving.has(g.id) || !this.finished.has(g.id)) out.push(g);
      if (out.length - this.leaving.size >= 3) break;
    }
    return out;
  }

  private render(): void {
    const items = this.shown();
    if (!items.length) { this.box.hidden = true; return; }
    const html = items.map((g) => {
      const done = this.leaving.has(g.id);
      return `<li class="${done ? 'done' : ''}"><span class="ck">${done ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ''}</span><span class="gt"><b>${g.text}</b><small>${g.how}</small></span></li>`;
    }).join('');
    if (this.list.dataset.html !== html) { this.list.dataset.html = html; this.list.innerHTML = html; }
    this.box.hidden = false;
  }

  /** At most three alerts, most urgent first. */
  private renderAlerts(s: ClientState, placing: boolean): void {
    const me = s.me!;
    const out: Alert[] = [];
    if (me.troops >= me.cap * 0.92) out.push({ id: 'full', icon: ICONS.troops, text: 'Troops full', title: 'Your army is at its limit and has stopped growing. Send a march so it grows again.', act: this.actions.troopsFull });
    if (!placing && me.gold >= me.costs.city) out.push({ id: 'city', icon: ICONS.city, text: 'City ready', title: 'You have the gold for a city: more troops and gold. Click to place one.', act: this.actions.buildCity });
    if (!me.research && researchReady(s)) out.push({ id: 'research', icon: ICONS.research, text: 'Scholars idle', title: 'You can pay for a research now. Click to choose one.', act: this.actions.openResearch });
    this.alertList = out.slice(0, 3);
    const html = this.alertList.map((a) => `<button type="button" class="alert" data-alert="${a.id}" title="${a.title}"><span class="ico">${a.icon}</span>${a.text}</button>`).join('');
    if (this.alertBox.dataset.html !== html) { this.alertBox.dataset.html = html; this.alertBox.innerHTML = html; }
    this.alertBox.hidden = !html;
  }
}

/** Some research we could start right now: open, not known, for our era, and affordable. */
function researchReady(s: ClientState): boolean {
  const me = s.me!;
  for (const id of Object.keys(RESEARCH) as ResearchId[]) {
    const r = RESEARCH[id];
    if (me.done.includes(id) || r.era > me.era) continue;
    if (r.after && s.tick / 10 < r.after * 60) continue;
    if (id === 'medieval' && me.era > 0) continue;
    if (me.gold >= r.gold) return true;
  }
  return false;
}
