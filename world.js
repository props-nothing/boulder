'use strict';

// The authoritative simulation of the mountain.
// Pure logic: no network, no timers, no disk. The server calls step() and
// drains `events`; tests drive it directly.

// Every number that shapes how the game feels lives here.
const CONFIG = {
  tickHz: 30,

  // Geometry, in metres along the slope.
  boulderRadius: 3.6,
  edgePush: 3.3, // how close a pusher's centre gets to the boulder's contact point
  edgeRoll: 2.5, // same for a roller, who stands on the uphill side
  spacing: 0.92, // gap between two blobs in the same lane
  laneOffsets: [0, 0.45, 1.2], // three rows of blobs, staggered
  spawnDistance: 4, // close enough to be on a phone screen when you join
  maxDistance: 60, // nobody can wander further than this from the boulder

  walkSpeed: 4.2, // metres per second

  // Stamina: hold PUSH too long and you tire.
  staminaDrain: 1 / 7, // per second while pushing
  staminaRecover: 1 / 4, // per second while resting
  tiredUntil: 0.35, // a tired blob is back to full strength at this stamina
  tiredEffort: 0.25,

  // Forces, in "one fresh player" units.
  botEffort: 0.5,
  rollerBotEffort: 0.35,
  gravityBase: 0.4,
  gravityPerPlayer: 0.28, // gravity grows with the crowd, so a crowd still has to work
  gravityExponent: 0.85,

  // Net force to boulder speed (metres per second).
  speedPerForce: 0.7,
  speedExponent: 0.7,
  maxUpSpeed: 2.2,
  maxDownSpeed: 1.8,
  accel: 2.5,

  wedgeEvery: 50, // the boulder never rolls back below the last wedge
  activeWindow: 20, // seconds without input before a player stops counting towards gravity

  maxPusherBots: 4, // bots fill in while few people are online
  maxRollerBots: 2,
};

// Named checkpoints. Past the last one nobody knows what is up there.
const GATES = [
  { alt: 0, name: 'Base camp' },
  { alt: 250, name: 'Pine Line' },
  { alt: 750, name: 'Cloud Shelf' },
  { alt: 1500, name: 'Frost Gate' },
  { alt: 2500, name: 'Thin Air' },
  { alt: 4000, name: 'The Shoulder' },
  { alt: 6000, name: 'Star Field' },
  { alt: 8848, name: 'Roof of the World' },
];

const BOT_NAMES = ['yak', 'goat', 'ibex', 'marmot', 'pika', 'lynx', 'hare', 'chough'];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const round = (v, places) => {
  const f = 10 ** places;
  return Math.round(v * f) / f;
};

function nextGate(alt) {
  for (const g of GATES) if (g.alt > alt + 1e-9) return g;
  const last = GATES[GATES.length - 1].alt;
  const k = Math.floor((alt - last) / 3000) + 1;
  return { alt: last + k * 3000, name: 'Uncharted ' + k };
}

// 1 is ordinary slope. Roughly every 180 m there is a steep stretch, and the
// last 30 m below every named gate is a wall.
function steepness(alt) {
  const wave = Math.sin(((alt - 60) * 2 * Math.PI) / 180);
  let s = 1 + 0.9 * clamp((wave - 0.7) / 0.3, 0, 1);
  const gate = nextGate(alt);
  if (gate.alt - alt < 30) s = Math.max(s, 2);
  return s;
}

class World {
  constructor(saved = {}, rng = Math.random) {
    this.rng = rng;
    this.alt = Math.max(0, num(saved.alt, 0));
    this.maxAlt = Math.max(this.alt, num(saved.maxAlt, 0));
    this.gateReached = num(saved.gateReached, 0);
    this.day = typeof saved.day === 'string' ? saved.day : '';
    this.countries = {};
    if (saved.countries && typeof saved.countries === 'object') {
      for (const [cc, m] of Object.entries(saved.countries)) {
        if (/^[A-Z]{2}$/.test(cc) && num(m, 0) > 0) this.countries[cc] = m;
      }
    }
    this.slidBack = Math.max(0, num(saved.slidBack, 0));

    this.v = 0;
    this.time = 0;
    this.players = new Map();
    this.nextId = 1;
    this.audience = 0; // open connections, players or not; bots only work for an audience
    this.events = [];
    this.forces = { push: 0, roll: 0, gravity: 0 };
    this.counts = { pushing: 0, rolling: 0, humans: 0 };
    this.steep = steepness(this.alt);
    this.dirty = false;
    this._botClock = 0;
  }

  floorAlt() {
    return Math.floor(this.maxAlt / CONFIG.wedgeEvery) * CONFIG.wedgeEvery;
  }

  humanCount() {
    let n = 0;
    for (const p of this.players.values()) if (!p.bot) n++;
    return n;
  }

  setDay(day) {
    if (day === this.day) return;
    this.day = day;
    this.countries = {};
    this.slidBack = 0;
    this.dirty = true;
  }

  addPlayer(opts = {}) {
    const C = CONFIG;
    const side = opts.side === -1 ? -1 : 1;
    const counts = [0, 0, 0];
    for (const p of this.players.values()) if (p.side === side) counts[p.lane]++;
    let lane = 0;
    for (let i = 1; i < 3; i++) if (counts[i] < counts[lane]) lane = i;

    const dist = num(opts.distance, C.spawnDistance + this.rng() * 2.5);
    const p = {
      id: this.nextId++,
      name: String(opts.name || 'blob'),
      color: Number.isInteger(opts.color) ? opts.color : 0,
      cc: typeof opts.cc === 'string' && /^[A-Z]{2}$/.test(opts.cc) ? opts.cc : '',
      side,
      lane,
      bot: !!opts.bot,
      x: side === 1 ? this.alt - C.edgePush - dist : this.alt + C.edgeRoll + dist,
      dir: 0,
      push: false,
      stamina: 1,
      tired: false,
      effort: 0,
      inChain: false,
      credit: 0,
      lastActive: this.time,
      botLow: 0.1,
      botHigh: 0.7,
    };
    this.players.set(p.id, p);
    this.events.push({ type: 'add', player: p });
    return p;
  }

  removePlayer(id) {
    if (this.players.delete(id)) this.events.push({ type: 'remove', id });
  }

  setInput(id, dir, push) {
    const p = this.players.get(id);
    if (!p || p.bot) return;
    p.dir = dir === 1 || dir === -1 ? dir : 0;
    p.push = !!push;
    if (p.dir !== 0 || p.push) p.lastActive = this.time;
  }

  publicInfo(p) {
    return { id: p.id, n: p.name, c: p.color, cc: p.cc, s: p.side, l: p.lane, b: p.bot ? 1 : 0 };
  }

  step(dt) {
    const C = CONFIG;
    this.time += dt;

    this._botClock -= dt;
    if (this._botClock <= 0) {
      this._botClock = 1;
      this._syncBots();
    }
    if (this.audience <= 0 && this.players.size === 0) {
      this.v = 0;
      return;
    }

    // 1. Everybody walks.
    for (const p of this.players.values()) {
      if (p.bot) this._botThink(p);
      const dir = p.push ? p.side : p.dir; // holding PUSH walks you to the boulder
      if (dir) p.x += dir * C.walkSpeed * dt;
    }
    this._resolve();

    // 2. Stamina and forces.
    let push = 0;
    let roll = 0;
    let nPush = 0;
    let nRoll = 0;
    let humanPush = 0;
    let activePushers = 0;
    let humans = 0;
    for (const p of this.players.values()) {
      const working = p.push && p.inChain;
      if (working) {
        p.stamina -= C.staminaDrain * dt;
        if (p.stamina <= 0) {
          p.stamina = 0;
          p.tired = true;
        }
      } else {
        p.stamina = Math.min(1, p.stamina + C.staminaRecover * dt);
        if (p.tired && p.stamina >= C.tiredUntil) p.tired = false;
      }
      let effort = 0;
      if (working) {
        effort = p.bot ? (p.side === 1 ? C.botEffort : C.rollerBotEffort) : 1;
        if (p.tired) effort *= C.tiredEffort;
      }
      p.effort = effort;
      if (!p.bot) {
        humans++;
        if (p.side === 1 && this.time - p.lastActive < C.activeWindow) activePushers++;
      }
      if (effort > 0) {
        if (p.side === 1) {
          push += effort;
          nPush++;
          if (!p.bot) humanPush += effort;
        } else {
          roll += effort;
          nRoll++;
        }
      }
    }

    // 3. The boulder.
    const steep = steepness(this.alt);
    const gravity = steep * (C.gravityBase + C.gravityPerPlayer * Math.pow(activePushers, C.gravityExponent));
    const net = push - roll - gravity;
    let target = Math.sign(net) * C.speedPerForce * Math.pow(Math.abs(net), C.speedExponent);
    target = clamp(target, -C.maxDownSpeed, C.maxUpSpeed);
    // Bots can hold the line, but only people move the boulder up.
    if (humanPush <= 0 && target > 0) target = 0;
    this.v += (target - this.v) * Math.min(1, C.accel * dt);

    const before = this.alt;
    this.alt += this.v * dt;
    const floor = this.floorAlt();
    if (this.alt < floor) {
      this.alt = floor;
      if (this.v < 0) this.v = 0;
    }
    const moved = this.alt - before;

    // 4. Credit for whoever was working while it moved.
    if (moved !== 0) {
      this.dirty = true;
      const up = moved > 0;
      const amount = Math.abs(moved);
      for (const p of this.players.values()) {
        if (p.effort <= 0) continue;
        if (up && p.side === 1) {
          p.credit += amount;
          if (!p.bot && p.cc) this.countries[p.cc] = (this.countries[p.cc] || 0) + amount;
        } else if (!up && p.side === -1) {
          p.credit += amount;
        }
      }
      if (!up) this.slidBack += amount;
    }

    if (this.alt > this.maxAlt) {
      this.maxAlt = this.alt;
      for (const g of GATES) {
        if (g.alt > this.gateReached && this.maxAlt >= g.alt) {
          this.gateReached = g.alt;
          this.events.push({ type: 'gate', name: g.name, alt: g.alt });
        }
      }
    }

    // 5. The boulder shoves aside anyone it rolled into.
    this._resolve();

    this.forces = { push, roll, gravity };
    this.counts = { pushing: nPush, rolling: nRoll, humans };
    this.steep = steep;
  }

  // Blobs holding PUSH queue up behind the boulder in three lanes. A blob is
  // "in the chain" when there is no gap between it and the boulder, and only
  // blobs in the chain push. Anyone not holding PUSH stands aside: they keep
  // out of the rock but block nobody, so an idle player cannot jam a lane.
  _resolve() {
    const C = CONFIG;
    const groups = [[], [], [], [], [], []];
    for (const p of this.players.values()) {
      const side = p.side;
      const origin = side === 1 ? this.alt - C.edgePush : this.alt + C.edgeRoll;
      const d = side === 1 ? origin - p.x : p.x - origin;
      if (p.push) {
        p._d = d;
        groups[(side === 1 ? 0 : 3) + p.lane].push(p);
      } else {
        const kept = clamp(d, C.laneOffsets[p.lane], C.maxDistance);
        p.inChain = false;
        p.x = side === 1 ? origin - kept : origin + kept;
      }
    }
    // A person who walks up right behind a bot takes its place at the rock.
    const headStart = C.spacing + 0.1;
    const rank = (p) => p._d - (p.bot ? 0 : headStart);
    for (let g = 0; g < 6; g++) {
      const list = groups[g];
      if (!list.length) continue;
      const side = g < 3 ? 1 : -1;
      const origin = side === 1 ? this.alt - C.edgePush : this.alt + C.edgeRoll;
      list.sort((a, b) => rank(a) - rank(b));
      let min = C.laneOffsets[g % 3];
      let chain = true;
      for (const p of list) {
        let d = p._d;
        if (d < min) d = min;
        if (d > C.maxDistance) d = C.maxDistance;
        chain = chain && d - min < 0.35;
        p.inChain = chain;
        p.x = side === 1 ? origin - d : origin + d;
        min = d + C.spacing;
      }
    }
  }

  _syncBots() {
    const C = CONFIG;
    let humanPushers = 0;
    let humanRollers = 0;
    const pushBots = [];
    const rollBots = [];
    for (const p of this.players.values()) {
      if (p.bot) (p.side === 1 ? pushBots : rollBots).push(p);
      else if (p.side === 1) humanPushers++;
      else humanRollers++;
    }
    const watched = this.audience > 0;
    const wantPush = watched ? clamp(C.maxPusherBots - humanPushers, 0, C.maxPusherBots) : 0;
    const wantRoll = watched ? clamp(C.maxRollerBots - humanRollers, 0, C.maxRollerBots) : 0;
    this._fitBots(pushBots, wantPush, 1);
    this._fitBots(rollBots, wantRoll, -1);
  }

  _fitBots(bots, want, side) {
    while (bots.length > want) this.removePlayer(bots.pop().id);
    while (bots.length < want) {
      const bot = this.addPlayer({
        bot: true,
        side,
        name: 'bot-' + BOT_NAMES[Math.floor(this.rng() * BOT_NAMES.length)],
        color: Math.floor(this.rng() * 5) + 1,
        distance: 1 + this.rng() * 8,
      });
      bot.stamina = 0.3 + this.rng() * 0.7;
      bot.botHigh = 0.3 + this.rng() * 0.6;
      bots.push(bot);
    }
  }

  _botThink(p) {
    if (p.push) {
      if (p.stamina <= p.botLow) {
        p.push = false;
        p.botHigh = 0.55 + this.rng() * 0.4;
      }
    } else if (p.stamina >= p.botHigh) {
      p.push = true;
      p.botLow = 0.03 + this.rng() * 0.15;
      if (this.rng() < 0.1) this.events.push({ type: 'emote', id: p.id, k: p.side === 1 ? 'heave' : 'roll' });
    }
  }

  // What every client needs ten times a second. Players are a flat array of
  // id, position, flags (1 pushing, 2 tired, 4 holding PUSH).
  snapshot(limit = 120) {
    let list = Array.from(this.players.values());
    if (list.length > limit) {
      list.sort((a, b) => Math.abs(a.x - this.alt) - Math.abs(b.x - this.alt));
      list.length = limit;
    }
    const p = [];
    for (const q of list) {
      p.push(q.id, round(q.x, 2), (q.effort > 0 ? 1 : 0) | (q.tired ? 2 : 0) | (q.push ? 4 : 0));
    }
    return {
      t: 's',
      a: round(this.alt, 2),
      v: round(this.v, 3),
      st: round(this.steep, 2),
      f: [round(this.forces.push, 2), round(this.forces.roll, 2), round(this.forces.gravity, 2)],
      n: [this.counts.pushing, this.counts.rolling, this.counts.humans],
      p,
    };
  }

  leaderboard(limit = 20) {
    return Object.entries(this.countries)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([cc, m]) => [cc, round(m, 1)]);
  }

  toJSON() {
    const countries = {};
    for (const [cc, m] of Object.entries(this.countries)) countries[cc] = round(m, 2);
    return {
      alt: round(this.alt, 3),
      maxAlt: round(this.maxAlt, 3),
      gateReached: this.gateReached,
      day: this.day,
      countries,
      slidBack: round(this.slidBack, 2),
    };
  }
}

module.exports = { World, CONFIG, GATES, steepness, nextGate };
