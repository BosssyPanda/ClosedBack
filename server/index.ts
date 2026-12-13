/**
 * The ClosedBack game server: serves the built game (dist/) and runs multiplayer rooms over
 * WebSockets at /ws. One process holds every room in memory.
 *
 *   npm run build && npm run server      # then open http://localhost:8787
 *
 * Settings (environment): PORT (default 8787), STATIC_DIR (default ./dist),
 * ALLOWED_ORIGINS (comma list; default: any), MAX_ROOMS (default 200).
 */
import { createReadStream, statSync } from 'node:fs';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { TICK_MS } from '../src/game/config';
import { Lobby, LobbyOptions } from './lobby';

export interface ServerOptions extends LobbyOptions {
  port?: number;
  staticDir?: string | null;
  tickMs?: number;
  allowedOrigins?: string[];
}

export interface GameServer {
  http: Server;
  lobby: Lobby;
  port: number;
  close(): Promise<void>;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.webp': 'image/webp',
};

function serveStatic(root: string, req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'http://x');
  let path = decodeURIComponent(url.pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = resolve(root, normalize('.' + path));
  if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  let size = 0;
  try {
    const st = statSync(file);
    if (!st.isFile()) throw new Error('not a file');
    size = st.size;
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'content-length': size,
    'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).pipe(res);
}

export function startServer(opts: ServerOptions = {}): Promise<GameServer> {
  const lobby = new Lobby(opts);
  const root = opts.staticDir === null ? null : resolve(opts.staticDir ?? 'dist');
  const origins = opts.allowedOrigins?.filter(Boolean) ?? [];

  const http = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: lobby.rooms.size }));
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    if (!root) { res.writeHead(404).end(); return; }
    serveStatic(root, req, res);
  });

  // Small frames from browsers; compressed frames to them (the first view of a match is large).
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: { threshold: 1024 } });
  http.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const origin = req.headers.origin ?? '';
    if (url.pathname !== '/ws' || (origins.length && !origins.includes(origin))) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  const alive = new WeakMap<WebSocket, boolean>();
  wss.on('connection', (ws: WebSocket) => {
    alive.set(ws, true);
    const conn = lobby.connect({
      send: (data) => { if (ws.readyState === WebSocket.OPEN) ws.send(data); },
      close: (code, reason) => ws.close(code, reason),
    });
    ws.on('pong', () => alive.set(ws, true));
    ws.on('message', (data, isBinary) => {
      if (isBinary) { ws.close(1003, 'Text only'); return; }
      void conn.receive(data.toString());
    });
    ws.on('close', () => conn.closed());
    ws.on('error', () => ws.terminate());
  });

  // Drop connections that stopped answering (a closed laptop lid, a lost network).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) { ws.terminate(); continue; }
      alive.set(ws, false);
      ws.ping();
    }
  }, 15000);
  const ticker = setInterval(() => lobby.tick(), opts.tickMs ?? TICK_MS);
  const house = setInterval(() => lobby.housekeeping(), 1000);

  return new Promise((done) => {
    http.listen(opts.port ?? 8787, () => {
      const addr = http.address();
      const port = typeof addr === 'object' && addr ? addr.port : opts.port ?? 8787;
      done({
        http, lobby, port,
        close: () => new Promise((fin) => {
          clearInterval(heartbeat); clearInterval(ticker); clearInterval(house);
          for (const ws of wss.clients) ws.terminate();
          wss.close();
          http.close(() => fin());
        }),
      });
    });
  });
}

// Run directly: node dist-server/index.js
const direct = typeof process !== 'undefined' && process.argv[1] && /index\.(js|mjs|ts)$/.test(process.argv[1]) && !process.env.VITEST;
if (direct) {
  const port = Number(process.env.PORT ?? 8787);
  startServer({
    port,
    staticDir: process.env.STATIC_DIR ?? join(process.cwd(), 'dist'),
    allowedOrigins: process.env.ALLOWED_ORIGINS?.split(',').map((s) => s.trim()),
    maxRooms: process.env.MAX_ROOMS ? Number(process.env.MAX_ROOMS) : undefined,
  }).then((s) => console.log(`ClosedBack server on http://localhost:${s.port} (WebSocket at /ws)`));
}
