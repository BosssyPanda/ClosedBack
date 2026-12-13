/**
 * "Play with friends": make a game, share its code, pick the map and seats, start together.
 * Builds its own screens, so the start card only gains one button.
 */
import type { ServerNetMessage } from '../net/protocol';
import { CODE_LENGTH, MAX_PLAYERS, MIN_PLAYERS, NAME_MAX } from '../net/protocol';
import { DEFAULT_DIFFICULTY, DIFFICULTY, type Difficulty } from '../game/config';
import type { Connection } from './connection';
import { LinkStatus, ServerLink, savedSeat, serverUrl } from './net';
import './lobby.css';

type Lobby = Extract<ServerNetMessage, { type: 'lobby' }>;
const NAME_KEY = 'closedback.name';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const byId = (id: string) => document.getElementById(id) as HTMLElement;

/**
 * Sets up the lobby. onMatch is called once when this page enters a match, with the connection
 * to play through and the map id to draw.
 */
export function initLobby(onMatch: (conn: Connection, mapId: string, difficulty?: Difficulty) => void): void {
  const url = serverUrl();
  if (!url) return; // e.g. the single-file build opened from disk: solo only
  let link: ServerLink | null = null;
  let lobby: Lobby | null = null;
  let inMatch = false;
  let wasAlive = true;

  // ---------------------------------------------------------------- screens

  const overlay = el('div', 'overlay');
  overlay.id = 'lobby';
  overlay.hidden = true;
  const card = el('div', 'card lobbycard');
  overlay.append(card);
  document.body.append(overlay);

  const note = el('div');
  note.id = 'netnote';
  note.hidden = true;
  document.body.append(note);
  let noteTimer = 0;
  const showNote = (text: string, ms = 4000) => {
    note.textContent = text;
    note.hidden = false;
    clearTimeout(noteTimer);
    if (ms) noteTimer = window.setTimeout(() => { note.hidden = true; }, ms);
  };

  const fallen = el('div', 'overlay');
  fallen.id = 'fallen';
  fallen.hidden = true;
  document.body.append(fallen);

  const errorLine = el('p', 'neterr');

  function entryScreen(code = ''): void {
    card.replaceChildren();
    card.append(el('div', 'kicker', 'ClosedBack · multiplayer'), el('h1', '', 'Play with friends'),
      el('p', 'lead', `Up to ${MAX_PLAYERS} players, plus the map's AI countries if you want them.`));
    const name = el('input') as HTMLInputElement;
    name.maxLength = NAME_MAX;
    name.placeholder = 'Your name';
    name.value = localStorage.getItem(NAME_KEY) ?? '';
    name.autocomplete = 'off';
    const nameRow = el('label', 'field');
    nameRow.append(el('span', '', 'Your name'), name);
    const create = el('button', 'primary', 'Create a game') as HTMLButtonElement;
    const codeIn = el('input', 'codein') as HTMLInputElement;
    codeIn.maxLength = CODE_LENGTH;
    codeIn.placeholder = 'CODE';
    codeIn.value = code;
    codeIn.spellcheck = false;
    codeIn.oninput = () => { codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    const join = el('button', '', 'Join') as HTMLButtonElement;
    const joinRow = el('div', 'joinrow');
    joinRow.append(codeIn, join);
    const back = el('button', 'linkbtn', 'Back') as HTMLButtonElement;
    errorLine.textContent = '';
    card.append(nameRow, create, el('div', 'or', 'or join a friend’s game'), joinRow, errorLine, back);

    const who = (): string | null => {
      const n = name.value.trim();
      if (!n) { errorLine.textContent = 'Type a name first.'; name.focus(); return null; }
      localStorage.setItem(NAME_KEY, n);
      return n;
    };
    create.onclick = () => { const n = who(); if (n) connect().send({ type: 'create', name: n }); };
    join.onclick = () => {
      const n = who();
      if (!n) return;
      if (codeIn.value.length !== CODE_LENGTH) { errorLine.textContent = `The code has ${CODE_LENGTH} letters.`; codeIn.focus(); return; }
      connect().send({ type: 'join', code: codeIn.value, name: n });
    };
    codeIn.onkeydown = (e) => { if (e.key === 'Enter') join.click(); };
    back.onclick = () => { overlay.hidden = true; byId('start').hidden = false; };
    overlay.hidden = false;
    byId('start').hidden = true;
    (name.value ? (code ? join : create) : name).focus();
  }

  function roomScreen(l: Lobby): void {
    const me = l.players.find((p) => p.slot === l.you);
    const host = !!me?.host;
    const humans = l.players.length;
    card.replaceChildren();
    const codeBox = el('div', 'codebox');
    const copy = el('button', '', 'Copy invite link') as HTMLButtonElement;
    copy.onclick = async () => {
      const link = `${location.origin}${location.pathname}#join=${l.code}`;
      try { await navigator.clipboard.writeText(link); copy.textContent = 'Copied!'; } catch { prompt('Send this link to your friends:', link); }
      setTimeout(() => { copy.textContent = 'Copy invite link'; }, 1500);
    };
    codeBox.append(el('span', 'code', l.code), copy);
    card.append(el('div', 'kicker', 'Game code'), codeBox, el('p', 'small', 'Friends open the game, choose Play with friends, and type this code.'));

    const list = el('ul', 'seats');
    for (const p of l.players) {
      const li = el('li');
      const sw = el('span', 'sw');
      sw.style.background = p.slot === l.you ? 'var(--you, #3f6fd1)' : p.color;
      li.append(sw, el('b', '', p.name));
      if (p.slot === l.you) li.append(el('span', 'tag', 'you'));
      if (p.host) li.append(el('span', 'tag gold', 'host'));
      if (!p.connected) li.append(el('span', 'tag off', 'offline'));
      list.append(li);
    }
    for (let i = 0; i < l.settings.maxPlayers - humans; i++) {
      const li = el('li', 'empty');
      li.append(el('span', 'sw'), el('span', '', 'Open seat'));
      list.append(li);
    }
    card.append(list);

    const settings = el('div', 'settings');
    const mapSel = el('select') as HTMLSelectElement;
    for (const m of l.maps) mapSel.append(new Option(m.name, m.id, false, m.id === l.settings.map));
    const seats = el('select') as HTMLSelectElement;
    for (let n = Math.max(MIN_PLAYERS, humans); n <= MAX_PLAYERS; n++) seats.append(new Option(`${n} players`, String(n), false, n === l.settings.maxPlayers));
    const fill = el('input') as HTMLInputElement;
    fill.type = 'checkbox';
    fill.checked = l.settings.fillAI;
    const diff = el('select') as HTMLSelectElement;
    for (const d of Object.keys(DIFFICULTY) as Difficulty[]) diff.append(new Option(DIFFICULTY[d].name, d, false, d === (l.settings.difficulty ?? DEFAULT_DIFFICULTY)));
    for (const c of [mapSel, seats, fill, diff]) c.disabled = !host;
    const f1 = el('label', 'field'); f1.append(el('span', '', 'Map'), mapSel);
    const f2 = el('label', 'field'); f2.append(el('span', '', 'Players'), seats);
    const f4 = el('label', 'field'); f4.append(el('span', '', 'Computer countries'), diff);
    const f3 = el('label', 'check'); f3.append(fill, el('span', '', `AI countries play too (${l.maxAI} on this map)`));
    settings.append(f1, f2, f4, f3);
    card.append(settings);
    mapSel.onchange = () => link?.send({ type: 'settings', settings: { map: mapSel.value } });
    seats.onchange = () => link?.send({ type: 'settings', settings: { maxPlayers: Number(seats.value) } });
    fill.onchange = () => link?.send({ type: 'settings', settings: { fillAI: fill.checked } });
    diff.onchange = () => link?.send({ type: 'settings', settings: { difficulty: diff.value as Difficulty } });

    const row = el('div', 'row');
    if (host) {
      const start = el('button', 'primary', 'Start match') as HTMLButtonElement;
      start.onclick = () => { start.disabled = true; link?.send({ type: 'startMatch' }); };
      row.append(start);
    } else {
      const h = l.players.find((p) => p.host);
      card.append(el('p', 'small wait', `Waiting for ${h ? h.name : 'the host'} to start the match…`));
    }
    const leave = el('button', 'linkbtn', 'Leave') as HTMLButtonElement;
    leave.onclick = () => { link?.send({ type: 'leave' }); };
    row.append(leave);
    errorLine.textContent = '';
    card.append(row, errorLine);
    overlay.hidden = false;
    byId('start').hidden = true;
  }

  function showFallen(): void {
    fallen.replaceChildren();
    const c = el('div', 'card');
    const watch = el('button', '', 'Keep watching') as HTMLButtonElement;
    const leave = el('button', '', 'Leave game') as HTMLButtonElement;
    const row = el('div', 'row');
    row.append(watch, leave);
    c.append(el('div', 'kicker', 'ClosedBack'), el('h1', '', 'Your realm has fallen'),
      el('p', 'lead', 'The others play on. You can keep watching with the news you still have, or leave.'), row);
    fallen.append(c);
    fallen.hidden = false;
    watch.onclick = () => { fallen.hidden = true; };
    leave.onclick = () => { link?.send({ type: 'leave' }); };
  }

  // ---------------------------------------------------------------- server

  function connect(): ServerLink {
    if (link) return link;
    link = new ServerLink(url!);
    link.onStatus = (s: LinkStatus) => {
      if (s === 'reconnecting') showNote('Connection lost. Reconnecting…', 0);
      else if (s === 'open' && !note.hidden && note.textContent?.startsWith('Connection lost')) showNote('Back online.', 1500);
    };
    link.onText = onText;
    link.onView = (v) => {
      if (wasAlive && !v.me.alive && v.phase === 'playing') showFallen();
      wasAlive = v.me.alive;
    };
    link.open();
    return link;
  }

  function onText(msg: ServerNetMessage): void {
    switch (msg.type) {
      case 'lobby': {
        lobby = msg;
        if (inMatch) {
          // The host took everyone back to the lobby: start the page fresh, the seat is kept.
          if (msg.state === 'lobby') location.reload();
          else setEndButtons(msg);
          return;
        }
        if (msg.state === 'lobby') roomScreen(msg);
        return;
      }
      case 'match':
        if (!inMatch) {
          inMatch = true;
          overlay.hidden = true;
          byId('pause').hidden = true; // nobody pauses a match with friends
          onMatch(link!.game(), msg.map, lobby?.settings.difficulty);
          if (lobby) setEndButtons(lobby);
        }
        return;
      case 'spawnTimer':
        if (msg.seconds > 0) showNote(`Pick your start: ${msg.seconds} s left`, 1500);
        return;
      case 'notice':
        showNote(msg.text);
        return;
      case 'error':
        if (inMatch) showNote(msg.message);
        else if (!overlay.hidden) errorLine.textContent = msg.message;
        if ((msg.code === 'bad_token' || msg.code === 'no_room') && !inMatch && overlay.hidden) link?.close();
        return;
      case 'left':
        link?.close();
        link = null;
        lobby = null;
        if (inMatch) { location.hash = ''; location.reload(); return; }
        entryScreen();
        return;
      case 'joined':
        return;
    }
  }

  /** The match-over card: the host can take everyone back to the lobby; others can leave. */
  function setEndButtons(l: Lobby): void {
    const again = byId('again') as HTMLButtonElement;
    const host = l.players.find((p) => p.slot === l.you)?.host;
    again.textContent = host ? 'Back to lobby' : 'Leave game';
    again.onclick = () => link?.send(host ? { type: 'backToLobby' } : { type: 'leave' });
  }

  // ---------------------------------------------------------------- start card

  const go = byId('go');
  const friends = el('button', 'friends', 'Play with friends') as HTMLButtonElement;
  friends.id = 'friends';
  go.after(friends);
  friends.onclick = () => entryScreen();

  const hashCode = /#join=([A-Za-z0-9]+)/.exec(location.hash)?.[1]?.toUpperCase();
  if (savedSeat()) connect(); // reload or reopen during a game: take the seat back
  else if (hashCode) entryScreen(hashCode);
}
