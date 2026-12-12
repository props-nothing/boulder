'use strict';

// Records a vertical promo clip (1080x1920 MP4, for X, Reels or Shorts) of the
// real game with a simulated crowd. Not part of the game or of `npm test`.
//
//   node tools/clip.js [--url boulder.example.com] [--alt 239.5] [--crowd 30]
//                      [--out promo/boulder-vertical.mp4] [--shots folder]
//
// It starts a private copy of the server on its own port with its own save
// folder, so neither your local game nor the live one is touched. The scene in
// the clip is the game's own canvas. The altitude card mirrors the game's HUD
// (numbers, tug bar, PUSH button); the captions and end card are drawn on top.
// The crowd follows a small script: climb, a moment where most of them rest
// and the rollers win, then one big push through the Pine Line gate.
//
// Needs Chrome or Edge (set CHROME_PATH if it is somewhere unusual).

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const WebSocket = require('ws');
const puppeteer = require('puppeteer-core');

const ROOT = path.join(__dirname, '..');
const PORT = 3222;
const FPS = 30;
const SECONDS = 16;

// The story, in seconds from the first frame.
// The boulder is heavy, so it answers about a second after the crowd does.
const DIP_FROM = 5.0; // most pushers let go
const DIP_TO = 7.2; // everyone heaves again
const END_CARD = 13.2;
const CAPTIONS = [
  { from: 0, to: 3.2, lines: ['Everyone on the internet', 'is pushing the same boulder.'] },
  { from: 3.2, to: 6.2, lines: ['Hold to push.', 'Let go to breathe.'] },
  { from: 6.2, to: 9.4, lines: ['Some people are pushing', 'it back down.'] },
  { from: 9.4, to: END_CARD + 0.3, lines: ['Nobody knows where', 'the summit is.'] },
];

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const CROWD = Number(arg('crowd', 30));
const START_ALT = Number(arg('alt', 239.5));
const URL_TEXT = arg('url', '');
const OUT = path.resolve(ROOT, arg('out', 'promo/boulder-vertical.mp4'));
const SHOTS_DIR = arg('shots', '');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (!found) throw new Error('No Chrome or Edge found. Set CHROME_PATH to the browser program.');
  return found;
}

// ---------- a private server with the boulder a little below a gate

function startServer(dataDir) {
  fs.writeFileSync(
    path.join(dataDir, 'state.json'),
    JSON.stringify({ alt: START_ALT, maxAlt: START_ALT, gateReached: 0, day: new Date().toISOString().slice(0, 10), countries: {}, slidBack: 0 }),
  );
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: dataDir, MAX_PER_IP: '1000', TRUST_PROXY: '', CHAT: 'off' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error('The private server stopped early (exit ' + code + '). Is port ' + PORT + ' in use?')));
    child.stdout.on('data', (d) => {
      if (String(d).includes('The Boulder is at')) resolve(child);
    });
  });
}

// ---------- the simulated crowd

const COUNTRIES = ['NL', 'BR', 'JP', 'DE', 'SE', 'US', 'FR', 'IN', 'GB', 'MX'];

function makeBot(i) {
  const roller = i % 6 === 5;
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const say = (msg) => {
    if (ws.readyState === 1) ws.send(JSON.stringify(msg));
  };
  ws.on('open', () => say({ t: 'join', name: 'crowd-' + i, color: i % 6, side: roller ? -1 : 1, cc: COUNTRIES[i % COUNTRIES.length] }));
  ws.on('error', () => {});
  return {
    roller,
    // Walking costs no stamina, so the crowd can line up at the boulder first.
    walkUp: () => say({ t: 'in', d: roller ? -1 : 1, p: 0 }),
    push: (on) => say({ t: 'in', d: 0, p: on ? 1 : 0 }),
    shout: (k) => say({ t: 'emote', k }),
    stop: () => ws.close(),
  };
}

// Who pushes when. Stamina lasts about 7 seconds of pushing, so the script
// gives everybody their rest before they run out: the big rest is the dip.
function scriptCrowd(bots, at) {
  const pushers = bots.filter((b) => !b.roller);
  const rollers = bots.filter((b) => b.roller);
  const stubborn = pushers.slice(0, 5);
  const rest = pushers.slice(5);

  rest.forEach((b) => {
    const jitter = Math.random() * 0.3;
    at(DIP_FROM + jitter, () => b.push(false));
    at(DIP_TO + jitter, () => b.push(true));
  });
  // A few keep pushing through the dip and rest right after it.
  stubborn.forEach((b, j) => {
    at(DIP_TO + 0.1 + j * 0.15, () => b.push(false));
    at(DIP_TO + 1.7 + j * 0.15, () => b.push(true));
  });
  // The rollers rest early, one after another, to be fresh for the dip.
  rollers.forEach((b, j) => {
    at(1.2 + j * 0.5, () => b.push(false));
    at(2.8 + j * 0.5, () => b.push(true));
  });

  const p = (n) => pushers[n % pushers.length];
  const r = (n) => rollers[n % rollers.length];
  at(0.3, () => p(7).shout('heave'));
  at(1.4, () => p(13).shout('heave'));
  at(2.6, () => p(2).shout('hold'));
  at(3.8, () => p(18).shout('love'));
  at(DIP_FROM + 1.2, () => r(0).shout('roll'));
  at(DIP_FROM + 1.7, () => p(1).shout('no'));
  at(DIP_FROM + 2.0, () => r(2).shout('roll'));
  at(DIP_FROM + 2.6, () => r(1).shout('lol'));
  at(DIP_TO + 0.2, () => p(9).shout('heave'));
  at(DIP_TO + 0.7, () => p(15).shout('heave'));
  at(DIP_TO + 1.3, () => p(6).shout('heave'));
  at(DIP_TO + 2.1, () => p(20).shout('hold'));
  at(DIP_TO + 3.0, () => p(11).shout('heave'));
  return {
    // When the gate falls.
    cheer() {
      at.now(0.3, () => p(14).shout('gg'));
      at.now(0.7, () => p(12).shout('love'));
      at.now(1.1, () => p(19).shout('gg'));
    },
  };
}

// ---------- runs inside the page: draws each frame and encodes the video

async function recordInPage(o) {
  const W = 1080;
  const H = 1920;
  const INK = '#0F1230';
  const NAVY = '#151A40';
  const LINE = '#3A4180';
  const MUTED = '#B6BEEE';
  const BLUE = '#5BB8FF';
  const ORANGE = '#FF6B35';
  const ORANGE_TEXT = '#FF8A5C';

  const $ = (id) => document.getElementById(id);
  const game = $('scene');
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const c = out.getContext('2d', { alpha: false });
  // Nothing may read pixels back from `out`: after a couple of readbacks
  // Chrome moves a canvas off the graphics card, and frames taken from it
  // then come out of the encoder with stretched contrast. Reading goes
  // through these two helper canvases instead.
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const probeCtx = probe.getContext('2d', { willReadFrequently: true });
  const still = document.createElement('canvas');
  still.width = W;
  still.height = H;
  const stillCtx = still.getContext('2d', { willReadFrequently: true });
  const root = getComputedStyle(document.documentElement);
  const display = root.getPropertyValue('--display').trim() || 'system-ui, sans-serif';
  const body = root.getPropertyValue('--body').trim() || display;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);

  function box(x, y, w, h, r, fill, stroke, lineWidth) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.lineWidth = lineWidth;
      c.strokeStyle = stroke;
      c.stroke();
    }
  }

  function rock(x, y, r) {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fillStyle = '#C7B299';
    c.fill();
    c.lineWidth = Math.max(3, r * 0.07);
    c.strokeStyle = INK;
    c.stroke();
    if (r < 40) return;
    c.fillStyle = '#A8927A';
    for (const [dx, dy, s] of [[-0.42, -0.1, 0.11], [0.34, 0.3, 0.15], [0.42, -0.38, 0.08], [-0.2, 0.52, 0.07]]) {
      c.beginPath();
      c.arc(x + dx * r, y + dy * r, s * r, 0, Math.PI * 2);
      c.fill();
    }
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = '#8E7A64';
    c.lineWidth = r * 0.045;
    for (const line of [[[-0.55, -0.45], [-0.22, -0.2], [-0.05, -0.42]], [[0.02, 0.05], [0.26, -0.08], [0.1, 0.36]]]) {
      c.beginPath();
      line.forEach(([dx, dy], i) => (i ? c.lineTo(x + dx * r, y + dy * r) : c.moveTo(x + dx * r, y + dy * r)));
      c.stroke();
    }
    c.beginPath();
    c.arc(x, y, r * 0.8, Math.PI * 1.2, Math.PI * 1.55);
    c.lineWidth = r * 0.055;
    c.strokeStyle = '#E6D9C6';
    c.stroke();
  }

  function wordmark(y, alpha) {
    c.globalAlpha = alpha;
    c.font = `700 32px ${display}`;
    c.letterSpacing = '5px';
    const text = 'THE BOULDER';
    const w = c.measureText(text).width;
    const x = (W - (w + 56)) / 2;
    rock(x + 20, y, 20);
    c.fillStyle = '#FFFFFF';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(text, x + 56, y + 2);
    c.letterSpacing = '0px';
    c.globalAlpha = 1;
  }

  // A soft band of plain sky behind the caption, so stars and the game's own
  // gate label never run through the words.
  let sky = null;
  function skyBand(frame) {
    if (!sky || frame % 30 === 0) {
      probeCtx.drawImage(game, 6, o.cropY + 250, 1, 1, 0, 0, 1, 1);
      const px = probeCtx.getImageData(0, 0, 1, 1).data;
      sky = `${px[0]}, ${px[1]}, ${px[2]}`;
    }
    const g = c.createLinearGradient(0, 286, 0, 500);
    g.addColorStop(0, `rgba(${sky}, 0)`);
    g.addColorStop(0.14, `rgba(${sky}, 1)`);
    g.addColorStop(0.85, `rgba(${sky}, 1)`);
    g.addColorStop(1, `rgba(${sky}, 0)`);
    c.fillStyle = g;
    c.fillRect(0, 286, W, 214);
  }

  function caption(t) {
    const cap = o.captions.find((x) => t >= x.from && t < x.to);
    if (!cap) return;
    const alpha = clamp(Math.min((t - cap.from) / 0.22, (cap.to - t) / 0.18), 0, 1);
    const lift = (1 - ease((t - cap.from) / 0.35)) * 22;
    c.globalAlpha = alpha;
    c.font = `700 76px ${display}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#FFFFFF';
    const top = 394 - ((cap.lines.length - 1) * 92) / 2;
    cap.lines.forEach((line, i) => c.fillText(line, W / 2, top + i * 92 + lift, W - 110));
    c.globalAlpha = 1;
  }

  // The game's own toast (a gate reached), shown where it fits here.
  let gateAt = null;
  function toast(t) {
    const node = $('toast');
    if (node.hidden || !node.textContent) return;
    if (gateAt === null) {
      gateAt = Math.round(t * 10) / 10;
      window.__clipEvent('gate');
    }
    const pop = ease((t - gateAt) / 0.3);
    c.font = `700 38px ${body}`;
    const w = Math.min(W - 160, c.measureText(node.textContent).width + 84);
    c.save();
    c.translate(W / 2, 584);
    c.scale(0.8 + 0.2 * pop, 0.8 + 0.2 * pop);
    c.globalAlpha = pop;
    box(-w / 2, -42, w, 84, 30, '#FFFFFF', INK, 5);
    c.fillStyle = INK;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(node.textContent, 0, 2, w - 60);
    c.restore();
  }

  // Mirrors the game's HUD in one card: altitude, rate, tug bar, PUSH button.
  function hud() {
    const x = 372;
    const y = 1326;
    const w = 648;
    const h = 300;
    const pad = 36;
    box(x, y, w, h, 40, NAVY, LINE, 4);

    c.textBaseline = 'alphabetic';
    c.textAlign = 'left';
    c.font = `700 24px ${body}`;
    c.letterSpacing = '3px';
    c.fillStyle = MUTED;
    c.fillText('ALTITUDE', x + pad, y + 58);
    c.letterSpacing = '0px';

    c.font = `700 92px ${display}`;
    c.fillStyle = '#FFFFFF';
    c.fillText(`${$('alt').textContent} m`, x + pad - 4, y + 148);

    const state = $('rate').className;
    c.font = `600 25px ${body}`;
    c.fillStyle = state.includes('down') ? ORANGE_TEXT : state.includes('still') ? MUTED : BLUE;
    c.fillText($('rateText').textContent, x + pad, y + 204, w - pad * 2);

    const left = parseFloat($('barL').style.flexGrow) || 0.05;
    const right = parseFloat($('barR').style.flexGrow) || 0.05;
    const barW = w - pad * 2;
    const gap = 6;
    const lw = clamp(Math.round((barW - gap) * (left / (left + right))), 18, barW - gap - 18);
    box(x + pad, y + 224, lw, 18, 9, BLUE);
    box(x + pad + lw + gap, y + 224, barW - gap - lw, 18, 9, ORANGE);

    c.font = `700 24px ${body}`;
    c.fillStyle = BLUE;
    c.fillText($('tugL').textContent, x + pad, y + 276);
    c.textAlign = 'right';
    c.fillStyle = ORANGE_TEXT;
    c.fillText($('tugR').textContent, x + w - pad, y + 276);

    // The PUSH button with its stamina ring, in the state the real one is in.
    const push = $('push');
    const held = push.matches(':active');
    const tired = push.classList.contains('tired');
    const stamina = clamp(1 - (parseFloat($('ring').style.strokeDashoffset) || 0) / 351.86, 0, 1);
    const bx = x + w - pad - 74;
    const by = y + 106;
    c.lineCap = 'round';
    c.beginPath();
    c.arc(bx, by, 70, 0, Math.PI * 2);
    c.lineWidth = 9;
    c.strokeStyle = LINE;
    c.stroke();
    if (stamina > 0.01) {
      c.beginPath();
      c.arc(bx, by, 70, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * stamina);
      c.strokeStyle = tired ? MUTED : BLUE;
      c.stroke();
    }
    c.beginPath();
    c.arc(bx, by, held ? 53 : 57, 0, Math.PI * 2);
    c.fillStyle = tired ? '#3D426E' : held ? '#3A4180' : '#262C66';
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = '#FFFFFF';
    c.stroke();
    c.font = `700 ${held ? 24 : 26}px ${display}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#FFFFFF';
    c.fillText($('pushLabel').textContent, bx, by + 2);
  }

  function endCard(t) {
    const a = ease((t - o.endFrom) / 0.5);
    if (a <= 0) return;
    // The plain scene fades in over the captions and the card first, so only
    // the mountain is left behind the end card.
    c.globalAlpha = a;
    c.drawImage(game, 0, o.cropY, W, H, 0, 0, W, H);
    c.globalAlpha = a * 0.93;
    c.fillStyle = INK;
    c.fillRect(0, 0, W, H);
    c.globalAlpha = a;
    const rise = (1 - a) * 40;
    rock(W / 2, 700 + rise, 132);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#FFFFFF';
    c.font = `700 104px ${display}`;
    c.letterSpacing = '4px';
    c.fillText('THE BOULDER', W / 2 + 2, 962 + rise);
    c.letterSpacing = '0px';
    c.font = `600 46px ${body}`;
    c.fillStyle = MUTED;
    c.fillText('One boulder. The whole internet.', W / 2, 1062 + rise);
    const cta = o.url || 'Play free in your browser';
    c.font = `700 48px ${display}`;
    const w = Math.min(W - 140, c.measureText(cta).width + 110);
    box((W - w) / 2, 1162 + rise, w, 116, 58, '#FFFFFF');
    c.fillStyle = INK;
    c.fillText(cta, W / 2, 1222 + rise, w - 70);
    c.font = `600 34px ${body}`;
    c.fillStyle = MUTED;
    c.fillText(o.url ? 'Free in your browser · no download' : 'No account · no download', W / 2, 1352 + rise);
    c.globalAlpha = 1;
  }

  function draw(t, frame) {
    c.drawImage(game, 0, o.cropY, W, H, 0, 0, W, H);
    skyBand(frame);
    wordmark(150, 0.9);
    caption(t);
    toast(t);
    hud();
    endCard(t);
  }

  // Best available H.264 setting: high profile first, hardware when there is one.
  let config = null;
  for (const codec of ['avc1.64002A', 'avc1.4D402A', 'avc1.42E02A', 'avc1.42002A']) {
    for (const hardwareAcceleration of ['no-preference', 'prefer-software']) {
      const candidate = { codec, width: W, height: H, bitrate: o.bitrate, framerate: o.fps, hardwareAcceleration, latencyMode: 'quality', avc: { format: 'avc' } };
      try {
        if ((await VideoEncoder.isConfigSupported(candidate)).supported) {
          config = candidate;
          break;
        }
      } catch {
        // try the next one
      }
    }
    if (config) break;
  }
  if (!config) throw new Error('This browser cannot encode H.264 video.');

  const muxer = new Mp4Muxer.Muxer({
    target: new Mp4Muxer.ArrayBufferTarget(),
    video: { codec: 'avc', width: W, height: H, frameRate: o.fps },
    fastStart: 'in-memory',
  });
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      // Chrome labels the transfer curve as sRGB for the MP4 wrapper while the
      // H.264 stream inside says BT.709. Use the video one in both places.
      const cs = meta && meta.decoderConfig && meta.decoderConfig.colorSpace;
      if (cs && cs.transfer === 'iec61966-2-1') {
        meta = { ...meta, decoderConfig: { ...meta.decoderConfig, colorSpace: { primaries: cs.primaries, transfer: 'bt709', matrix: cs.matrix, fullRange: cs.fullRange } } };
      }
      muxer.addVideoChunk(chunk, meta);
    },
    error: (e) => {
      failure = e;
    },
  });
  encoder.configure(config);

  const total = Math.round(o.seconds * o.fps);
  const shots = o.shots.slice();
  const trace = [];
  let n = 0;
  let repeated = 0;
  let maxQueue = 0;
  await window.__clipEvent('start');
  const began = performance.now();

  await new Promise((resolve, reject) => {
    function tick(now) {
      if (failure) return reject(failure);
      const due = Math.min(total, Math.floor(((now - began) / 1000) * o.fps) + 1) - n;
      if (due > 0) {
        const t = n / o.fps;
        draw(t, n);
        if (n % o.fps < due) trace.push($('alt').textContent);
        // A late frame is filled with a copy, so the clip keeps real time.
        for (let k = 0; k < due; k++) {
          const frame = new VideoFrame(out, { timestamp: Math.round((n * 1e6) / o.fps), duration: Math.round(1e6 / o.fps) });
          encoder.encode(frame, { keyFrame: n % o.fps === 0 });
          frame.close();
          n++;
        }
        repeated += due - 1;
        maxQueue = Math.max(maxQueue, encoder.encodeQueueSize);
        while (shots.length && t >= shots[0]) {
          stillCtx.drawImage(out, 0, 0);
          window.__clipShot(shots.shift().toFixed(1), still.toDataURL('image/jpeg', 0.86));
        }
      }
      if (n >= total) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });

  await encoder.flush();
  encoder.close();
  muxer.finalize();
  const bytes = new Uint8Array(muxer.target.buffer);
  for (let i = 0; i < bytes.length; i += 393216) {
    const part = bytes.subarray(i, i + 393216);
    let s = '';
    for (let j = 0; j < part.length; j += 8192) s += String.fromCharCode.apply(null, part.subarray(j, j + 8192));
    await window.__clipChunk(btoa(s));
  }
  return { codec: config.codec, acceleration: config.hardwareAcceleration, frames: n, repeated, maxQueue, bytes: bytes.length, trace, gateAt };
}

// ---------- reads the finished file back in a browser, as a viewer would

async function checkFile(browser, file, shotsDir) {
  const page = await browser.newPage();
  const html = path.join(path.dirname(file), '.clip-check.html');
  fs.writeFileSync(html, `<video id="v" src="${path.basename(file)}" muted playsinline></video>`);
  try {
    await page.goto(pathToFileURL(html).href);
    const info = await page.evaluate(async () => {
      const v = document.getElementById('v');
      if (v.readyState < 1) await new Promise((res, rej) => ((v.onloadedmetadata = res), (v.onerror = () => rej(new Error('The video does not load.')))));
      return { width: v.videoWidth, height: v.videoHeight, duration: Math.round(v.duration * 100) / 100 };
    });
    // The altitude card is drawn in one known colour, so it shows whether the
    // colours survived the encoder. Checked early, in the middle and late.
    info.cardColours = [];
    for (const at of [0.5, info.duration * 0.5, END_CARD - 0.5, info.duration - 0.4]) {
      const got = await page.evaluate(async (time) => {
        const v = document.getElementById('v');
        // Wait until the frame at that time is really on screen.
        await new Promise((res) => {
          const timer = setTimeout(res, 2000);
          v.requestVideoFrameCallback(() => {
            clearTimeout(timer);
            res();
          });
          v.currentTime = time;
        });
        const one = document.createElement('canvas');
        one.width = one.height = 1;
        const ctx = one.getContext('2d');
        ctx.drawImage(v, 700, 1350, 1, 1, 0, 0, 1, 1);
        const cv = document.createElement('canvas');
        cv.width = v.videoWidth / 2;
        cv.height = v.videoHeight / 2;
        cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
        return { rgb: Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)), url: cv.toDataURL('image/jpeg', 0.85) };
      }, at);
      if (at < END_CARD) info.cardColours.push(got.rgb);
      if (shotsDir) fs.writeFileSync(path.join(shotsDir, `file-${at.toFixed(1)}s.jpg`), Buffer.from(got.url.split(',')[1], 'base64'));
    }
    return info;
  } finally {
    fs.rmSync(html, { force: true });
    await page.close();
  }
}

// ---------- the run

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boulder-clip-'));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  if (SHOTS_DIR) fs.mkdirSync(SHOTS_DIR, { recursive: true });
  let server = null;
  let browser = null;
  const bots = [];
  const timers = new Set();
  try {
    server = await startServer(dataDir);
    server.removeAllListeners('exit');

    browser = await puppeteer.launch({
      executablePath: findBrowser(),
      headless: true,
      args: ['--hide-scrollbars', '--force-color-profile=srgb', '--allow-file-access-from-files', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
    });
    const page = await browser.newPage();
    await page.setBypassCSP(true);
    // 432 x 848 at 2.5x makes the game's canvas 1080 px wide and a little
    // taller than the clip, so the clip can choose where the boulder sits.
    await page.setViewport({ width: 432, height: 848, deviceScaleFactor: 2.5 });
    page.on('pageerror', (e) => console.error('page error:', e.message));

    // Timers that count from the first recorded frame.
    let t0 = null;
    const pending = [];
    const run = (seconds, fn) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        fn();
      }, Math.max(0, seconds * 1000 - (Date.now() - t0)));
      timers.add(timer);
    };
    const at = (seconds, fn) => (t0 === null ? pending.push([seconds, fn]) : run(seconds, fn));
    at.now = (delay, fn) => run((Date.now() - t0) / 1000 + delay, fn);

    const chunks = [];
    let crowd = null;
    await page.exposeFunction('__clipChunk', (b64) => void chunks.push(Buffer.from(b64, 'base64')));
    await page.exposeFunction('__clipShot', (name, url) => {
      if (SHOTS_DIR) fs.writeFileSync(path.join(SHOTS_DIR, `clip-${name}s.jpg`), Buffer.from(url.split(',')[1], 'base64'));
    });
    await page.exposeFunction('__clipEvent', (name) => {
      if (name === 'start') {
        t0 = Date.now();
        pending.splice(0).forEach(([seconds, fn]) => run(seconds, fn));
      } else if (name === 'gate' && crowd) {
        crowd.cheer();
      }
    });

    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.addScriptTag({ path: path.join(ROOT, 'node_modules', 'mp4-muxer', 'build', 'mp4-muxer.js') });

    // Join as the player whose blob carries the YOU tag, and let the game's
    // welcome message pass before anything is recorded.
    await page.waitForSelector('#startPush');
    await page.select('#country', 'NL');
    await page.click('#startPush');
    await page.waitForSelector('#controls:not([hidden])');
    await page.waitForFunction(() => document.getElementById('toast').hidden, { timeout: 15000 });
    const pushBox = await (await page.$('#push')).boundingBox();
    const hold = async () => {
      await page.mouse.move(pushBox.x + pushBox.width / 2, pushBox.y + pushBox.height / 2);
      await page.mouse.down();
    };
    const release = () => page.mouse.up();

    // The crowd arrives, lines up, and starts heaving just before the
    // recording does, so everybody is still fresh in the first frame.
    for (let i = 0; i < CROWD; i++) bots.push(makeBot(i));
    await sleep(800);
    bots.forEach((b) => b.walkUp());
    await sleep(1700);
    bots.forEach((b) => setTimeout(() => b.push(true), Math.random() * 250));
    await hold();
    await sleep(600);

    crowd = scriptCrowd(bots, at);
    // "Let go to breathe": the player rests during the second caption.
    at(4.0, release);
    at(6.6, hold);

    const stats = await page.evaluate(recordInPage, {
      seconds: SECONDS,
      fps: FPS,
      bitrate: 10_000_000,
      cropY: 60,
      url: URL_TEXT,
      endFrom: END_CARD,
      captions: CAPTIONS,
      shots: [0.3, 2.0, 4.8, 7.4, 8.4, 10.5, 11.8, 12.8, SECONDS - 0.5],
    });
    await release();

    fs.writeFileSync(OUT, Buffer.concat(chunks));
    const info = await checkFile(browser, OUT, SHOTS_DIR);
    console.log(`saved ${OUT}`);
    console.log(`file: ${info.width}x${info.height}, ${info.duration} s, ${(stats.bytes / 1048576).toFixed(1)} MB`);
    console.log(`encoder: ${stats.codec} (${stats.acceleration}), ${stats.frames} frames, ${stats.repeated} repeated, queue up to ${stats.maxQueue}`);
    console.log(`altitude each second: ${stats.trace.join(' ')}`);
    console.log(`gate message at ${stats.gateAt === null ? 'none (try a higher --alt)' : stats.gateAt + ' s'}`);
    // The card is #151A40 = 21, 26, 64.
    const off = Math.max(...info.cardColours.map(([r, g, b]) => Math.max(Math.abs(r - 21), Math.abs(g - 26), Math.abs(b - 64))));
    if (off <= 6) {
      console.log('colours: match the game (' + info.cardColours.map((x) => x.join(',')).join(' | ') + ')');
    } else {
      console.log('WARNING: the colours in the file are off (' + info.cardColours.map((x) => x.join(',')).join(' | ') + ', expected 21,26,64). Do not post this one.');
      process.exitCode = 1;
    }
  } finally {
    for (const timer of timers) clearTimeout(timer);
    bots.forEach((b) => b.stop());
    if (browser) await browser.close().catch(() => {});
    if (server) server.kill();
    await sleep(300);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
