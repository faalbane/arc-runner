// The generator: repeatable, always open along the golden path, and paced the way the design says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Course, marginAt, PATTERN_TYPES } from '../js/course.js';
import { primClearance, reachS, rollDiff } from '../js/collide.js';
import { SHIP, BOUNDS, SECTOR_LEN, speedAt, lateralMax } from '../js/config.js';

const KM = 1000;
const front = (p) => Math.min(...p.prims.map((q) => q.s - q.hs)), back = (p) => Math.max(...p.prims.map((q) => q.s + q.hs));
const make = (seed, to, o) => { const c = new Course(seed, o); c.extend(to); return c; };

test('a seed gives the same course however it is asked for', () => {
  for (const seed of [1, 77, 'daily', 4000000000]) for (const startSector of [0, 3]) {
    const from = startSector * SECTOR_LEN, end = from + 22 * KM;
    const text = JSON.stringify(make(seed, end, { startSector }).patterns), all = JSON.parse(text);
    for (const [step, lag] of [[37, 60], [900, 0], [2400, 1500], [15000, 9000]]) {
      const c = new Course(seed, { startSector }), seen = new Map();
      for (let s = from; s < end; s += step) {
        c.extend(Math.min(end, s + step)); c.prune(s - lag);
        for (const p of c.patterns) if (!seen.has(p.id)) seen.set(p.id, JSON.stringify(p));
      }
      assert.equal(seen.size, all.length);
      all.forEach((p) => assert.equal(seen.get(p.id), JSON.stringify(p)));
    }
  }
  assert.notEqual(JSON.stringify(make(1, 5 * KM).patterns), JSON.stringify(make(2, 5 * KM).patterns));
});

test('the golden path survives pruning unchanged', () => {
  const a = make('path', 20 * KM), b = make('path', 20 * KM);
  for (let s = 0; s < 20 * KM; s += 13) {
    if (s % 260 === 0) b.prune(s - 60);
    const p = a.pathAt(s), q = b.pathAt(s);
    assert.ok(p.x === q.x && p.y === q.y && p.roll === q.roll, `at ${s}`);
  }
});

// Fly the ship box along the golden path past every prim, metre by metre, and measure the least gap.
test('the golden path is clear with margin: 200 seeds, 30 km each', () => {
  let least = Infinity, checks = 0;
  const at = {};
  for (let i = 0; i < 200; i++) {
    const c = make(`clear${i}`, 30 * KM);
    assert.equal(c.dropped, 0, 'a wall lost a piece');
    for (const p of c.patterns) for (const q of p.prims) {
      const r = reachS(q);
      for (let s = q.s - r; s <= q.s + r; s += 0.25) {
        c.pathAt(s, at);
        const d = primClearance(q, s, at.x, at.y, at.roll, null, 4) - marginAt(q.s);
        checks++;
        if (d < least) least = d;
        if (d < 0) assert.fail(`seed ${i}: ${p.type} at ${q.s.toFixed(0)} is ${(-d).toFixed(2)} m inside the margin`);
      }
    }
  }
  assert.ok(checks > 1e7, `${checks} checks`);
  console.log(`# least spare room beyond the margin ${least.toFixed(3)} m over ${checks} checks`);
});

test('while the golden path turns, any roll is safe', () => {
  const at = {};
  for (let i = 0; i < 40; i++) {
    const c = make(`turn${i}`, 30 * KM);
    for (const p of c.patterns) for (const q of p.prims) {
      const r = reachS(q);
      for (let s = q.s - r; s <= q.s + r; s += 1) {
        if (!c.pathAt(s, at).turning) continue;
        for (let k = 0; k < 8; k++) assert.ok(primClearance(q, s, at.x, at.y, k * Math.PI / 8, null, 4) > 0.2, `${p.type} at ${s}`);
      }
    }
  }
});

test('the golden path stays inside what the ship can do', () => {
  const a = {}, b = {};
  let worst = 0, shortest = Infinity;
  for (let i = 0; i < 60; i++) {
    const c = make(`load${i}`, 30 * KM);
    for (let s = 0; s < 30 * KM; s += 2) {
      c.pathAt(s, a); c.pathAt(s + 1, b);
      const v = speedAt(s), load = Math.hypot(b.x - a.x, b.y - a.y) * v / lateralMax(v);
      worst = Math.max(worst, load);
      assert.ok(Math.abs(a.x) < BOUNDS.x - 4 && Math.abs(a.y) < BOUNDS.y - 3, `out of bounds at ${s}`);
    }
    for (const t of c.path.turns) {
      const eighths = Math.abs(t.r1 - t.r0) / (Math.PI / 4);
      assert.ok(Math.abs(eighths - Math.round(eighths)) < 1e-6 && eighths < 2.01, `turn of ${eighths} eighths`);
      shortest = Math.min(shortest, (t.s1 - t.s0) / speedAt(t.s0) / Math.round(eighths));
    }
  }
  console.log(`# peak sideways load ${(worst * 100).toFixed(1)}% of the ship's best, shortest turn ${shortest.toFixed(2)} s per eighth`);
  assert.ok(worst < 0.45, `load ${worst}`);
  assert.ok(shortest > 0.17, `turn time ${shortest}`);
});

test('clear zones, counts and the order of things', () => {
  let most = 0, alive = 0;
  for (let i = 0; i < 80; i++) {
    const c = make(`count${i}`, 40 * KM);
    let end = 0, id = 0, gate = -1;
    for (const p of c.patterns) {
      assert.equal(p.id, id++);
      assert.ok(PATTERN_TYPES.includes(p.type));
      assert.ok(p.prims.length > 0 && p.prims.length < 90, `${p.type} has ${p.prims.length} prims`);
      assert.ok(p.s0 >= end && p.s1 > p.s0); end = p.s1;
      most = Math.max(most, p.prims.length);
      const base = p.sector * SECTOR_LEN;
      assert.ok(front(p) >= base + 199.9 && back(p) <= base + SECTOR_LEN - 159.9, `${p.type} in a gateway`);
      assert.ok(front(p) >= p.s0 && back(p) <= p.s1);
      for (const q of p.prims) {
        assert.ok(['panel', 'greeble', 'rib', 'hazard', 'mono', 'beam', 'laser', 'rock', 'blade', 'column'].includes(q.look), q.look);
        assert.ok(['box', 'cylY', 'cylX', 'cylS', 'rock'].includes(q.shape) && ['box', 'disc'].includes(q.kind));
        assert.ok(q.tint >= 0 && q.tint <= 1 && q.hs > 0 && q.hx > 0 && q.hy > 0);
      }
      for (const g of p.gates) { assert.ok(g.id !== gate && g.halfLen > SHIP.hw && g.halfGap > SHIP.hh); gate = g.id; }
      for (const e of p.cells) assert.ok(e.s >= p.s0 && e.s <= p.s1);
    }
    assert.ok(front(c.patterns[0]) >= 260);
    const all = c.patterns.flatMap((p) => p.prims);
    for (let s = 0; s < 38 * KM; s += 500) alive = Math.max(alive, all.reduce((n, q) => n + (q.s > s && q.s < s + 1500), 0));
  }
  console.log(`# most prims in a pattern ${most}, most in any 1500 m ${alive}`);
  assert.ok(alive <= 520, `${alive} alive`);
});

test('time to react: after a wall, and between gates', () => {
  const walls = new Set(['slit', 'iris', 'corkscrew', 'knife']);
  let afterWall = Infinity, between = Infinity;
  for (let i = 0; i < 100; i++) {
    const c = make(`pace${i}`, 40 * KM);
    c.patterns.forEach((p, k) => {
      const next = c.patterns[k + 1];
      if (next && walls.has(p.type)) afterWall = Math.min(afterWall, (front(next) - back(p)) / speedAt(back(p)));
      if (p.type === 'slit' || p.type === 'iris') for (let j = 1; j < p.gates.length; j++) {
        const a = p.gates[j - 1], b = p.gates[j], thick = (g) => p.prims.find((q) => q.s === g.s).hs;
        afterWall = Math.min(afterWall, (b.s - thick(b) - a.s - thick(a)) / speedAt(a.s));
      }
      if (p.type === 'knife') return;
      const at = [...new Set(p.gates.map((g) => g.s))];
      for (let j = 1; j < at.length; j++) between = Math.min(between, (at[j] - at[j - 1]) / speedAt(at[j - 1]));
    });
  }
  console.log(`# least time after a wall ${afterWall.toFixed(2)} s, between gates ${between.toFixed(2)} s`);
  assert.ok(afterWall >= 1.2, `after a wall ${afterWall}`);
  assert.ok(between >= 0.75, `between gates ${between}`);
});

test('straight on from a slot, there is time to react', () => {
  let walls = Infinity, screw = Infinity;
  for (let i = 0; i < 60; i++) {
    const c = make(`view${i}`, 30 * KM), all = c.patterns.flatMap((p) => p.prims).sort((a, b) => (a.s - a.hs) - (b.s - b.hs));
    for (const p of c.patterns) for (const g of p.gates) {
      if (g.kind !== 'slit') continue;
      const end = Math.max(...p.prims.filter((q) => Math.abs(q.s - g.s) < 1).map((q) => q.s + q.hs)), v = speedAt(end);
      const next = all.find((q) => q.s - q.hs > end && [-1, 0, 1].some((k) => primClearance(q, q.s + k * reachS(q), g.x, g.y, g.rot) <= 0));
      if (!next) continue;
      const t = (next.s - next.hs - SHIP.hl - end) / v;
      // Inside a corkscrew the next angle is known in advance; everywhere else it comes as news.
      if (p.type === 'corkscrew' && next.s < p.s1) screw = Math.min(screw, t); else walls = Math.min(walls, t);
    }
  }
  console.log(`# from a slot to the next thing in the way: ${walls.toFixed(2)} s, inside a corkscrew ${screw.toFixed(2)} s`);
  assert.ok(walls >= 1.15 && screw >= 0.72, `${walls} ${screw}`);
});

test('never empty for long, never the same thing three times', () => {
  let longest = 0, gateway = 0;
  for (let i = 0; i < 80; i++) {
    const c = make(`dull${i}`, 40 * KM), p = c.patterns, at = {};
    for (let k = 2; k < p.length; k++) assert.ok(p[k].type !== p[k - 1].type || p[k].type !== p[k - 2].type, `${p[k].type} three times at ${p[k].s0.toFixed(0)}`);
    let last = 260;
    for (const q of p.flatMap((e) => e.prims).sort((a, b) => (a.s - a.hs) - (b.s - b.hs))) {
      c.pathAt(q.s, at);
      if (primClearance(q, q.s, at.x, at.y, 0) > 25) continue;
      const wait = (q.s - q.hs - last) / speedAt(last), through = Math.floor(q.s / SECTOR_LEN) > Math.floor(last / SECTOR_LEN);
      if (through) gateway = Math.max(gateway, wait); else longest = Math.max(longest, wait);
      last = Math.max(last, q.s + q.hs);
    }
    // Every gateway has a line of pickups leading on from it.
    for (let n = 1; n * SECTOR_LEN < 39 * KM; n++) {
      const base = n * SECTOR_LEN, line = p.flatMap((e) => e.cells).filter((e) => e.s > base && e.s < base + 200).map((e) => e.s);
      assert.ok(line.length >= 4 && line[0] < base + 60, `sector ${n}: ${line.length} cells`);
      for (let k = 1; k < line.length; k++) assert.ok(line[k] - line[k - 1] > 13.9);
    }
  }
  console.log(`# longest empty stretch ${longest.toFixed(1)} s, through a gateway ${gateway.toFixed(1)} s`);
  assert.ok(longest < 4 && gateway < 6, `${longest} ${gateway}`);
});

test('the first lesson', () => {
  for (let i = 0; i < 100; i++) {
    const p = make(`first${i}`, 3.6 * KM).patterns;
    assert.deepEqual(p.slice(0, 4).map((e) => e.type), ['blocks', 'pillars', 'slit', 'slit']);
    const [a, b] = [p[2].gates[0], p[3].gates[0]];
    assert.ok(a.rot === 0 && Math.abs(a.halfGap - 1.6) < 1e-9);
    assert.ok(Math.abs(rollDiff(b.rot, Math.PI / 2)) < 1e-9 && Math.abs(b.halfGap - 1.5) < 1e-9);
    assert.ok((front(p[3]) - back(p[2])) / speedAt(a.s) >= 3.5);
  }
});

test('a run can start in any sector', () => {
  for (const n of [1, 2, 3, 4, 5, 9]) {
    const c = make('mid', (n + 1) * SECTOR_LEN, { startSector: n });
    assert.ok(front(c.patterns[0]) >= n * SECTOR_LEN + 260);
    assert.equal(c.patterns[0].sector, n);
    assert.deepEqual([c.pathAt(n * SECTOR_LEN).x, c.pathAt(n * SECTOR_LEN).y], [0, 0]);
  }
});

test('what a course is made of', () => {
  const N = 100, count = {}, prims = {}, rolls = { 0: 0, 45: 0, 90: 0 };
  let rows = 0, slots = 0;
  for (let i = 0; i < N; i++) {
    const c = make(`mix${i}`, 30 * KM), at = new Set();
    for (const p of c.patterns) {
      count[p.type] = (count[p.type] ?? 0) + 1; prims[p.type] = (prims[p.type] ?? 0) + p.prims.length;
      for (const g of p.gates) {
        at.add(g.s);
        if (g.kind === 'slit') { slots++; rolls[Math.round(Math.abs(rollDiff(g.rot, 0)) * 180 / Math.PI)]++; }
      }
    }
    rows += at.size;
  }
  for (const t of PATTERN_TYPES) console.log(`# ${t.padEnd(10)} ${(count[t] / N / 3).toFixed(2)} per 10 km, ${(prims[t] / count[t]).toFixed(0)} prims`);
  console.log(`# gates ${(rows / N / 30).toFixed(2)} per km; slots level ${rolls[0]}, diagonal ${rolls[45]}, upright ${rolls[90]}`);
  for (const t of PATTERN_TYPES) assert.ok(count[t] > N * 0.8, `${t} is rare: ${count[t]}`);
  assert.ok(rows / N / 30 > 1.2 && rolls[45] + rolls[90] > slots * 0.6);
});
