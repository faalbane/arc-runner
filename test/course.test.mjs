// The generator: repeatable, always open along the golden path of every lane, closed where it looks closed,
// and paced the way the design says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Course, marginAt, PATTERN_TYPES } from '../js/course.js';
import { primClearance, reachS, rollDiff } from '../js/collide.js';
import { SHIP, BOUNDS, LANE, LANES, WALL_X, SECTOR_LEN, ESCAPE, speedAt, lateralMax } from '../js/config.js';
import { LAST, sectorInfo } from '../js/sectors.js';

const KM = 1000, UP = Math.PI / 2, HALF = LANE / 2, ALL = Array.from({ length: 2 * LANES + 1 }, (_, i) => i - LANES);
const front = (p) => Math.min(...p.prims.map((q) => q.s - q.hs)), back = (p) => Math.max(...p.prims.map((q) => q.s + q.hs));
const make = (seed, to, o) => { const c = new Course(seed, o); c.extend(to); return c; };
const inLane = (c, k) => c.patterns.filter((p) => p.lane === k);
const wide = (q) => (q.kind === 'disc' ? q.hx : Math.abs(q.hx * Math.cos(q.rot)) + Math.abs(q.hy * Math.sin(q.rot)));

test('a seed gives the same course however it is asked for', () => {
  for (const seed of [1, 'daily', 4000000000]) for (const startSector of [0, 3]) {
    const from = startSector * SECTOR_LEN, end = from + 16 * KM;
    const text = JSON.stringify(make(seed, end, { startSector }).patterns), all = JSON.parse(text);
    // Far ahead or just in time, all at once or two patterns per step.
    for (const [step, lag, most] of [[37, 60, Infinity], [900, 0, Infinity], [15000, 9000, Infinity], [8, 100, 2]]) {
      const c = new Course(seed, { startSector }), seen = new Map();
      for (let s = from; s < end; s += step) {
        c.extend(Math.min(end, s + step), most); c.prune(s - lag);
        for (let n = c.patterns.length; n-- > 0 && !seen.has(c.patterns[n].id);) seen.set(c.patterns[n].id, JSON.stringify(c.patterns[n]));
      }
      all.forEach((p) => assert.equal(seen.get(p.id), JSON.stringify(p), `pattern ${p.id}, step ${step}`));
    }
  }
  assert.notEqual(JSON.stringify(make(1, 5 * KM).patterns), JSON.stringify(make(2, 5 * KM).patterns));
});

test('the golden paths survive pruning unchanged', () => {
  const a = make('path', 14 * KM), b = make('path', 14 * KM);
  for (let s = 0; s < 14 * KM; s += 13) {
    if (s % 260 === 0) b.prune(s - 60);
    for (const k of ALL) {
      const p = a.pathAt(s, {}, k), q = b.pathAt(s, {}, k);
      assert.ok(p.x === q.x && p.y === q.y && p.roll === q.roll, `lane ${k} at ${s}`);
    }
  }
});

// Fly the ship box along the golden path of every lane past every prim, metre by metre, and measure the least gap.
// Prims of the lanes beside it count as well: a moving part must be home by the time it could matter.
test('every golden path is clear with margin: 24 seeds, five lanes, 30 km each', () => {
  let least = Infinity, checks = 0;
  const at = {};
  for (let i = 0; i < 24; i++) {
    const c = make(`clear${i}`, 30 * KM);
    assert.equal(c.dropped, 0, 'a wall lost a piece');
    for (const p of c.patterns) for (const k of [p.lane, p.lane - 1, p.lane + 1]) {
      if (Math.abs(k) > LANES) continue;
      const own = k === p.lane;
      for (const q of p.prims) {
        if (!own && Math.abs(q.x - k * LANE) - wide(q) > HALF + 8 && q.motion?.type !== 'spin') continue;
        const r = reachS(q);
        for (let s = q.s - r; s <= q.s + r; s += 0.25) {
          c.pathAt(s, at, k);
          const d = primClearance(q, s, at.x, at.y, at.roll, null, 4) - (own ? marginAt(q.s) : 1);
          checks++;
          if (own && d < least) least = d;
          if (d < 0) assert.fail(`seed ${i}, lane ${k}: ${p.type} of lane ${p.lane} at ${q.s.toFixed(0)} is ${(-d).toFixed(2)} m too near`);
        }
      }
    }
  }
  console.log(`# least spare room beyond the margin ${least.toFixed(3)} m over ${checks} checks`);
  assert.ok(checks > 5e6, `${checks} checks`);
});

test('while a golden path turns, any roll is safe', () => {
  const at = {};
  for (let i = 0; i < 10; i++) {
    const c = make(`turn${i}`, 30 * KM);
    for (const p of c.patterns) for (const q of p.prims) {
      const r = reachS(q);
      for (let s = q.s - r; s <= q.s + r; s += 1) {
        if (!c.pathAt(s, at, p.lane).turning) continue;
        for (let k = 0; k < 8; k++) assert.ok(primClearance(q, s, at.x, at.y, k * Math.PI / 8, null, 4) > 0.2, `${p.type} at ${s}`);
      }
    }
  }
});

test('the golden paths stay inside what the ship can do, and inside their lanes', () => {
  const a = {}, b = {};
  let worst = 0, shortest = Infinity;
  for (let i = 0; i < 14; i++) {
    const c = make(`load${i}`, 30 * KM);
    for (const k of ALL) {
      for (let s = 0; s < 30 * KM; s += 2) {
        c.pathAt(s, a, k); c.pathAt(s + 1, b, k);
        const v = speedAt(s);
        worst = Math.max(worst, Math.hypot(b.x - a.x, b.y - a.y) * v / lateralMax(v));
        assert.ok(Math.abs(a.x - k * LANE) < HALF - 17 && Math.abs(a.y) < BOUNDS.y - 5, `out of the lane at ${s}`);
      }
      for (const t of c.lanes[k + LANES].path.turns) {
        const eighths = Math.abs(t.r1 - t.r0) / (Math.PI / 4);
        assert.ok(Math.abs(eighths - Math.round(eighths)) < 1e-6 && eighths < 2.01, `turn of ${eighths} eighths`);
        shortest = Math.min(shortest, (t.s1 - t.s0) / speedAt(t.s0) / Math.round(eighths));
      }
    }
  }
  console.log(`# peak sideways load ${(worst * 100).toFixed(1)}% of the ship's best, shortest turn ${shortest.toFixed(2)} s per eighth`);
  assert.ok(worst < 0.45, `load ${worst}`);
  assert.ok(shortest > 0.17, `turn time ${shortest}`);
});

test('lanes keep to themselves, clear zones are clear, and the list is in order', () => {
  let most = 0, alive = 0;
  for (let i = 0; i < 24; i++) {
    const c = make(`count${i}`, 40 * KM), ends = ALL.map(() => 0), gates = new Set(), at = new Set();
    let id = 0, s0 = 0;
    for (const p of c.patterns) {
      const n = p.lane + LANES, base = p.sector * SECTOR_LEN;
      assert.equal(p.id, id++);
      assert.ok(p.s0 >= s0, 'the world reads the list front to back'); s0 = p.s0;
      assert.ok(PATTERN_TYPES.includes(p.type));
      assert.ok(p.prims.length > 0 && p.prims.length < 90, `${p.type} has ${p.prims.length} prims`);
      assert.ok(p.s0 >= ends[n] && p.s1 > p.s0); ends[n] = p.s1;
      most = Math.max(most, p.prims.length);
      assert.ok(front(p) >= base + 199.9 && back(p) <= base + SECTOR_LEN - 159.9, `${p.type} in a gateway`);
      assert.ok(front(p) >= p.s0 && back(p) <= p.s1);
      // The strip a lane may build in: its own 72 m, or on to the side wall.
      const lo = p.lane === -LANES ? -WALL_X - 2 : p.lane * LANE - HALF, hi = p.lane === LANES ? WALL_X + 2 : p.lane * LANE + HALF;
      for (const q of p.prims) {
        assert.ok(['panel', 'greeble', 'rib', 'hazard', 'mono', 'beam', 'laser', 'rock', 'blade', 'column'].includes(q.look), q.look);
        assert.ok(['box', 'cylY', 'cylX', 'cylS', 'rock'].includes(q.shape) && ['box', 'disc'].includes(q.kind));
        assert.ok(q.tint >= 0 && q.tint <= 1 && q.hs > 0 && q.hx > 0 && q.hy > 0);
        assert.ok(q.x - wide(q) > lo - 0.02 && q.x + wide(q) < hi + 0.02, `${p.type} of lane ${p.lane} reaches ${q.x - wide(q)} .. ${q.x + wide(q)}`);
      }
      for (const g of p.gates) { assert.ok(!gates.has(g.id) && g.lane === p.lane && g.halfLen > SHIP.hw && g.halfGap > SHIP.hh); gates.add(g.id); }
      for (const e of p.cells) { assert.ok(e.s >= p.s0 && e.s <= p.s1 + 0.05 && !at.has(e.s), 'no two cells at one distance'); at.add(e.s); }
    }
    assert.ok(front(c.patterns[0]) >= 300);
    const all = c.patterns.flatMap((p) => p.prims);
    for (let s = 0; s < 38 * KM; s += 500) alive = Math.max(alive, all.reduce((n, q) => n + (q.s > s && q.s < s + 1500), 0));
  }
  console.log(`# most prims in a pattern ${most}, most in any 1500 m of the hall ${alive}`);
  assert.ok(alive <= 760, `${alive} alive`);
});

test('bulkheads cross the whole hall, and a wall has no hole but its slot', () => {
  let walls = 0, choice = 0, pairs = 0;
  for (let i = 0; i < 3; i++) {
    const c = make(`wall${i}`, 40 * KM), rows = new Map();
    for (const p of c.patterns) for (const g of p.gates) {
      if (g.kind !== 'slit') continue;
      const cx = p.lane * LANE, prims = p.prims.filter((q) => Math.abs(q.s - g.s) < 0.01);
      if (p.type === 'bulkhead') { if (!rows.has(g.s)) rows.set(g.s, []); rows.get(g.s).push([p.lane, g]); }
      const lo = p.lane === -LANES ? -BOUNDS.x - 2 : cx - HALF + 0.03, hi = p.lane === LANES ? BOUNDS.x + 2 : cx + HALF - 0.03, co = Math.cos(g.rot), si = Math.sin(g.rot);
      for (let x = lo; x <= hi; x += 0.6) for (let y = -22; y <= 22; y += 0.6) {
        const u = Math.abs((x - g.x) * co + (y - g.y) * si), v = Math.abs((y - g.y) * co - (x - g.x) * si);
        if (u < g.halfLen + 0.01 && v < g.halfGap + 0.01) continue;
        assert.ok(prims.some((q) => primClearance(q, g.s, x, y, 0, null, 1, 0, 0) <= 0), `${p.type} in lane ${p.lane} at ${g.s.toFixed(0)}: a hole at ${(x - g.x).toFixed(1)}, ${(y - g.y).toFixed(1)}`);
      }
      walls++;
    }
    for (const row of rows.values()) {
      assert.deepEqual(row.map((e) => e[0]).sort((a, b) => a - b), ALL, 'one slot in every lane');
      row.sort((a, b) => a[0] - b[0]);
      for (let k = 1; k < row.length; k++) { pairs++; choice += Math.abs(rollDiff(row[k][1].rot, row[k - 1][1].rot)) > 0.1; }
    }
    for (let n = 0; n < 9; n++) { const in_ = [...rows.keys()].filter((s) => Math.floor(s / SECTOR_LEN) === n).length; assert.ok(in_ >= 2 && in_ <= 4, `${in_} in sector ${n}`); }
  }
  console.log(`# ${walls} walls without a leak; next door the slot is another way round in ${(100 * choice / pairs).toFixed(0)}% of bulkheads`);
  assert.ok(choice > 0.7 * pairs);
});

test('a level wing never fits a slot that stands upright', () => {
  for (let i = 0; i < 20; i++) for (const p of make(`fit${i}`, 40 * KM).patterns) for (const g of p.gates) {
    if (p.type !== 'rotor' && Math.abs(rollDiff(g.rot, 0)) > 1.5) assert.ok(g.halfGap < SHIP.hw, `${p.type} at ${g.s.toFixed(0)}: ${g.halfGap}`);
  }
});

test('time to react: after a wall, and between gates', () => {
  const walls = new Set(['slit', 'iris', 'corkscrew', 'knife', 'bulkhead']);
  let afterWall = Infinity, between = Infinity;
  for (let i = 0; i < 24; i++) {
    const c = make(`pace${i}`, 60 * KM);
    for (const k of ALL) inLane(c, k).forEach((p, n, list) => {
      const next = list[n + 1];
      if (next && walls.has(p.type)) afterWall = Math.min(afterWall, (front(next) - back(p)) / speedAt(back(p)));
      if (['slit', 'iris', 'bulkhead'].includes(p.type)) for (let j = 1; j < p.gates.length; j++) {
        const a = p.gates[j - 1], b = p.gates[j], thick = (g) => Math.max(...p.prims.filter((q) => q.s === g.s).map((q) => q.hs));
        afterWall = Math.min(afterWall, (b.s - thick(b) - a.s - thick(a)) / speedAt(a.s));
      }
      if (p.type === 'knife') return;
      const at = [...new Set(p.gates.map((g) => g.s))];
      for (let j = 1; j < at.length; j++) between = Math.min(between, (at[j] - at[j - 1]) / speedAt(at[j - 1]));
    });
  }
  console.log(`# least time after a wall ${afterWall.toFixed(2)} s, between gates ${between.toFixed(2)} s`);
  assert.ok(afterWall >= 1.0, `after a wall ${afterWall}`);
  assert.ok(between >= 0.72, `between gates ${between}`);
});

test('straight on from a slot, there is time to react', () => {
  let walls = Infinity, screw = Infinity;
  for (let i = 0; i < 12; i++) {
    const c = make(`view${i}`, 40 * KM);
    for (const k of ALL) {
      const mine = inLane(c, k), all = mine.flatMap((p) => p.prims).sort((a, b) => (a.s - a.hs) - (b.s - b.hs));
      for (const p of mine) for (const g of p.gates) {
        if (g.kind !== 'slit') continue;
        const end = Math.max(...p.prims.filter((q) => Math.abs(q.s - g.s) < 1).map((q) => q.s + q.hs)), v = speedAt(end);
        const next = all.find((q) => q.s - q.hs > end && [-1, 0, 1].some((n) => primClearance(q, q.s + n * reachS(q), g.x, g.y, g.rot) <= 0));
        if (!next) continue;
        const t = (next.s - next.hs - SHIP.hl - end) / v;
        // Inside a corkscrew the next angle is known in advance; everywhere else it comes as news.
        if (p.type === 'corkscrew' && next.s < p.s1) screw = Math.min(screw, t); else walls = Math.min(walls, t);
      }
    }
  }
  console.log(`# from a slot to the next thing in the way: ${walls.toFixed(2)} s, inside a corkscrew ${screw.toFixed(2)} s`);
  assert.ok(walls >= 1.0 && screw >= 0.7, `${walls} ${screw}`);
});

test('never empty for long, never the same thing three times, and next door is something else', () => {
  let longest = 0, gateway = 0, same = 0, beside = 0;
  for (let i = 0; i < 16; i++) {
    const c = make(`dull${i}`, 60 * KM), at = {};
    for (const k of ALL) {
      const p = inLane(c, k), own = p.filter((e) => e.type !== 'bulkhead');
      for (let n = 2; n < own.length; n++) assert.ok(own[n].type !== own[n - 1].type || own[n].type !== own[n - 2].type, `${own[n].type} three times at ${own[n].s0.toFixed(0)}`);
      let last = 300;
      for (const q of p.flatMap((e) => e.prims).sort((a, b) => (a.s - a.hs) - (b.s - b.hs))) {
        c.pathAt(q.s, at, k);
        if (primClearance(q, q.s, at.x, at.y, 0) > 25) continue;
        const wait = (q.s - q.hs - last) / speedAt(last), through = Math.floor(q.s / SECTOR_LEN) > Math.floor(last / SECTOR_LEN);
        if (through) gateway = Math.max(gateway, wait); else longest = Math.max(longest, wait);
        last = Math.max(last, q.s + q.hs);
      }
      // Every gateway has a line of pickups leading on from it.
      for (let n = 1; n < 14; n++) {
        const base = n * SECTOR_LEN, line = p.flatMap((e) => e.cells).filter((e) => e.s > base && e.s < base + 200).map((e) => e.s);
        assert.ok(line.length >= 4 && line[0] < base + 60, `sector ${n}: ${line.length} cells`);
        for (let j = 1; j < line.length; j++) assert.ok(line[j] - line[j - 1] > 13.9);
      }
      if (k < LANES) for (const a of own) for (const b of inLane(c, k + 1)) {
        if (b.type === 'bulkhead' || b.s0 > a.s1 || b.s1 < a.s0) continue;
        beside++; same += a.type === b.type;
      }
    }
  }
  console.log(`# longest empty stretch ${longest.toFixed(1)} s, through a gateway ${gateway.toFixed(1)} s; lanes side by side look the same ${(100 * same / beside).toFixed(0)}% of the time`);
  assert.ok(longest < 6.5 && gateway < 8, `${longest} ${gateway}`);
  assert.ok(same < 0.12 * beside);
});

// Nobody may find a line through the hall that is simply empty: not between two lanes, not along the side wall.
test('no way straight on, wherever you fly and however you hold the ship', () => {
  const far = [];
  for (let i = 0; i < 6; i++) {
    const c = make(`line${i}`, 16 * KM), all = c.patterns.flatMap((p) => p.prims).sort((a, b) => a.s - b.s);
    for (let x = -BOUNDS.x; x <= BOUNDS.x; x += 4) for (const y of [-BOUNDS.y, -5, 0, 5, BOUNDS.y]) for (const roll of [0, UP / 2, UP]) {
      const hit = all.find((q) => Math.abs(q.x - x) < q.hx + q.hy + 2 && primClearance(q, q.s, x, y, roll, null, 1) <= 0);
      far.push(hit ? hit.s : 16 * KM);
    }
  }
  far.sort((a, b) => a - b);
  console.log(`# straight on: median ${far[far.length >> 1].toFixed(0)} m, longest ${far.at(-1).toFixed(0)} m of ${far.length} lines`);
  assert.ok(far[far.length >> 1] < 2 * KM && far.at(-1) < 10 * KM, `${far.at(-1)}`);
});

test('the first lessons, in every lane', () => {
  for (let i = 0; i < 40; i++) {
    const c = make(`first${i}`, 3.9 * KM);
    for (const k of ALL) {
      const p = inLane(c, k), types = p.map((e) => e.type), first = types.indexOf('bulkhead'), v = speedAt(p[first].s0);
      assert.ok(first >= 1 && types[first + 1] === 'bulkhead' && types.length > first + 2, types.join(' '));
      for (const t of types) assert.ok(['blocks', 'pillars', 'beams', 'lasers', 'bulkhead'].includes(t));
      const [a, b] = [p[first].gates[0], p[first + 1].gates[0]];
      assert.ok(a.rot === 0 && Math.abs(a.halfGap - 1.4) < 1e-9, 'the first slot is level and roomy');
      assert.ok(Math.abs(rollDiff(b.rot, UP)) < 1e-9 && Math.abs(b.halfGap - 1.24) < 1e-9, 'the second stands upright');
      assert.ok((front(p[first + 1]) - back(p[first])) / v >= 3.2);
      // Nothing narrow before that, and time to look around at the start.
      for (const e of p.slice(0, first)) assert.equal(e.gates.length, 0);
      assert.ok(front(p[0]) > 420);
    }
    assert.ok(new Set(ALL.map((k) => inLane(c, k)[0].type)).size >= 3, 'the choice shows at once');
  }
});

test('the way out', () => {
  assert.equal(sectorInfo(LAST).def.id, 'breach'); assert.equal((LAST + 1) * SECTOR_LEN, ESCAPE);
  assert.equal(sectorInfo(0).def.id, 'heart');
  for (let i = 0; i < 6; i++) {
    const c = new Course(`out${i}`, { startSector: LAST - 1 });
    c.extend(ESCAPE + 5 * KM); c.extend(ESCAPE + 9 * KM);
    let last = 0;
    for (const p of c.patterns) for (const q of p.prims) last = Math.max(last, q.s + q.hs);
    assert.ok(last <= ESCAPE - 299.9 && last > ESCAPE - 2500, `the last thing in the way is at ${last}`);
    for (const k of ALL) { const p = c.pathAt(ESCAPE + 1000, {}, k); assert.ok(Math.abs(p.x - k * LANE) < HALF); }
  }
});

test('a run can start in any sector', () => {
  for (const n of [1, 2, 3, 4, 5, 9, LAST]) {
    const c = make('mid', (n + 1) * SECTOR_LEN, { startSector: n });
    assert.ok(front(c.patterns[0]) >= n * SECTOR_LEN + 300);
    assert.equal(c.patterns[0].sector, n);
    for (const k of ALL) assert.deepEqual([c.pathAt(n * SECTOR_LEN, {}, k).x, c.pathAt(n * SECTOR_LEN, {}, k).y], [k * LANE, 0]);
  }
});

test('what a course is made of', () => {
  const N = 16, count = {}, prims = {}, rolls = { 0: 0, 45: 0, 90: 0 };
  let rows = 0, slots = 0;
  for (let i = 0; i < N; i++) {
    const c = make(`mix${i}`, 50 * KM), at = new Set();
    for (const p of c.patterns) {
      count[p.type] = (count[p.type] ?? 0) + 1; prims[p.type] = (prims[p.type] ?? 0) + p.prims.length;
      for (const g of p.gates) {
        at.add(`${p.lane}/${g.s}`);
        if (g.kind === 'slit') { slots++; rolls[Math.round(Math.abs(rollDiff(g.rot, 0)) * 180 / Math.PI)]++; }
      }
    }
    rows += at.size;
  }
  const km = N * 50 * ALL.length;
  for (const t of PATTERN_TYPES) console.log(`# ${t.padEnd(10)} ${(10 * count[t] / km).toFixed(2)} per 10 km of a lane, ${(prims[t] / count[t]).toFixed(0)} prims`);
  console.log(`# gates ${(rows / km).toFixed(2)} per km; slots level ${rolls[0]}, diagonal ${rolls[45]}, upright ${rolls[90]}`);
  for (const t of PATTERN_TYPES) assert.ok(count[t] > 0.02 * km, `${t} is rare: ${count[t]}`);
  assert.ok(rows / km > 1.2 && rolls[45] + rolls[90] > slots * 0.6);
});
