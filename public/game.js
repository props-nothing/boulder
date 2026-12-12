(() => {
'use strict';

// ---------------------------------------------------------------- helpers

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const fmt1 = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmt0 = (n) => Math.round(n).toLocaleString('en-US');
const TAU = Math.PI * 2;

const INK = '#0F1230';
const COLORS = ['#FFD166', '#5BB8FF', '#8DE0A6', '#C9A7FF', '#FF9EC4', '#FFFFFF'];
const COLOR_NAMES = ['Yellow', 'Blue', 'Mint', 'Lilac', 'Pink', 'White'];
const ROLLER = '#FF6B35';
const DISPLAY = '"Space Grotesk", "Segoe UI Variable Display", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
const BODY = 'Inter, "Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif';
const EMOTES = { heave: 'HEAVE!', love: '♥', hold: 'hold the line', lol: 'ha ha', no: 'nooo', gg: 'gg', roll: 'let it roll' };

// The mountain changes colour as the boulder climbs.
const BIOMES = [
  { at: 0, sky: '#16213F', far: '#1E2F55', mid: '#29426B', ground: '#D3E6CC', strata: '#BCD6B8', star: 0.5, pine: 0.1 },
  { at: 250, sky: '#131C3A', far: '#1B2A4E', mid: '#253A61', ground: '#DFEADD', strata: '#CADCCD', star: 0.65, pine: 0.17 },
  { at: 750, sky: '#101733', far: '#1B2050', mid: '#2A3166', ground: '#E4E8F2', strata: '#D3D9EC', star: 0.8, pine: 0.03 },
  { at: 1500, sky: '#0F1230', far: '#1B2050', mid: '#262C66', ground: '#E9EDFB', strata: '#D7DDF5', star: 1, pine: 0 },
  { at: 2500, sky: '#0B0D24', far: '#1A1746', mid: '#2A1F5E', ground: '#EFEAFB', strata: '#DDD3F3', star: 1, pine: 0 },
  { at: 4000, sky: '#070817', far: '#141233', mid: '#1E1A48', ground: '#F2F2FF', strata: '#DEDEF6', star: 1, pine: 0 },
];

const rgbCache = new Map();
function rgb(hex) {
  let v = rgbCache.get(hex);
  if (!v) {
    const n = parseInt(hex.slice(1), 16);
    v = [n >> 16, (n >> 8) & 255, n & 255];
    rgbCache.set(hex, v);
  }
  return v;
}
function mix(a, b, t) {
  const x = rgb(a);
  const y = rgb(b);
  return `rgb(${Math.round(lerp(x[0], y[0], t))},${Math.round(lerp(x[1], y[1], t))},${Math.round(lerp(x[2], y[2], t))})`;
}
function palette(alt) {
  let i = 0;
  while (i + 1 < BIOMES.length && BIOMES[i + 1].at <= alt) i++;
  const cur = BIOMES[i];
  const next = BIOMES[i + 1];
  const t = next ? clamp((alt - (next.at - 60)) / 60, 0, 1) : 0;
  if (t <= 0) return cur;
  return {
    sky: mix(cur.sky, next.sky, t),
    far: mix(cur.far, next.far, t),
    mid: mix(cur.mid, next.mid, t),
    ground: mix(cur.ground, next.ground, t),
    strata: mix(cur.strata, next.strata, t),
    star: lerp(cur.star, next.star, t),
    pine: lerp(cur.pine, next.pine, t),
  };
}

// A repeatable pseudo-random number for a whole number, so every player
// sees the same rocks and trees in the same places.
function hash(n) {
  let x = (n | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('boulder.' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem('boulder.' + key, JSON.stringify(value));
    } catch {}
  },
};

let regionNames = null;
try {
  regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
} catch {}
function countryName(cc) {
  try {
    return (regionNames && regionNames.of(cc)) || cc;
  } catch {
    return cc;
  }
}

// ---------------------------------------------------------------- state

const S = {
  ws: null,
  connected: false,
  ready: false,
  retry: 0,
  cfg: { r: 3.6, ep: 3.3, er: 2.5, lanes: [0, 0.45, 1.2], wedge: 50 },
  gates: [{ alt: 0, name: 'Base camp' }],
  chat: true,
  players: new Map(),
  snapN: 0,
  alt: 0,
  dispAlt: 0,
  v: 0,
  vSmooth: 0,
  steep: 1,
  f: [0, 0, 0],
  n: [0, 0, 0],
  id: null,
  joined: false,
  wantJoin: null,
  side: 1,
  me: { stamina: 1, tired: false, credit: 0 },
  base: 0,
  lifetime: 0,
  lb: [],
  slid: 0,
  online: 0,
  bubbles: new Map(),
  dust: [],
  t: 0,
  joinOpen: true,
  nextGateAlt: -1,
};

const profile = {
  name: store.get('name', ''),
  color: clamp(store.get('color', 0) | 0, 0, COLORS.length - 1),
  cc: '',
};

const stage = $('stage');
const canvas = $('scene');
const ctx = canvas.getContext('2d');
const el = {
  hud: $('hud'), controls: $('controls'), join: $('join'), joinForm: $('joinForm'), joinTop: document.querySelector('.join-top'),
  alt: $('alt'), rate: $('rate'), rateText: $('rateText'), tugL: $('tugL'), tugR: $('tugR'), barL: $('barL'), barR: $('barR'),
  steep: $('steep'), menu: $('menu'), btnMenu: $('btnMenu'), mine: $('mine'), mineLabel: $('mineLabel'), pillRank: $('pillRank'),
  push: $('push'), pushLabel: $('pushLabel'), ring: $('ring'), hint: $('hint'), chatbar: $('chatbar'), chatRow: $('chatRow'),
  chatInput: $('chatInput'), toast: $('toast'), conn: $('conn'), side: $('side'), countries: $('countries'), slid: $('slid'),
  mountain: $('mountain'), chatLog: $('chatLog'), sideChat: $('sideChat'), sideInput: $('sideInput'), online: $('online'),
  joinAlt: $('joinAlt'), name: $('name'), country: $('country'), swatches: $('swatches'), share: $('share'),
  shareImg: $('shareImg'), shareSave: $('shareSave'),
};

function nextGate(alt) {
  for (const g of S.gates) if (g.alt > alt + 1e-9) return g;
  const last = S.gates[S.gates.length - 1].alt;
  const k = Math.floor((alt - last) / 3000) + 1;
  return { alt: last + k * 3000, name: 'Uncharted ' + k };
}
function prevGate(alt) {
  let found = S.gates[0];
  for (const g of S.gates) if (g.alt <= alt) found = g;
  return found;
}

// ---------------------------------------------------------------- the camera

const view = { W: 1, H: 1, dpr: 1, z: 1, zBase: 1, ppm: 24, theta: 0.6, cx: 0, cy: 0, dx: 1, dy: 0, nx: 0, ny: -1, cxBase: 0, cyBase: 0, wide: false };
const joinBox = { top: 0, right: 0, textBottom: 0 };

function setAngle(v, theta) {
  v.theta = theta;
  v.dx = Math.cos(theta);
  v.dy = -Math.sin(theta);
  v.nx = -Math.sin(theta);
  v.ny = -Math.cos(theta);
}

function measureJoin() {
  const s = stage.getBoundingClientRect();
  const f = el.joinForm.getBoundingClientRect();
  const t = el.joinTop.getBoundingClientRect();
  joinBox.top = f.top - s.top;
  joinBox.right = f.right - s.left;
  joinBox.textBottom = t.bottom - s.top;
}

// Where the boulder touches the slope on screen, and how zoomed in we are.
// While the join screen is open the scene makes room for it.
function cameraTarget() {
  const R = S.cfg.r * 24 * view.zBase;
  if (!S.joinOpen) return { cx: view.cxBase, cy: view.cyBase, z: view.zBase };
  if (view.wide) {
    return { cx: clamp(joinBox.right + R * 1.7, view.cxBase, view.W * 0.78), cy: view.cyBase, z: view.zBase };
  }
  const band = joinBox.top - joinBox.textBottom;
  const z = view.zBase * clamp((band - 70) / (R * 1.9), 0.45, 1);
  return { cx: view.W * 0.6, cy: joinBox.top - 80 * z, z };
}

function resize() {
  const r = stage.getBoundingClientRect();
  view.W = Math.max(1, r.width);
  view.H = Math.max(1, r.height);
  view.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.width = Math.round(view.W * view.dpr);
  canvas.height = Math.round(view.H * view.dpr);
  const t = clamp((view.W / view.H - 0.55) / 0.7, 0, 1);
  setAngle(view, ((36 - 14.3 * t) * Math.PI) / 180);
  view.zBase = clamp(Math.min(view.W, view.H * 0.72) / 390, 0.72, 1.3);
  view.cxBase = view.W * (0.55 - 0.01 * t);
  view.cyBase = view.H * (0.557 + 0.07 * t);
  view.wide = view.W >= 700;
  measureJoin();
  const target = cameraTarget();
  view.cx = target.cx;
  view.cy = target.cy;
  view.z = target.z;
  view.ppm = 24 * view.z;
}

// ---------------------------------------------------------------- drawing

function pt(v, alt, x) {
  const u = (x - alt) * v.ppm;
  return [v.cx + v.dx * u, v.cy + v.dy * u];
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.arcTo(x + w, y, x + w, y + r, r);
  c.lineTo(x + w, y + h - r);
  c.arcTo(x + w, y + h, x + w - r, y + h, r);
  c.lineTo(x + r, y + h);
  c.arcTo(x, y + h, x, y + h - r, r);
  c.lineTo(x, y + r);
  c.arcTo(x, y, x + r, y, r);
  c.closePath();
}

function ridge(c, v, color, y0, amp, cell, scroll, seed) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(-2, v.H + 2);
  const first = Math.floor(scroll / cell);
  for (let i = first; (i - first - 1) * cell <= v.W + cell; i++) {
    c.lineTo(i * cell - scroll, y0 - amp * hash(i * 7 + seed));
  }
  c.lineTo(v.W + 2, v.H + 2);
  c.closePath();
  c.fill();
}

function drawPine(c, v, px, py, s) {
  const z = v.z * s;
  c.save();
  c.translate(px, py);
  c.lineJoin = 'round';
  c.strokeStyle = INK;
  c.lineWidth = 2 * v.z;
  c.fillStyle = '#6B4B3A';
  c.fillRect(-2 * z, -8 * z, 4 * z, 10 * z);
  c.fillStyle = '#2F6B4F';
  for (const [w, top, base] of [[13, -26, -6], [10, -38, -19]]) {
    c.beginPath();
    c.moveTo(-w * z, base * z);
    c.lineTo(0, top * z);
    c.lineTo(w * z, base * z);
    c.closePath();
    c.fill();
    c.stroke();
  }
  c.restore();
}

function drawSign(c, v, px, py, label, tall) {
  const z = v.z;
  const post = (tall ? 58 : 30) * z;
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = '#FFFFFF';
  c.lineWidth = (tall ? 3 : 2.5) * z;
  c.beginPath();
  c.moveTo(px, py);
  c.lineTo(px, py - post);
  c.stroke();
  if (tall) {
    c.fillStyle = '#5BB8FF';
    c.strokeStyle = INK;
    c.lineWidth = 2 * z;
    c.beginPath();
    c.moveTo(px, py - post + 2 * z);
    c.lineTo(px + 26 * z, py - post + 10 * z);
    c.lineTo(px, py - post + 20 * z);
    c.closePath();
    c.fill();
    c.stroke();
    c.font = `700 ${Math.round(9.5 * z)}px ${BODY}`;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.fillStyle = '#B6BEEE';
    c.fillText(label, clamp(px, 70 * z, v.W - 70 * z), py - post - 8 * z);
  } else {
    c.font = `700 ${Math.round(9.5 * z)}px ${BODY}`;
    const w = c.measureText(label).width + 10 * z;
    const h = 15 * z;
    roundRect(c, px - w / 2, py - post - h + 2 * z, w, h, 4 * z);
    c.fillStyle = '#FFFFFF';
    c.fill();
    c.strokeStyle = INK;
    c.lineWidth = 1.5 * z;
    c.stroke();
    c.fillStyle = INK;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, px, py - post - h / 2 + 2.5 * z);
  }
  c.restore();
}

function drawDecor(c, v, sc, pal) {
  const z = v.z;
  const perPx = 1 / (v.ppm * v.dx);
  const from = Math.floor(sc.alt - (v.cx + 80) * perPx);
  const to = Math.ceil(sc.alt + (v.W - v.cx + 80) * perPx);
  const gateAt = new Map(sc.gates.map((g) => [g.alt, g]));

  for (let m = from; m <= to; m++) {
    if (pal.pine > 0 && hash(m + 5000) < pal.pine) {
      const p = pt(v, sc.alt, m + hash(m + 6000));
      drawPine(c, v, p[0], p[1] + 2 * z, 0.8 + hash(m + 7000) * 0.5);
    }
  }
  for (let m = from; m <= to; m++) {
    const gate = gateAt.get(m);
    if (gate) {
      const p = pt(v, sc.alt, m);
      drawSign(c, v, p[0], p[1], `${gate.name.toUpperCase()} · ${fmt0(gate.alt)} m`, true);
      continue;
    }
    if (m <= 0) continue;
    if (m % sc.wedge === 0) {
      const p = pt(v, sc.alt, m);
      drawSign(c, v, p[0], p[1], `${fmt0(m)} m`, false);
      continue;
    }
    const h = hash(m);
    const p = pt(v, sc.alt, m + hash(m + 9000) * 0.8);
    c.save();
    c.translate(p[0], p[1]);
    c.rotate(-v.theta);
    c.strokeStyle = INK;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    if (m % 10 === 0) {
      c.globalAlpha = 0.55;
      c.lineWidth = 2 * z;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(0, -12 * z);
      c.stroke();
    } else if (h < 0.1) {
      c.fillStyle = '#AEB4CC';
      c.lineWidth = 1.6 * z;
      c.beginPath();
      c.moveTo(-7 * z, 0);
      c.lineTo(-4 * z, -6 * z);
      c.lineTo(2 * z, -8 * z);
      c.lineTo(7 * z, -3 * z);
      c.lineTo(8 * z, 0);
      c.closePath();
      c.fill();
      c.stroke();
    } else if (h < 0.18) {
      c.globalAlpha = 0.6;
      c.lineWidth = 1.5 * z;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(-4 * z, -7 * z);
      c.moveTo(0, 0);
      c.lineTo(0, -9 * z);
      c.moveTo(0, 0);
      c.lineTo(4 * z, -7 * z);
      c.stroke();
    }
    c.restore();
  }
}

function drawBoulder(c, v, sc) {
  const R = sc.r * v.ppm;
  const bx = v.cx + v.nx * R;
  const by = v.cy + v.ny * R;
  const s = R / 86;
  c.save();
  c.lineWidth = 3 * v.z;
  c.strokeStyle = INK;
  c.fillStyle = '#C7B299';
  c.beginPath();
  c.arc(bx, by, R, 0, TAU);
  c.fill();
  c.stroke();

  c.translate(bx, by);
  c.save();
  c.rotate(sc.alt / sc.r);
  c.scale(s, s);
  c.fillStyle = '#A8927A';
  for (const [x, y, r] of [[40, -29, 9], [-27, 39, 12], [7, 1, 5], [-52, -8, 6]]) {
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
  }
  c.strokeStyle = '#8E7A64';
  c.lineWidth = 3;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(-45, -51);
  c.lineTo(-23, -33);
  c.lineTo(-31, -7);
  c.lineTo(-7, 5);
  c.moveTo(31, 37);
  c.lineTo(45, 17);
  c.lineTo(67, 23);
  c.stroke();
  c.restore();

  // The light does not roll with the rock.
  c.scale(s, s);
  c.strokeStyle = '#E6D9C6';
  c.lineWidth = 4;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(-15, -71);
  c.quadraticCurveTo(7, -81, 29, -69);
  c.stroke();
  c.restore();
}

function drawBlob(c, v, sc, b) {
  const p = pt(v, sc.alt, b.x);
  c.save();
  c.translate(p[0], p[1] - b.lane * 9 * v.z);
  c.scale(v.z, v.z);
  c.strokeStyle = INK;
  c.lineJoin = 'round';
  c.lineCap = 'round';

  if (b.me) {
    c.save();
    c.setLineDash([3, 3]);
    c.lineWidth = 2;
    c.beginPath();
    c.ellipse(0, 1, 17, 5, 0, 0, TAU);
    c.stroke();
    c.restore();
  }

  const face = b.side;
  let lean = 0;
  let bob = 0;
  if (b.pushing) {
    lean = face * (0.2 + 0.05 * Math.sin(sc.t * 13 + b.id));
    bob = -Math.abs(Math.sin(sc.t * 9 + b.id * 1.3)) * 1.2;
  } else if (b.moving) {
    lean = b.moveDir * 0.1;
    bob = -Math.abs(Math.sin(sc.t * 11 + b.id)) * 2.6;
  } else {
    bob = -Math.abs(Math.sin(sc.t * 2 + b.id)) * 0.6;
  }
  c.translate(0, bob);
  c.rotate(lean);
  c.fillStyle = b.fill;

  if (b.side === -1) {
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(-9, -19);
    c.lineTo(-11, -28);
    c.lineTo(-4, -23);
    c.closePath();
    c.moveTo(9, -19);
    c.lineTo(11, -28);
    c.lineTo(4, -23);
    c.closePath();
    c.fill();
    c.stroke();
  }

  c.lineWidth = 2.5;
  c.beginPath();
  c.moveTo(-11, 0);
  c.lineTo(-11, -12);
  c.arc(0, -12, 11, Math.PI, 0);
  c.lineTo(11, 0);
  c.closePath();
  c.fill();
  c.stroke();

  const ex = face * 4.5;
  if (b.tired) {
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(ex - 6, -13.5);
    c.lineTo(ex - 1.5, -12.5);
    c.moveTo(ex + 1.5, -12.5);
    c.lineTo(ex + 6, -13.5);
    c.stroke();
    c.fillStyle = '#5BB8FF';
    c.beginPath();
    c.arc(-face * 9, -24 + ((sc.t * 12 + b.id) % 7), 2, 0, TAU);
    c.fill();
  } else {
    c.fillStyle = '#FFFFFF';
    c.lineWidth = 0.8;
    for (const dx of [-3.5, 3.5]) {
      c.beginPath();
      c.arc(ex + dx, -13, 2.8, 0, TAU);
      c.fill();
      c.stroke();
    }
    c.fillStyle = INK;
    for (const dx of [-3.5, 3.5]) {
      c.beginPath();
      c.arc(ex + dx + face, -13, 1.3, 0, TAU);
      c.fill();
    }
  }
  c.restore();
}

function blobHead(v, sc, b) {
  const p = pt(v, sc.alt, b.x);
  return [p[0], p[1] - b.lane * 9 * v.z - 25 * v.z];
}

function drawYouTag(c, v, sc, b) {
  const [hx, hy] = blobHead(v, sc, b);
  const z = Math.max(0.9, v.z);
  const flagW = Flags.valid(b.cc) ? 10 * z : 0;
  c.save();
  c.font = `700 ${Math.round(9 * z)}px ${BODY}`;
  const textW = c.measureText('YOU').width;
  const w = textW + (flagW ? flagW + 5 * z : 0) + 14 * z;
  const h = 16 * z;
  const x = clamp(hx - w / 2, 4, v.W - w - 4);
  const y = hy - h - 4 * z;
  roundRect(c, x, y, w, h, h / 2);
  c.fillStyle = '#FFFFFF';
  c.fill();
  c.strokeStyle = INK;
  c.lineWidth = 2 * z;
  c.stroke();
  let tx = x + 7 * z;
  if (flagW) tx += Flags.draw(c, b.cc, tx, y + h / 2 - 3.5 * z, 10 * z, 7 * z) + 5 * z;
  c.fillStyle = INK;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.font = `700 ${Math.round(9 * z)}px ${BODY}`;
  c.fillText('YOU', tx, y + h / 2 + 0.5);
  c.restore();
}

function drawBubble(c, v, hx, hy, text) {
  const z = Math.max(0.95, v.z);
  const size = Math.round(12 * z);
  c.save();
  c.font = `700 ${size}px ${BODY}`;
  const textW = c.measureText(text).width;
  const w = textW + 20 * z;
  const h = size + 15 * z;
  const x = clamp(hx - w / 2, 6, Math.max(6, v.W - w - 6));
  const y = hy - h - 12 * z;
  roundRect(c, x, y, w, h, 10 * z);
  c.fillStyle = '#FFFFFF';
  c.fill();
  c.strokeStyle = INK;
  c.lineWidth = 2 * z;
  c.lineJoin = 'round';
  c.stroke();
  const tx = clamp(hx, x + 14 * z, x + w - 14 * z);
  c.beginPath();
  c.moveTo(tx - 6 * z, y + h - 1);
  c.lineTo(tx, y + h + 10 * z);
  c.lineTo(tx + 7 * z, y + h - 1);
  c.fill();
  c.stroke();
  c.fillStyle = '#FFFFFF';
  c.fillRect(tx - 5 * z, y + h - 2 * z, 11 * z, 2.4 * z);
  c.fillStyle = INK;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x + w / 2, y + h / 2 + 0.5);
  c.restore();
}

// Draws one whole view of the mountain. Used for the game and the share card.
function drawScene(c, v, sc) {
  const pal = palette(sc.alt);
  const z = v.z;

  c.fillStyle = pal.sky;
  c.fillRect(0, 0, v.W, v.H);

  c.fillStyle = '#FFFFFF';
  for (let i = 0; i < 46; i++) {
    const sx = hash(i * 3 + 1) * v.W;
    const sy = hash(i * 3 + 2) * (v.cy + 30 * z);
    c.globalAlpha = pal.star * (0.5 + 0.4 * Math.sin(sc.t * 0.7 + i * 1.7));
    c.beginPath();
    c.arc(sx, sy, (0.8 + hash(i * 3 + 3)) * Math.max(0.8, z), 0, TAU);
    c.fill();
  }
  c.globalAlpha = 1;
  c.fillStyle = '#F4E9C1';
  c.beginPath();
  c.arc(v.W * (v.wide ? 0.82 : 0.86), v.cy - (v.wide ? 330 : 208) * z, 20 * z, 0, TAU);
  c.fill();

  const scroll = sc.alt * v.ppm;
  ridge(c, v, pal.far, v.cy - 40 * z, 150 * z, 70 * z, scroll * 0.03, 11);
  ridge(c, v, pal.mid, v.cy + 50 * z, 130 * z, 110 * z, scroll * 0.08, 47);

  const tan = Math.tan(v.theta);
  const yL = v.cy + (v.cx + 60) * tan;
  const yR = v.cy - (v.W + 60 - v.cx) * tan;
  c.beginPath();
  c.moveTo(-60, yL);
  c.lineTo(v.W + 60, yR);
  c.lineTo(v.W + 60, v.H + 60);
  c.lineTo(-60, v.H + 60);
  c.closePath();
  c.fillStyle = pal.ground;
  c.fill();
  c.strokeStyle = INK;
  c.lineWidth = 3 * z;
  c.stroke();
  c.beginPath();
  c.moveTo(-60, yL + 72 * z);
  c.lineTo(v.W + 60, yR + 72 * z);
  c.lineTo(v.W + 60, v.H + 60);
  c.lineTo(-60, v.H + 60);
  c.closePath();
  c.fillStyle = pal.strata;
  c.fill();

  drawDecor(c, v, sc, pal);
  drawBoulder(c, v, sc);

  c.fillStyle = '#FFFFFF';
  for (const d of sc.dust) {
    c.globalAlpha = clamp(d.life, 0, 1);
    c.beginPath();
    c.arc(v.cx + d.x * z, v.cy + d.y * z, d.r * z, 0, TAU);
    c.fill();
  }
  c.globalAlpha = 1;

  for (let lane = 2; lane >= 0; lane--) {
    for (const b of sc.blobs) if (b.lane === lane) drawBlob(c, v, sc, b);
  }

  let me = null;
  const byId = new Map();
  for (const b of sc.blobs) {
    byId.set(b.id, b);
    if (b.me) me = b;
  }
  if (me) drawYouTag(c, v, sc, me);
  for (const [id, bubble] of sc.bubbles) {
    const b = byId.get(id);
    if (!b) continue;
    const [hx, hy] = blobHead(v, sc, b);
    drawBubble(c, v, hx, b.me ? hy - 20 * z : hy, bubble.text);
  }
}

// ---------------------------------------------------------------- network

function send(msg) {
  if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(msg));
}

function addPlayer(p) {
  const old = S.players.get(p.id);
  S.players.set(p.id, {
    id: p.id,
    name: String(p.n || ''),
    color: p.c | 0,
    cc: Flags.valid(p.cc) ? p.cc : '',
    side: p.s === -1 ? -1 : 1,
    lane: clamp(p.l | 0, 0, 2),
    bot: !!p.b,
    x: old ? old.x : null,
    tx: old ? old.tx : 0,
    flags: 0,
    seen: old ? old.seen : -1,
  });
}

// Tell the server how many metres of slope this screen shows on either side
// of the boulder, so it only sends the blobs that fit on it.
let sentView = 0;
function reportView(target) {
  if (!S.connected) return;
  const reach = (cx, z) => Math.max(cx, view.W - cx) / (24 * z * view.dx);
  const need = Math.ceil(Math.max(reach(target.cx, target.z), reach(view.cx, view.z)) + 1.5);
  if (need > sentView || need < sentView - 3) {
    sentView = need;
    send({ t: 'view', r: need });
  }
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  S.ws = ws;
  ws.onopen = () => {
    S.connected = true;
    S.retry = 0;
    sentView = 0;
    el.conn.hidden = true;
    if (S.wantJoin) send(S.wantJoin);
  };
  ws.onmessage = (e) => {
    let m;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    if (m && typeof m === 'object') handle(m);
  };
  ws.onclose = () => {
    S.connected = false;
    S.joined = false;
    S.id = null;
    if (S.ready) el.conn.hidden = false;
    setTimeout(connect, Math.min(8000, 500 * 2 ** S.retry++));
  };
}

function handle(m) {
  switch (m.t) {
    case 'hello':
      S.cfg = m.cfg;
      S.gates = m.gates;
      S.chat = !!m.chat;
      S.players.clear();
      for (const p of m.players) addPlayer(p);
      S.alt = m.a;
      if (!S.ready || Math.abs(S.dispAlt - S.alt) > 30) S.dispAlt = m.a;
      S.ready = true;
      S.nextGateAlt = -1;
      el.chatRow.hidden = !S.chat;
      el.sideChat.hidden = !S.chat;
      onLeaderboard(m.lb);
      break;
    case 's': {
      S.alt = m.a;
      S.v = m.v;
      S.steep = m.st;
      S.f = m.f;
      S.n = m.n;
      S.snapN++;
      const p = m.p;
      for (let i = 0; i < p.length; i += 3) {
        const pl = S.players.get(p[i]);
        if (!pl) continue;
        pl.tx = p[i + 1];
        pl.flags = p[i + 2];
        pl.seen = S.snapN;
        if (pl.x === null) pl.x = pl.tx;
      }
      break;
    }
    case 'add':
      addPlayer(m.p);
      break;
    case 'del':
      S.players.delete(m.id);
      S.bubbles.delete(m.id);
      break;
    case 'joined':
      S.id = m.id;
      S.joined = true;
      S.side = m.side === -1 ? -1 : 1;
      S.base = store.get(S.side === 1 ? 'up' : 'down', 0) || 0;
      S.lifetime = S.base;
      S.me = { stamina: 1, tired: false, credit: 0 };
      sendInput();
      break;
    case 'y':
      S.me.stamina = m.st;
      S.me.tired = !!m.ti;
      S.me.credit = m.c;
      S.lifetime = S.base + m.c;
      break;
    case 'lb':
      onLeaderboard(m);
      break;
    case 'chat':
      onChat(m);
      break;
    case 'emote':
      if (EMOTES[m.k]) say(m.id, EMOTES[m.k]);
      break;
    case 'gate':
      toast(`${m.name} reached at ${fmt0(m.alt)} m`, 4500);
      break;
    case 'full':
      S.wantJoin = null;
      openJoin();
      toast('The mountain is full right now. You can watch until a spot opens.', 5000);
      break;
  }
}

// ---------------------------------------------------------------- page updates

let toastTimer = 0;
function toast(text, ms = 2600) {
  el.toast.textContent = text;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, ms);
}

function say(id, text) {
  if (!S.players.has(id)) return;
  S.bubbles.set(id, { text: Array.from(text).slice(0, 44).join(''), until: S.t + 3.4 });
  if (S.bubbles.size > 10) S.bubbles.delete(S.bubbles.keys().next().value);
}

function onChat(m) {
  const text = String(m.m || '');
  say(m.id, text);
  const line = document.createElement('div');
  const who = document.createElement('span');
  who.className = m.s === -1 ? 'who roller' : 'who';
  who.textContent = String(m.n || 'blob');
  line.append(who, ' ' + text);
  const quiet = el.chatLog.querySelector('.quiet');
  if (quiet) quiet.remove();
  el.chatLog.append(line);
  while (el.chatLog.childElementCount > 40) el.chatLog.firstElementChild.remove();
  el.chatLog.scrollTop = el.chatLog.scrollHeight;
}

function onLeaderboard(m) {
  if (!m) return;
  S.lb = Array.isArray(m.c) ? m.c.filter((row) => Flags.valid(row[0])) : [];
  S.slid = m.sb || 0;
  S.online = m.on || 0;
  el.online.textContent = `${fmt0(S.online)} online`;
  el.slid.textContent = `${fmt0(S.slid)} m`;

  const list = el.countries;
  list.textContent = '';
  if (!S.lb.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Nobody has pushed yet today.';
    list.append(li);
  }
  const mine = S.lb.findIndex((row) => row[0] === profile.cc);
  const rows = S.lb.slice(0, 5).map((row, i) => [i, row]);
  if (mine >= 5) rows.push([mine, S.lb[mine]]);
  for (const [i, [cc, metres]] of rows) {
    const li = document.createElement('li');
    if (i === mine) li.className = 'mine';
    const rank = document.createElement('span');
    rank.className = 'rank';
    rank.textContent = String(i + 1);
    const flag = document.createElement('span');
    flag.innerHTML = Flags.html(cc);
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = countryName(cc) + (i === mine ? ' · you' : '');
    const dist = document.createElement('span');
    dist.className = 'metres';
    dist.textContent = `${fmt0(metres)} m`;
    li.append(rank, flag.firstChild, name, dist);
    list.append(li);
  }

  if (Flags.valid(profile.cc)) {
    el.pillRank.hidden = false;
    el.pillRank.innerHTML = Flags.html(profile.cc, 16, 11);
    const label = document.createElement('span');
    label.textContent = mine >= 0 ? `${profile.cc} · #${mine + 1} today` : `${profile.cc} · no metres yet`;
    el.pillRank.append(label);
  } else {
    el.pillRank.hidden = true;
  }
}

function renderMountain() {
  const next = nextGate(S.dispAlt);
  if (next.alt === S.nextGateAlt) return;
  S.nextGateAlt = next.alt;
  const list = el.mountain;
  list.textContent = '';
  const row = (cls, label, right) => {
    const li = document.createElement('li');
    if (cls) li.className = cls;
    const pin = document.createElement('span');
    pin.className = 'pin';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = label;
    const dist = document.createElement('span');
    dist.className = 'metres';
    dist.textContent = right;
    li.append(pin, name, dist);
    list.append(li);
  };
  row('unknown', 'Summit', 'nobody knows');
  const gates = S.gates.slice();
  if (!gates.some((g) => g.alt === next.alt)) gates.push(next);
  for (const g of gates.reverse()) {
    if (g.alt === next.alt) row('next', `${g.name} · next`, `${fmt0(g.alt)} m`);
    else row(g.alt > next.alt ? 'unknown' : '', g.name, `${fmt0(g.alt)} m`);
  }
}

const shown = {};
function setText(node, key, text) {
  if (shown[key] !== text) {
    shown[key] = text;
    node.textContent = text;
  }
}

let hudClock = 0;
let saveClock = 0;
function updateHud(dt) {
  setText(el.alt, 'alt', fmt1(S.dispAlt));
  if (S.joined) {
    el.ring.style.strokeDashoffset = String((1 - clamp(S.me.stamina, 0, 1)) * 351.86);
  }

  hudClock -= dt;
  if (hudClock > 0) return;
  hudClock = 0.15;

  const perMin = S.vSmooth * 60;
  const gate = nextGate(S.dispAlt);
  const togo = `${fmt0(Math.max(0, gate.alt - S.dispAlt))} m to ${gate.name}`;
  let cls = 'rate still';
  let text = `Holding · ${togo}`;
  if (perMin > 0.5) {
    cls = 'rate';
    text = `Climbing ${fmt0(perMin)} m a minute · ${togo}`;
  } else if (perMin < -0.5) {
    cls = 'rate down';
    text = `Sliding back ${fmt0(-perMin)} m a minute`;
  }
  if (shown.rateCls !== cls) {
    shown.rateCls = cls;
    el.rate.className = cls;
  }
  setText(el.rateText, 'rate', text);

  setText(el.tugL, 'tugL', `${S.n[0]} pushing`);
  setText(el.tugR, 'tugR', S.n[1] > 0 ? `${S.n[1]} rolling it back` : 'gravity');
  el.barL.style.flexGrow = String(S.f[0] + 0.05);
  el.barR.style.flexGrow = String(S.f[1] + S.f[2] + 0.05);
  el.steep.hidden = S.steep < 1.4;

  const roller = S.side === -1;
  setText(el.mineLabel, 'mineLabel', roller ? 'You rolled back' : 'You pushed');
  setText(el.mine, 'mine', `${fmt1(S.lifetime)} m`);
  setText(el.pushLabel, 'pushLabel', S.me.tired ? 'REST' : roller ? 'ROLL' : 'PUSH');
  el.push.classList.toggle('tired', S.me.tired);
  el.push.classList.toggle('roller', roller);
  setText(el.hint, 'hint', S.me.tired ? 'Let go to catch your breath' : `Hold ${roller ? 'ROLL' : 'PUSH'} · drag to walk`);

  setText(el.joinAlt, 'joinAlt', `${fmt0(S.dispAlt)} m`);
  renderMountain();

  saveClock -= 0.15;
  if (saveClock <= 0 && S.joined) {
    saveClock = 2;
    store.set(roller ? 'down' : 'up', Math.round(S.lifetime * 10) / 10);
  }
}

// ---------------------------------------------------------------- input

const input = { dir: 0, push: false, keyL: false, keyR: false, keyPush: false, btnPush: false, drag: 0 };

function sendInput() {
  if (S.joined) send({ t: 'in', d: input.dir, p: input.push ? 1 : 0 });
}

function syncInput() {
  const dir = clamp((input.keyR ? 1 : 0) - (input.keyL ? 1 : 0) + input.drag, -1, 1);
  const push = input.keyPush || input.btnPush;
  el.push.classList.toggle('held', push);
  if (dir !== input.dir || push !== input.push) {
    input.dir = dir;
    input.push = push;
    sendInput();
  }
}

function releaseAll() {
  input.keyL = input.keyR = input.keyPush = input.btnPush = false;
  input.drag = 0;
  syncInput();
}

function isTyping(target) {
  return target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;
}

function bindInput() {
  el.push.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try {
      el.push.setPointerCapture(e.pointerId);
    } catch {}
    input.btnPush = true;
    syncInput();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    el.push.addEventListener(type, () => {
      input.btnPush = false;
      syncInput();
    });
  }
  stage.addEventListener('contextmenu', (e) => {
    if (!isTyping(e.target)) e.preventDefault();
  });

  // Drag anywhere on the scene to walk.
  let dragId = null;
  let dragX = 0;
  canvas.addEventListener('pointerdown', (e) => {
    el.menu.hidden = true;
    if (!S.joined || S.joinOpen) return;
    dragId = e.pointerId;
    dragX = e.clientX;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {}
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== dragId) return;
    const dx = e.clientX - dragX;
    input.drag = dx > 14 ? 1 : dx < -14 ? -1 : 0;
    syncInput();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (e) => {
      if (e.pointerId !== dragId) return;
      dragId = null;
      input.drag = 0;
      syncInput();
    });
  }

  window.addEventListener('keydown', (e) => {
    const typing = isTyping(e.target);
    if (e.key === 'Escape') {
      closeChat();
      el.menu.hidden = true;
      el.side.classList.remove('open');
      if (typing) e.target.blur();
      return;
    }
    if (typing || !S.joined || S.joinOpen || !el.share.hidden) return;
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') input.keyL = true;
    else if (e.code === 'KeyD' || e.code === 'ArrowRight') input.keyR = true;
    else if (e.code === 'Space') {
      input.keyPush = true;
      e.preventDefault();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      openChat();
      return;
    } else return;
    syncInput();
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') input.keyL = false;
    else if (e.code === 'KeyD' || e.code === 'ArrowRight') input.keyR = false;
    else if (e.code === 'Space') {
      input.keyPush = false;
      if (!isTyping(e.target)) e.preventDefault();
    } else return;
    syncInput();
  });
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAll();
  });
  setInterval(sendInput, 2000);

  // A button clicked with the mouse should not keep the keyboard focus,
  // or Space would press it again instead of pushing.
  document.addEventListener('click', (e) => {
    const button = e.target instanceof Element ? e.target.closest('button') : null;
    if (button && e.detail > 0) button.blur();
  });
}

// ---------------------------------------------------------------- join, chat, menu

function randomName() {
  const a = ['wobbly', 'sleepy', 'brave', 'tiny', 'grumpy', 'lucky', 'fuzzy', 'mighty', 'salty', 'jolly'];
  const b = ['otter', 'yak', 'fox', 'newt', 'crab', 'moth', 'goose', 'mole', 'wren', 'toad'];
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  return `${pick(a)}-${pick(b)}-${Math.floor(Math.random() * 90) + 10}`;
}

function detectCountry() {
  const saved = store.get('cc', null);
  if (saved === '' || Flags.valid(saved)) return saved;
  const tags = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
  for (const tag of tags) {
    try {
      const region = new Intl.Locale(tag).region;
      if (Flags.valid(region) && Flags.ISO.includes(region)) return region;
    } catch {}
  }
  try {
    const region = new Intl.Locale(navigator.language).maximize().region;
    if (Flags.valid(region) && Flags.ISO.includes(region)) return region;
  } catch {}
  return '';
}

function paintSwatches() {
  for (const node of el.swatches.children) {
    const on = Number(node.dataset.i) === profile.color;
    node.setAttribute('aria-checked', on ? 'true' : 'false');
    node.tabIndex = on ? 0 : -1;
  }
}

function buildJoin() {
  if (!profile.name) profile.name = randomName();
  el.name.value = profile.name;
  el.name.placeholder = profile.name;

  COLORS.forEach((hex, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.dataset.i = String(i);
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', COLOR_NAMES[i]);
    b.style.background = hex;
    b.addEventListener('click', () => {
      profile.color = i;
      paintSwatches();
    });
    el.swatches.append(b);
  });
  el.swatches.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    profile.color = (profile.color + step + COLORS.length) % COLORS.length;
    paintSwatches();
    el.swatches.children[profile.color].focus();
  });
  paintSwatches();

  profile.cc = detectCountry();
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'None';
  el.country.append(none);
  const options = Flags.ISO.map((cc) => [cc, countryName(cc)]).sort((a, b) => a[1].localeCompare(b[1]));
  for (const [cc, name] of options) {
    const o = document.createElement('option');
    o.value = cc;
    o.textContent = name;
    el.country.append(o);
  }
  el.country.value = profile.cc;

  const start = (side) => {
    profile.name = el.name.value.trim().slice(0, 16) || profile.name || randomName();
    profile.cc = Flags.valid(el.country.value) ? el.country.value : '';
    store.set('name', profile.name);
    store.set('color', profile.color);
    store.set('cc', profile.cc);
    S.wantJoin = { t: 'join', name: profile.name, color: profile.color, side, cc: profile.cc };
    S.side = side;
    send(S.wantJoin);
    closeJoin();
    onLeaderboard({ c: S.lb, sb: S.slid, on: S.online });
    if (!store.get('seenHint', false)) {
      store.set('seenHint', true);
      toast(side === 1 ? 'Hold PUSH to push. Rest when you tire.' : 'Hold ROLL to push it back down.', 4200);
    }
  };
  el.joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    start(1);
  });
  $('startRoll').addEventListener('click', () => start(-1));
}

function openJoin() {
  releaseAll();
  S.joinOpen = true;
  el.join.hidden = false;
  el.hud.hidden = true;
  el.controls.hidden = true;
  el.menu.hidden = true;
  closeChat();
  measureJoin();
}

function closeJoin() {
  S.joinOpen = false;
  el.join.hidden = true;
  el.hud.hidden = false;
  el.controls.hidden = false;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function openChat() {
  if (window.innerWidth >= 900 && S.chat) {
    el.sideInput.focus();
    return;
  }
  el.chatbar.hidden = false;
  if (S.chat) el.chatInput.focus();
}

function closeChat() {
  el.chatbar.hidden = true;
}

function sendChat(field) {
  const text = field.value.trim();
  field.value = '';
  if (text && S.joined) send({ t: 'chat', m: text });
}

function bindUi() {
  $('emoHeave').addEventListener('click', () => send({ t: 'emote', k: S.side === 1 ? 'heave' : 'roll' }));
  $('emoLove').addEventListener('click', () => send({ t: 'emote', k: 'love' }));
  $('emoChat').addEventListener('click', openChat);
  $('chatClose').addEventListener('click', closeChat);
  el.chatbar.addEventListener('submit', (e) => {
    e.preventDefault();
    sendChat(el.chatInput);
    closeChat();
  });
  for (const chip of el.chatbar.querySelectorAll('.chip')) {
    chip.addEventListener('click', () => {
      send({ t: 'emote', k: chip.dataset.emote });
      closeChat();
    });
  }
  el.sideChat.addEventListener('submit', (e) => {
    e.preventDefault();
    sendChat(el.sideInput);
    el.sideInput.blur();
  });

  el.btnMenu.addEventListener('click', () => {
    el.menu.hidden = !el.menu.hidden;
    el.btnMenu.setAttribute('aria-expanded', el.menu.hidden ? 'false' : 'true');
  });
  $('menuShare').addEventListener('click', openShare);
  $('menuChange').addEventListener('click', openJoin);
  $('pillMine').addEventListener('click', openShare);
  $('btnBoard').addEventListener('click', () => el.side.classList.add('open'));
  $('sideClose').addEventListener('click', () => el.side.classList.remove('open'));

  $('shareBack').addEventListener('click', closeShare);
  $('shareGo').addEventListener('click', doShare);
  $('shareCopy').addEventListener('click', async () => {
    toast((await copyText(location.origin + '/')) ? 'Link copied.' : 'Could not copy. The link is ' + location.origin);
  });

  const note = document.createElement('div');
  note.className = 'quiet';
  note.textContent = 'Nothing yet. Say hello.';
  el.chatLog.append(note);
}

// ---------------------------------------------------------------- share card

let shareBlob = null;
let shareUrl = '';

function shareText() {
  const metres = fmt0(S.lifetime);
  const alt = fmt0(S.dispAlt);
  return S.side === -1
    ? `I rolled the boulder back ${metres} m. It is at ${alt} m. Come and stop me.`
    : `I pushed the boulder ${metres} m. It is at ${alt} m. We need you.`;
}

function wrapText(c, text, x, y, maxW, lineH) {
  let line = '';
  for (const word of text.split(' ')) {
    const trial = line ? line + ' ' + word : word;
    if (line && c.measureText(trial).width > maxW) {
      c.fillText(line, x, y);
      y += lineH;
      line = word;
    } else {
      line = trial;
    }
  }
  if (line) {
    c.fillText(line, x, y);
    y += lineH;
  }
  return y;
}

function makeShareCard() {
  const card = document.createElement('canvas');
  card.width = 1080;
  card.height = 1350;
  const c = card.getContext('2d');
  const s = 1080 / 390;
  c.scale(s, s); // draw in a 390 by 487.5 box
  const W = 390;
  const H = 487.5;
  const pal = palette(S.dispAlt);
  const roller = S.side === -1;

  const v = { W, H: 212, z: 0.74, ppm: 17.76, wide: false, cx: 222, cy: 134 };
  setAngle(v, (19.5 * Math.PI) / 180);
  const blobs = [];
  for (let i = 0; i < 9; i++) {
    const mine = !roller && i === 2;
    blobs.push({
      id: i + 1, x: S.dispAlt - S.cfg.ep - i * 0.95, lane: 0, side: 1, pushing: true, tired: false, moving: false, moveDir: 0,
      me: mine, cc: profile.cc, fill: mine ? COLORS[profile.color] : COLORS[(i % 4) + 1],
    });
  }
  for (let i = 0; i < 3; i++) {
    const mine = roller && i === 1;
    blobs.push({
      id: 20 + i, x: S.dispAlt + S.cfg.er + i * 0.95, lane: 0, side: -1, pushing: true, tired: false, moving: false, moveDir: 0,
      me: mine, cc: profile.cc, fill: ROLLER,
    });
  }
  c.save();
  c.beginPath();
  c.rect(0, 0, W, v.H);
  c.clip();
  drawScene(c, v, { alt: S.dispAlt, t: 1.3, r: S.cfg.r, wedge: S.cfg.wedge, gates: S.gates, blobs, bubbles: new Map(), dust: [] });
  c.restore();

  c.fillStyle = pal.ground;
  c.fillRect(0, v.H, W, H - v.H);
  c.fillStyle = INK;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';

  c.font = `700 11px ${BODY}`;
  c.fillStyle = '#3D426E';
  c.fillText('THE BOULDER', 24, 244);

  c.fillStyle = INK;
  c.font = `700 34px ${DISPLAY}`;
  const metres = fmt0(S.lifetime);
  let y = wrapText(c, roller ? `I rolled the boulder back ${metres} m.` : `I pushed the boulder ${metres} m.`, 24, 284, W - 48, 36);

  c.font = `400 16px ${BODY}`;
  const rollers = S.n[1];
  const body = roller
    ? `It is at ${fmt0(S.dispAlt)} m and the pushers will not give up. Come and stop me.`
    : `It is at ${fmt0(S.dispAlt)} m and ${rollers > 1 ? `${rollers} rollers are pushing it back down` : rollers === 1 ? 'a roller is pushing it back down' : 'gravity never sleeps'}. We need you.`;
  y = wrapText(c, body, 24, y - 6, W - 48, 22);

  const from = prevGate(S.dispAlt);
  const to = nextGate(S.dispAlt);
  const frac = clamp((S.dispAlt - from.alt) / Math.max(1, to.alt - from.alt), 0.03, 0.97);
  const railY = Math.max(y + 6, 400);
  const railW = W - 48;
  c.fillStyle = 'rgba(15,18,48,0.2)';
  roundRect(c, 24, railY, railW, 6, 3);
  c.fill();
  c.fillStyle = INK;
  roundRect(c, 24, railY, railW * frac, 6, 3);
  c.fill();
  c.beginPath();
  c.arc(24 + railW * frac, railY + 3, 7, 0, TAU);
  c.fillStyle = '#C7B299';
  c.fill();
  c.lineWidth = 2.5;
  c.strokeStyle = INK;
  c.stroke();
  c.font = `500 12px ${BODY}`;
  c.fillStyle = '#3D426E';
  c.fillText(from.name, 24, railY + 26);
  c.textAlign = 'right';
  c.fillText(`${to.name} ${fmt0(to.alt)} m`, W - 24, railY + 26);

  const footY = H - 24;
  c.textAlign = 'left';
  c.font = `600 13px ${BODY}`;
  let fx = 24;
  if (Flags.valid(profile.cc)) fx += Flags.draw(c, profile.cc, fx, footY - 10, 16, 11) + 7;
  c.fillStyle = INK;
  c.textBaseline = 'alphabetic';
  c.font = `600 13px ${BODY}`;
  c.fillText(profile.name, fx, footY);
  c.textAlign = 'right';
  c.fillStyle = '#3D426E';
  c.fillText(location.host, W - 24, footY);
  return card;
}

function openShare() {
  el.menu.hidden = true;
  releaseAll();
  const card = makeShareCard();
  card.toBlob((blob) => {
    if (!blob) return;
    if (shareUrl) URL.revokeObjectURL(shareUrl);
    shareBlob = blob;
    shareUrl = URL.createObjectURL(blob);
    el.shareImg.src = shareUrl;
    el.shareSave.href = shareUrl;
    el.share.hidden = false;
  }, 'image/png');
}

function closeShare() {
  el.share.hidden = true;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function doShare() {
  const text = shareText();
  const url = location.origin + '/';
  try {
    if (shareBlob && navigator.canShare) {
      const file = new File([shareBlob], 'the-boulder.png', { type: 'image/png' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text: `${text} ${url}` });
        return;
      }
    }
    if (navigator.share) {
      await navigator.share({ title: 'The Boulder', text, url });
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
  }
  toast((await copyText(`${text} ${url}`)) ? 'Copied. Paste it anywhere.' : 'Sharing is not available in this browser. Save the picture instead.', 3600);
}

// ---------------------------------------------------------------- the loop

let lastFrame = performance.now();

function frame(now) {
  // `elapsed` is the real time since the last frame and drives everything
  // that follows the server, so a slow or throttled tab never lags behind.
  // `dt` is capped and drives the little animations.
  const elapsed = Math.min(1, (now - lastFrame) / 1000);
  const dt = Math.min(0.05, elapsed);
  lastFrame = now;
  S.t += dt;
  const k = 1 - Math.exp(-elapsed * 12);

  if (Math.abs(S.alt - S.dispAlt) > 40) S.dispAlt = S.alt;
  S.dispAlt += (S.alt - S.dispAlt) * k;
  S.vSmooth += (S.v - S.vSmooth) * (1 - Math.exp(-elapsed * 3));

  const target = cameraTarget();
  const ck = 1 - Math.exp(-elapsed * 6);
  view.cx += (target.cx - view.cx) * ck;
  view.cy += (target.cy - view.cy) * ck;
  view.z += (target.z - view.z) * ck;
  view.ppm = 24 * view.z;
  reportView(target);

  const blobs = [];
  for (const pl of S.players.values()) {
    if (pl.x === null || S.snapN - pl.seen > 2) continue;
    const gap = pl.tx - pl.x;
    pl.x += gap * k;
    // Never draw a blob inside the boulder, even between two updates.
    const off = S.cfg.lanes[pl.lane] || 0;
    let x = pl.x;
    if (pl.side === 1) x = Math.min(x, S.dispAlt - S.cfg.ep - off);
    else x = Math.max(x, S.dispAlt + S.cfg.er + off);
    const speed = gap * 12;
    const base = pl.side === -1 ? ROLLER : COLORS[pl.color] || COLORS[0];
    blobs.push({
      id: pl.id,
      x,
      lane: pl.lane,
      side: pl.side,
      cc: pl.cc,
      me: pl.id === S.id,
      pushing: (pl.flags & 1) === 1,
      tired: (pl.flags & 2) === 2,
      moving: Math.abs(speed) > 0.9,
      moveDir: Math.sign(speed),
      fill: pl.bot ? mix(base, '#8C92B8', 0.5) : base,
    });
  }

  for (const [id, bubble] of S.bubbles) if (bubble.until < S.t) S.bubbles.delete(id);

  // Dust where the rock grinds along.
  if (Math.abs(S.vSmooth) > 0.05 && S.dust.length < 40 && Math.random() < Math.abs(S.vSmooth) * dt * 16) {
    const back = -Math.sign(S.vSmooth);
    S.dust.push({ x: back * (4 + Math.random() * 10) * view.dx, y: -back * 6 * view.dy - Math.random() * 4, vx: back * (14 + Math.random() * 18), vy: -8 - Math.random() * 14, r: 2 + Math.random() * 3, life: 1 });
  }
  for (let i = S.dust.length - 1; i >= 0; i--) {
    const d = S.dust[i];
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.life -= dt * 1.4;
    if (d.life <= 0) S.dust.splice(i, 1);
  }

  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  drawScene(ctx, view, { alt: S.dispAlt, t: S.t, r: S.cfg.r, wedge: S.cfg.wedge, gates: S.gates, blobs, bubbles: S.bubbles, dust: S.dust });
  updateHud(dt);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- start

buildJoin();
bindInput();
bindUi();
resize();
window.addEventListener('resize', resize);
if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);
connect();
requestAnimationFrame(frame);
})();
