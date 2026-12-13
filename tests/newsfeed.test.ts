import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Game } from '../src/game/game';
import { CAPITAL_SIGHT } from '../src/game/config';
import type { Report } from '../src/game/protocol';
import { viewFor } from '../src/game/session';
import { classify, NewsFeed, parseAttack } from '../src/client/news';
import { at, map } from './helpers';

/**
 * The news feed on screen. The playtest counted 80 to 130 reports a minute in a busy match, one card
 * each. These tests check that the feed gathers them (one card per enemy front, at most three on
 * screen), that big news still gets through, and that the delayed-news facts stay on the cards.
 */

const HUMAN = 1;

/** Just enough of the page for the feed: elements that hold children, classes, data and text. */
class El {
  children: El[] = [];
  parent: El | null = null;
  dataset: Record<string, string> = {};
  hidden = false;
  textContent = '';
  onclick: (() => void) | null = null;
  readonly offsetWidth = 0;
  private parts = new Map<string, El>();
  private classes = new Set<string>();
  constructor(readonly tag: string) {}
  get className(): string { return [...this.classes].join(' '); }
  set className(v: string) { this.classes = new Set(v.split(/\s+/).filter(Boolean)); }
  readonly classList = {
    add: (c: string) => { this.classes.add(c); },
    remove: (c: string) => { this.classes.delete(c); },
    contains: (c: string) => this.classes.has(c),
  };
  set innerHTML(_html: string) { this.parts.clear(); }
  querySelector(sel: string): El {
    let p = this.parts.get(sel);
    if (!p) { p = new El('div'); this.parts.set(sel, p); }
    return p;
  }
  get firstChild(): El | null { return this.children[0] ?? null; }
  get lastChild(): El | null { return this.children[this.children.length - 1] ?? null; }
  prepend(c: El): void { c.remove(); c.parent = this; this.children.unshift(c); }
  append(c: El): void { c.remove(); c.parent = this; this.children.push(c); }
  remove(): void {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  text(): string { return `${this.querySelector('.title').textContent} | ${this.querySelector('.txt').textContent} | ${this.querySelector('.meta').textContent}`; }
}

function makeFeed(host: Partial<ConstructorParameters<typeof NewsFeed>[0]> = {}) {
  const cards = new El('div'), log = new El('ol'), badge = new El('span');
  const feed = new NewsFeed(
    { name: (id) => `Player ${id}`, nearCapital: () => false, jumpTo: () => {}, ownTiles: () => 1000, ...host },
    cards as unknown as HTMLElement, log as unknown as HTMLOListElement, badge as unknown as HTMLElement, () => false,
  );
  const shown = () => cards.children.filter((c) => !c.classList.contains('leaving'));
  return { feed, cards, log, badge, shown };
}

let nextId = 1;
function report(tick: number, kind: Report['kind'], text: string, extra: Partial<Report> = {}): Report {
  return { id: nextId++, tick, kind, text, tile: 5, ageSec: 0, ...extra };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { createElement: (tag: string) => new El(tag) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('reading reports', () => {
  it('finds who attacked and where in rider, watchtower and signal fire reports', () => {
    const name = (id: number) => (id === 3 ? 'The Arverni' : 'Rome');
    expect(parseAttack(report(10, 'rider', 'Rome took 4 tiles of our land near Lutetia.', { attacker: 2, tiles: 4, place: 'Lutetia', ageSec: 12 }), { name }))
      .toEqual({ key: 'rome', who: 'Rome', place: 'Lutetia', tiles: 4 });
    expect(parseAttack(report(10, 'rider', 'x', { attacker: 3, tiles: 1, place: 'Gergovia' }), { name })?.who).toBe('the Arverni');
    expect(parseAttack(report(10, 'tower', 'The Arverni are attacking our land near Gergovia.'), { name }))
      .toEqual({ key: 'the arverni', who: 'the Arverni', place: 'Gergovia', tiles: 0 });
    expect(parseAttack(report(10, 'tower', 'Signal fire from near Massilia: Rome attacking our land. A rider follows with details.'), { name }))
      .toEqual({ key: 'rome', who: 'Rome', place: 'Massilia', tiles: 0 });
    expect(parseAttack(report(10, 'info', 'Research done: Roads.'), { name })).toBeNull();
  });

  it('ranks news by how much it matters', () => {
    expect(classify(report(1, 'alarm', 'Our capital has fallen! A new seat was raised at Lutetia.')).tier).toBe('urgent');
    expect(classify(report(1, 'info', '5 minutes left: the realm with the most land when time runs out wins.')).tier).toBe('urgent');
    expect(classify(report(1, 'info', 'One minute left: the realm with the most land when time runs out wins.')).tier).toBe('urgent');
    expect(classify(report(1, 'alarm', 'Our archers near Lutetia were overrun.')).tier).toBe('important');
    expect(classify(report(1, 'info', 'Research done: Roads.')).tier).toBe('important');
    expect(classify(report(1, 'self', 'Our march on Rome has stopped.')).tier).toBe('routine');
    expect(classify(report(1, 'self', 'Our march into Gaul near Lutetia turned back. 3,200 troops came home.')).tier).toBe('routine');
    expect(classify(report(1, 'self', 'Our march near Lutetia met a bigger army from Rome and was destroyed.')).tier).toBe('important');
    expect(classify(report(1, 'self', 'Our army near Lutetia met a march from Rome and destroyed it. 2,100 troops march on.')).tier).toBe('important');
    expect(classify(report(1, 'info', 'We caught scouts from Rome.')).tier).toBe('routine');
  });
});

describe('the news feed', () => {
  it('gathers one enemy\'s riders into one card that keeps count, with the age of the news', () => {
    const { feed, shown } = makeFeed();
    for (let i = 0; i < 12; i++) {
      feed.add([report(100 + i * 20, 'rider', 'r', { attacker: 2, tiles: 3, place: i % 2 ? 'Lutetia' : 'Cenabum', ageSec: 10 + i })]);
      vi.advanceTimersByTime(2000);
    }
    expect(shown()).toHaveLength(1);
    expect(feed.cardsShown).toBe(1);
    const t = shown()[0].text();
    expect(t).toContain('Player 2 took 36 tiles of our land near Cenabum and Lutetia.');
    expect(t).toMatch(/news 10–21 s old$/);
    // The one-line card keeps only the age; the rest is in its hover text and in the log.
    expect((shown()[0] as unknown as { title: string }).title).toContain('12 riders');
  });

  it('starts a new card when a war flares up again after a quiet spell', () => {
    const { feed } = makeFeed();
    feed.add([report(100, 'rider', 'r', { attacker: 2, tiles: 3, place: 'A', ageSec: 10 })]);
    vi.advanceTimersByTime(60000);
    feed.add([report(100 + 600, 'rider', 'r', { attacker: 2, tiles: 3, place: 'A', ageSec: 10 })]);
    expect(feed.cardsShown).toBe(2);
  });

  it('turns a known war urgent once on heavy losses, and puts urgent cards on top', () => {
    const { feed, shown } = makeFeed({ ownTiles: () => 1000 });
    feed.add([report(100, 'rider', 'r', { attacker: 3, tiles: 2, place: 'B', ageSec: 5 })]);
    vi.advanceTimersByTime(1000);
    feed.add([report(110, 'rider', 'r', { attacker: 2, tiles: 2, place: 'A', ageSec: 5 })]);
    vi.advanceTimersByTime(1000);
    expect(shown()[0].text()).toContain('Player 2');
    feed.add([report(120, 'rider', 'r', { attacker: 3, tiles: 200, place: 'B', ageSec: 5 })]);
    expect(feed.counts.urgent).toBe(1);
    expect(shown()[0].text()).toMatch(/^Heavy losses \| Player 3 took 202 tiles/);
    expect(shown()[0].classList.contains('urgent')).toBe(true);
    feed.add([report(130, 'rider', 'r', { attacker: 3, tiles: 200, place: 'B', ageSec: 5 })]);
    expect(feed.counts.urgent).toBe(1);
  });

  it('calls an attack seen from the capital walls urgent', () => {
    const { feed, shown } = makeFeed({ nearCapital: () => true, name: () => 'Rome' });
    feed.add([report(100, 'tower', 'Rome is attacking our land near Lutetia.')]);
    expect(shown()[0].text()).toMatch(/^Enemy at the capital \| Rome is attacking our land near Lutetia\./);
    expect(feed.counts.urgent).toBe(1);
  });

  it('merges the same message repeated within half a minute', () => {
    const { feed, log } = makeFeed();
    for (let i = 0; i < 4; i++) feed.add([report(100 + i * 120, 'alarm', 'Our capital has fallen! A new seat was raised at Lutetia.')]);
    expect(feed.cardsShown).toBe(1);
    expect(log.children).toHaveLength(1);
    expect(log.children[0].querySelector('.meta').textContent).toMatch(/^4 times/);
  });

  it('never shows more than four cards, and keeps every report in the log', () => {
    const { feed, shown, log } = makeFeed();
    for (let i = 0; i < 10; i++) feed.add([report(100, 'rider', 'r', { attacker: 10 + i, tiles: 1, place: 'A', ageSec: 5 })]);
    for (let i = 0; i < 20; i++) { vi.advanceTimersByTime(300); expect(shown().length).toBeLessThanOrEqual(4); }
    expect(log.children).toHaveLength(10);
    expect(feed.cardsShown).toBeLessThanOrEqual(5);
  });

  it('keeps a busy ten-minute match to a few cards a minute', () => {
    // Central Germany among many tribes, on Hard (computer countries at full strength and war-minded):
    // the busiest case the feed has to handle (about 20 reports a minute with the OpenFront-like pace;
    // the playtest saw 80 to 130 before it). Normal is much quieter.
    const g = new Game(map, { seed: 2, human: true, difficulty: 'hard' });
    g.handle(HUMAN, { type: 'spawn', tile: at(50.0, 10.0) });
    // The basic AI plays our realm, so it grows, fights on several borders and gets news like a player.
    g.players[HUMAN].aiControl = true;
    const { feed, shown } = makeFeed({
      name: (id) => g.players[id]?.name ?? '?',
      nearCapital: (t) => t >= 0 && map.dist(t, g.players[HUMAN].capital) <= CAPITAL_SIGHT,
      ownTiles: () => g.players[HUMAN].tiles,
    });
    let raw = 0, maxShown = 0, urgentRaw = 0;
    const minutes = 10;
    for (let i = 0; i < minutes * 600; i++) {
      g.step();
      const reports = viewFor(g, HUMAN).reports;
      raw += reports.length;
      urgentRaw += reports.filter((r) => r.kind === 'alarm' && /capital has fallen/.test(r.text)).length;
      feed.add(reports);
      vi.advanceTimersByTime(100);
      maxShown = Math.max(maxShown, shown().length);
    }
    const perMin = feed.cardsShown / minutes;
    // Enough happened for the test to mean something (if the rules change, pick a busier seed or start).
    // (Marches were halved in speed on 13 Dec, so a match makes fewer reports: 125 here then.)
    expect(raw, 'too quiet a match to test the feed').toBeGreaterThan(100);
    expect(maxShown).toBeLessThanOrEqual(4);
    // Many reports a minute; the screen shows a handful of cards a minute.
    expect(feed.cardsShown).toBeLessThan(raw / 3);
    expect(perMin).toBeLessThanOrEqual(6);
    if (urgentRaw) expect(feed.counts.urgent).toBeGreaterThan(0);
  }, 120_000);
});
