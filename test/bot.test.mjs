// The proof that every lane can be flown to the way out, that it must be flown, and that a step is cheap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../js/sim.js';
import { botInput, makeInput } from '../js/bot.js';
import { Rng } from '../js/rng.js';
import { LANES, ESCAPE, BLAST, speedAt } from '../js/config.js';

const ALL = Array.from({ length: 2 * LANES + 1 }, (_, i) => i - LANES), KM = 1000;

// `edit` may spoil the bot's input, or the sim. Returns the finished run.
function run(seed, { to = ESCAPE, dt = () => 1 / 60, edit, ...o } = {}) {
  const sim = new Sim({ seed, ...o }), inp = makeInput();
  for (let i = 0; sim.alive && !sim.escaped && sim.ship.s < to; i++) { botInput(sim, inp); edit?.(inp, sim); sim.step(dt(i), inp); }
  return sim;
}
const where = (sim) => `${sim.course.patterns.find((p) => p.s1 >= sim.stats.dist - 5 && Math.abs(p.lane * 72 - sim.ship.x) <= 37)?.type} at ${sim.stats.dist.toFixed(0)}, lead ${sim.lead.toFixed(0)}`;
const safe = (sim, name) => assert.ok(sim.alive && sim.hits === 0, `${name}: ${sim.hits} hits, ${where(sim)}`);
// Out of reach of the fire, for tests that are about the walls.
const cold = (sim) => { sim.lead = BLAST.most; };

test('the bot escapes in every lane, with the fire behind it and the fuel it finds', () => {
  let n = 0, time = 0, least = Infinity, threads = 0, perfects = 0, danger = 0;
  for (let seed = 0; seed < 2; seed++) for (const lane of seed ? ALL.filter((k) => k % 3 === 0) : ALL) {
    // No aim assist: the path itself has to be good enough.
    const sim = run(seed, { lane, assist: false, edit: (i, m) => { least = Math.min(least, m.lead); danger += m.danger > 0; } });
    safe(sim, `seed ${seed}, lane ${lane}`); assert.ok(sim.escaped);
    n++; time += sim.time; threads += sim.stats.threads; perfects += sim.stats.perfects;
  }
  console.log(`# ${n} escapes, ${(time / n).toFixed(0)} s each, ${(threads / n).toFixed(0)} threads, ${(100 * perfects / threads).toFixed(0)}% perfect; the fire came as near as ${least.toFixed(0)} m, in danger ${(100 * danger / 60 / time).toFixed(1)}% of the time`);
});

test('every lane can be flown at a cruise, and on full boost from start to end', () => {
  for (let seed = 10; seed < 11; seed++) for (const lane of ALL) {
    if (lane % 2) safe(run(seed, { lane, assist: false, edit: (i, m) => { cold(m); i.boost = false; } }), `cruising, seed ${seed}, lane ${lane}`);
    if (lane % 2 && lane !== 7) continue;
    const sim = run(seed, { lane, assist: false, edit: (i, m) => { cold(m); m.fuel = 1; i.boost = true; } });
    safe(sim, `on full boost, seed ${seed}, lane ${lane}`);
    assert.ok(sim.stats.topSpeed > 1.49 * speedAt(ESCAPE));
  }
});

test('the frame rate does not matter, nor does the aim assist get in the way', () => {
  for (const [name, clock] of [['1/30', () => () => 1 / 30], ['1/20 to 1/144', (seed) => { const r = new Rng(seed * 31 + 5); return () => 1 / r.range(20, 144); }]]) {
    for (let seed = 0; seed < 1; seed++) for (const lane of ALL) for (const assist of [false, true]) safe(run(seed, { lane, to: 24 * KM, assist, dt: clock(seed) }), `${name}, seed ${seed}, lane ${lane}`);
  }
});

test('it survives late starts too', () => {
  for (let seed = 0; seed < 6; seed++) for (const startSector of [1, 2, 3, 4, 5, 8, 23]) {
    safe(run(seed, { startSector, lane: ALL[seed * 4 % ALL.length], to: Math.min(ESCAPE, startSector * 4 * KM + 12 * KM) }), `seed ${seed} from sector ${startSector}`);
  }
});

const report = (name, d) => { d.sort((a, b) => a - b); console.log(`# ${name}: median ${d[d.length >> 1].toFixed(0)} m, longest ${d[d.length - 1].toFixed(0)} m`); };

test('doing nothing is fatal, and so is never rolling or never levelling out', () => {
  const idle = [], level = [], edge = [];
  for (let seed = 0; seed < 100; seed++) {
    const lane = ALL[seed * 4 % ALL.length];
    idle.push(run(seed, { lane, edit: (i) => Object.assign(i, makeInput(), { px: lane * 72 }) }).stats.dist);
    level.push(run(seed, { lane, edit: (i, m) => { cold(m); i.flip = i.tapL = i.tapR = false; } }).stats.dist);
    edge.push(run(seed, { lane, edit: (i, m) => { cold(m); i.tapL = i.tapR = false; i.flip = m.time === 0; } }).stats.dist);
  }
  report('do nothing', idle); report('level only', level); report('on edge only', edge);
  assert.ok(idle.filter((s) => s < 5000).length >= 99);
  assert.ok(level.filter((s) => s < 6000).length >= 94 && edge.filter((s) => s < 16000).length >= 94);
});

test('whoever never boosts is caught, and boosting is worth it', () => {
  const t = [];
  for (let seed = 0; seed < 6; seed++) {
    const sim = run(seed, { lane: ALL[seed * 4 % ALL.length], edit: (i) => { i.boost = false; } });
    assert.ok(!sim.alive && sim.lead <= 0, 'only the fire can stop this pilot');
    t.push(sim.time);
  }
  console.log(`# without boost the fire catches up after ${Math.min(...t).toFixed(0)} to ${Math.max(...t).toFixed(0)} s`);
  assert.ok(Math.min(...t) > 85 && Math.max(...t) < 150);
});

test('a step costs little', () => {
  run('warm', { to: 40 * KM });
  let steps = 0, sum = 0; const slow = [];
  for (let seed = 0; seed < 4; seed++) {
    const sim = new Sim({ seed: `cost${seed}` }), inp = makeInput();
    while (sim.ship.s < 60 * KM && sim.alive) {
      botInput(sim, inp);
      const t = performance.now(); sim.step(1 / 60, inp); const e = performance.now() - t;
      sum += e; steps++; slow.push(e);
    }
  }
  slow.sort((a, b) => b - a);
  console.log(`# ${(sum / steps * 1000).toFixed(1)} us per step on average, one in a thousand over ${slow[Math.floor(steps / 1000)].toFixed(2)} ms, worst ${slow[0].toFixed(2)} ms (includes building the course)`);
  assert.ok(sum / steps < 0.2, `${sum / steps} ms`);
});

test('all the way in one run: nothing piles up', () => {
  // The most there is of anything in each quarter of the run.
  const most = Array.from({ length: 4 }, () => ({ patterns: 0, prims: 0, path: 0, plans: 0 }));
  const sim = run('long', { dt: () => 1 / 30, edit: (i, { course, ship }) => {
    const m = most[Math.min(3, Math.floor(ship.s / ESCAPE * 4))], up = (k, v) => { m[k] = Math.max(m[k], v); };
    up('patterns', course.patterns.length); up('prims', course.patterns.reduce((n, p) => n + p.prims.length, 0));
    up('path', course.lanes.reduce((n, l) => n + l.path.knots.length + l.path.turns.length, 0)); up('plans', course.plans.size + course.rows.size);
  } });
  safe(sim, 'long');
  console.log(`# held at most, quarter by quarter: ${most.map((m) => `${m.patterns} patterns, ${m.prims} prims, ${m.path} path points, ${m.plans} plans`).join('; ')}`);
  for (const k of Object.keys(most[0])) assert.ok(Math.max(most[2][k], most[3][k]) <= 1.25 * Math.max(most[0][k], most[1][k]), k);
  assert.ok(most.every((m) => m.patterns < 120 && m.prims < 3700 && m.path < 1500));
});
