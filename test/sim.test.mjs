// How the ship handles, what counts as a hit, and what is scored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../js/sim.js';
import { makeInput } from '../js/bot.js';
import { Rng } from '../js/rng.js';
import { ARC, BOUNDS, SHIP, SECTOR_LEN, speedAt, lateralMax } from '../js/config.js';

const UP = Math.PI / 2, Q = Math.PI / 4;
const near = (a, b, e, msg = '') => assert.ok(Math.abs(a - b) <= e, `${msg} ${a} is not ${b}`);
const input = (o) => ({ ...makeInput(), ...o });

// A run with an empty course, or with just the prims and gates given.
function arena({ prims = [], gates = [], cells = [], s = 1000, ...o } = {}) {
  const sim = new Sim({ seed: 1, ...o });
  const full = (p) => ({ hs: 1, hx: 1, hy: 1, rot: 0, kind: 'box', look: 'panel', shape: 'box', tint: 0, motion: null, gate: false, grazed: false, ...p });
  sim.course.extend = () => {}; sim.course.prune = () => {};
  sim.course.patterns.length = 0;
  sim.course.patterns.push({ id: 0, type: 'test', s0: 0, s1: 1e9, sector: 0, prims: prims.map(full), cells,
    gates: gates.map((g, id) => ({ id, from: g.s, kind: 'slit', halfLen: 6, halfGap: 1, rot: 0, x: 0, y: 0, ...g })) });
  sim.ship.s = s; sim.ship.speed = speedAt(s); sim.sector = sim.course.sectorAt(s);
  return sim;
}
function fly(sim, sec, inp = input({}), dt = 1 / 60, each) {
  const got = [];
  for (let t = 0; t < sec - 1e-9; t += dt) {
    sim.step(dt, inp); got.push(...sim.events);
    inp.flip = inp.tapL = inp.tapR = false;
    each?.(sim, t + dt);
  }
  return got;
}
const types = (ev) => ev.map((e) => e.type);

test('a flip takes about 0.2 s, starts at once and does not overshoot', () => {
  const sim = arena();
  let most = 0, t90 = 0, first = 0;
  fly(sim, 1, input({ flip: true }), 1 / 240, (m, t) => {
    const r = Math.abs(m.ship.roll);
    if (!first) first = r;
    if (!t90 && r > UP * 0.97) t90 = t;
    most = Math.max(most, r);
  });
  assert.ok(t90 > 0.12 && t90 < 0.24, `97% after ${t90}`);
  assert.ok(most <= UP + 1e-6, `overshoot ${most - UP}`);
  near(Math.abs(sim.ship.roll), UP, 1e-4);
  fly(sim, 1, input({ flip: true }));
  near(Math.abs(Math.sin(sim.ship.roll)), 0, 1e-4, 'back to level');
});

test('flips roll into the turn, else take turns', () => {
  for (const [px, dir] of [[10, -1], [-10, 1]]) {
    const sim = arena();
    const ev = fly(sim, 0.5, input({ px, flip: true }));
    assert.equal(ev.find((e) => e.type === 'flip').dir, dir);
    near(sim.ship.roll, dir * UP, 0.02);
  }
  const sim = arena(), a = fly(sim, 0.6, input({ flip: true })), b = fly(sim, 0.6, input({ flip: true }));
  assert.equal(a.find((e) => e.type === 'flip').dir, -b.find((e) => e.type === 'flip').dir);
});

test('taps go to the next eighth and queue up', () => {
  const sim = arena();
  fly(sim, 0.4, input({ tapL: true })); near(sim.ship.roll, Q, 0.01, 'one tap');
  fly(sim, 0.4, input({ tapR: true })); near(sim.ship.roll, 0, 0.01, 'and back');
  for (let k = 0; k < 3; k++) { sim.step(1 / 60, input({ tapR: true })); }
  fly(sim, 0.4); near(sim.ship.roll, -3 * Q, 0.01, 'three quick taps');
  // A flip from a diagonal ends upright or level, never between.
  fly(sim, 0.6, input({ flip: true })); near(Math.abs(Math.sin(2 * sim.ship.roll)), 0, 0.01, 'flip off a diagonal');
});

test('holding spins at the set rate, letting go settles on an eighth', () => {
  for (const t of [0.2, 0.31, 0.47, 0.6]) {
    const sim = arena();
    fly(sim, t, input({ rollHold: 1 }));
    near(sim.ship.rollVel, 5.6, 0.1);
    const at = sim.ship.roll;
    fly(sim, 0.6);
    near(sim.ship.roll / Q, Math.round(sim.ship.roll / Q), 0.01);
    assert.ok(Math.abs(sim.ship.roll - at) < Q, 'settles nearby');
  }
});

test('steering is quick, heavy and calm', () => {
  const sim = arena();
  let peak = 0, reach = 0;
  fly(sim, 2, input({ px: 6, py: -4 }), 1 / 240, (m, t) => {
    peak = Math.max(peak, m.ship.x);
    if (!reach && m.ship.x > 5.4) reach = t;
  });
  near(sim.ship.x, 6, 0.01); near(sim.ship.y, -4, 0.01);
  assert.ok(reach < 0.35, `90% of a 6 m move after ${reach}`);
  assert.ok(peak < 6 * 1.05, `overshoot to ${peak}`);
  const stick = arena();
  fly(stick, 0.25, input({ mode: 'stick', ax: 1, ay: 1 }));
  near(Math.hypot(stick.ship.vx, stick.ship.vy), lateralMax(stick.ship.speed), 3, 'full stick, full speed, also on a diagonal');
});

test('the bounds are soft but firm', () => {
  for (const o of [{ mode: 'stick', ax: 1, ay: 1 }, { px: 500, py: 500 }]) {
    const sim = arena();
    let mx = 0, my = 0;
    fly(sim, 3, input(o), 1 / 60, (m) => { mx = Math.max(mx, m.ship.x); my = Math.max(my, m.ship.y); });
    near(sim.ship.x, BOUNDS.x, 0.3); near(sim.ship.y, BOUNDS.y, 0.3);
    assert.ok(mx < BOUNDS.x + 0.8 && my < BOUNDS.y + 0.8, `${mx} ${my}`);
  }
});

test('flight hardly depends on the frame rate', () => {
  const end = [1 / 20, 1 / 30, 1 / 60, 1 / 144].map((dt) => {
    const sim = arena();
    fly(sim, 0.5, input({ px: 9, py: 5, flip: true }), dt); fly(sim, 0.5, input({ px: -4, py: 0 }), dt);
    return sim.ship;
  });
  for (const e of end) for (const k of ['s', 'x', 'y', 'roll']) near(e[k], end[2][k], 0.05, k);
});

test('nothing is skipped at top speed: a beam of 0.12 m, at any phase and frame rate', () => {
  for (const dt of [1 / 20, 1 / 30, 1 / 60, 1 / 144]) for (let k = 0; k < 60; k++) {
    const sim = arena({ s: 200000, prims: [{ s: 200020 + k * 0.17, x: 0, y: 0.1, hs: 0.06, hx: 100, hy: 0.06 }] });
    const ev = fly(sim, 0.4, input({}), dt);
    assert.ok(types(ev).includes('crash'), `dt ${dt}, phase ${k}`);
  }
});

test('hits agree with the box: just outside passes, just inside does not', () => {
  for (const [roll, half] of [[0, SHIP.hw], [UP, SHIP.hh]]) for (const e of [-0.02, 0.02]) {
    const sim = arena({ prims: [{ s: 1100, x: 10 + half + e, y: 0, hs: 3, hx: 10, hy: 40 }], assist: false });
    sim.ship.roll = sim.ship.rollTo = roll;
    const ev = fly(sim, 2);
    assert.equal(types(ev).includes('crash'), e < 0, `roll ${roll}, gap ${e}`);
    if (e > 0) { assert.equal(types(ev).filter((t) => t === 'graze').length, 1, 'one graze for one prim'); assert.equal(ev.find((x) => x.type === 'graze').side, 1); }
  }
});

test('a crash ends the run, tells where, and the wreck comes to rest', () => {
  const sim = arena({ prims: [{ s: 1100, x: 0, y: 0, hs: 2, hx: 5, hy: 5, look: 'hazard' }] });
  const ev = fly(sim, 6), c = ev.find((e) => e.type === 'crash');
  assert.equal(c.look, 'hazard'); near(Math.hypot(c.nx, c.ny), 1, 1e-6);
  near(sim.stats.dist, 1100 - 2 - SHIP.hl, 1);
  assert.equal(sim.alive, false);
  assert.ok(sim.ship.speed === 0 && sim.ship.s > sim.stats.dist && sim.ship.s < sim.stats.dist + 20);
  assert.equal(types(ev).filter((t) => t === 'crash').length, 1);
});

test('the shield takes one hit and never returns the ship inside a wall', () => {
  const sim = arena({ prims: [{ s: 1300, x: 0, y: 0, hs: 200, hx: 5, hy: 5 }, { s: 1700, x: 0, y: 0, hs: 1, hx: 5, hy: 5 }] });
  sim.shield = true;
  const ev = fly(sim, 10);
  assert.equal(types(ev).filter((t) => t === 'shieldBreak').length, 1);
  near(sim.stats.dist, 1700 - 1 - SHIP.hl, 2, 'dies at the second wall, not at the end of the 400 m one');
});

test('no second crash that nobody could have avoided', () => {
  // Out of a long slab: a moment to look before anything counts again.
  const slab = arena({ prims: [{ s: 1300, x: 0, y: 0, hs: 200, hx: 5, hy: 5 }] });
  slab.shield = true;
  let left = 0;
  fly(slab, 8, input({}), 1 / 60, (m) => { if (!left && m.ship.s > 1500 + SHIP.hl) left = m.ship.invuln; });
  assert.ok(left > 0.25, `${left} s of grace`);

  // A row of walls 0.8 s apart, each hiding the next. The usual time runs out just before the third.
  const v = speedAt(1000), at = [1, 2, 3, 4].map((k) => 1000 + 0.8 * v * k);
  const row = arena({ prims: at.map((s) => ({ s, x: 0, y: 0, hx: 90, hy: 90 })), gates: at.map((s) => ({ s, x: 60 })) });
  row.shield = true;
  const ev = types(fly(row, 6));
  assert.equal(ev.filter((t) => t === 'shieldBreak').length, 1);
  near(row.stats.dist, at[3] - 1 - SHIP.hl, 2, 'the first wall that counts was in plain view for a whole gap');

  // Without walls it lasts as long as it says.
  const one = arena({ prims: [{ s: 1100, x: 0, y: 0 }] });
  one.shield = true;
  let most = 0; fly(one, 3, input({}), 1 / 60, (m) => { most = Math.max(most, m.ship.invuln); });
  near(most, ARC.invuln, 0.03); assert.equal(one.ship.invuln, 0);
});

test('every shield costs more than the last', () => {
  const sim = arena(), cost = [];
  for (let k = 0; k < 4; k++) { let n = 0; while (!sim.shield) { sim.charge(0.01); n++; } cost.push(n); sim.shield = false; }
  assert.equal(cost[0], 100);
  for (let k = 1; k < 4; k++) assert.ok(cost[k] > cost[k - 1] * 1.15, cost.join(' '));
});

test('threads, perfect threads and the charge', () => {
  const run = (o, roll = 0, y = 0) => {
    const sim = arena({ gates: [{ s: 1100, ...o }], assist: false });
    sim.ship.roll = sim.ship.rollTo = roll; sim.ship.y = y;
    return [sim, fly(sim, 1.6, input({ py: y })).filter((e) => e.type === 'thread')];
  };
  let [sim, ev] = run({});
  assert.ok(ev.length === 1 && ev[0].perfect && ev[0].gate.s === 1100); near(sim.arc, ARC.perfect, 1e-9);
  [sim, ev] = run({}, 0, 0.4); assert.ok(ev.length === 1 && !ev[0].perfect); near(sim.arc, ARC.thread, 1e-9);
  [, ev] = run({}, Math.PI); assert.ok(ev[0].perfect, 'a half turn is the same ship');
  [, ev] = run({}, UP); assert.equal(ev.length, 0, 'wrong roll');
  [, ev] = run({ x: 5 }); assert.equal(ev.length, 0, 'a wing tip outside');
  [, ev] = run({ rot: UP }, -UP); assert.ok(ev[0].perfect);

  const five = arena({ gates: [1100, 1200, 1300, 1400].map((s) => ({ s })) });
  const all = types(fly(five, 6));
  assert.equal(all.filter((t) => t === 'shieldUp').length, 1);
  assert.ok(five.shield && five.arc === 0 && five.stats.streak === 4 && five.stats.perfects === 4);
  assert.equal(all.filter((t) => t === 'gate').length, 4);
});

test('cells are picked up once, from close by', () => {
  const cells = [[1100, 0, 0], [1120, 2.9, 0], [1140, 3.4, 0], [1160, 0, 1.7]].map(([s, x, y], id) => ({ id, s, x, y, taken: false }));
  const sim = arena({ cells }), ev = fly(sim, 2).filter((e) => e.type === 'cell');
  assert.deepEqual(ev.map((e) => e.s), [1100, 1120, 1160]);
  near(sim.arc, 3 * ARC.cell, 1e-9);
});

test('aim assist helps a near miss and never a wrong roll', () => {
  const walls = [-1, 1].map((k) => ({ s: 1100, x: k * 31, y: 0, hs: 1.5, hx: 30, hy: 60 })), gates = [{ s: 1100, rot: UP }];
  const run = (roll, x, assist) => {
    const sim = arena({ prims: walls, gates, assist });
    sim.ship.roll = sim.ship.rollTo = roll; sim.ship.x = x;
    fly(sim, 2, input({ mode: 'stick' }));
    return sim.alive;
  };
  assert.equal(run(UP, 1, false), false); assert.equal(run(UP, 1, true), true);
  assert.equal(run(0, 0, true), false);

  const pull = (s) => { const sim = arena({ s, gates: [{ s: s + 20 }] }); sim.ship.y = 0.5; fly(sim, 0.05, input({ mode: 'stick' })); return sim.ship.vy; };
  assert.ok(pull(500) < -0.1 && pull(40000) > pull(500) * 0.4, 'it fades with distance');
});

test('events: sectors, whooshes, and a clean slate every step', () => {
  const sim = arena({ s: SECTOR_LEN - 50, prims: [{ s: SECTOR_LEN + 60, x: 8, y: 0, hs: 2, hx: 3, hy: 20 }] });
  const ev = fly(sim, 2), w = ev.filter((e) => e.type === 'whoosh');
  assert.deepEqual(ev.filter((e) => e.type === 'sector').map((e) => e.n), [1]);
  assert.equal(w.length, 1); assert.ok(w[0].side > 0.9 && w[0].size > 0.2 && w[0].size <= 1);
  sim.step(1 / 60, input({})); assert.equal(sim.events.length, 0);
});

test('bad numbers do not stick to the ship', () => {
  for (const key of ['px', 'py', 'ax', 'ay', 'rollHold']) for (const v of [NaN, undefined, Infinity, -1e308, 'x', null]) for (const mode of ['point', 'stick']) {
    const sim = new Sim({ seed: 1, immortal: true });
    fly(sim, 0.3, input({ mode, [key]: v })); fly(sim, 0.5);
    for (const [k, n] of Object.entries(sim.ship)) assert.ok(Number.isFinite(n), `${mode} ${key} = ${v}: ${k} is ${n}`);
    assert.ok(Math.abs(sim.ship.x) < BOUNDS.x + 1 && Math.abs(sim.ship.y) < BOUNDS.y + 1);
  }
});

test('mashing every button at once ends in a normal flight', () => {
  for (let seed = 0; seed < 40; seed++) {
    const rng = new Rng(seed), sim = new Sim({ seed, immortal: true }), i = input({});
    for (let k = 0; k < 900; k++) {
      Object.assign(i, { mode: rng.pick(['point', 'stick']), px: rng.range(-1e6, 1e6), py: rng.range(-1e6, 1e6), ax: rng.int(-1, 1), ay: rng.int(-1, 1),
        rollHold: rng.int(-1, 1), tapL: rng.chance(0.5), tapR: rng.chance(0.5), flip: rng.chance(0.3) });
      sim.step(rng.range(0, 0.1), i);
      assert.ok(Math.abs(sim.ship.x) < BOUNDS.x + 1 && Math.abs(sim.ship.y) < BOUNDS.y + 1 && Math.abs(sim.ship.rollVel) < 60);
    }
    fly(sim, 1); near(sim.ship.roll / Q, Math.round(sim.ship.roll / Q), 0.01, 'settled on an eighth');
  }
  const spin = arena();
  assert.ok(!types(fly(spin, 0.3, input({ rollHold: 1, flip: true }))).includes('flip'), 'a flip cannot happen during a spin, so it is not announced');
});

test('odd input does no harm', () => {
  const sim = new Sim({ seed: 9 });
  sim.step(0, input({})); sim.step(NaN, input({})); sim.step(5, input({})); sim.step(1 / 60);
  near(sim.time, 1 / 20 + 1 / 60, 1e-9);
  assert.ok(Number.isFinite(sim.ship.x + sim.ship.s));
  assert.equal(new Sim({ seed: 9, startSector: 3 }).ship.s, 3 * SECTOR_LEN);
});
