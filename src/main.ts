import { CUT_OFF, GameMap, GROUND } from './game/map';
import type { BuildingType, Report, ResearchId, ServerMessage, UnitType } from './game/protocol';
import { BUILDING_GAP, DEFAULT_DIFFICULTY, DIFFICULTY, MAX_SHIPS, MIN_POST_TROOPS, RESEARCH, SCOUT_GOLD, SHIP_MIN_TROOPS, UNITS, troopGrowth, type Difficulty } from './game/config';
import { DEFAULT_MAP, loadMap } from './map';
import { landmassOf } from './game/ships';
import { reliefUrl } from './map/relief';
import { mountMapPicker } from './client/mappicker';
import { connectSolo, Connection } from './client/connection';
import { initLobby } from './client/lobby';
import { Renderer } from './client/renderer';
import { ClientState, formatAge, formatNumber } from './client/state';
import { ICONS } from './client/icons';
import { Goals } from './client/goals';
import { Sound } from './client/sound';
import { STYLE as pal } from './client/palette';
import type { Relief } from './client/basemap';
import { frameBegin, frameEnd, perfFlags, timed } from './client/perf';
import { NewsFeed, type Topic } from './client/news';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

for (const el of document.querySelectorAll<HTMLElement>('[data-ico]')) el.innerHTML = ICONS[el.dataset.ico!] ?? '';

// The map, screen state and renderer are rebuilt whenever a different map is picked.
let map!: GameMap;
let state!: ClientState;
let mapId = DEFAULT_MAP;
/** Computer countries' strength: picked on the start card (solo) or by the host (with friends). */
const DIFF_BLURB: Record<Difficulty, string> = {
  easy: 'Computer countries are small and slow to anger.',
  normal: 'A fair fight; they won’t gang up on you.',
  hard: 'Full-strength generals who answer every march.',
};
let difficulty: Difficulty = (() => {
  const d = localStorage.getItem('cb-difficulty');
  return d && Object.hasOwn(DIFFICULTY, d) ? (d as Difficulty) : DEFAULT_DIFFICULTY;
})();
let renderer: Renderer | undefined;
let conn: Connection | null = null;
let ratio = 0.2; // OpenFront's default share: small marches are how players expand
let unit: UnitType = 'infantry';
let bannerTimer = 0;

const UNIT_ORDER: UnitType[] = ['infantry', 'archers', 'cavalry', 'siege', 'scouts'];
const UNIT_KEYS: Record<string, UnitType> = { q: 'infantry', w: 'archers', e: 'cavalry', r: 'siege', t: 'scouts' };
const UNIT_HELP: Record<UnitType, string> = {
  infantry: 'The default. Cheap, steady, holds the land it takes.',
  archers: 'Guard a border you choose: click our own land to post them. Enemies lose twice the troops there.',
  cavalry: 'Fast on open ground, weak against garrisons and rough land. Costs gold. Needs stables.',
  siege: 'Slow, but breaks garrisons and city walls. Costs gold. Needs a workshop.',
  scouts: 'A small party that rides into the fog and shows the land around it live for a while.',
};
const BUILD_ORDER: BuildingType[] = ['city', 'tower', 'garrison', 'stables', 'workshop', 'port'];
/** Build keys sit on the row under the troop keys (Q–T). */
const BUILD_KEYS: Record<string, BuildingType> = { z: 'city', x: 'tower', c: 'garrison', v: 'stables', b: 'workshop', n: 'port' };
const BUILD_INFO: Record<BuildingType, { name: string; note: string }> = {
  city: { name: 'City', note: 'More troops and gold' },
  tower: { name: 'Watchtower', note: 'See this area live' },
  garrison: { name: 'Garrison', note: 'Land nearby is hard to take' },
  stables: { name: 'Stables', note: 'Train cavalry' },
  workshop: { name: 'Workshop', note: 'Build siege engines' },
  port: { name: 'Port', note: 'On the coast: ships carry troops across the sea' },
};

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
  mountDifficulty();
  picker.setBusy(true);
  await prepareMap(mapId);
  picker.setBusy(false);
  buildUnitButtons();
  buildBuildButtons();
  requestAnimationFrame(frame);
  go.disabled = false;
  go.textContent = 'Start a match';
  go.onclick = start;
}

/** Easy / Normal / Hard under the map picker; the choice is remembered for next time. */
function mountDifficulty(): void {
  const box = $('diffpick');
  const draw = () => {
    box.innerHTML = `<div class="mappick-label">Difficulty</div><div class="seg" role="radiogroup" aria-label="Difficulty">${(Object.keys(DIFFICULTY) as Difficulty[])
      .map((d) => `<button type="button" role="radio" aria-checked="${d === difficulty}" class="${d === difficulty ? 'on' : ''}" data-d="${d}">${DIFFICULTY[d].name}</button>`).join('')}</div><p class="blurb">${DIFF_BLURB[difficulty]}</p>`;
  };
  box.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-d]');
    if (!b) return;
    difficulty = b.dataset.d as Difficulty;
    localStorage.setItem('cb-difficulty', difficulty);
    draw();
  };
  draw();
}

/** Loads a map and builds the screen state and renderer for it. Call before a match starts on that map. */
async function prepareMap(id: string): Promise<void> {
  const [data, relief] = await Promise.all([loadMap(id), loadRelief(reliefUrl(id))]);
  // Let the button text paint before the base map is drawn (it takes a moment on big maps).
  await new Promise((r) => setTimeout(r, 30));
  mapId = id;
  map = new GameMap(data);
  state = new ClientState(map, pal);
  renderer?.destroy();
  renderer = new Renderer($('map') as HTMLCanvasElement, $('overlay') as HTMLCanvasElement, state, pal, relief);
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
  $('go').textContent = map.width * map.height > 400_000 ? 'Preparing the world…' : 'Preparing the match…';
  const solo = await connectSolo();
  await beginMatch(solo, mapId);
  // #fast in the address runs the clock faster, for testing.
  solo.send({ type: 'start', seed: Math.floor(Math.random() * 1e9), speed: location.hash === '#fast' ? 5 : 1, map: mapId, difficulty });
}

/**
 * Shows the match screen, fed by a connection: the solo worker or the multiplayer server (which names the map).
 * Waits for the first map to finish loading, because a reload mid-match rejoins before boot is done.
 */
async function beginMatch(c: Connection, id: string): Promise<void> {
  await booted;
  if (id !== mapId) await prepareMap(id);
  matchShown = false;
  // Last: a rejoin mid-match replays its queued messages right here, and they take the start hint away again.
  conn = c;
  conn.onMessage(onMessage);
}

function onMessage(msg: ServerMessage): void {
  timed('message', () => handleMessage(msg));
}

/** The match screen appears with the first view, so the start card says "Preparing…" until the rules are ready. */
let matchShown = true;
/** Teaching goals and alerts; made fresh for each match. */
let goals: Goals | null = null;
/** Music and sound effects; one mute button (M) silences both. */
const sound = new Sound();
let lastEra = 0;
function showMute(muted: boolean): void {
  const b = $('mute');
  b.innerHTML = `<span class="ico">${muted ? ICONS.muted : ICONS.sound}</span>`;
  b.classList.toggle('off', muted);
  b.title = muted ? 'Sound is off. Click (or M) to turn music and effects on' : 'Music and effects on. Click (or M) to mute';
}
sound.onChange = showMute;
$('mute').onclick = () => { sound.start(); sound.toggle(); };
// Browsers let a page make sound only after a click, so the first click anywhere starts it.
document.addEventListener('pointerdown', () => sound.start(), { once: true });

function showMatch(): void {
  matchShown = true;
  $('start').hidden = true;
  for (const el of ['topbar', 'cards', 'bottom', 'minibox', 'board']) $(el).hidden = false;
  goals = new Goals($('goals'), $('goallist'), $('alerts'), {
    buildCity: () => armBuild('city'),
    openResearch: () => { if ($('research').hidden !== false) $('erabtn').click(); },
    troopsFull: () => showBanner('Your army is full and has stopped growing. Click land to send a march.', 3500),
  });
  goals.onDone = (text) => { showBanner(`Goal done: ${text}`, 2200); sound.play('goal'); };
  showMute(sound.muted);
  landmassOf(map); // worked out now, so the first hover over the sea does not stutter
  lastEra = 0;
  sound.setEra(0);
  renderUnits();
  renderBuilds();
  showBanner(spawnHint(), 0, true);
}

function handleMessage(msg: ServerMessage): void {
  if (msg.type === 'init') { state.init(msg); return; }
  if (msg.type !== 'view') return;
  if (!matchShown) showMatch();
  const wasSpawn = state.phase === 'spawn';
  const fresh = state.apply(msg);
  if (wasSpawn && state.phase === 'playing') {
    hideBanner();
    if (state.me && state.me.capital >= 0) renderer?.centerOn(state.me.capital);
    if (renderer) renderer.cam.zoom = Math.max(renderer.cam.zoom, 6);
  }
  if (msg.toast) showBanner(msg.toast, 3000);
  if (fresh.length) {
    addReports(fresh);
    if (fresh.some((r) => r.kind === 'self' && / met a /.test(r.text))) sound.play('clash');
  }
  updateHud();
  if (msg.result) showEnd(msg.result);
}

// ------------------------------------------------------------------ HUD

function updateHud(): void {
  const me = state.me;
  if (!me) return;
  if (me.era !== lastEra) {
    if (me.era > lastEra) sound.play('era');
    lastEra = me.era;
    sound.setEra(me.era);
  }
  $('troops').textContent = formatNumber(me.troops);
  $('troopcap').textContent = `/ ${formatNumber(me.cap)}`;
  $('troopgrow').textContent = me.alive ? `+${formatNumber(Math.round(troopGrowth(me.troops, me.cap, false)))}/s` : '';
  $('troopbar').style.width = `${Math.min(100, (me.troops / me.cap) * 100)}%`;
  $('gold').textContent = formatNumber(me.gold);
  $('goldrate').textContent = `+${formatNumber(Math.round(me.goldRate))}/s`;
  goals?.update(state, !!placing);
  goldReward(me.gold, me.goldRate);

  // Riders still on the road: news we know is coming but do not have yet.
  const riders = state.riders.length;
  $('riders').textContent = String(riders);
  $('riderlbl').textContent = riders === 1 ? 'rider on the road' : 'riders on the road';
  $('riderstat').classList.toggle('busy', riders > 0);
  // The first minutes are peace: countries leave you alone, and the top bar says how long is left (playtest #27).
  const peace = state.phase === 'playing' ? DIFFICULTY[difficulty].peaceSeconds - Math.floor(state.tick / 10) : 0;
  $('peace').hidden = peace <= 0;
  if (peace > 0) $('peace').textContent = `Peace ${Math.floor(peace / 60)}:${String(peace % 60).padStart(2, '0')}`;
  const sec = Math.floor(state.tick / 10);
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  // On maps with a time limit the clock counts down; the biggest realm wins when it runs out.
  const left = state.endTick && !state.result?.keepPlaying ? Math.max(0, Math.ceil((state.endTick - state.tick) / 10)) : -1;
  $('clock').textContent = left >= 0 ? `${mmss(left)} left` : mmss(sec);
  const clockBox = $('clock').parentElement!;
  clockBox.classList.toggle('warn', left >= 0 && left <= 300);
  clockBox.title = left >= 0 ? 'Time left. When it runs out, the realm with the most land wins (80% wins at once).' : 'Match time';
  renderMarches();
  renderUnits();
  renderBuilds();
  renderBoard();
  if (hoverTile >= 0) updateHover(hoverTile);
  renderEra();
  if (!$('research').hidden) renderResearch();
  refreshMenu();
  if (pausedShown !== state.paused) {
    pausedShown = state.paused;
    $('pauselbl').textContent = state.paused ? 'Resume' : 'Pause';
    $('pause').querySelector('.ico')!.innerHTML = ICONS[state.paused ? 'play' : 'pause'];
    $('pause').classList.toggle('on', state.paused);
  }
  showRatio();
}

let pausedShown: boolean | null = null;

/** Gold that arrives in one lump (a city's treasury carried off) rises from the gold counter. */
let lastGold = -1;
function goldReward(gold: number, rate: number): void {
  const gain = gold - lastGold;
  if (lastGold >= 0 && gain > Math.max(150, rate * 1.5)) {
    const pop = document.createElement('span');
    pop.className = 'goldpop';
    pop.textContent = `+${formatNumber(Math.round(gain))}`;
    $('gold').closest('.res')!.append(pop);
    setTimeout(() => pop.remove(), 1900);
  }
  lastGold = gold;
}

/** One chip per march of ours (click: look at it, cross: pull back) and one red chip per enemy march on us we can see. */
function renderMarches(): void {
  const me = state.me!;
  const ours = me.attacks.map((a) => `<span class="chip" data-tile="${a.tip}"><span class="ico">${ICONS[a.unit]}</span><b>${formatNumber(a.troops)}</b><span class="to">→ <em>${esc(a.target ? state.name(a.target).replace(/^The /, 'the ') : 'empty land')}</em> · ${a.taken} tiles</span><button class="x" data-retreat="${a.id}" title="Pull back: the march stops and most of its troops come home" aria-label="Pull back">✕</button></span>`);
  const theirs = state.seen.filter((a) => a.target === state.you)
    .map((a) => `<span class="chip enemy" data-tile="${a.tip}"><span class="ico">${ICONS.sword}</span><b>${formatNumber(a.troops)}</b><span class="to"><em>${esc(state.name(a.attacker))}</em> → us</span></span>`);
  const html = theirs.concat(ours).join('');
  const box = $('marches');
  if (box.dataset.html === html) return;
  box.dataset.html = html;
  box.innerHTML = html;
}
$('marches').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  const x = el.closest<HTMLButtonElement>('[data-retreat]');
  if (x) { conn?.send({ type: 'intent', intent: { type: 'retreat', attack: Number(x.dataset.retreat) } }); x.disabled = true; return; }
  const chip = el.closest<HTMLElement>('.chip');
  if (chip) jumpTo(Number(chip.dataset.tile));
});

// ------------------------------------------------------------------ leaderboard

let boardShort = false;
let boardAt = 0;
const CROWN_SVG = '<svg viewBox="0 0 14 10"><path d="M1 9V3l3.2 3L7 1l2.8 5L13 3v6z" fill="#e4bd58" stroke="#6b4c12" stroke-width="0.9" stroke-linejoin="round"/></svg>';

/** Realms ranked by land, as far as our news tells us; rivals' troops as last seen, with their age. */
function renderBoard(force = false): void {
  const now = performance.now();
  if (!force && now - boardAt < 500) return;
  boardAt = now;
  const ids: number[] = [];
  for (const id of state.players.keys()) if (state.ownerCount[id] > 0 || id === state.you) ids.push(id);
  ids.sort((a, b) => state.ownerCount[b] - state.ownerCount[a]);
  const leader = ids.find((id) => state.ownerCount[id] > 0) ?? 0;
  if (renderer) renderer.leader = leader;
  const top = boardShort ? 3 : 8;
  const youAt = ids.indexOf(state.you);
  const shown = ids.slice(0, top);
  const row = (id: number, rank: number): string => {
    const p = state.players.get(id)!;
    const share = (state.ownerCount[id] / state.playable) * 100;
    let troops: string;
    if (id === state.you) troops = `<span class="tr">${formatNumber(state.me?.troops ?? 0)}</span>`;
    else {
      const k = state.intel.get(id);
      const age = k ? (state.tick - k.tick) / 10 : 0;
      troops = !k ? '<span class="tr none" title="Never seen: send scouts, or watch from a tower">?</span>'
        : age < 2 ? `<span class="tr">${formatNumber(k.troops)}</span>`
        : `<span class="tr old" title="Last seen ${formatAge(Math.round(age))} ago">${formatNumber(k.troops)}<small>${shortAge(age)}</small></span>`;
    }
    // Under the name: the general who leads it, or what kind of realm it is.
    const sub = id === state.you ? 'you' : p.general ?? (p.kind === 'tribe' ? 'tribe' : '');
    return `<li data-id="${id}" class="${id === state.you ? 'you' : ''}"><span class="rk">${rank}</span><span class="sw" style="background:${p.color}"></span><span class="nm"><b>${id === leader ? CROWN_SVG : ''}${esc(state.name(id))}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="ld">${share.toFixed(share < 10 ? 1 : 0)}%</span>${troops}</li>`;
  };
  let html = shown.map((id, i) => row(id, i + 1)).join('');
  if (youAt >= top) html += `<li class="gap"></li>${row(state.you, youAt + 1)}`;
  const box = $('boardrows');
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; }
  // Our share in the header, from the same count as our row.
  const share = (state.ownerCount[state.you] / state.playable) * 100;
  $('land').textContent = `${share.toFixed(share < 1 ? 2 : 1)}%`;
  $('landbar').style.width = `${Math.min(100, share)}%`;
}
function shortAge(sec: number): string {
  return sec < 60 ? `${Math.round(sec)}s` : `${Math.floor(sec / 60)}m`;
}
$('boardrows').addEventListener('click', (e) => {
  const li = (e.target as HTMLElement).closest<HTMLElement>('li[data-id]');
  if (li) lookAtRealm(Number(li.dataset.id));
});
$('boardtoggle').onclick = () => {
  boardShort = !boardShort;
  $('boardtoggle').textContent = boardShort ? '+' : '–';
  $('boardtoggle').title = boardShort ? 'Show more realms' : 'Show fewer realms';
  renderBoard(true);
};
/** Centres the map on the middle of what we know of a realm. */
function lookAtRealm(id: number): void {
  if (!renderer) return;
  if (id === state.you && state.me && state.me.capital >= 0) { renderer.centerOn(state.me.capital); return; }
  let sx = 0, sy = 0, n = 0;
  const w = map.width;
  for (let t = 0; t < state.owner.length; t++) if (state.owner[t] === id) { sx += t % w; sy += (t / w) | 0; n++; }
  if (n) renderer.lookAt(sx / n + 0.5, sy / n + 0.5);
}

// ------------------------------------------------------------------ build bar

/** The building waiting for a click on our land (from the build bar or its key), or null. */
let placing: BuildingType | null = null;

function buildBuildButtons(): void {
  const box = $('builds');
  box.innerHTML = '';
  const keys = Object.fromEntries(Object.entries(BUILD_KEYS).map(([k, b]) => [b, k.toUpperCase()]));
  for (const b of BUILD_ORDER) {
    const btn = document.createElement('button');
    btn.dataset.b = b;
    btn.innerHTML = `<kbd>${keys[b]}</kbd><span class="ico">${ICONS[b]}</span><span class="nm">${BUILD_INFO[b].name}</span><span class="pr"></span><span class="ct"></span>`;
    btn.onclick = () => armBuild(placing === b ? null : b);
    box.append(btn);
  }
}

function renderBuilds(): void {
  const me = state?.me;
  if (!me) return;
  for (const btn of $('builds').querySelectorAll<HTMLButtonElement>('button')) {
    const b = btn.dataset.b as BuildingType;
    const cost = me.costs[b];
    const one = (b === 'stables' || b === 'workshop') && me.counts[b] > 0;
    const dear = !one && me.gold < cost;
    const sig = `${cost}|${me.counts[b]}|${one}|${dear}|${placing === b}`;
    if (btn.dataset.sig === sig) continue;
    btn.dataset.sig = sig;
    btn.querySelector('.pr')!.textContent = one ? 'Built' : formatNumber(cost);
    btn.querySelector('.ct')!.textContent = me.counts[b] ? String(me.counts[b]) : '';
    btn.classList.toggle('dear', dear);
    btn.classList.toggle('on', placing === b);
    btn.disabled = one;
    btn.title = `${BUILD_INFO[b].name}: ${BUILD_INFO[b].note}.${dear ? ` Needs ${formatNumber(cost)} gold (have ${formatNumber(me.gold)}).` : ' Then click our land.'}`;
  }
}

function armBuild(b: BuildingType | null): void {
  const me = state.me;
  if (b && me) {
    const cost = me.costs[b];
    if (me.gold < cost) { ping(innerWidth / 2, innerHeight - 160, `${BUILD_INFO[b].name} needs ${formatNumber(cost)} gold (have ${formatNumber(me.gold)})`, true); return; }
  }
  placing = b;
  canvas.classList.toggle('placing', !!b);
  closeMenu();
  renderBuilds();
  if (hoverTile >= 0) updateHover(hoverTile);
}

/** Places the chosen building on a tile of ours, or says why not. */
function placeBuilding(tile: number, sx: number, sy: number): void {
  const b = placing!;
  const me = state.me!;
  if (state.owner[tile] !== state.you || state.time[tile] < 0) { ping(sx, sy, 'Build on our own land', true); return; }
  if (state.buildings.some((x) => map.dist(x.tile, tile) < BUILDING_GAP)) { ping(sx, sy, 'Too close to another building', true); return; }
  if (me.gold < me.costs[b]) { ping(sx, sy, `Needs ${formatNumber(me.costs[b])} gold`, true); armBuild(null); return; }
  conn?.send({ type: 'intent', intent: { type: 'build', tile, building: b } });
  ping(sx, sy, `${BUILD_INFO[b].name} going up · ${formatNumber(me.costs[b])} gold`);
  sound.play('build');
  armBuild(null);
}

function showRatio(): void {
  $('ratioval').textContent = `${Math.round(ratio * 100)}%`;
  $('ratiotroops').textContent = state.me ? `${formatNumber(Math.floor(state.me.troops * ratio))} troops` : '';
  const input = $<HTMLInputElement>('ratio');
  if (Number(input.value) !== Math.round(ratio * 100)) input.value = String(Math.round(ratio * 100));
}

function jumpTo(tile: number): void {
  if (tile < 0 || !renderer) return;
  renderer.centerOn(tile);
  renderer.flash = { tile, until: performance.now() + 1500 };
}

/** The news cards and log; rebuilt for each match. */
let news: NewsFeed | null = null;
function makeNews(): NewsFeed {
  $('reports').innerHTML = '';
  $('cards').innerHTML = '';
  return new NewsFeed({
    name: (id) => state.name(id),
    nearCapital: (tile) => {
      const me = state.me;
      if (!me || me.capital < 0 || tile < 0) return false;
      const src = state.sightSources.find((s) => s.tile === me.capital);
      return map.dist(tile, me.capital) <= (src?.radius ?? 20);
    },
    jumpTo,
    ownTiles: () => state.knownTiles,
    // War drums for bad news about our land; an alarm horn when it is urgent.
    onCard: (tier, topic) => { if (tier === 'urgent') sound.play('alarm'); else if (topic === 'attack') sound.play('drums'); },
  }, $('cards'), $<HTMLOListElement>('reports'), $('newsbadge'), () => !$('log').hidden);
}

function addReports(list: Report[]): void {
  (news ??= makeNews()).add(list);
}

for (const b of document.querySelectorAll<HTMLButtonElement>('#log .filters button')) {
  b.onclick = () => {
    for (const o of document.querySelectorAll('#log .filters button')) o.classList.toggle('on', o === b);
    news?.setFilter(b.dataset.f as Topic | 'all');
  };
}

/** The research panel, news log and map key share the space under the top right cluster: one at a time. */
const SIDE: [string, string][] = [['research', 'erabtn'], ['log', 'newslog'], ['legend', 'helpbtn']];
function toggleSide(panel: string): boolean {
  const open = $(panel).hidden !== false;
  for (const [p, b] of SIDE) {
    $(p).hidden = !(open && p === panel);
    $(b).classList.toggle('on', open && p === panel);
  }
  return open;
}
$('newslog').onclick = () => { if (toggleSide('log')) news?.logOpened(); };
$('helpbtn').onclick = () => { toggleSide('legend'); };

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
  const alive = !!state.me?.alive;
  const timeUp = result.reason === 'time';
  $('endtitle').textContent = result.youWon ? 'Victory' : timeUp && alive ? 'Time is up' : 'Defeat';
  sound.play(result.youWon ? 'win' : 'lose');
  $('endtext').textContent = timeUp
    ? result.youWon
      ? 'Time is up and you hold the most land. You can keep playing or start again.'
      : `Time is up. ${state.name(result.winner)} holds the most land.${alive ? ' You can keep playing or start again.' : ''}`
    : result.youWon
      ? 'You hold 80% of the land. You can keep playing or start again.'
      : alive
        ? `${state.name(result.winner)} holds 80% of the land.`
        : `Your realm has fallen. ${state.name(result.winner)} is the strongest power left.`;
  $('keep').hidden = !(result.youWon || (timeUp && alive));
}
$('keep').onclick = () => { conn?.send({ type: 'keepPlaying' }); $('end').hidden = true; };
$('again').onclick = () => location.reload();

// ------------------------------------------------------------------ troop types

function unitName(u: UnitType): string {
  return (state.me?.era ?? 0) >= 1 ? UNITS[u].medieval : UNITS[u].name;
}

function buildUnitButtons(): void {
  const box = $('units');
  box.innerHTML = '';
  const keys = Object.fromEntries(Object.entries(UNIT_KEYS).map(([k, u]) => [u, k.toUpperCase()]));
  for (const u of UNIT_ORDER) {
    const b = document.createElement('button');
    b.dataset.unit = u;
    b.setAttribute('role', 'radio');
    b.innerHTML = `<kbd>${keys[u]}</kbd><span class="ico">${ICONS[u]}</span><span class="nm"></span>`;
    b.onclick = () => setUnit(u);
    box.append(b);
  }
  renderUnits();
}

function renderUnits(): void {
  const me = state?.me;
  for (const b of $('units').querySelectorAll<HTMLButtonElement>('button')) {
    const u = b.dataset.unit as UnitType;
    const ok = !me || me.units[u];
    b.classList.toggle('on', u === unit);
    b.classList.toggle('locked', !ok);
    b.setAttribute('aria-checked', String(u === unit));
    b.querySelector('.nm')!.textContent = unitName(u);
    const needs = UNITS[u].needs;
    b.title = `${unitName(u)}: ${UNIT_HELP[u]}${!ok && needs ? ` Build ${needs === 'stables' ? 'stables' : 'a workshop'} first.` : ''}`;
  }
}

function setUnit(u: UnitType): void {
  unit = u;
  renderUnits();
  const me = state.me;
  if (me && !me.units[u]) showBanner(`${unitName(u)} need ${UNITS[u].needs === 'stables' ? 'stables' : 'a workshop'}. Click our land to build one.`, 3500);
  else if (u === 'archers') showBanner('Archers guard our land: click our land near the border to post them there.', 3000);
  else if (u === 'scouts') showBanner(`Click anywhere to send scouts there (${SCOUT_GOLD} gold).`, 3000);
}

// ------------------------------------------------------------------ research

function renderEra(): void {
  const me = state.me;
  if (!me) return;
  $('eraname').textContent = me.era >= 1 ? 'Medieval era' : 'Ancient era';
  const btn = $('erabtn');
  btn.classList.toggle('busy', !!me.research);
  $('eraprog').textContent = me.research ? `${RESEARCH[me.research.item].name} ${Math.floor(me.research.progress * 100)}%` : 'Research';
}

function renderResearch(): void {
  const me = state.me;
  if (!me) return;
  const list = $('researchlist');
  const row = (id: ResearchId): string => {
    const r = RESEARCH[id];
    const done = me.done.includes(id);
    const busy = me.research?.item === id;
    const locked = r.era > me.era;
    const opensIn = r.after ? Math.ceil(r.after * 60 - state.tick / 10) : 0;
    let right: string;
    if (done) right = '<span class="done">Known</span>';
    else if (busy) right = `<span class="done">${Math.floor(me.research!.progress * 100)}%</span>`;
    else if (opensIn > 0) right = `<span class="done">Opens at ${r.after}:00</span>`;
    else right = `<button data-rs="${id}" ${locked || me.research || me.gold < r.gold ? 'disabled' : ''}><span class="ico">${ICONS.gold}</span>${formatNumber(r.gold)} · ${r.seconds} s</button>`;
    const prog = busy ? `<div class="prog"><span style="width:${me.research!.progress * 100}%"></span></div>` : '';
    return `<div class="rs ${id === 'medieval' ? 'era' : ''}"><b>${esc(id === 'medieval' ? 'Advance to the medieval era' : r.name)}</b>${right}<div class="txt">${esc(locked ? 'Needs the medieval era. ' + r.text : r.text)}</div>${prog}</div>`;
  };
  const ancient: ResearchId[] = ['iron', 'relays', 'walls'];
  const medieval: ResearchId[] = ['castles', 'pigeons', 'longbows'];
  const html = (me.era === 0 ? row('medieval') : '')
    + '<div class="rsh">Ancient upgrades</div>' + ancient.map(row).join('')
    + '<div class="rsh">Medieval upgrades</div>' + medieval.map(row).join('');
  if (list.dataset.html !== html) {
    list.innerHTML = html;
    list.dataset.html = html;
    list.querySelectorAll<HTMLButtonElement>('button[data-rs]').forEach((b) => {
      b.onclick = () => { conn?.send({ type: 'intent', intent: { type: 'research', item: b.dataset.rs as ResearchId } }); sound.play('research'); };
    });
  }
}

$('erabtn').onclick = () => { if (toggleSide('research')) renderResearch(); };

// ------------------------------------------------------------------ menu

let menuAt: { tile: number; sx: number; sy: number; sig: string; at: number } | null = null;
let menuPressed = false;
function closeMenu(): void { $('menu').hidden = true; menuAt = null; }

/** What an open menu shows; when it changes (new owner, gold, troops) the menu is drawn again (playtest #16). */
function menuSig(tile: number): string {
  const me = state.me;
  if (!me) return '';
  const troops = Math.floor(me.troops * ratio);
  const afford = BUILD_ORDER.map((b) => (me.gold >= me.costs[b] ? 1 : 0)).join('') + (me.gold >= SCOUT_GOLD ? 1 : 0) + (troops >= MIN_POST_TROOPS ? 1 : 0)
    + (me.gold >= Math.ceil((troops / 1000) * UNITS[unit === 'archers' || unit === 'scouts' || !me.units[unit] ? 'infantry' : unit].goldPer1000) ? 1 : 0);
  return [state.owner[tile], state.time[tile] >= 0, state.live[tile], unit, Object.values(me.units).join(), state.buildings.length, afford, ratio].join('|');
}
/** Redraws an open menu at once when what it offers changed, and its numbers every 1.5 s. */
function refreshMenu(): void {
  if (!menuAt || $('menu').hidden || menuPressed) return;
  if (menuSig(menuAt.tile) !== menuAt.sig || performance.now() - menuAt.at > 1500) openMenu(menuAt.tile, menuAt.sx, menuAt.sy, true);
}
$('menu').addEventListener('pointerdown', () => { menuPressed = true; });
window.addEventListener('pointerup', () => { menuPressed = false; });

/** Pieces of land where we hold ground, worked out at most once a second (land elsewhere is across the sea). */
let massCache = { at: -1e9, set: new Set<number>() };
function ourLandmasses(): Set<number> {
  const now = performance.now();
  if (now - massCache.at < 1000) return massCache.set;
  const mass = landmassOf(map), set = new Set<number>(), o = state.owner, me = state.you;
  for (let t = 0; t < o.length; t++) if (o[t] === me) set.add(mass[t]);
  massCache = { at: now, set };
  return set;
}
/** True for land on another island or continent than any of ours: troops get there only by ship. */
function acrossSea(tile: number): boolean {
  const m = landmassOf(map)[tile];
  return m >= 0 && !ourLandmasses().has(m);
}
function portCount(): number {
  return state.buildings.reduce((n, b) => n + (b.owner === state.you && b.type === 'port' ? 1 : 0), 0);
}
function shipsAtSea(): number {
  return state.ships.reduce((n, sh) => n + (sh.owner === state.you ? 1 : 0), 0);
}
/** Why a ship cannot sail with this order, or '' when it can. */
function shipProblem(troops: number): string {
  if (!portCount()) return 'Needs a port: build one on our coast (key N)';
  if (shipsAtSea() >= MAX_SHIPS) return `All ${MAX_SHIPS} ships are at sea`;
  if (troops < SHIP_MIN_TROOPS) return `A ship needs at least ${SHIP_MIN_TROOPS} troops`;
  return '';
}

/** The troop type a march uses: archers and scouts do not march, and a type we cannot field yet falls back to infantry. */
function marchUnitFor(me: NonNullable<typeof state.me>): UnitType {
  return unit === 'archers' || unit === 'scouts' || !me.units[unit] ? 'infantry' : unit;
}

/**
 * One click gives the order (Cindy: as few clicks as possible, like OpenFront). With the troop type and
 * share chosen at the bottom: a click on land that is not ours marches on it, scouts ride there, and
 * archers take post on our own land. A click on our own land with any other troop type opens the
 * build menu; right click opens the full menu anywhere.
 */
function quickOrder(tile: number, sx: number, sy: number): void {
  const me = state.me;
  if (!me || !me.alive) return;
  closeMenu();
  if (placing) { if (map.isLand(tile)) placeBuilding(tile, sx, sy); return; }
  if (!map.isLand(tile)) {
    if (map.terrain[tile] === CUT_OFF) showBanner('A far island. Our ships cannot land there.', 2500);
    return;
  }
  const o = state.owner[tile];
  const seen = state.time[tile] >= 0;
  const troops = Math.floor(me.troops * ratio);
  if (seen && o === state.you) {
    if (unit !== 'archers') { openMenu(tile, sx, sy); return; }
    const post = me.posts.find((p) => map.dist(p.tile, tile) <= 3);
    if (!post && troops < MIN_POST_TROOPS) { ping(sx, sy, `Archers need at least ${formatNumber(MIN_POST_TROOPS)} troops`, true); return; }
    conn?.send({ type: 'intent', intent: { type: 'post', tile, ratio } });
    sound.play('click');
    ping(sx, sy, `${post ? 'More archers' : 'Archers'} take post · ${formatNumber(troops)} troops`);
    return;
  }
  const name = !seen ? 'the unknown' : o === 0 ? 'empty land' : state.name(o).replace(/^The /, 'the ');
  if (unit === 'scouts') {
    if (me.gold < SCOUT_GOLD) { ping(sx, sy, `Scouts cost ${SCOUT_GOLD} gold`, true); return; }
    conn?.send({ type: 'intent', intent: { type: 'scout', tile } });
    sound.play('click');
    ping(sx, sy, `Scouts ride to ${name}`);
    return;
  }
  const marchUnit = marchUnitFor(me);
  const gold = Math.ceil((troops / 1000) * UNITS[marchUnit].goldPer1000);
  if (troops < 1) { ping(sx, sy, 'No troops to send', true); return; }
  const bySea = acrossSea(tile);
  if (bySea) { const why = shipProblem(troops); if (why) { ping(sx, sy, why, true); return; } }
  if (gold > me.gold) { ping(sx, sy, `${unitName(marchUnit)} need ${formatNumber(gold)} gold (have ${formatNumber(me.gold)})`, true); return; }
  // The order names the owner we saw; land never seen is a march into the unknown. Land across
  // the sea: the rules send the troops by ship from our nearest port.
  conn?.send({ type: 'intent', intent: { type: 'attack', tile, ratio, unit: marchUnit, ...(seen ? { expect: o } : {}) } });
  sound.play(bySea ? 'sail' : 'march');
  const verb = bySea ? `Ship sails to ${name}` : !seen ? 'Into the unknown' : o === 0 ? 'Settling' : `Attacking ${name}`;
  ping(sx, sy, `${verb} · ${formatNumber(troops)} ${unitName(marchUnit).toLowerCase()}`);
}

/** A short note that rises from where the player clicked, so every order is answered at once. */
function ping(x: number, y: number, text: string, bad = false): void {
  if (bad) sound.play('bad');
  const el = document.createElement('div');
  el.className = bad ? 'ping bad' : 'ping';
  el.textContent = text;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  document.body.append(el);
  setTimeout(() => el.remove(), 1400);
  for (const old of document.querySelectorAll('.ping')) if (old !== el && document.querySelectorAll('.ping').length > 3) old.remove();
}

function openMenu(tile: number, sx: number, sy: number, refresh = false): void {
  const menu = $('menu');
  const me = state.me;
  if (!me || !me.alive) return;
  const town = map.nearestTown(tile);
  if (!map.isLand(tile)) {
    if (map.terrain[tile] === CUT_OFF) { showBanner('A far island. Our ships cannot land there.', 2500); }
    closeMenu();
    return;
  }
  const o = state.owner[tile];
  const seen = state.time[tile] >= 0;
  const live = state.live[tile] === 1;
  const age = live ? 'seen live' : seen ? `news ${formatAge(state.ageSec(tile))} old` : 'never seen';
  let html: string;
  const troops = Math.floor(me.troops * ratio);
  if (seen && o === state.you) {
    const post = me.posts.find((p) => map.dist(p.tile, tile) <= 3);
    // Buildings need room: the rules refuse a spot near any other building (playtest #25).
    const crowded = state.buildings.some((b) => map.dist(b.tile, tile) < BUILDING_GAP);
    const builds = BUILD_ORDER.map((b) => {
      const cost = me.costs[b];
      const have = me.counts[b];
      const one = (b === 'stables' || b === 'workshop') && have > 0;
      return `<button data-act="build" data-b="${b}" ${one || crowded || me.gold < cost ? 'disabled' : ''} title="${esc(crowded ? 'Too close to another building' : BUILD_INFO[b].note)}">
        <span class="top"><span class="ico">${ICONS[b]}</span>${BUILD_INFO[b].name}</span>
        <span class="cost">${one ? 'Built' : me.gold < cost ? `${formatNumber(cost)} gold (have ${formatNumber(me.gold)})` : `${formatNumber(cost)} gold`}</span></button>`;
    }).join('');
    html = `<div class="head"><b>Our land near ${esc(town)}</b><span>${groundName(tile)}${age}</span></div>
      ${post
        ? `<button data-act="recall"><span class="ico">${ICONS.recall}</span>Recall archers<span class="cost">${formatNumber(post.troops)} troops</span></button>`
        : ''}
      <button data-act="post" ${troops < MIN_POST_TROOPS && !post ? 'disabled' : ''}><span class="ico">${ICONS.archers}</span>${post ? 'Send more archers here' : `Post ${esc(unitName('archers').toLowerCase())} here`}<span class="cost">${formatNumber(troops)} troops (${Math.round(ratio * 100)}%)</span></button>
      <div class="note">Enemies attacking near the post lose twice the troops.</div>
      <div class="sect">Build${crowded ? '<span class="why">too close to another building</span>' : ''}</div>
      <div class="row2">${builds}</div>`;
  } else {
    const who = !seen ? 'Unexplored land' : o === 0 ? 'Empty land' : state.name(o);
    const p = o ? state.players.get(o) : undefined;
    const general = p?.general ? `<div class="general"><b>Led by ${esc(p.general)}.</b> ${esc(p.tactic ?? '')}</div>` : '';
    const marchUnit = marchUnitFor(me);
    const verb = !seen ? 'March into the unknown' : o === 0 ? 'Settle this land' : `Attack ${state.name(o).replace(/^The /, 'the ')}`;
    const gold = Math.ceil((troops / 1000) * UNITS[marchUnit].goldPer1000);
    const scoutBtn = `<button data-act="scout" ${me.gold < SCOUT_GOLD ? 'disabled' : ''}><span class="ico">${ICONS.scouts}</span>Send ${esc(unitName('scouts').toLowerCase())} here<span class="cost">${SCOUT_GOLD} gold</span></button>`;
    const bySea = acrossSea(tile), why = bySea ? shipProblem(troops) : '';
    const attackBtn = bySea
      ? `<button data-act="sail" data-u="${marchUnit}" ${why || gold > me.gold ? 'disabled' : ''} title="${esc(why || 'A ship takes the troops from our nearest port')}"><span class="ico">${ICONS.port}</span>Sail here${why ? '' : ` and ${!seen || o === 0 ? 'land' : 'attack'}`}<span class="cost">${why ? esc(why) : `${formatNumber(troops)} ${esc(unitName(marchUnit).toLowerCase())}${gold ? ` · ${formatNumber(gold)} gold` : ''}`}</span></button>`
      : `<button data-act="attack" data-u="${marchUnit}" ${gold > me.gold ? 'disabled' : ''}><span class="ico">${ICONS[marchUnit]}</span>${esc(verb)}<span class="cost">${formatNumber(troops)} ${esc(unitName(marchUnit).toLowerCase())}${gold ? ` · ${formatNumber(gold)} gold` : ''}</span></button>`;
    // Coast on our own side of the sea can also be reached by ship, past whatever lies between.
    const coastal = !bySea && portCount() > 0 && (() => { let c = false; map.forNeighbors(tile, (n) => { if (!map.isLand(n)) c = true; }); return c; })();
    const coastWhy = coastal ? shipProblem(troops) : '';
    const coastSail = coastal
      ? `<button data-act="sail" data-u="${marchUnit}" ${coastWhy || gold > me.gold ? 'disabled' : ''} title="${esc(coastWhy || 'A ship takes the troops along the coast from our nearest port')}"><span class="ico">${ICONS.port}</span>Sail here<span class="cost">${coastWhy ? esc(coastWhy) : `${formatNumber(troops)} ${esc(unitName(marchUnit).toLowerCase())}`}</span></button>`
      : '';
    const note = unit === 'archers'
      ? 'Archers guard our own land; this march uses infantry.'
      : !me.units[unit] ? `No ${unitName(unit).toLowerCase()} yet; this march uses infantry.`
      : '';
    html = `<div class="head"><b>${esc(who)}</b><span>near ${esc(town)} · ${groundName(tile)}${age}</span></div>${general}
      ${unit === 'scouts' ? scoutBtn + attackBtn : attackBtn + scoutBtn}${coastSail}
      ${note ? `<div class="note">${esc(note)}</div>` : ''}`;
  }
  menu.innerHTML = html;
  menu.hidden = false;
  menuAt = { tile, sx, sy, sig: menuSig(tile), at: performance.now() };
  $('hoverbar').hidden = true;
  if (!refresh) {
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = `${Math.min(window.innerWidth - w - 8, sx + 10)}px`;
    menu.style.top = `${Math.min(window.innerHeight - h - 8, sy + 10)}px`;
  }
  menu.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((b) => {
    b.onclick = () => {
      const act = b.dataset.act!;
      // The order names the owner this menu showed; land never seen is a march into the unknown.
      sound.play(act === 'attack' ? 'march' : act === 'sail' ? 'sail' : act === 'build' ? 'build' : 'click');
      if (act === 'attack') conn?.send({ type: 'intent', intent: { type: 'attack', tile, ratio, unit: b.dataset.u as UnitType, ...(seen ? { expect: o } : {}) } });
      else if (act === 'sail') conn?.send({ type: 'intent', intent: { type: 'sail', tile, ratio, unit: b.dataset.u as UnitType, ...(seen ? { expect: o } : {}) } });
      else if (act === 'scout') conn?.send({ type: 'intent', intent: { type: 'scout', tile } });
      else if (act === 'post') conn?.send({ type: 'intent', intent: { type: 'post', tile, ratio } });
      else if (act === 'recall') {
        const post = state.me?.posts.find((p) => map.dist(p.tile, tile) <= 3);
        if (post) conn?.send({ type: 'intent', intent: { type: 'recall', post: post.id } });
      } else conn?.send({ type: 'intent', intent: { type: 'build', tile, building: b.dataset.b as BuildingType } });
      closeMenu();
    };
  });
}

function setRatio(r: number): void {
  // The rules never send less than 5%, so the slider does not offer less (playtest #15).
  ratio = Math.min(1, Math.max(0.05, r));
  showRatio();
}
const ratioInput = $<HTMLInputElement>('ratio');
ratioInput.addEventListener('input', () => setRatio(Number(ratioInput.value) / 100));
// Let go of the slider and the keys work again (troop keys, 1 to 0, space) (playtest #14).
ratioInput.addEventListener('change', () => ratioInput.blur());
ratioInput.addEventListener('pointerup', () => ratioInput.blur());
$('pause').onclick = () => conn?.send({ type: 'pause', paused: !state.paused });

// ------------------------------------------------------------------ input

const canvas = $('map') as HTMLCanvasElement;
let down: { x: number; y: number; moved: boolean; menu: boolean } | null = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.button !== 2) return;
  // Right click (or Ctrl+click on a Mac) opens the full menu; a plain click gives the order at once.
  down = { x: e.clientX, y: e.clientY, moved: false, menu: e.button === 2 || e.ctrlKey };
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
  hoverTile = t >= 0 && map.isLand(t) ? t : -1;
  updateHover(hoverTile);
});
canvas.addEventListener('pointerup', (e) => {
  canvas.classList.remove('drag');
  if (!down || !renderer) return;
  const wasDrag = down.moved, wantMenu = down.menu;
  down = null;
  if (wasDrag) return;
  const t = renderer.screenToTile(e.clientX, e.clientY);
  if (t < 0) return;
  if (state.phase === 'spawn') {
    if (conn) conn.send({ type: 'intent', intent: { type: 'spawn', tile: t } });
    return;
  }
  if (state.phase !== 'playing') return;
  if (wantMenu && placing) { armBuild(null); return; }
  if (wantMenu) openMenu(t, e.clientX, e.clientY);
  else quickOrder(t, e.clientX, e.clientY);
});
canvas.addEventListener('pointerleave', () => { hoverTile = -1; $('hoverbar').hidden = true; if (renderer) renderer.hover = -1; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  closeMenu();
  renderer?.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
}, { passive: false });
window.addEventListener('resize', () => { renderer?.resize(); sizeMinimap(); });
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeMenu(); armBuild(null); }
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (/^[0-9]$/.test(e.key)) setRatio(e.key === '0' ? 1 : Number(e.key) / 10);
  const u = UNIT_KEYS[e.key.toLowerCase()];
  if (u && !e.ctrlKey && !e.metaKey && !e.altKey) setUnit(u);
  if (e.key === ' ' && state.phase === 'playing') { e.preventDefault(); conn?.send({ type: 'pause', paused: !state.paused }); }
  const bk = BUILD_KEYS[e.key.toLowerCase()];
  if (bk && state.phase === 'playing' && !e.ctrlKey && !e.metaKey && !e.altKey) armBuild(placing === bk ? null : bk);
  if ((e.key === 'h' || e.key === 'H') && state.me && state.me.capital >= 0) renderer?.centerOn(state.me.capital);
  if (e.key === 'f' || e.key === 'F') renderer?.fit();
  if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey) { sound.start(); sound.toggle(); }
});
document.addEventListener('pointerdown', (e) => {
  const menu = $('menu');
  if (!menu.hidden && !menu.contains(e.target as Node) && e.target !== canvas) closeMenu();
});

/** Rough ground makes attacks cost more, so the menu and tooltip name it. Plains say nothing. */
function groundName(t: number): string {
  const g = map.ground[t];
  return g === GROUND.FOREST ? 'forest · ' : g === GROUND.HILLS ? 'hills · ' : g === GROUND.MOUNTAINS ? 'mountains · ' : g === GROUND.DESERT ? 'desert · ' : '';
}

let hoverTile = -1;

/** The bar at the top centre: whose land is under the cursor, their troops as last seen, and what a click does. */
function updateHover(t: number): void {
  const bar = $('hoverbar');
  if (t < 0 || !map.isLand(t) || state.phase === 'spawn' || !$('menu').hidden) { bar.hidden = true; return; }
  const seen = state.time[t] >= 0;
  const o = seen ? state.owner[t] : 0;
  const p = o ? state.players.get(o) : undefined;
  const kind = !p ? '' : o === state.you ? '' : p.kind === 'tribe' ? 'Tribe' : p.kind === 'human' ? 'Player' : p.general ? `Led by ${p.general}` : 'Country';
  const who = !seen ? 'Never seen' : o === 0 ? 'Empty land' : state.name(o);
  const age = state.live[t] ? 'seen live' : seen ? `news ${formatAge(state.ageSec(t))} old` : 'in the mist';
  let nums = '';
  if (o) {
    let troops = '';
    if (o === state.you) troops = formatNumber(state.me?.troops ?? 0);
    else {
      const k = state.intel.get(o);
      const a = k ? (state.tick - k.tick) / 10 : 0;
      troops = !k ? '<span class="old">not seen yet</span>' : a < 2 ? formatNumber(k.troops) : `${formatNumber(k.troops)} <span class="old">${formatAge(Math.round(a))} ago</span>`;
    }
    const share = (state.ownerCount[o] / state.playable) * 100;
    nums = `<span class="t"><span class="ico">${ICONS.troops}</span>${troops}</span><span class="l"><span class="ico">${ICONS.land}</span>${share.toFixed(share < 1 ? 2 : 1)}%</span>`;
  }
  const me = state.me;
  let hint = '';
  if (me?.alive && state.phase === 'playing') {
    const troops = formatNumber(Math.floor(me.troops * ratio));
    if (placing) hint = seen && o === state.you ? `Click: build a ${BUILD_INFO[placing].name.toLowerCase()} here (${formatNumber(me.costs[placing])} gold)` : 'Pick a spot on our own land · right click to cancel';
    else hint = seen && o === state.you
      ? (unit === 'archers' ? `Click: post ${troops} archers here` : 'Click: build here · right click: more')
      : unit === 'scouts' ? `Click: send scouts (${SCOUT_GOLD} gold)`
      : acrossSea(t) ? (shipProblem(Math.floor(me.troops * ratio)) || `Click: sail with ${troops} ${unitName(marchUnitFor(me)).toLowerCase()}`)
      : `Click: ${!seen ? 'march in' : o === 0 ? 'settle' : 'attack'} with ${troops} ${unitName(marchUnitFor(me)).toLowerCase()}`;
  }
  // The holder's crest; plain for empty land, a question mark for land never seen.
  const color = p ? p.color : seen ? 'rgba(230,224,210,0.45)' : 'rgba(230,224,210,0.22)';
  const html = `<span class="sw" style="background:${color}">${seen ? '' : '?'}</span><span class="who">${esc(who)}${kind ? `<small>${esc(kind)}</small>` : ''}</span><span class="nums">${nums}</span>`
    + `<span class="where">${esc(`${groundName(t)}near ${map.nearestTown(t)} · ${age}`)}${hint ? ` · <b>${esc(hint)}</b>` : ''}</span>`;
  if (bar.dataset.html !== html) { bar.dataset.html = html; bar.innerHTML = html; }
  bar.classList.toggle('build', !!placing);
  bar.hidden = false;
  placeHoverBar(bar);
}

/** Centres the hover bar in the free space between the leaderboard and the top right cluster, or drops it below them. */
function placeHoverBar(bar: HTMLElement): void {
  const b = $('board').getBoundingClientRect(), c = $('topbar').getBoundingClientRect();
  const left = $('board').hidden ? 0 : b.right, right = $('topbar').hidden ? innerWidth : c.left;
  const free = right - left - 24;
  const key = `${Math.round(left)},${Math.round(right)}`;
  if (bar.dataset.place === key) return;
  bar.dataset.place = key;
  if (free >= 440) {
    bar.style.top = '12px';
    bar.style.left = `${(left + right) / 2}px`;
    bar.style.maxWidth = `${Math.min(680, free)}px`;
  } else {
    bar.style.top = '62px';
    bar.style.left = '50%';
    bar.style.maxWidth = `${Math.min(640, innerWidth - 2 * 310)}px`;
  }
}

function frame(): void {
  frameBegin();
  if (renderer) timed('draw', () => renderer!.draw());
  if (renderer && !$('minibox').hidden) timed('minimap', () => renderer!.drawMinimap(mini));
  frameEnd();
  if (renderer) perfFlags.info = `${mapId} · ${renderer.usesGpu ? 'WebGL' : '2D'} · ${conn?.mode ?? '-'} · zoom ${renderer.cam.zoom.toFixed(2)} · dpr ${devicePixelRatio} · ${innerWidth}x${innerHeight} · ${state.buildings.length} bld`;
  requestAnimationFrame(frame);
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const booted = boot();
initLobby((c, id, diff) => { difficulty = diff ?? DEFAULT_DIFFICULTY; void beginMatch(c, id); });
