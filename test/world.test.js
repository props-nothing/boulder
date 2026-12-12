'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { World, CONFIG, steepness } = require('../world');

const DT = 1 / CONFIG.tickHz;

// A repeatable random source so the tests do not flake.
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function run(world, seconds, each) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    if (each) each(i * DT);
    world.step(DT);
  }
}

// Push until tired, rest, repeat: what a person does.
function pushInBursts(world, player) {
  return () => {
    const p = world.players.get(player.id);
    if (p.push && p.tired) world.setInput(p.id, 0, false);
    else if (!p.push && p.stamina > 0.9) world.setInput(p.id, 0, true);
  };
}

test('one person with the bots gets the boulder moving on ordinary slope', () => {
  const world = new World({}, seeded(7));
  world.audience = 1;
  const me = world.addPlayer({ name: 'me', cc: 'NL', side: 1 });
  world.setInput(me.id, 0, true);
  run(world, 60, pushInBursts(world, me));
  assert.ok(world.alt > 8, `expected real progress, got ${world.alt.toFixed(2)} m`);
  assert.ok(me.credit > 0, 'the pusher gets credit');
  assert.ok(world.countries.NL > 0, 'the country gets credit');
});

test('bots alone can hold the boulder but never move it up', () => {
  const world = new World({ alt: 120, maxAlt: 120 }, seeded(3));
  world.audience = 1; // somebody is watching the join screen
  run(world, 90);
  assert.ok(world.players.size > 0, 'bots showed up for the audience');
  assert.ok(world.alt <= 120 + 1e-9, `bots must not gain height, got ${world.alt}`);
});

test('with nobody pushing it slides back, but never below the last wedge', () => {
  const world = new World({ alt: 130, maxAlt: 130 }, seeded(5));
  world.audience = 1;
  const roller = world.addPlayer({ name: 'r', side: -1 });
  world.setInput(roller.id, 0, true);
  run(world, 240, pushInBursts(world, roller));
  assert.equal(world.floorAlt(), 100);
  assert.ok(world.alt >= 100, `went below the wedge: ${world.alt}`);
  assert.ok(world.alt < 130, 'it did slide back');
  assert.ok(world.slidBack > 0);
});

test('holding PUSH tires you out and resting brings you back', () => {
  const world = new World({}, seeded(9));
  world.audience = 1;
  const me = world.addPlayer({ name: 'me', side: 1 });
  world.setInput(me.id, 0, true);
  run(world, 14);
  assert.equal(me.tired, true, 'tired after holding too long');
  world.setInput(me.id, 0, false);
  run(world, 3);
  assert.equal(me.tired, false, 'recovered after a rest');
});

test('blobs keep their spacing and never end up inside the boulder', () => {
  const world = new World({ alt: 40, maxAlt: 40 }, seeded(11));
  world.audience = 1;
  const crowd = [];
  for (let i = 0; i < 30; i++) crowd.push(world.addPlayer({ name: 'p' + i, side: i % 5 === 0 ? -1 : 1 }));
  for (const p of crowd) world.setInput(p.id, 0, true);
  run(world, 20);
  const lanes = new Map();
  for (const p of world.players.values()) {
    const d = p.side === 1 ? world.alt - CONFIG.edgePush - p.x : p.x - world.alt - CONFIG.edgeRoll;
    assert.ok(d >= CONFIG.laneOffsets[p.lane] - 1e-6, `${p.name} is inside the boulder (${d})`);
    const key = p.side + ':' + p.lane;
    if (!lanes.has(key)) lanes.set(key, []);
    lanes.get(key).push(d);
  }
  for (const list of lanes.values()) {
    list.sort((a, b) => a - b);
    for (let i = 1; i < list.length; i++) {
      assert.ok(list[i] - list[i - 1] >= CONFIG.spacing - 1e-6, 'two blobs overlap in a lane');
    }
  }
});

test('a crowd climbs faster than one person, and a steep stretch slows it', () => {
  const solo = new World({}, seeded(2));
  solo.audience = 1;
  const a = solo.addPlayer({ side: 1 });
  solo.setInput(a.id, 0, true);
  run(solo, 40, pushInBursts(solo, a));

  const crowd = new World({}, seeded(2));
  crowd.audience = 12;
  const people = [];
  for (let i = 0; i < 12; i++) people.push(crowd.addPlayer({ side: 1 }));
  const drivers = people.map((p) => pushInBursts(crowd, p));
  for (const p of people) crowd.setInput(p.id, 0, true);
  run(crowd, 40, () => drivers.forEach((d) => d()));

  assert.ok(crowd.alt > solo.alt, `crowd ${crowd.alt.toFixed(1)} m vs solo ${solo.alt.toFixed(1)} m`);
  assert.ok(steepness(105) > steepness(10), 'there is a steep stretch around 105 m');
  assert.equal(steepness(240), 2, 'the last 30 m below a gate is a wall');
});

test('an idle player in front cannot jam the lane for the people behind', () => {
  const world = new World({ alt: 20, maxAlt: 20 }, seeded(6));
  world.audience = 0; // no bots, so the lanes are predictable
  const idle = world.addPlayer({ name: 'idle', side: 1, distance: 0.5 });
  world.addPlayer({ name: 'filler1', side: 1, distance: 30 });
  world.addPlayer({ name: 'filler2', side: 1, distance: 30 });
  const worker = world.addPlayer({ name: 'worker', side: 1, distance: 6 });
  assert.equal(worker.lane, idle.lane, 'both are in the same lane');
  world.setInput(worker.id, 0, true);
  run(world, 4);
  assert.equal(worker.inChain, true, 'the worker walked past the idle blob and reached the rock');
  assert.ok(worker.effort > 0);
});

test('a person who arrives takes the front spot from a bot', () => {
  const world = new World({ alt: 20, maxAlt: 20 }, seeded(8));
  world.audience = 1;
  run(world, 3); // the bots settle in
  const me = world.addPlayer({ name: 'me', side: 1 });
  world.setInput(me.id, 0, true);
  run(world, 6);
  const sameLane = Array.from(world.players.values()).filter((p) => p.side === 1 && p.lane === me.lane && p.push);
  const front = sameLane.reduce((a, b) => (a.x > b.x ? a : b));
  assert.equal(front.id, me.id, 'the person is the one touching the boulder');
});

test('saved state survives a restart', () => {
  const world = new World({}, seeded(4));
  world.audience = 1;
  world.setDay('2026-01-01');
  const me = world.addPlayer({ cc: 'BR', side: 1 });
  world.setInput(me.id, 0, true);
  run(world, 30, pushInBursts(world, me));
  const again = new World(JSON.parse(JSON.stringify(world.toJSON())));
  assert.ok(Math.abs(again.alt - world.alt) < 0.01);
  assert.equal(again.day, '2026-01-01');
  assert.ok(again.countries.BR > 0);
});
