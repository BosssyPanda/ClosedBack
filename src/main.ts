import { CUT_OFF, GameMap } from './game/map';
import type { Report, ServerMessage } from './game/protocol';
import { DEFAULT_MAP, loadMap } from './map';
import { reliefUrl } from './map/relief';
import { mountMapPicker } from './client/mappicker';
import { connectSolo, Connection } from './client/connection';
import { Renderer } from './client/renderer';
import { ClientState, formatAge, formatNumber } from './client/state';
import { ICONS } from './client/icons';
import { STYLE as pal } from './client/palette';
import type { Relief } from './client/basemap';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

for (const el of document.querySelectorAll<HTMLElement>('[data-ico]')) el.innerHTML = ICONS[el.dataset.ico!] ?? '';

// The map, screen state and renderer are rebuilt whenever a different map is picked.
let map!: GameMap;
let state!: ClientState;
let mapId = DEFAULT_MAP;
let renderer: Renderer | undefined;
let conn: Connection | null = null;
let ratio = 0.5;
let bannerTimer = 0;

/** Puts the style's panel colours and legend swatches into CSS. */
function applyStyle(): void {
  const root = document.documentElement.style;
  for (const [k, v] of Object.entries(pal.ui)) root.setProperty(k, v);
  const h = parseInt(pal.human.slice(1), 16);
  const [r, g, b] = [(h >> 16) & 255, (h >> 8) & 255, h & 255];
  const m = pal.staleMix;
  root.setProperty('--sw-live', pal.human);
  // Same sum the map uses for one-minute-old news, laid over plain land.
  const mix = Math.min(0.85, pal.staleLift + 0.14), a = pal.stale - pal.staleOld * 0.5;
  const sw = [r, g, b].map((c, i) => Math.round((c * (1 - mix) + m[i] * mix) * a + pal.land[i] * (1 - a)));
  root.setProperty('--sw-stale', `rgb(${sw.join(',')})`);
  root.setProperty('--sw-unknown', `rgb(${pal.mist.join(',')})`);
}

/** Loads the height image used for hill shading; the map still works without it. */
async function loadRelief(url: string): Promise<Relief | null> {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
    const data = new Uint8Array(c.width * c.height);
    for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4];
    return { w: c.width, h: c.height, data };
  } catch {
    return null;
  }
}

async function boot(): Promise<void> {
  applyStyle();
  // Let the fonts load so the map names use them (give up after 2 s).
  await Promise.race([
    Promise.all([document.fonts.load('700 20px "Cinzel"'), document.fonts.load('500 16px "Alegreya Sans"')]).catch(() => null),
    new Promise((r) => setTimeout(r, 2000)),
  ]);
  const go = $<HTMLButtonElement>('go');
  const picker = mountMapPicker($('mappick'), mapId, async (id) => {
    go.disabled = true;
    go.textContent = 'Drawing the map…';
    picker.setBusy(true);
    await prepareMap(id);
    picker.setBusy(false);
    go.disabled = false;
    go.textContent = 'Start a match';
  });
  picker.setBusy(true);
  await prepareMap(mapId);
  picker.setBusy(false);
  requestAnimationFrame(frame);
  go.disabled = false;
  go.textContent = 'Start a match';
  go.onclick = start;
}

/** Loads a map and builds the screen state and renderer for it. Call before a match starts on that map. */
async function prepareMap(id: string): Promise<void> {
  const [data, relief] = await Promise.all([loadMap(id), loadRelief(reliefUrl(id))]);
  // Let the button text paint before the base map is drawn (it takes a moment on big maps).
  await new Promise((r) => setTimeout(r, 30));
  mapId = id;
  map = new GameMap(data);
  state = new ClientState(map, pal);
  renderer = new Renderer($('map') as HTMLCanvasElement, state, pal, relief);
  sizeMinimap();
}

/** Start hint naming the map's great powers. */
function spawnHint(): string {
  const names = map.countries.map((c) => c.name);
  const list = names.length <= 3 ? names.join(', ').replace(/, ([^,]*)$/, ' and $1') : `${names.slice(0, 3).join(', ')} and the other empires`;
  return `Click open land to found your capital. Stay clear of ${list}.`;
}

async function start(): Promise<void> {
  $<HTMLButtonElement>('go').disabled = true;
  conn = await connectSolo();
  conn.onMessage(onMessage);
  // #fast in the address runs the clock faster, for testing.
  conn.send({ type: 'start', seed: Math.floor(Math.random() * 1e9), speed: location.hash === '#fast' ? 5 : 1, map: mapId });
  $('start').hidden = true;
  for (const id of ['topbar', 'cards', 'bottom', 'minibox', 'legend']) $(id).hidden = false;
  showBanner(spawnHint(), 0, true);
}

function onMessage(msg: ServerMessage): void {
  if (msg.type === 'init') { state.init(msg); return; }
  if (msg.type !== 'view') return;
  const wasSpawn = state.phase === 'spawn';
  const fresh = state.apply(msg);
  if (wasSpawn && state.phase === 'playing') {
    hideBanner();
    if (state.me && state.me.capital >= 0) renderer?.centerOn(state.me.capital);
    if (renderer) renderer.cam.zoom = Math.max(renderer.cam.zoom, 3);
  }
  if (msg.toast) showBanner(msg.toast, 3000);
  if (fresh.length) addReports(fresh);
  updateHud();
  if (msg.result) showEnd(msg.result);
}

// ------------------------------------------------------------------ HUD

function updateHud(): void {
  const me = state.me;
  if (!me) return;
  $('troops').textContent = formatNumber(me.troops);
  $('troopcap').textContent = `/ ${formatNumber(me.cap)}`;
  $('troopbar').style.width = `${Math.min(100, (me.troops / me.cap) * 100)}%`;
  $('gold').textContent = formatNumber(me.gold);
  $('goldrate').textContent = `+${Math.round(me.goldRate)}/s`;
  const share = (state.knownTiles / state.playable) * 100;
  $('land').textContent = `${share.toFixed(share < 1 ? 2 : 1)}%`;
  const sec = Math.floor(state.tick / 10);
  $('clock').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  $('marches').innerHTML = me.attacks
    .map((a) => `<li>Marching into <b>${esc(a.target ? state.name(a.target) : 'empty land')}</b>: ${formatNumber(a.troops)} troops, ${a.taken} tiles taken</li>`)
    .join('');
  $('pauselbl').textContent = state.paused ? 'Resume' : 'Pause';
  $('pause').querySelector('.ico')!.innerHTML = ICONS[state.paused ? 'play' : 'pause'];
  showRatio();
}

function showRatio(): void {
  $('ratioval').textContent = `${Math.round(ratio * 100)}%`;
  $('ratiotroops').textContent = state.me ? `${formatNumber(Math.floor(state.me.troops * ratio))} troops` : '';
  const input = $<HTMLInputElement>('ratio');
  if (Number(input.value) !== Math.round(ratio * 100)) input.value = String(Math.round(ratio * 100));
}

const KIND_TITLE: Record<Report['kind'], string> = {
  rider: 'A rider arrives', tower: 'Watchtower', self: 'Our march', alarm: 'Alarm', info: 'Scribe',
};
const KIND_ICON: Record<Report['kind'], string> = {
  rider: 'rider', tower: 'tower', self: 'sword', alarm: 'alarm', info: 'star',
};
const CARD_MS = 12000;
const MAX_CARDS = 4;

/** One piece of news: shown as a card that slides in and out, and kept in the news log. */
interface Entry { kind: Report['kind']; text: string; meta: string; tile: number; li: HTMLLIElement; card: HTMLElement | null; timer: number }
/** Rider reports about the same enemy that arrive close together are shown as one entry. */
interface Group { entry: Entry; attacker: number; tick: number; tiles: number; places: string[]; riders: number; minAge: number; maxAge: number }
let lastGroup: Group | null = null;
let lastAlarm = { text: '', tick: -1e9 };

function clock(tick: number): string {
  const sec = Math.floor(tick / 10);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function jumpTo(tile: number): void {
  if (tile < 0 || !renderer) return;
  renderer.centerOn(tile);
  renderer.flash = { tile, until: performance.now() + 1500 };
}

function fillCard(e: Entry): void {
  if (!e.card) return;
  e.card.innerHTML = `<span class="tile"><span class="ico">${ICONS[KIND_ICON[e.kind]]}</span></span><div><div class="title">${KIND_TITLE[e.kind]}</div><div class="txt"></div><div class="meta"></div></div>`;
  e.card.querySelector('.txt')!.textContent = e.text;
  e.card.querySelector('.meta')!.textContent = e.meta;
}

function fillLog(e: Entry): void {
  e.li.innerHTML = `<span class="ico">${ICONS[KIND_ICON[e.kind]]}</span><div><div class="txt"></div><div class="meta"></div></div>`;
  e.li.querySelector('.txt')!.textContent = e.text;
  e.li.querySelector('.meta')!.textContent = e.meta;
}

function dropCard(e: Entry): void {
  const card = e.card;
  if (!card) return;
  e.card = null;
  clearTimeout(e.timer);
  card.classList.add('leaving');
  setTimeout(() => card.remove(), 450);
}

/** Shows (or refreshes) the entry's card at the top of the stack. */
function showCard(e: Entry, refresh: boolean): void {
  const box = $('cards');
  if (e.card && refresh) {
    fillCard(e);
    e.card.classList.remove('bump');
    void e.card.offsetWidth;
    e.card.classList.add('bump');
  } else {
    e.card = document.createElement('div');
    e.card.className = `news ${e.kind}`;
    e.card.onclick = () => jumpTo(e.tile);
    fillCard(e);
    box.prepend(e.card);
    const live = [...box.children].filter((c) => !c.classList.contains('leaving'));
    for (const old of live.slice(MAX_CARDS)) {
      old.classList.add('leaving');
      setTimeout(() => old.remove(), 450);
    }
  }
  clearTimeout(e.timer);
  e.timer = window.setTimeout(() => dropCard(e), CARD_MS);
}

function addReports(list: Report[]): void {
  const ol = $('reports');
  for (const r of list) {
    if (r.kind === 'tower' || r.kind === 'alarm') {
      if (r.text === lastAlarm.text && r.tick - lastAlarm.tick < 100) continue;
      lastAlarm = { text: r.text, tick: r.tick };
    }
    if (r.kind === 'rider' && r.attacker !== undefined && lastGroup && lastGroup.attacker === r.attacker
      && r.tick - lastGroup.tick < 60 && ol.firstChild === lastGroup.entry.li) {
      const g = lastGroup;
      g.tick = r.tick;
      g.tiles += r.tiles ?? 0;
      if (r.place && !g.places.includes(r.place)) g.places.push(r.place);
      g.riders++;
      g.minAge = Math.min(g.minAge, r.ageSec);
      g.maxAge = Math.max(g.maxAge, r.ageSec);
      const who = state.name(g.attacker);
      const places = g.places.length > 3 ? `${g.places.slice(0, 3).join(', ')} and elsewhere` : g.places.join(', ').replace(/, ([^,]*)$/, ' and $1');
      const ages = Math.round(g.minAge) === Math.round(g.maxAge) ? `${Math.round(g.minAge)}` : `${Math.round(g.minAge)}–${Math.round(g.maxAge)}`;
      g.entry.text = `${who} took ${g.tiles} tiles of our land near ${places}.`;
      g.entry.meta = `${g.riders} riders · news ${ages} s old · arrived ${clock(r.tick)}`;
      fillLog(g.entry);
      showCard(g.entry, true);
      continue;
    }
    const age = r.ageSec > 0 ? `news ${formatAge(Math.round(r.ageSec))} old` : 'live';
    const li = document.createElement('li');
    li.className = r.kind;
    const entry: Entry = { kind: r.kind, text: r.text, meta: `${age} · arrived ${clock(r.tick)}`, tile: r.tile, li, card: null, timer: 0 };
    fillLog(entry);
    li.onclick = () => jumpTo(r.tile);
    ol.prepend(li);
    showCard(entry, false);
    lastGroup = r.kind === 'rider' && r.attacker !== undefined
      ? { entry, attacker: r.attacker, tick: r.tick, tiles: r.tiles ?? 0, places: r.place ? [r.place] : [], riders: 1, minAge: r.ageSec, maxAge: r.ageSec }
      : null;
  }
  while (ol.children.length > 40) ol.lastChild!.remove();
}

$('newslog').onclick = () => {
  const log = $('log');
  log.hidden = !log.hidden;
  $('newslog').classList.toggle('on', !log.hidden);
};

// ------------------------------------------------------------------ minimap

const mini = $<HTMLCanvasElement>('minimap');
function sizeMinimap(): void {
  const dpr = window.devicePixelRatio || 1;
  mini.width = Math.round(mini.clientWidth * dpr) || 240;
  mini.height = Math.round(mini.clientHeight * dpr) || 191;
}
let miniDrag = false;
function miniMove(e: PointerEvent): void {
  if (!renderer) return;
  const r = mini.getBoundingClientRect();
  renderer.lookAt(((e.clientX - r.left) / r.width) * map.width, ((e.clientY - r.top) / r.height) * map.height);
  closeMenu();
}
mini.addEventListener('pointerdown', (e) => { miniDrag = true; mini.setPointerCapture(e.pointerId); miniMove(e); });
mini.addEventListener('pointermove', (e) => { if (miniDrag) miniMove(e); });
mini.addEventListener('pointerup', () => { miniDrag = false; });

function showBanner(text: string, ms: number, spawn = false): void {
  const b = $('banner');
  b.textContent = text;
  b.className = spawn ? 'spawn' : '';
  b.hidden = false;
  clearTimeout(bannerTimer);
  if (ms) bannerTimer = window.setTimeout(() => {
    if (state.phase === 'spawn') showBanner(spawnHint(), 0, true);
    else hideBanner();
  }, ms);
}
function hideBanner(): void { $('banner').hidden = true; }

function showEnd(result: NonNullable<ClientState['result']>): void {
  if (result.keepPlaying) { $('end').hidden = true; return; }
  if (!$('end').hidden) return;
  $('end').hidden = false;
  $('endtitle').textContent = result.youWon ? 'Victory' : 'Defeat';
  $('endtext').textContent = result.youWon
    ? 'You hold 80% of the land. You can keep playing or start again.'
    : state.me?.alive
      ? `${state.name(result.winner)} holds 80% of the land.`
      : `Your realm has fallen. ${state.name(result.winner)} is the strongest power left.`;
  $('keep').hidden = !result.youWon;
}
$('keep').onclick = () => { conn?.send({ type: 'keepPlaying' }); $('end').hidden = true; };
$('again').onclick = () => location.reload();

// ------------------------------------------------------------------ menu

function closeMenu(): void { $('menu').hidden = true; }

function openMenu(tile: number, sx: number, sy: number): void {
  const menu = $('menu');
  const me = state.me;
  if (!me || !me.alive) return;
  const town = map.nearestTown(tile);
  if (!map.isLand(tile)) {
    if (map.terrain[tile] === CUT_OFF) { showBanner('A far island. No crossing reaches it.', 2500); }
    closeMenu();
    return;
  }
  const o = state.owner[tile];
  const seen = state.time[tile] >= 0;
  const live = state.live[tile] === 1;
  const age = live ? 'seen live' : seen ? `news ${formatAge(state.ageSec(tile))} old` : 'never seen';
  let html: string;
  if (seen && o === state.you) {
    html = `<div class="head"><b>Our land near ${esc(town)}</b><span>${age}</span></div>
      <button data-act="city" ${me.gold < me.cityCost ? 'disabled' : ''}><span class="ico">${ICONS.city}</span>Build city<span class="cost">${formatNumber(me.cityCost)} gold</span></button>
      <div class="note">More troops and gold.</div>
      <button data-act="tower" ${me.gold < me.towerCost ? 'disabled' : ''}><span class="ico">${ICONS.tower}</span>Build watchtower<span class="cost">${formatNumber(me.towerCost)} gold</span></button>
      <div class="note">See this area live, so attacks here show at once.</div>`;
  } else {
    const who = !seen ? 'Unexplored land' : o === 0 ? 'Empty land' : state.name(o);
    const verb = !seen ? 'March into the unknown' : o === 0 ? 'Settle this land' : `Attack ${state.name(o)}`;
    const troops = Math.floor(me.troops * ratio);
    html = `<div class="head"><b>${esc(who)}</b><span>near ${esc(town)} · ${age}</span></div>
      <button data-act="attack"><span class="ico">${ICONS.sword}</span>${esc(verb)}<span class="cost">${formatNumber(troops)} troops (${Math.round(ratio * 100)}%)</span></button>
      <div class="note">Change how many troops march with the slider at the bottom.</div>`;
  }
  menu.innerHTML = html;
  menu.hidden = false;
  $('tip').hidden = true;
  const w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.left = `${Math.min(window.innerWidth - w - 8, sx + 10)}px`;
  menu.style.top = `${Math.min(window.innerHeight - h - 8, sy + 10)}px`;
  menu.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((b) => {
    b.onclick = () => {
      const act = b.dataset.act!;
      if (act === 'attack') conn?.send({ type: 'intent', intent: { type: 'attack', tile, ratio } });
      else conn?.send({ type: 'intent', intent: { type: 'build', tile, building: act as 'city' | 'tower' } });
      closeMenu();
    };
  });
}

function setRatio(r: number): void {
  ratio = Math.min(1, Math.max(0.01, r));
  showRatio();
}
$<HTMLInputElement>('ratio').addEventListener('input', (e) => setRatio(Number((e.target as HTMLInputElement).value) / 100));
$('pause').onclick = () => conn?.send({ type: 'pause', paused: !state.paused });

// ------------------------------------------------------------------ input

const canvas = $('map') as HTMLCanvasElement;
let down: { x: number; y: number; moved: boolean } | null = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.button !== 2) return;
  down = { x: e.clientX, y: e.clientY, moved: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!renderer) return;
  if (down) {
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (down.moved || Math.abs(dx) + Math.abs(dy) > 5) {
      if (!down.moved) { closeMenu(); canvas.classList.add('drag'); }
      down.moved = true;
      renderer.pan(dx, dy);
      down.x = e.clientX; down.y = e.clientY;
    }
  }
  const t = renderer.screenToTile(e.clientX, e.clientY);
  renderer.hover = t >= 0 && map.isLand(t) ? t : -1;
  updateTip(t, e.clientX, e.clientY);
});
canvas.addEventListener('pointerup', (e) => {
  canvas.classList.remove('drag');
  if (!down || !renderer) return;
  const wasDrag = down.moved;
  down = null;
  if (wasDrag) return;
  const t = renderer.screenToTile(e.clientX, e.clientY);
  if (t < 0) return;
  if (state.phase === 'spawn') {
    if (conn) conn.send({ type: 'intent', intent: { type: 'spawn', tile: t } });
    return;
  }
  if (state.phase === 'playing') openMenu(t, e.clientX, e.clientY);
});
canvas.addEventListener('pointerleave', () => { $('tip').hidden = true; if (renderer) renderer.hover = -1; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  closeMenu();
  renderer?.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
}, { passive: false });
window.addEventListener('resize', () => { renderer?.resize(); sizeMinimap(); });
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu();
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (/^[0-9]$/.test(e.key)) setRatio(e.key === '0' ? 1 : Number(e.key) / 10);
  if (e.key === ' ' && state.phase === 'playing') { e.preventDefault(); conn?.send({ type: 'pause', paused: !state.paused }); }
  if ((e.key === 'c' || e.key === 'C') && state.me && state.me.capital >= 0) renderer?.centerOn(state.me.capital);
  if (e.key === 'f' || e.key === 'F') renderer?.fit();
});
document.addEventListener('pointerdown', (e) => {
  const menu = $('menu');
  if (!menu.hidden && !menu.contains(e.target as Node) && e.target !== canvas) closeMenu();
});

function updateTip(t: number, x: number, y: number): void {
  const tip = $('tip');
  if (t < 0 || !map.isLand(t) || state.phase === 'spawn' || !$('menu').hidden) { tip.hidden = true; return; }
  const seen = state.time[t] >= 0;
  const o = state.owner[t];
  const who = !seen ? 'Never seen' : o === 0 ? 'Empty land' : state.name(o);
  const age = state.live[t] ? 'live' : seen ? `news ${formatAge(state.ageSec(t))} old` : '';
  tip.textContent = `${who}${age ? ' · ' + age : ''} · near ${map.nearestTown(t)}`;
  tip.hidden = false;
  tip.style.left = `${x + 14}px`;
  tip.style.top = `${y + 14}px`;
}

function frame(): void {
  renderer?.draw();
  if (renderer && !$('minibox').hidden) renderer.drawMinimap(mini);
  requestAnimationFrame(frame);
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

boot();
