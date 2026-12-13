import type { Report } from '../game/protocol';
import { ICONS } from './icons';
import { formatAge } from './state';

/**
 * The news feed: one-line cards at the bottom right, and the News log.
 *
 * The playtest counted 80 to 130 reports a minute in a busy match, and big news drowned in small
 * news. So every report is sorted by how much it matters:
 *  - urgent: the capital falls, enemies at the capital walls, heavy losses, the clock running out.
 *    Always a card, kept longer, marked red.
 *  - important: a new enemy attacking us, archers or scouts lost, research done. A card.
 *  - routine: more news about a war we already know of, our own marches stopping. The log only,
 *    or an update to the card already on screen.
 * News about the same enemy is gathered into one "front": one card that keeps counting (tiles
 * lost, places, riders) instead of a new card for every rider. The delayed-news idea stays in view:
 * rider cards say how old their news is, and the top bar counts riders still on the road.
 */

export type Tier = 'urgent' | 'important' | 'routine';
export type Topic = 'attack' | 'realm' | 'march';

/** How the screen helps the feed: names, the time, and where things are. */
export interface NewsHost {
  name(id: number): string;
  /** Is this tile inside our capital's own lookout circle? */
  nearCapital(tile: number): boolean;
  jumpTo(tile: number): void;
  /** Our own known land, in tiles, to judge what counts as heavy losses. */
  ownTiles(): number;
  /** A card just came up (for a sound): urgent news, or important news on this topic. */
  onCard?(tier: Tier, topic: Topic): void;
}

interface Entry {
  tier: Tier;
  topic: Topic;
  kind: Report['kind'];
  title: string;
  text: string;
  meta: string;
  tile: number;
  li: HTMLLIElement;
  card: HTMLElement | null;
  timer: number;
  shownAt: number;
}

/** Everything one enemy has done to us lately, as one entry. */
interface Front {
  key: string;
  who: string;
  entry: Entry;
  lastTick: number;
  tiles: number;
  places: string[];
  riders: number;
  alarms: number;
  minAge: number;
  maxAge: number;
  escalated: boolean;
  capital: boolean;
  signal: boolean;
}

const FRONT_GAP_TICKS = 450; // 45 s without news ends a front; the next report starts a new card
const MAX_CARDS = 4; // one line each, at the bottom right
const CARD_MS: Record<Tier, number> = { urgent: 20000, important: 10000, routine: 7000 };
const CARD_MAX_MS = 40000; // a front's card leaves after this even if news keeps coming (the log keeps counting)
const NEW_CARD_GAP_MS = 900; // at most about one new card a second; the rest wait their turn
const LOG_MAX = 150;

const ICON: Record<Report['kind'], string> = { rider: 'rider', tower: 'tower', self: 'sword', alarm: 'alarm', info: 'star' };

export class NewsFeed {
  private fronts = new Map<string, Front>();
  private queue: Entry[] = [];
  private lastCardAt = 0;
  private queueTimer = 0;
  private lastAlarm = { text: '', tick: -1e9 };
  /** The same message again within 30 s adds a count to the first one instead of a new card. */
  private recent = new Map<string, { entry: Entry; tick: number; n: number }>();
  private filter: Topic | 'all' = 'all';
  private unread = 0;
  /** Reports per tier since the match began, for tests and the speed meter. */
  readonly counts: Record<Tier, number> = { urgent: 0, important: 0, routine: 0 };
  cardsShown = 0;

  constructor(
    private host: NewsHost,
    private cards: HTMLElement,
    private log: HTMLOListElement,
    private badge: HTMLElement,
    private isLogOpen: () => boolean,
  ) {}

  setFilter(f: Topic | 'all'): void {
    this.filter = f;
    for (const li of this.log.children) (li as HTMLElement).hidden = f !== 'all' && (li as HTMLElement).dataset.topic !== f;
  }

  logOpened(): void {
    this.unread = 0;
    this.renderBadge();
  }

  add(list: Report[]): void {
    for (const r of list) this.one(r);
    while (this.log.children.length > LOG_MAX) this.log.lastChild!.remove();
  }

  private one(r: Report): void {
    // The same live alarm twice within 10 s says nothing new.
    if (r.kind === 'tower' || r.kind === 'alarm') {
      if (r.text === this.lastAlarm.text && r.tick - this.lastAlarm.tick < 100) return;
      this.lastAlarm = { text: r.text, tick: r.tick };
    }
    const attack = parseAttack(r, this.host);
    if (attack) { this.onAttack(r, attack); return; }
    const { tier, topic, title } = classify(r);
    const again = this.recent.get(r.text);
    if (again && r.tick - again.tick < 300) {
      again.tick = r.tick;
      again.n++;
      again.entry.meta = `${again.n} times · last at ${clock(r.tick)}`;
      this.counts.routine++;
      this.refresh(again.entry, false);
      return;
    }
    this.counts[tier]++;
    const entry = this.makeEntry(r, tier, topic, title, r.text, `${ageText(r.ageSec)} · ${clock(r.tick)}`);
    this.recent.set(r.text, { entry, tick: r.tick, n: 1 });
    if (this.recent.size > 40) this.recent.delete(this.recent.keys().next().value!);
    this.offer(entry);
  }

  /** A report of an enemy taking or attacking our land: gathered into that enemy's front. */
  private onAttack(r: Report, a: { key: string; who: string; place: string; tiles: number }): void {
    let f = this.fronts.get(a.key);
    const capital = r.kind === 'tower' && this.host.nearCapital(r.tile);
    if (f && r.tick - f.lastTick > FRONT_GAP_TICKS) f = undefined;
    if (!f) {
      // A new war (or one that went quiet and flared up again): one card.
      const tier: Tier = capital ? 'urgent' : 'important';
      this.counts[tier]++;
      const entry = this.makeEntry(r, tier, 'attack', '', '', '');
      f = { key: a.key, who: a.who, entry, lastTick: r.tick, tiles: 0, places: [], riders: 0, alarms: 0, minAge: Infinity, maxAge: 0, escalated: capital, capital, signal: false };
      this.fronts.set(a.key, f);
      this.absorb(f, r, a, capital);
      this.describe(f);
      this.fillLog(entry);
      this.offer(entry);
      return;
    }
    this.absorb(f, r, a, capital);
    // Heavy losses or enemies at the capital turn a known war urgent, once.
    const heavy = f.tiles >= Math.max(150, this.host.ownTiles() * 0.08);
    if (!f.escalated && (capital || heavy)) {
      f.escalated = true;
      f.entry.tier = 'urgent';
      this.counts.urgent++;
      this.describe(f);
      this.refresh(f.entry, true);
      return;
    }
    this.counts.routine++;
    this.describe(f);
    this.refresh(f.entry, false);
  }

  private absorb(f: Front, r: Report, a: { place: string; tiles: number }, capital: boolean): void {
    f.lastTick = r.tick;
    f.tiles += a.tiles;
    if (a.place && !f.places.includes(a.place)) f.places.push(a.place);
    if (r.kind === 'rider') {
      f.riders++;
      f.minAge = Math.min(f.minAge, r.ageSec);
      f.maxAge = Math.max(f.maxAge, r.ageSec);
    } else f.alarms++;
    f.capital = capital;
    f.signal = r.kind === 'tower' && /^Signal fire/.test(r.text);
    f.entry.kind = r.kind;
    f.entry.tile = r.tile;
  }

  /** Writes a front's title, sentence and small print from what it has gathered. */
  private describe(f: Front): void {
    const e = f.entry;
    const places = f.places.length > 3 ? `${f.places.slice(0, 3).join(', ')} and elsewhere` : joinAnd(f.places);
    const whoCap = f.who.charAt(0).toUpperCase() + f.who.slice(1);
    e.title = f.capital ? 'Enemy at the capital'
      : f.escalated && f.tiles > 0 ? 'Heavy losses'
      : f.signal ? 'Signal fire'
      : f.riders && !f.alarms ? 'A rider arrives' : 'Under attack';
    e.text = f.tiles > 0
      ? `${whoCap} took ${f.tiles} ${f.tiles === 1 ? 'tile' : 'tiles'} of our land near ${places}.`
      : `${whoCap} ${/^the /i.test(f.who) ? 'are' : 'is'} attacking our land near ${places}.`;
    const bits: string[] = [];
    if (f.riders) {
      const lo = Math.round(f.minAge), hi = Math.round(f.maxAge);
      bits.push(`${f.riders} ${f.riders === 1 ? 'rider' : 'riders'}`, `news ${lo === hi ? formatAge(lo) : hi < 60 ? `${lo}–${hi} s` : `${formatAge(lo)}–${formatAge(hi)}`} old`);
    }
    if (f.alarms) bits.push(f.signal ? 'signal fire' : 'seen live');
    bits.push(clock(f.lastTick));
    e.meta = bits.join(' · ');
  }

  private makeEntry(r: Report, tier: Tier, topic: Topic, title: string, text: string, meta: string): Entry {
    const li = document.createElement('li');
    const e: Entry = { tier, topic, kind: r.kind, title: title || titleFor(r, this.host), text, meta, tile: r.tile, li, card: null, timer: 0, shownAt: 0 };
    li.dataset.topic = topic;
    li.onclick = () => this.host.jumpTo(e.tile);
    this.fillLog(e);
    this.log.prepend(li);
    if (this.filter !== 'all' && topic !== this.filter) li.hidden = true;
    if (!this.isLogOpen() && tier !== 'routine') { this.unread++; this.renderBadge(); }
    return e;
  }

  /** Puts a new entry on screen as a card if it matters enough. */
  private offer(e: Entry): void {
    if (e.tier === 'routine') return;
    if (e.tier === 'urgent') { this.showCard(e); return; }
    this.queue.push(e);
    this.pump();
  }

  private pump(): void {
    if (!this.queue.length || this.queueTimer) return;
    const wait = this.lastCardAt + NEW_CARD_GAP_MS - performance.now();
    if (wait > 0) {
      this.queueTimer = window.setTimeout(() => { this.queueTimer = 0; this.pump(); }, wait);
      return;
    }
    // If news piled up, show the newest few and leave the rest in the log.
    if (this.queue.length > MAX_CARDS) this.queue.splice(0, this.queue.length - MAX_CARDS);
    this.showCard(this.queue.shift()!);
    this.pump();
  }

  /** Updates an entry in the log and, if its card is still up (or it just turned urgent), the card too. */
  private refresh(e: Entry, raise: boolean): void {
    this.fillLog(e);
    if (e.li !== this.log.firstChild) this.log.prepend(e.li);
    if (raise) { this.showCard(e); return; }
    if (!e.card) return;
    this.fillCard(e);
    if (performance.now() - e.shownAt < CARD_MAX_MS) {
      clearTimeout(e.timer);
      e.timer = window.setTimeout(() => this.drop(e), CARD_MS[e.tier]);
    }
  }

  private showCard(e: Entry): void {
    this.lastCardAt = performance.now();
    this.host.onCard?.(e.tier, e.topic);
    if (e.card) {
      this.fillCard(e);
      e.card.classList.remove('bump');
      void e.card.offsetWidth;
      e.card.classList.add('bump');
    } else {
      this.cardsShown++;
      e.card = document.createElement('div');
      e.card.onclick = () => this.host.jumpTo(e.tile);
      e.shownAt = performance.now();
      this.fillCard(e);
      this.cards.prepend(e.card);
    }
    // Urgent cards stay on top; the oldest of the rest leave first.
    const live = [...this.cards.children].filter((c) => !c.classList.contains('leaving')) as HTMLElement[];
    live.sort((a, b) => Number(b.dataset.urgent ?? 0) - Number(a.dataset.urgent ?? 0));
    for (const c of live) this.cards.append(c);
    for (const old of live.slice(MAX_CARDS)) {
      old.classList.add('leaving');
      setTimeout(() => old.remove(), 450);
      for (const f of this.fronts.values()) if (f.entry.card === old) f.entry.card = null;
    }
    clearTimeout(e.timer);
    e.timer = window.setTimeout(() => this.drop(e), CARD_MS[e.tier]);
  }

  private drop(e: Entry): void {
    const card = e.card;
    if (!card) return;
    e.card = null;
    clearTimeout(e.timer);
    card.classList.add('leaving');
    setTimeout(() => card.remove(), 450);
  }

  private fillCard(e: Entry): void {
    const c = e.card!;
    c.className = `news ${e.kind} ${e.tier}`;
    c.dataset.urgent = e.tier === 'urgent' ? '1' : '0';
    c.innerHTML = `<span class="tile"><span class="ico">${ICONS[e.tier === 'urgent' ? 'alarm' : ICON[e.kind]]}</span></span><div><div class="title"></div><div class="txt"></div><div class="meta"></div></div>`;
    c.querySelector('.title')!.textContent = e.title;
    c.querySelector('.txt')!.textContent = e.text;
    // One line on screen: keep only how old the news is (or that it was seen live); the log has the rest.
    const bits = e.meta.split(' · ');
    c.querySelector('.meta')!.textContent = bits.find((b) => / old$|live|signal|times/.test(b)) ?? bits[bits.length - 1];
    c.title = `${e.text} (${e.meta})`;
  }

  private fillLog(e: Entry): void {
    e.li.className = `${e.kind} ${e.tier}`;
    e.li.innerHTML = `<span class="ico">${ICONS[ICON[e.kind]]}</span><div><div class="txt"></div><div class="meta"></div></div>`;
    e.li.querySelector('.txt')!.textContent = e.text;
    e.li.querySelector('.meta')!.textContent = e.meta;
  }

  private renderBadge(): void {
    this.badge.textContent = this.unread ? String(Math.min(99, this.unread)) : '';
    this.badge.hidden = !this.unread;
  }
}

/** Reads who attacked, where, and how much land, from a rider report or a live alarm. */
export function parseAttack(r: Report, host: Pick<NewsHost, 'name'>): { key: string; who: string; place: string; tiles: number } | null {
  if (r.kind === 'rider' && r.attacker !== undefined) {
    const who = lowerThe(host.name(r.attacker));
    return { key: who.toLowerCase(), who, place: r.place ?? '', tiles: r.tiles ?? 0 };
  }
  if (r.kind === 'tower') {
    let m = /^(.*?) (?:is|are) attacking our land near (.*?)\.$/.exec(r.text);
    if (m) return { key: lowerThe(m[1]).toLowerCase(), who: lowerThe(m[1]), place: m[2], tiles: 0 };
    m = /^Signal fire from near (.*?): (.*?) attacking our land/.exec(r.text);
    if (m) return { key: lowerThe(m[2]).toLowerCase(), who: lowerThe(m[2]), place: m[1], tiles: 0 };
  }
  return null;
}

/** How much a report that is not about an attack on our land matters. */
export function classify(r: Report): { tier: Tier; topic: Topic; title: string } {
  const t = r.text;
  if (r.kind === 'alarm') {
    if (/^Our capital has fallen/.test(t)) return { tier: 'urgent', topic: 'realm', title: 'Capital fallen' };
    if (/archer/i.test(t)) return { tier: 'important', topic: 'realm', title: 'Archers lost' };
    if (/scouts were caught/.test(t)) return { tier: 'important', topic: 'march', title: 'Scouts caught' };
    return { tier: 'important', topic: 'realm', title: 'Alarm' };
  }
  if (r.kind === 'self') {
    // Armies that meet in the field: losing one is big news, and so is winning (both are rare).
    if (/was destroyed\.?$/.test(t)) return { tier: 'important', topic: 'march', title: 'Army lost' };
    if (/destroyed it\./.test(t)) return { tier: 'important', topic: 'march', title: 'Victory in the field' };
    return { tier: 'routine', topic: 'march', title: 'Our march' };
  }
  if (r.kind === 'info') {
    if (/minutes? left|One minute left/i.test(t)) return { tier: 'urgent', topic: 'realm', title: 'Time is running out' };
    if (/^We caught scouts/.test(t)) return { tier: 'routine', topic: 'realm', title: 'Scouts caught' };
    if (/medieval era/i.test(t)) return { tier: 'important', topic: 'realm', title: 'A new era' };
    if (/^Research done/.test(t)) return { tier: 'important', topic: 'realm', title: 'Scholars' };
    return { tier: 'important', topic: 'realm', title: 'Scribe' };
  }
  return { tier: 'important', topic: 'attack', title: 'News' };
}

function titleFor(r: Report, host: Pick<NewsHost, 'nearCapital'>): string {
  if (r.kind === 'tower') return /^Signal fire/.test(r.text) ? 'Signal fire' : host.nearCapital(r.tile) ? 'From the capital walls' : 'Watchtower';
  if (r.kind === 'rider') return 'A rider arrives';
  return classify(r).title;
}

function lowerThe(name: string): string {
  return name.replace(/^The /, 'the ');
}

function joinAnd(list: string[]): string {
  return list.length <= 1 ? (list[0] ?? 'our border') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function ageText(sec: number): string {
  return sec > 0 ? `news ${formatAge(Math.round(sec))} old` : 'live';
}

function clock(tick: number): string {
  const sec = Math.floor(tick / 10);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
