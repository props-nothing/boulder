'use strict';

// The Boulder: one web server that serves the game and runs the mountain.
//   node server.js
// Settings come from environment variables; see README.md.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { World, CONFIG, GATES } = require('./world');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || undefined; // unset: every network address, IPv4 and IPv6
const CHAT = (process.env.CHAT || 'on').toLowerCase() !== 'off';
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 1500;
const MAX_PER_IP = Number(process.env.MAX_PER_IP) || 8;
const CROWD = Math.max(0, Math.min(3000, Math.floor(Number(process.env.CROWD) || 0))); // simulated players for the early days
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
// A snapshot only carries the blobs a screen can see. Each page says how many
// metres of slope it shows; pages that do not say get the middle size.
const VIEW_STEP = 4;
const VIEW_MIN = 12;
const VIEW_MAX = 64;
const VIEW_DEFAULT = 32;
const SNAPSHOT_LIMIT = 400;
const EMOTES = new Set(['heave', 'love', 'hold', 'lol', 'no', 'gg', 'roll']);

// ---------- saved state

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function loadBadWords() {
  try {
    return fs
      .readFileSync(path.join(DATA_DIR, 'badwords.txt'), 'utf8')
      .split(/\r?\n/)
      .map((w) => w.trim().toLowerCase())
      .filter((w) => w && !w.startsWith('#'));
  } catch {
    return [];
  }
}

// Say so at start when the data folder cannot be written (for example a
// volume mounted with the wrong owner). Otherwise the boulder would quietly
// go back to its old height after every restart.
function canWriteData() {
  const probe = path.join(DATA_DIR, '.write-test');
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return true;
  } catch (err) {
    console.error(`WARNING: cannot write to ${DATA_DIR} (${err.message}). Progress will be lost when the server restarts.`);
    return false;
  }
}

const world = new World(loadState(), Math.random, { crowd: CROWD });
const badWords = loadBadWords();
const SAVES = canWriteData();
const today = () => new Date().toISOString().slice(0, 10);
world.setDay(today());

let saving = false;
function saveState(sync) {
  if (!world.dirty) return;
  world.dirty = false;
  const json = JSON.stringify(world.toJSON());
  const tmp = STATE_FILE + '.tmp';
  try {
    if (sync) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(tmp, json);
      fs.renameSync(tmp, STATE_FILE);
      return;
    }
    if (saving) {
      world.dirty = true;
      return;
    }
    saving = true;
    fs.mkdir(DATA_DIR, { recursive: true }, () => {
      fs.writeFile(tmp, json, (err) => {
        if (err) {
          saving = false;
          world.dirty = true;
          return;
        }
        fs.rename(tmp, STATE_FILE, () => {
          saving = false;
        });
      });
    });
  } catch (err) {
    console.error('Could not save state:', err.message);
  }
}

// ---------- text hygiene

// Invisible and control characters that have no place in a name or a chat line.
function isJunk(cp) {
  return (
    (cp >= 0x7f && cp <= 0x9f) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x2028 && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    cp === 0xfeff
  );
}

function cleanText(value, max) {
  let out = "";
  for (const ch of String(value ?? "").normalize("NFKC")) {
    const cp = ch.codePointAt(0);
    if (cp < 0x20) out += " ";
    else if (!isJunk(cp)) out += ch;
  }
  out = out.replace(/\s+/g, " ").trim();
  return Array.from(out).slice(0, max).join("").trim();
}

function censor(text) {
  let out = text;
  for (const word of badWords) {
    let at = out.toLowerCase().indexOf(word);
    while (at !== -1) {
      out = out.slice(0, at) + '*'.repeat(word.length) + out.slice(at + word.length);
      at = out.toLowerCase().indexOf(word, at + word.length);
    }
  }
  return out;
}

const NAME_A = ['wobbly', 'sleepy', 'brave', 'tiny', 'grumpy', 'lucky', 'fuzzy', 'mighty', 'salty', 'jolly'];
const NAME_B = ['otter', 'yak', 'fox', 'newt', 'crab', 'moth', 'goose', 'mole', 'wren', 'toad'];
function randomName() {
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  return `${pick(NAME_A)}-${pick(NAME_B)}-${Math.floor(Math.random() * 90) + 10}`;
}

// ---------- web server

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'",
};

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, SECURITY_HEADERS).end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400, SECURITY_HEADERS).end();
    return;
  }

  if (pathname === '/healthz') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' }).end('ok');
    return;
  }
  if (pathname === '/api/state') {
    // `online` is real people only; `crowd` is the simulated ones.
    const body = JSON.stringify({ altitude: Math.round(world.alt * 10) / 10, online: world.humanCount(), crowd: world.crowd.push + world.crowd.roll, saves: SAVES });
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(body);
    return;
  }

  if (pathname === '/') pathname = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(404, SECURITY_HEADERS).end('Not found');
    return;
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : buf);
  });
});

// ---------- players

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });
const clients = new Set();
const perIp = new Map();

function ipOf(req) {
  if (TRUST_PROXY) {
    const cf = req.headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf) return cf;
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd) return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcast(msg) {
  const raw = JSON.stringify(msg);
  for (const c of clients) if (c.ws.readyState === 1) c.ws.send(raw);
}

function leaderboardMsg() {
  return { t: 'lb', c: world.leaderboard(20), sb: Math.round(world.slidBack * 10) / 10, on: world.population() };
}

wss.on('connection', (ws, req) => {
  const ip = ipOf(req);
  const open = perIp.get(ip) || 0;
  if (open >= MAX_PER_IP) {
    ws.close(1008, 'Too many connections');
    return;
  }
  perIp.set(ip, open + 1);

  // A proxy such as Cloudflare can tell us the visitor's country.
  let cc = '';
  if (TRUST_PROXY) {
    const header = String(req.headers['cf-ipcountry'] || '').toUpperCase();
    if (/^[A-Z]{2}$/.test(header) && header !== 'XX' && header !== 'T1') cc = header;
  }

  const client = { ws, ip, cc, player: null, alive: true, windowStart: Date.now(), msgs: 0, lastChat: 0, lastEmote: 0, view: VIEW_DEFAULT };
  clients.add(client);

  send(ws, {
    t: 'hello',
    cfg: {
      r: CONFIG.boulderRadius,
      ep: CONFIG.edgePush,
      er: CONFIG.edgeRoll,
      lanes: CONFIG.laneOffsets,
      wedge: CONFIG.wedgeEvery,
    },
    gates: GATES,
    chat: CHAT,
    a: Math.round(world.alt * 100) / 100,
    players: Array.from(world.players.values(), (p) => world.publicInfo(p)),
    lb: leaderboardMsg(),
  });

  ws.on('pong', () => {
    client.alive = true;
  });

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const now = Date.now();
    if (now - client.windowStart > 1000) {
      client.windowStart = now;
      client.msgs = 0;
    }
    if (++client.msgs > 60) {
      ws.close(1008, 'Slow down');
      return;
    }
    let m;
    try {
      m = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;

    if (m.t === 'join') {
      if (client.player) {
        world.removePlayer(client.player.id);
        client.player = null;
      }
      if (world.humanCount() >= MAX_PLAYERS) {
        send(ws, { t: 'full' });
        return;
      }
      const askedCc = typeof m.cc === 'string' && /^[A-Z]{2}$/.test(m.cc) ? m.cc : '';
      client.player = world.addPlayer({
        name: censor(cleanText(m.name, 16)) || randomName(),
        color: Number.isInteger(m.color) && m.color >= 0 && m.color < 6 ? m.color : 0,
        cc: client.cc || askedCc,
        side: m.side === -1 ? -1 : 1,
      });
      send(ws, { t: 'joined', id: client.player.id, side: client.player.side });
    } else if (m.t === 'view') {
      // How many metres of slope this page shows on either side of the boulder.
      const r = Number(m.r);
      if (Number.isFinite(r)) client.view = Math.max(VIEW_MIN, Math.min(VIEW_MAX, Math.ceil(r / VIEW_STEP) * VIEW_STEP));
    } else if (m.t === 'in') {
      if (client.player) world.setInput(client.player.id, m.d, m.p === 1 || m.p === true);
    } else if (m.t === 'chat') {
      if (!CHAT || !client.player || now - client.lastChat < 1500) return;
      const text = censor(cleanText(m.m, 60));
      if (!text) return;
      client.lastChat = now;
      broadcast({ t: 'chat', id: client.player.id, n: client.player.name, s: client.player.side, m: text });
    } else if (m.t === 'emote') {
      if (!client.player || now - client.lastEmote < 900 || !EMOTES.has(m.k)) return;
      client.lastEmote = now;
      broadcast({ t: 'emote', id: client.player.id, k: m.k });
    }
  });

  ws.on('close', () => {
    clients.delete(client);
    const left = (perIp.get(ip) || 1) - 1;
    if (left <= 0) perIp.delete(ip);
    else perIp.set(ip, left);
    if (client.player) world.removePlayer(client.player.id);
  });

  ws.on('error', () => {});
});

// ---------- the loop

function flushEvents() {
  if (!world.events.length) return;
  const events = world.events;
  world.events = [];
  for (const e of events) {
    if (e.type === 'add') broadcast({ t: 'add', p: world.publicInfo(e.player) });
    else if (e.type === 'remove') broadcast({ t: 'del', id: e.id });
    else if (e.type === 'gate') broadcast({ t: 'gate', name: e.name, alt: e.alt });
    else if (e.type === 'emote') broadcast({ t: 'emote', id: e.id, k: e.k });
  }
}

// Timers are coarse on some systems (about 16 ms on Windows), so the loop
// measures real time instead of counting ticks.
let last = performance.now();
let lastSnapshot = 0;
let lastYou = 0;
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  world.audience = clients.size;
  world.step(dt);
  flushEvents();
  if (!clients.size) return;

  if (now - lastSnapshot >= 90) {
    lastSnapshot = now;
    // One snapshot string per screen size in use; skip anyone whose connection is backed up.
    const made = new Map();
    for (const c of clients) {
      if (c.ws.readyState !== 1 || c.ws.bufferedAmount >= 65536) continue;
      let raw = made.get(c.view);
      if (!raw) {
        raw = JSON.stringify(world.snapshot(SNAPSHOT_LIMIT, c.view));
        made.set(c.view, raw);
      }
      c.ws.send(raw);
    }
  }
  if (now - lastYou >= 240) {
    lastYou = now;
    for (const c of clients) {
      const p = c.player;
      if (!p) continue;
      send(c.ws, {
        t: 'y',
        x: Math.round(p.x * 100) / 100,
        st: Math.round(p.stamina * 100) / 100,
        ti: p.tired ? 1 : 0,
        c: Math.round(p.credit * 10) / 10,
      });
    }
  }
}, 1000 / CONFIG.tickHz);

setInterval(() => {
  if (clients.size) broadcast(leaderboardMsg());
}, 2000);

setInterval(() => saveState(false), 10000);

setInterval(() => {
  world.setDay(today());
  for (const c of clients) {
    if (!c.alive) {
      c.ws.terminate();
      continue;
    }
    c.alive = false;
    try {
      c.ws.ping();
    } catch {}
  }
}, 30000);

function shutdown() {
  saveState(true);
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, HOST, () => {
  console.log(`The Boulder is at ${Math.round(world.alt)} m. Open http://localhost:${PORT}`);
  if (!CHAT) console.log('Free-text chat is off; players can still use the quick shouts.');
  if (CROWD) console.log(`Launch crowd is on: about ${CROWD} simulated players (CROWD=0 turns it off).`);
});
