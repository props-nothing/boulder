'use strict';

// A crowd test against a running server. Not part of `npm test`.
//   node tools/crowd.js [players] [seconds] [url]
// Start the server with MAX_PER_IP=1000 first, or it refuses most of the crowd.
// It joins fake players who push in bursts, then reports how far the
// boulder moved and how much data one player received.

const WebSocket = require('ws');

const players = Number(process.argv[2]) || 40;
const seconds = Number(process.argv[3]) || 15;
const url = process.argv[4] || 'ws://localhost:3000/ws';

const stats = { open: 0, joined: 0, snapshots: 0, bytes: 0, firstAlt: null, lastAlt: null, visible: 0, errors: 0 };
const sockets = [];

for (let i = 0; i < players; i++) {
  const ws = new WebSocket(url);
  sockets.push(ws);
  const roller = i % 6 === 5;
  let pushing = false;
  let timer = null;

  ws.on('open', () => {
    stats.open++;
    ws.send(JSON.stringify({ t: 'join', name: 'crowd-' + i, color: i % 6, side: roller ? -1 : 1, cc: ['NL', 'BR', 'JP', 'DE', 'SE'][i % 5] }));
  });
  ws.on('message', (data) => {
    const m = JSON.parse(data.toString());
    if (m.t === 'joined') {
      stats.joined++;
      // Push for a few seconds, rest for a couple, like a person would.
      const cycle = () => {
        pushing = !pushing;
        if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'in', d: 0, p: pushing ? 1 : 0 }));
        timer = setTimeout(cycle, pushing ? 4000 + Math.random() * 2500 : 1500 + Math.random() * 1500);
      };
      cycle();
    }
    if (i === 0) {
      stats.bytes += data.length;
      if (m.t === 's') {
        stats.snapshots++;
        if (stats.firstAlt === null) stats.firstAlt = m.a;
        stats.lastAlt = m.a;
        stats.visible = m.p.length / 3;
      }
    }
  });
  ws.on('error', () => {
    stats.errors++;
  });
  ws.on('close', () => clearTimeout(timer));
}

setTimeout(() => {
  for (const ws of sockets) ws.close();
  const moved = stats.lastAlt - stats.firstAlt;
  console.log(`connected ${stats.open}/${players}, joined ${stats.joined}, errors ${stats.errors}`);
  console.log(`boulder: ${stats.firstAlt} m -> ${stats.lastAlt} m (${moved.toFixed(1)} m in ${seconds} s)`);
  console.log(`one player received ${stats.snapshots} snapshots (${(stats.snapshots / seconds).toFixed(1)}/s), ${(stats.bytes / seconds / 1024).toFixed(1)} KB/s, ${stats.visible} blobs per snapshot`);
  setTimeout(() => process.exit(0), 300);
}, seconds * 1000);
