// The proof that courses can be flown, that they must be flown, and that a step is cheap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../js/sim.js';
import { botInput, makeInput } from '../js/bot.js';
import { Rng } from '../js/rng.js';

const TO = 25000, SEEDS = 80;

// `edit` may spoil the bot's input. Returns the finished run.
function run(seed, dts, { edit, ...o } = {}) {
  const sim = new Sim({ seed, ...o }), inp = makeInput();
  for (let i = 0; sim.alive && sim.ship.s < TO; i++) { botInput(sim, inp); edit?.(inp, sim); sim.step(dts(i), inp); }
  return sim;
}
const where = (sim) => sim.course.patterns.find((p) => p.s1 >= sim.stats.dist - 5)?.type;

const clocks = {
  '1/60': () => () => 1 / 60,
  '1/30': () => () => 1 / 30,
  'jittered 1/20 to 1/144': (seed) => { const r = new Rng(seed * 31 + 5); return () => 1 / r.range(20, 144); },
};
for (const [name, clock] of Object.entries(clocks)) {
  test(`the bot flies ${TO / 1000} km on ${SEEDS} seeds without one hit, frames of ${name}`, () => {
    let threads = 0, perfects = 0;
    for (let seed = 0; seed < SEEDS; seed++) {
      // No aim assist: the path itself has to be good enough.
      const sim = run(seed, clock(seed), { assist: false });
      assert.ok(sim.alive && sim.hits === 0, `seed ${seed}: ${sim.hits} hits, ${where(sim)} at ${sim.stats.dist.toFixed(0)}`);
      threads += sim.stats.threads; perfects += sim.stats.perfects;
    }
    console.log(`# ${name}: ${SEEDS} of ${SEEDS} alive, ${(threads / SEEDS).toFixed(1)} threads each, ${(100 * perfects / threads).toFixed(1)}% perfect`);
  });
}

test('it survives late starts and later laps too', () => {
  for (let seed = 0; seed < 20; seed++) for (const startSector of [1, 2, 3, 4, 5, 8]) {
    const sim = run(seed, () => 1 / 60, { startSector });
    assert.ok(sim.alive && sim.hits === 0, `seed ${seed} from sector ${startSector}: ${where(sim)} at ${sim.stats.dist}`);
  }
  for (let seed = 0; seed < 10; seed++) {
    const sim = new Sim({ seed: `far${seed}`, startSector: 10 }), inp = makeInput();
    while (sim.alive && sim.ship.s < 70000) sim.step(1 / 60, botInput(sim, inp));
    assert.ok(sim.alive && sim.hits === 0, `far ${seed}: ${where(sim)} at ${sim.stats.dist}`);
  }
});

const report = (name, d) => { d.sort((a, b) => a - b); console.log(`# ${name}: median ${d[d.length >> 1].toFixed(0)} m, longest ${d[d.length - 1].toFixed(0)} m`); };

test('doing nothing is fatal', () => {
  const d = [];
  for (let seed = 0; seed < 200; seed++) d.push(run(seed, () => 1 / 60, { edit: (i) => Object.assign(i, makeInput()) }).stats.dist);
  report('do nothing', d);
  assert.ok(d.filter((s) => s < 3000).length >= 198);
});

test('never rolling is fatal within 3 km, never levelling out within 10', () => {
  const level = [], edge = [];
  for (let seed = 0; seed < 200; seed++) {
    level.push(run(seed, () => 1 / 60, { edit: (i) => { i.flip = i.tapL = i.tapR = false; } }).stats.dist);
    edge.push(run(seed, () => 1 / 60, { edit: (i, sim) => { i.tapL = i.tapR = false; i.flip = sim.time === 0; } }).stats.dist);
  }
  report('level only', level); report('on edge only', edge);
  assert.ok(level.filter((s) => s < 3000).length >= 190, `${level.filter((s) => s < 3000).length} of 200`);
  assert.ok(edge.filter((s) => s < 10000).length >= 190, `${edge.filter((s) => s < 10000).length} of 200`);
});

test('a step costs little', () => {
  run('warm', () => 1 / 60);
  let steps = 0, worst = 0, sum = 0;
  for (let seed = 0; seed < 8; seed++) {
    const sim = new Sim({ seed: `cost${seed}` }), inp = makeInput();
    while (sim.ship.s < TO) {
      botInput(sim, inp);
      const t = performance.now(); sim.step(1 / 60, inp); const e = performance.now() - t;
      sum += e; steps++; worst = Math.max(worst, e);
    }
  }
  console.log(`# ${(sum / steps * 1000).toFixed(1)} us per step on average, worst ${worst.toFixed(2)} ms (includes building the course)`);
  assert.ok(sum / steps < 0.2, `${sum / steps} ms`);
});

test('150 km in one run: nothing piles up', () => {
  const sim = new Sim({ seed: 'long' }), inp = makeInput();
  let patterns = 0, prims = 0, path = 0;
  while (sim.alive && sim.ship.s < 150000) {
    sim.step(1 / 30, botInput(sim, inp));
    const { course } = sim;
    patterns = Math.max(patterns, course.patterns.length);
    prims = Math.max(prims, course.patterns.reduce((n, p) => n + p.prims.length, 0));
    path = Math.max(path, course.path.knots.length + course.path.turns.length);
  }
  assert.ok(sim.alive && sim.hits === 0, `${where(sim)} at ${sim.stats.dist}`);
  console.log(`# held at most ${patterns} patterns, ${prims} prims, ${path} path points`);
  assert.ok(patterns < 16 && prims < 600 && path < 160);
});
