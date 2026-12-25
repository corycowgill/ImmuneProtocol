import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { CAMPAIGN_AREAS, COOP_HEALTH_PATH, COOP_PATH, COOP_PROTOCOL_VERSION, COOP_SERVICE } from '../dist/coop-protocol.mjs';
import { Simulation } from '../dist/simulation.mjs';
import { CoopRooms } from './rooms.mjs';
import { serveStatic } from './static.mjs';

const staticRoot = fileURLToPath(new URL('../dist/', import.meta.url));
// Where browsers are sent when this server does not serve the game itself (COOP_SERVE_GAME=false).
export const GAME_CLIENT_URL = 'https://corycowgill.github.io/ImmuneProtocol/';
const maxConnections = 128;

// Sites that host the game's files and play co-op through this server: the GitHub Pages copy,
// any Render site, plus any listed in COOP_ALLOWED_ORIGINS (comma-separated; an entry may be a
// bare host, a wildcard such as https://*.example.com, or * for every site). The server's own
// pages always may. No cookies or accounts ride on these connections, so a site that is let in
// gains nothing a player could not do from the server's own page.
export const GAME_ORIGINS = Object.freeze(['https://corycowgill.github.io', 'https://*.onrender.com']);

export function allowedOrigins(extra = process.env.COOP_ALLOWED_ORIGINS) {
  const listed = (extra ?? '').split(',').map(origin => origin.trim()).filter(Boolean);
  const exact = new Set(), patterns = [];
  let everyone = false;
  for (const entry of [...GAME_ORIGINS, ...listed, process.env.RENDER_EXTERNAL_URL].filter(Boolean)) {
    if (entry === '*') {
      everyone = true;
      continue;
    }
    const wildcard = /^(https?):\/\/\*\.([a-z0-9-]+(?:\.[a-z0-9-]+)+)\/?$/i.exec(entry);
    if (wildcard) {
      patterns.push([wildcard[1].toLowerCase() + ':', '.' + wildcard[2].toLowerCase()]);
      continue;
    }
    try { exact.add(new URL(entry.includes('://') ? entry : 'https://' + entry).origin); } catch { /* Not an origin. */ }
  }
  return {
    has(origin) {
      try {
        const url = new URL(origin);
        if (url.origin !== origin || (url.protocol !== 'https:' && url.protocol !== 'http:')) return false;
        return everyone || exact.has(origin) || patterns.some(([protocol, suffix]) => url.protocol === protocol && url.hostname.endsWith(suffix));
      } catch { return false; }
    },
  };
}

function matchesOrigin(request, origins) {
  if (!request.headers.origin) return true;
  try {
    const source = new URL(request.headers.origin);
    return (source.protocol === 'http:' || source.protocol === 'https:') &&
      (source.host === request.headers.host || origins.has(source.origin));
  } catch {
    return false;
  }
}

export function createCoopServer(options = {}) {
  const rooms = new CoopRooms(options);
  const origins = options.origins ? new Set(options.origins) : allowedOrigins();
  // COOP_SERVE_GAME=false keeps this server to co-op alone: a browser that opens it is sent to the
  // game on COOP_CLIENT_URL (GitHub Pages by default), invite code included, so the game's
  // downloads never cost this host bandwidth.
  const serveGame = options.serveGame ?? process.env.COOP_SERVE_GAME !== 'false';
  const clientUrl = options.clientUrl ?? process.env.COOP_CLIENT_URL ?? GAME_CLIENT_URL;
  const websocket = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    perMessageDeflate: {
      // Each state packet repeats most of the last one, so the server keeps its compression window
      // between messages: about 1.5 KB a packet instead of 3.3 KB, for ~256 KB of memory a socket.
      serverNoContextTakeover: false,
      clientNoContextTakeover: true,
      concurrencyLimit: 4,
      threshold: 1024,
      zlibDeflateOptions: { level: 1 },
    },
  });
  const http = createServer((request, response) => {
    if (!request.url?.startsWith('/') || request.url.startsWith('//')) {
      response.writeHead(400).end();
      return;
    }
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'same-origin');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === COOP_HEALTH_PATH) {
      // The game on another site checks for the server before it opens a socket.
      const origin = request.headers.origin;
      if (origin && origins.has(origin)) {
        response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Vary', 'Origin');
      }
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true, service: COOP_SERVICE, protocol: COOP_PROTOCOL_VERSION }));
      return;
    }
    if (!serveGame) {
      const target = new URL(clientUrl);
      const room = url.searchParams.get('room');
      if (room) target.searchParams.set('room', room);
      response.writeHead(302, { Location: target.href, 'Cache-Control': 'no-store' }).end();
      return;
    }
    serveStatic(request, response, staticRoot, url).catch(() => {
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    });
  });

  http.on('upgrade', (request, socket, head) => {
    if (request.url?.split('?')[0] !== COOP_PATH) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    if (!matchesOrigin(request, origins)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    if (websocket.clients.size >= maxConnections) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    websocket.handleUpgrade(request, socket, head, client => rooms.connect(client));
  });
  const heartbeat = setInterval(() => {
    for (const client of websocket.clients) {
      if (client.alive === false) client.terminate();
      else {
        client.alive = false;
        client.ping();
      }
    }
  }, 12_000).unref();

  async function close() {
    clearInterval(heartbeat);
    rooms.close();
    for (const client of websocket.clients) client.terminate();
    websocket.close();
    await new Promise(resolve => http.close(resolve));
  }
  return { http, close };
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')) {
  const port = Number(process.env.PORT ?? 8017);
  const host = process.env.HOST ?? (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
  // One process steps every room, so the arenas' routes are worked out before anyone connects.
  for (const area of CAMPAIGN_AREAS) new Simulation(area).prepareRoutes();
  const server = createCoopServer();
  server.http.listen(port, host, () => console.log(`Immune Protocol listening on http://${host}:${server.http.address().port}`));
  process.once('SIGINT', () => server.close());
  process.once('SIGTERM', () => server.close());
}
