// How the ship handles, what counts as a hit, what is scored, and the race against the fire.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../js/sim.js';
import { makeInput } from '../js/bot.js';
import { Rng } from '../js/rng.js';
import { ARC, BOOST, BLAST, BOUNDS, ESCAPE, LANE, SHIP, SECTOR_LEN, speedAt, lateralMax } from '../js/config.js';

const UP = Math.PI / 2, Q = Math.PI / 4;
const near = (a, b, e, msg = '') => assert.ok(Math.abs(a - b) <= e, `${msg} ${a} is not ${b}`);
const PICK = 1.6;                                         // a cell is picked up this far from the hull
const input = (o) => ({ ...makeInput(), ...o });

// A run with an empty course, or with just the prims and gates given.
function arena({ prims = [], gates = [], cells = [], s = 1000, ...o } = {}) {
  const sim = new Sim({ seed: 1, ...o });
  const full = (p) => ({ hs: 1, hx: 1, hy: 1, rot: 0, kind: 'box', look: 'panel', shape: 'box', tint: 0, motion: null, gate: false, grazed: false, ...p });
  sim.course.extend = () => {}; sim.course.prune = () => {};
  sim.course.patterns.length = 0;
  const holes = gates.map((g, id) => ({ id, lane: 0, from: g.s, kind: 'slit', worth: 1, halfLen: 6, halfGap: 1, rot: 0, x: 0, y: 0, ...g }));
  for (const lane of new Set([0, ...holes.map((g) => g.lane)])) {
    sim.course.patterns.push({ id: lane, lane, type: 'test', s0: 0, s1: 1e9, sector: 0, prims: lane ? [] : prims.map(full), cells: lane ? [] : cells, gates: holes.filter((g) => g.lane === lane) });
  }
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
  // Half a stick is half the speed: the stick is analog.
  const half = arena();
  fly(half, 0.5, input({ mode: 'stick', ax: 0.5 }));
  near(half.ship.vx, lateralMax(half.ship.speed) / 2, 0.5);
});

test('floor and ceiling are soft but firm, the side walls hard: the ship slides along and comes away freely', () => {
  for (const side of [-1, 1]) for (const o of [{ mode: 'stick', ax: side, ay: side }, { px: side * 900, py: side * 900 }]) {
    const sim = arena();
    sim.ship.x = side * (BOUNDS.x - 40);
    let mx = 0, my = 0, after = 0;
    const ev = fly(sim, 3, input(o), 1 / 60, (m) => { mx = Math.max(mx, side * m.ship.x); my = Math.max(my, side * m.ship.y); });
    near(sim.ship.x, side * BOUNDS.x, 0.1); near(sim.ship.y, side * BOUNDS.y, 0.3);
    assert.ok(mx <= BOUNDS.x && my <= BOUNDS.y, `${mx} ${my}`);
    const scrapes = ev.filter((e) => e.type === 'scrape');
    assert.ok(scrapes.length > 6 && scrapes.length < 26 && scrapes.every((e) => e.side === side), `${scrapes.length} scrapes`);
    assert.ok(sim.alive && sim.ship.speed > 0.99 * speedAt(sim.ship.s), 'it costs no speed');
    fly(sim, 0.35, input({ mode: 'stick', ax: -side }), 1 / 60, () => { after++; });
    assert.ok(side * sim.ship.x < BOUNDS.x - 6, 'not stuck');
    assert.ok(!types(fly(sim, 0.5, input({ mode: 'stick' }))).includes('scrape'));
  }
});

test('from one side wall to the other nothing holds the ship back', () => {
  const sim = arena();
  sim.ship.x = -BOUNDS.x;
  let t = 0;
  while (sim.ship.x < BOUNDS.x - 0.2 && t < 20) { fly(sim, 0.1, input({ mode: 'stick', ax: 1 })); t += 0.1; }
  assert.ok(t < 2 * BOUNDS.x / lateralMax(sim.ship.cruise) + 1.2, `${t} s`);
});

test('flight hardly depends on the frame rate', () => {
  const end = [1 / 20, 1 / 30, 1 / 60, 1 / 144].map((dt) => {
    const sim = arena();
    fly(sim, 0.5, input({ px: 9, py: 5, flip: true }), dt); fly(sim, 0.5, input({ px: -4, py: 0 }), dt);
    return sim.ship;
  });
  for (const e of end) for (const k of ['s', 'x', 'y', 'roll']) near(e[k], end[2][k], 0.05, k);
  // The same for the tank, the boost and the distance to the fire: held, let go, and held until it runs dry.
  const race = [1 / 20, 1 / 30, 1 / 60, 1 / 144].map((dt) => {
    const sim = arena();
    fly(sim, 1, input({ boost: true }), dt); fly(sim, 1, input({}), dt); fly(sim, 4, input({ boost: true }), dt);
    return { s: sim.ship.s, lead: sim.lead - BLAST.most, fuel: sim.fuel, boost: sim.ship.boost };
  });
  for (const e of race) { near(e.s, race[2].s, 2, 's'); near(e.lead, race[2].lead, 2, 'lead'); near(e.fuel, race[2].fuel, 0.01, 'fuel'); near(e.boost, race[2].boost, 0.02, 'boost'); }
});

test('nothing is skipped at top speed on full boost: a beam of 0.12 m, at any phase and frame rate', () => {
  for (const dt of [1 / 20, 1 / 30, 1 / 60, 1 / 144]) for (let k = 0; k < 60; k++) {
    const sim = arena({ s: 90000, prims: [{ s: 90030 + k * 0.17, x: 0, y: 0.1, hs: 0.06, hx: 100, hy: 0.06 }] });
    sim.ship.boost = 1;
    const ev = fly(sim, 0.4, input({ boost: true }), dt);
    assert.ok(sim.stats.topSpeed > 370);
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
  const row = arena({ prims: at.map((s) => ({ s, x: 0, y: 0, hx: 90, hy: 90 })), gates: at.map((s) => ({ s, x: 20 })) });
  row.shield = true;
  const ev = types(fly(row, 6));
  assert.equal(ev.filter((t) => t === 'shieldBreak').length, 1);
  near(row.stats.dist, at[3] - 1 - SHIP.hl, 2, 'the first wall that counts was in plain view for a whole gap');

  // The same with the boost let go of at the hit: slower from there on, the ship still gets through the wall it was promised.
  const w = v * (1 + BOOST.gain), up = [0.9, 1.8, 2.9].map((t) => 1500 + t * w);
  const slow = arena({ s: 1500, prims: [1500 + 10, ...up].map((s) => ({ s, x: 0, y: 0, hx: 90, hy: 90 })), gates: [1500 + 10, ...up].map((s) => ({ s, x: 20 })) });
  slow.shield = true; slow.ship.boost = 1;
  fly(slow, 8);
  near(slow.stats.dist, up[2] - 1 - SHIP.hl, 2, 'dies at the wall after it, not at the one it was promised');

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
  const cells = [[1100, 0, 0], [1120, SHIP.hw + PICK - 0.1, 0], [1140, SHIP.hw + PICK + 0.1, 0], [1160, 0, SHIP.hh + PICK - 0.1]].map(([s, x, y], id) => ({ id, s, x, y, taken: false }));
  const sim = arena({ cells }); sim.fuel = 0;
  const ev = fly(sim, 2).filter((e) => e.type === 'cell');
  near(sim.fuel, 3 * BOOST.cell + 2 * BOOST.regen, 1e-3);
  assert.deepEqual(ev.map((e) => e.s), [1100, 1120, 1160]);
  assert.deepEqual(ev.map((e) => e.id), [0, 1, 3]);
  assert.equal(sim.arc, 0, 'cells are fuel, not armour');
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
        rollHold: rng.int(-1, 1), boost: rng.chance(0.5), tapL: rng.chance(0.5), tapR: rng.chance(0.5), flip: rng.chance(0.3) });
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

test('boost: half as fast again within a moment, for as long as the tank lasts', () => {
  const sim = arena({ s: 5000 });
  let at90 = 0, on = 0;
  const ev = fly(sim, 5, input({ boost: true }), 1 / 60, (m, t) => { if (!at90 && m.ship.boost > 0.9) at90 = t; if (m.boosting) on = t; });
  assert.ok(at90 < 0.45, `90% after ${at90}`);
  near(on, 1 / BOOST.burn, 0.05, 'burns for');
  near(sim.stats.topSpeed / speedAt(5000 + 3 * 1.45 * speedAt(5000)), 1 + BOOST.gain, 0.04);
  assert.deepEqual(types(ev).filter((e) => e === 'boost' || e === 'empty'), ['boost', 'empty', 'boost']);
  assert.ok(sim.dry && !sim.boosting && sim.ship.boost < 0.01, 'still held, but dry: no stutter');
  near(sim.ship.speed, sim.ship.cruise, 1);
  // It fills up while the button is down, but only lights again at a new press.
  assert.ok(sim.fuel > BOOST.least);
  fly(sim, 0.05); assert.equal(sim.dry, false);
  assert.deepEqual(types(fly(sim, 0.1, input({ boost: true }))), ['boost']);
});

test('boost: taps, the trickle, and a press on an empty tank', () => {
  const sim = arena({ s: 5000 });
  for (let k = 0; k < 6; k++) { fly(sim, 0.1, input({ boost: true })); fly(sim, 0.1); }
  near(sim.fuel, 1 - 0.6 * BOOST.burn + 0.6 * BOOST.regen, 0.02);
  sim.fuel = 0; fly(sim, 1 / BOOST.regen); near(sim.fuel, 1, 1e-6); fly(sim, 1); assert.equal(sim.fuel, 1);
  sim.fuel = 0.02;
  assert.deepEqual(types(fly(sim, 0.5, input({ boost: true }))), ['empty'], 'says so once');
  assert.equal(sim.boosting, false);
  fly(sim, 0.1); sim.refuel(BOOST.least);
  assert.deepEqual(types(fly(sim, 0.05, input({ boost: true }))), ['boost']);
  // Never more than full, never less than nothing.
  sim.refuel(5); assert.equal(sim.fuel, 1);
  // A wreck does not burn.
  const hit = arena({ prims: [{ s: 1100, x: 0, y: 0, hs: 2, hx: 5, hy: 5 }] });
  fly(hit, 2, input({ boost: true })); assert.equal(hit.boosting, false);
});

test('a threaded gap is worth fuel, a needle twice as much, a window nothing', () => {
  for (const worth of [0, 1, 2]) {
    const sim = arena({ gates: [{ s: 1050, worth, kind: worth ? 'slit' : 'window', halfGap: worth ? 1 : 3 }] }); sim.fuel = 0;
    const ev = fly(sim, 1);
    near(sim.fuel, worth * BOOST.thread + BOOST.regen, 2e-3); near(sim.arc, worth * ARC.perfect, 1e-9);
    assert.deepEqual(types(ev).filter((e) => e === 'pass' || e === 'thread'), [worth ? 'thread' : 'pass']);
    assert.deepEqual([sim.stats.windows, sim.stats.threads, sim.stats.needles], [+(worth === 0), +(worth > 0), +(worth === 2)]);
    assert.equal(sim.through.s, 1050, 'the camera knows which way the ship took');
  }
  // On edge through a window is as good as level.
  const sim = arena({ gates: [{ s: 1050, worth: 0, kind: 'window', halfGap: 3 }] });
  assert.ok(types(fly(sim, 1, input({ flip: true }))).includes('pass'));
});

test('the fire gains on a cruising ship, loses to a boosting one, and says when it is near', () => {
  const sim = arena({ s: 1000 }), start = sim.lead;
  assert.ok(start <= BLAST.most && start > BLAST.near && sim.danger === 0);
  fly(sim, 5); const slow = start - sim.lead;
  near(slow, 5 * BLAST.close[0], 5);
  sim.lead = BLAST.near + 1;
  let ev = fly(sim, 2); assert.deepEqual(ev.filter((e) => e.type === 'danger').map((e) => e.on), [true]);
  assert.ok(sim.danger > 0 && sim.danger < 0.1);
  sim.lead = 100; fly(sim, 3, input({ boost: true }));
  near(sim.lead - 100, 3 * (BOOST.gain * speedAt(1900) - BLAST.close[0]), 20, 'ground won with one tank');
  sim.lead = 1.12 * BLAST.near; sim.fuel = 1; fly(sim, 0.05);
  ev = fly(sim, 1, input({ boost: true }));
  assert.deepEqual(ev.filter((e) => e.type === 'danger').map((e) => e.on), [false]);
  for (let k = 0; k < 5; k++) { sim.fuel = 1; fly(sim, 2, input({ boost: true })); fly(sim, 0.1); }
  assert.ok(sim.lead <= BLAST.most, 'a lead over the most is not banked');
  // It comes on faster the longer the run.
  const late = arena({ s: 80000 }), far = late.lead; fly(late, 2); assert.ok(far - late.lead > 2 * 0.95 * BLAST.close[1]);
});

test('the fire flares up before a gateway, comes near but not all the way, and one good boost shakes it off', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const sim = arena({ s: 2600 }); sim.course.seed = seed;
    let least = Infinity, at = 0;
    const ev = fly(sim, 14, input({}), 1 / 60, (m) => { least = Math.min(least, m.lead); if (m.flaring && !at) at = m.ship.s; });
    assert.equal(types(ev).filter((e) => e === 'flare').length, 1);
    assert.ok(at > 2600 && at < SECTOR_LEN - 200, `at ${at}`);
    assert.ok(least > 170 && least < 320, `as near as ${least}`);
    const lead = sim.lead; fly(sim, 3, input({ boost: true })); assert.ok(sim.lead > Math.min(BLAST.near, lead + 180), `${lead} to ${sim.lead}`);
  }
  // The same chase for the same seed.
  const a = arena({ s: 11000 }), b = arena({ s: 11000 }); fly(a, 5); fly(b, 5); assert.equal(a.lead, b.lead);
});

test('caught: the run ends in fire, shield or not', () => {
  const sim = arena({ s: 3000 }); sim.lead = 8; sim.shield = true;
  const ev = fly(sim, 6), c = ev.filter((e) => e.type === 'crash');
  assert.equal(c.length, 1); assert.equal(c[0].look, 'blast'); assert.equal(sim.alive, false);
  assert.ok(sim.stats.dist > 3000 && sim.stats.dist < 3000 + 4 * speedAt(3500));
  assert.ok(!types(ev).includes('shieldBreak'));
});

test('the way out: one escape, no more fire, and the ship flies on', () => {
  const sim = arena({ s: ESCAPE - 300 }); sim.lead = 60;
  const ev = types(fly(sim, 6));
  assert.equal(ev.filter((e) => e === 'escape').length, 1);
  assert.ok(sim.escaped && sim.alive && sim.danger === 0 && sim.ship.s > ESCAPE + 800 && !ev.includes('crash') && !ev.includes('flare'));
  // Neck and neck: whoever is over the line is out.
  const close = arena({ s: ESCAPE - 1 }); close.lead = 0.01;
  close.step(1 / 60, input({})); assert.ok(close.escaped && close.alive);
});

test('milestones are called once each', () => {
  const sim = arena({ s: 9900 }), all = fly(sim, 3).filter((e) => e.type === 'milestone').map((e) => e.dist);
  assert.deepEqual(all, [10000]);
});

test('the next gate is one that has to do with the ship', () => {
  const gates = [{ s: 1300, x: LANE, lane: 1 }, { s: 1400, x: 5 }, { s: 1400, x: 5 - LANE, lane: -1 }];
  const at = (x) => { const sim = arena({ gates }); sim.ship.x = x; sim.step(1 / 60, input({ px: x })); return sim.nextGate; };
  assert.equal(at(0).s, 1400); assert.equal(at(0).x, 5, 'not the one in the next lane');
  assert.equal(at(LANE - 8).s, 1300);
  assert.equal(at(-LANE).x, 5 - LANE, 'in the lane beside it, the slot of that lane');
  assert.equal(at(3 * LANE), null, 'nothing within reach');
  // Changing lanes, the next one comes into play before the border is crossed; a nearer wall next door does not.
  assert.equal(at(LANE / 2 + 2).s, 1300); assert.equal(at(LANE / 2 - 2).s, 1400);
  const sim = arena({ gates }); sim.ship.x = LANE / 2 - 8; fly(sim, 0.3, input({ mode: 'stick', ax: 1 }));
  assert.ok(sim.ship.x < LANE / 2 + 6 && sim.nextGate.s === 1300, 'on its way there');
});

test('of the openings of one wall, the next gate is the one the ship is flying at', () => {
  const gates = [{ s: 1400, x: -14, rot: UP }, { s: 1400, x: 0, y: 6, worth: 0, kind: 'window', halfLen: 5, halfGap: 3 }, { s: 1400, x: 12, rot: Q }, { s: 1400, x: 24, y: -6 }];
  const near_ = (o, inp = {}, sec = 0.3) => { const sim = arena({ gates, assist: false }); Object.assign(sim.ship, o); fly(sim, sec, input(inp)); return sim.nextGate.x; };
  assert.equal(near_({ x: 0, y: 5 }, { px: 0, py: 5 }), 0); assert.equal(near_({ x: 12 }, { px: 12 }), 12); assert.equal(near_({ x: 24, y: -6 }, { px: 24, py: -6 }), 24);
  // It follows the stick, not only the place.
  assert.equal(near_({ x: -2 }, { mode: 'stick', ax: -0.7 }), -14); assert.equal(near_({ x: 8 }, { mode: 'stick', ax: 0.45 }), 24);
  // In between, a wing on edge speaks for the upright slot. Any roll fits a window.
  const turned = (roll) => { const sim = arena({ gates, assist: false }); sim.ship.x = -7.2; sim.ship.y = 0; sim.ship.roll = sim.ship.rollTo = roll; sim.step(1 / 60, input({ px: -7.2 })); return sim; };
  assert.equal(turned(UP).nextGate.x, -14); assert.equal(turned(0).nextGate.x, 0); assert.equal(turned(0).align, 1);
  // One wall is announced once, however the ship wavers.
  const sim = arena({ gates }), ev = [];
  for (let k = 0; k < 8; k++) ev.push(...fly(sim, 0.1, input({ mode: 'stick', ax: k % 2 ? 1 : -1 })));
  assert.equal(types(ev).filter((e) => e === 'gate').length, 1);
});

test('aim assist works for the stick, and gives way to a pilot who wants out', () => {
  // The stick is let go near the middle of a slot: the ship is led in, enough to fit. Pushed firmly sideways: it goes.
  const go = (ax, x = 0) => { const s = 3000, sim = arena({ s, gates: [{ s: s + 130, rot: UP, halfGap: 1.1 }] }); sim.ship.roll = sim.ship.rollTo = UP; sim.ship.x = x; fly(sim, 0.7, input({ mode: 'stick', ax })); return sim.ship.x; };
  assert.ok(Math.abs(go(0, 1.6)) < 1.1 - SHIP.hh, `${go(0, 1.6)}`);
  assert.ok(go(1) > 15);
});
