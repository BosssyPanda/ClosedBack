import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startServer, GameServer } from '../../server/index';
import type { ViewMessage } from '../../src/game/protocol';
import { decodeFrame } from '../../src/net/codec';
import type { ServerNetMessage } from '../../src/net/protocol';
import { at } from '../helpers';

/** A real WebSocket client, as a browser tab would use. */
class Tab {
  ws!: WebSocket;
  texts: ServerNetMessage[] = [];
  views: ViewMessage[] = [];
  closed = false;
  constructor(private url: string, private origin?: string) {}
  open(): Promise<void> {
    this.ws = new WebSocket(this.url, this.origin ? { origin: this.origin } : undefined);
    this.ws.on('message', (data, binary) => {
      if (binary) this.views.push(decodeFrame<ViewMessage>(new Uint8Array(data as Buffer)));
      else this.texts.push(JSON.parse(data.toString()));
    });
    this.ws.on('close', () => { this.closed = true; });
    return new Promise((ok, fail) => { this.ws.on('open', () => ok()); this.ws.on('error', fail); });
  }
  send(msg: unknown) { this.ws.send(JSON.stringify(msg)); }
  last<T extends ServerNetMessage['type']>(type: T) {
    return this.texts.filter((m) => m.type === type).slice(-1)[0] as Extract<ServerNetMessage, { type: T }> | undefined;
  }
  async until(fn: () => unknown, ms = 4000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
      if (Date.now() > end) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

let server: GameServer;
let url: string;
let http: string;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cb-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>ClosedBack</title>');
  server = await startServer({ port: 0, staticDir: dir, tickMs: 10, seed: () => 21 });
  url = `ws://127.0.0.1:${server.port}/ws`;
  http = `http://127.0.0.1:${server.port}`;
});
afterAll(async () => { await server.close(); });

describe('game server over real WebSockets', () => {
  it('two tabs make a room, play, and one drops and comes back', async () => {
    const a = new Tab(url), b = new Tab(url);
    await a.open(); await b.open();
    a.send({ type: 'create', name: 'Ana' });
    await a.until(() => a.last('joined'));
    const code = a.last('joined')!.code;
    b.send({ type: 'join', code, name: 'Ben' });
    await b.until(() => b.last('lobby')?.players.length === 2);
    a.send({ type: 'startMatch' });
    await a.until(() => a.last('match') && b.last('match') && a.views.length && b.views.length);
    const youA = a.last('match')!.init.you, youB = b.last('match')!.init.you;
    expect([youA, youB].sort()).toEqual([1, 2]);
    a.send({ type: 'intent', intent: { type: 'spawn', tile: at(48.8, 2.3) } });
    b.send({ type: 'intent', intent: { type: 'spawn', tile: at(49.5, 8.5) } });
    await a.until(() => a.views.some((v) => v.phase === 'playing') && b.views.some((v) => v.phase === 'playing'));
    const room = server.lobby.rooms.get(code)!;
    const g = room.game!;
    // Each tab's views match its own player, never the other's.
    const lastA = a.views[a.views.length - 1];
    expect(lastA.me.capital).toBe(g.players[youA].capital);
    expect(b.views[b.views.length - 1].me.capital).toBe(g.players[youB].capital);
    // Ben's tab dies; he reopens and resumes with his token.
    const token = b.last('joined')!.token;
    b.ws.terminate();
    await a.until(() => a.texts.some((m) => m.type === 'notice' && m.text.includes('Ben lost connection')));
    const b2 = new Tab(url);
    await b2.open();
    b2.send({ type: 'resume', code, token });
    await b2.until(() => b2.last('match') && b2.views.length);
    expect(b2.last('match')!.resumed).toBe(true);
    expect(b2.last('match')!.init.you).toBe(youB);
    const full = b2.views[0];
    const k = g.knowledge.get(youB)!;
    for (let i = 0; i < full.tiles.length; i++) expect(k.time[full.tiles[i]]).toBeGreaterThanOrEqual(0);
    expect(full.tiles.length).toBeGreaterThan(100);
    a.ws.close(); b2.ws.close();
  });

  it('closes a socket that sends binary, and survives junk', async () => {
    const t = new Tab(url);
    await t.open();
    t.ws.send('{{{');
    await t.until(() => t.last('error'));
    expect(t.last('error')!.code).toBe('bad_message');
    t.ws.send(Buffer.from([1, 2, 3]));
    await t.until(() => t.closed);
  });

  it('refuses frames over 16 KB', async () => {
    const t = new Tab(url);
    await t.open();
    t.ws.send(JSON.stringify({ type: 'create', name: 'x'.repeat(20000) }));
    await t.until(() => t.closed);
  });

  it('serves the game files and nothing outside them', async () => {
    const page = await fetch(`${http}/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('ClosedBack');
    expect((await fetch(`${http}/%2e%2e/%2e%2e/etc/passwd`)).status).toBeGreaterThanOrEqual(403);
    expect((await fetch(`${http}/missing.js`)).status).toBe(404);
    expect(await (await fetch(`${http}/healthz`)).json()).toEqual(expect.objectContaining({ ok: true }));
  });

  it('only accepts listed origins when a list is set', async () => {
    const s = await startServer({ port: 0, staticDir: null, allowedOrigins: ['https://closedback.example'] });
    const ok = new Tab(`ws://127.0.0.1:${s.port}/ws`, 'https://closedback.example');
    await ok.open();
    const bad = new Tab(`ws://127.0.0.1:${s.port}/ws`, 'https://evil.example');
    await expect(bad.open()).rejects.toThrow();
    ok.ws.close();
    await s.close();
  });
});
