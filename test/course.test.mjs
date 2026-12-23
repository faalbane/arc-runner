// The generator: repeatable, always open along the golden path of every lane, closed where it looks closed, with a
// choice of ways through every wall, never quiet anywhere, and paced the way the design says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Course, marginAt, PATTERN_TYPES } from '../js/course.js';
import { primClearance, reachS, rollDiff } from '../js/collide.js';
import { SHIP, BOUNDS, LANE, LANES, BAY, WALL_X, SECTOR_LEN, ESCAPE, STEER, speedAt, lateralMax } from '../js/config.js';
import { LAST, sectorInfo } from '../js/sectors.js';

const KM = 1000, UP = Math.PI / 2, HALF = LANE / 2, ALL = Array.from({ length: 2 * LANES + 1 }, (_, i) => i - LANES), OUT = 1700;
const front = (p) => Math.min(...p.prims.map((q) => q.s - q.hs)), back = (p) => Math.max(...p.prims.map((q) => q.s + q.hs));
const make = (seed, to, o) => { const c = new Course(seed, o); c.extend(to); return c; };
const inLane = (c, k) => c.patterns.filter((p) => p.lane === k);
const wide = (q) => (q.kind === 'disc' ? q.hx : Math.abs(q.hx * Math.cos(q.rot)) + Math.abs(q.hy * Math.sin(q.rot)));
const arcade = (p) => p.type === 'arcade';
const WALLS = new Set(['slit', 'iris', 'corkscrew', 'bulkhead']);
// The walls of a pattern: gates at one distance, and what they are cut into.
const walls = (p) => [...new Set(p.gates.map((g) => g.s))].map((s) => ({ s, gates: p.gates.filter((g) => g.s === s), prims: p.prims.filter((q) => q.gate && Math.abs(q.s - s) < 0.01) }));
const deep = (w) => Math.max(...w.prims.map((q) => q.hs));

test('a seed gives the same course however it is asked for', () => {
  for (const seed of [1, 'daily']) for (const startSector of [0, 3]) {
    const from = startSector * SECTOR_LEN, end = from + 9 * KM;
    const text = JSON.stringify(make(seed, end, { startSector }).patterns), all = JSON.parse(text);
    // Far ahead or just in time, all at once or one pattern per step.
    for (const [step, lag, most] of [[37, 60, Infinity], [900, 0, Infinity], [15000, 9000, Infinity], [8, 100, 1]]) {
      const c = new Course(seed, { startSector }), seen = new Map();
      for (let s = from; s < end; s += step) {
        c.extend(Math.min(end, s + step), most); c.prune(s - lag);
        for (let n = c.patterns.length; n-- > 0 && !seen.has(c.patterns[n].id);) seen.set(c.patterns[n].id, JSON.stringify(c.patterns[n]));
      }
      if (most === 1) c.extend(end);
      for (const p of c.patterns) seen.set(p.id, JSON.stringify(p));
      all.forEach((p) => assert.equal(seen.get(p.id), JSON.stringify(p), `pattern ${p.id}, step ${step}`));
    }
  }
  assert.notEqual(JSON.stringify(make(1, 5 * KM).patterns), JSON.stringify(make(2, 5 * KM).patterns));
});

test('the golden paths survive pruning unchanged', () => {
  const a = make('path', 10 * KM), b = make('path', 10 * KM);
  for (let s = 0; s < 10 * KM; s += 13) {
    if (s % 260 === 0) b.prune(s - 60);
    for (const k of ALL) {
      const p = a.pathAt(s, {}, k), q = b.pathAt(s, {}, k);
      assert.ok(p.x === q.x && p.y === q.y && p.roll === q.roll, `lane ${k} at ${s}`);
    }
  }
});

// Fly the ship box along the golden path of every lane past every prim, metre by metre, and measure the least gap.
// Prims of the lanes beside it count as well: a moving part must be home by the time it could matter.
test('every golden path is clear with margin: 7 seeds, fifteen lanes, 30 km each', () => {
  let least = Infinity, checks = 0;
  const at = {};
  for (let i = 0; i < 7; i++) {
    const c = make(`clear${i}`, 30 * KM);
    assert.equal(c.dropped, 0, 'a wall lost a piece');
    for (const p of c.patterns) for (let k = Math.max(-LANES, Math.ceil(p.lane - 1)); k <= Math.min(LANES, p.lane + 1); k++) {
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
  for (let i = 0; i < 3; i++) {
    const c = make(`turn${i}`, 30 * KM);
    for (const p of c.patterns) for (const q of arcade(p) ? [] : p.prims) {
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
  let worst = 0, shortest = Infinity, side = 0;
  for (let i = 0; i < 5; i++) {
    const c = make(`load${i}`, 30 * KM);
    for (const k of ALL) {
      for (let s = 0; s < 30 * KM; s += 2) {
        c.pathAt(s, a, k); c.pathAt(s + 1, b, k);
        const v = speedAt(s);
        worst = Math.max(worst, Math.hypot(b.x - a.x, b.y - a.y) * v / lateralMax(v)); side = Math.max(side, Math.abs(a.x - k * LANE));
        assert.ok(Math.abs(a.x - k * LANE) < HALF - 8 && Math.abs(a.y) < BOUNDS.y - 4, `out of the lane at ${s}`);
      }
      for (const t of c.lanes[k + LANES].path.turns) {
        const eighths = Math.abs(t.r1 - t.r0) / (Math.PI / 4);
        assert.ok(Math.abs(eighths - Math.round(eighths)) < 1e-6 && eighths < 2.01, `turn of ${eighths} eighths`);
        shortest = Math.min(shortest, (t.s1 - t.s0) / speedAt(t.s0) / Math.round(eighths));
      }
    }
  }
  console.log(`# peak sideways load ${(worst * 100).toFixed(1)}% of the ship's best, up to ${side.toFixed(0)} m from the middle of a lane, shortest turn ${shortest.toFixed(2)} s per eighth`);
  assert.ok(worst < 0.45, `load ${worst}`);
  assert.ok(shortest > 0.17, `turn time ${shortest}`);
});

test('lanes keep to themselves, clear zones are clear, and the list is in order', () => {
  let most = 0, alive = 0;
  for (let i = 0; i < 6; i++) {
    const c = make(`count${i}`, 40 * KM), ends = new Map(), gates = new Set();
    let id = 0, s0 = 0;
    for (const p of c.patterns) {
      const base = p.sector * SECTOR_LEN;
      assert.equal(p.id, id++);
      assert.ok(p.s0 >= s0, 'the world reads the list front to back'); s0 = p.s0;
      assert.ok(PATTERN_TYPES.includes(p.type));
      assert.ok(p.prims.length > 0 && p.prims.length < 90, `${p.type} has ${p.prims.length} prims`);
      assert.ok(p.s0 >= (ends.get(p.lane) ?? 0) && p.s1 > p.s0); ends.set(p.lane, p.s1);
      most = Math.max(most, p.prims.length);
      assert.ok(front(p) >= base + 199.9 && back(p) <= base + SECTOR_LEN - 159.9, `${p.type} in a gateway`);
      assert.ok(front(p) >= p.s0 && back(p) <= p.s1);
      // The strip a lane may build in: its own 72 m, or on to the side wall. A column between two bays takes a little of both.
      const lo = arcade(p) ? p.lane * LANE - 10 : p.lane === -LANES ? -WALL_X - 2 : p.lane * LANE - HALF, hi = arcade(p) ? p.lane * LANE + 10 : p.lane === LANES ? WALL_X + 2 : p.lane * LANE + HALF;
      for (const q of p.prims) {
        assert.ok(['panel', 'greeble', 'rib', 'hazard', 'mono', 'beam', 'laser', 'rock', 'blade', 'column'].includes(q.look), q.look);
        assert.ok(['box', 'cylY', 'cylX', 'cylS', 'rock'].includes(q.shape) && ['box', 'disc'].includes(q.kind));
        assert.ok(q.tint >= 0 && q.tint <= 1 && q.hs > 0 && q.hx > 0 && q.hy > 0);
        assert.ok(q.x - wide(q) > lo - 0.02 && q.x + wide(q) < hi + 0.02, `${p.type} of lane ${p.lane} reaches ${q.x - wide(q)} .. ${q.x + wide(q)}`);
      }
      for (const g of p.gates) {
        assert.ok(!gates.has(g.id) && g.lane === p.lane && g.halfLen > SHIP.hw && g.halfGap > SHIP.hh); gates.add(g.id);
        assert.ok(['window', 'slit', 'gap'].includes(g.kind) && [0, 1, 2].includes(g.worth) && (g.worth === 0) === (g.kind === 'window'));
        assert.ok(g.worth || g.halfGap > 1.3 && Math.abs(rollDiff(g.rot, 0)) < 1e-9, `a window of ${g.halfGap}`);
      }
      for (const e of p.cells) assert.ok(e.s >= p.s0 && e.s <= p.s1 + 0.05);
    }
    assert.ok(front(c.patterns[0]) >= 300);
    const all = c.patterns.flatMap((p) => p.prims);
    for (let s = 0; s < 38 * KM; s += 500) alive = Math.max(alive, all.reduce((n, q) => n + (q.s > s && q.s < s + 1500), 0));
  }
  console.log(`# most prims in a pattern ${most}, most in any 1500 m of the hall ${alive}`);
  assert.ok(alive <= 2700, `${alive} alive`);
});

// ------------------------------------------------------------------------------------ a choice in every wall

test('a wall has two ways or more in every lane, of different kinds, and no hole that is not one of them', () => {
  let count = 0, ways = 0, turned = 0, across = 0, angles = 0, wall0 = 0; const kinds = {}, gaps = [];
  for (let i = 0; i < 2; i++) {
    const c = make(`wall${i}`, 40 * KM), rows = new Map();
    for (const p of c.patterns) for (const w of WALLS.has(p.type) || p.gates.length ? walls(p) : []) {
      if (p.type === 'knife') { assert.equal(w.gates.length, 2, 'a second way past the crack'); continue; }
      assert.ok(w.gates.length >= 2, `${p.type} of lane ${p.lane} at ${w.s.toFixed(0)}: ${w.gates.length} way`);
      if (p.type === 'bulkhead') { if (!rows.has(w.s)) rows.set(w.s, []); rows.get(w.s).push(...w.gates); }
      if (WALLS.has(p.type)) {
        count++; ways += w.gates.length; assert.ok(w.gates.length <= 5, `${w.gates.length} ways`);
        for (const g of w.gates) { const k = g.worth === 2 ? 'needle' : g.kind === 'window' ? 'window' : ['level', 'slant', 'upright'][Math.round(Math.abs(rollDiff(g.rot, 0)) / (UP / 2))]; kinds[k] = (kinds[k] ?? 0) + 1; }
        assert.ok(new Set(w.gates.map((g) => `${g.kind}${Math.round(rollDiff(g.rot, 0) * 8)}`)).size >= 2, `${p.type} at ${w.s.toFixed(0)}: all the same`);
      }
      // Wheels and rams are open where they are open; everything else is shut but for its gates.
      if (p.type === 'rotor' || p.type === 'pistons') continue;
      const lo = p.lane === -LANES ? -BOUNDS.x - 1 : p.lane * LANE - HALF + 0.03, hi = p.lane === LANES ? BOUNDS.x + 1 : p.lane * LANE + HALF - 0.03;
      for (let x = lo; x <= hi; x += 0.6) for (let y = -15; y <= 15; y += 0.6) {
        if (w.gates.some((g) => { const co = Math.cos(g.rot), si = Math.sin(g.rot); return Math.abs((x - g.x) * co + (y - g.y) * si) < g.halfLen + (g.kind === 'gap' ? 1.8 : 0.01) && Math.abs((y - g.y) * co - (x - g.x) * si) < g.halfGap + 0.07; })) continue;
        if (w.prims.some((q) => primClearance(q, w.s, x, y, 0, null, 1, 0, 0) <= 0.001)) continue;
        // A chink is no hole: the ship has to fit, at some roll.
        for (let k = 0; k < 4; k++) assert.ok(w.prims.some((q) => primClearance(q, w.s, x, y, k * UP / 2, null, 1) <= 0), `${p.type} in lane ${p.lane} at ${w.s.toFixed(0)}: a hole at ${(x - p.lane * LANE).toFixed(1)}, ${y.toFixed(1)}`);
      }
    }
    for (const [s, row] of rows) {
      across++; row.sort((a, b) => a.x - b.x);
      assert.deepEqual([...new Set(row.map((g) => g.lane))], ALL, 'every lane has its openings');
      for (let k = 1; k < row.length; k++) gaps.push(row[k].x - row[k - 1].x);
      gaps.push(2 * (row[0].x + BOUNDS.x), 2 * (BOUNDS.x - row.at(-1).x));
      const steep = row.every((g) => Math.abs(rollDiff(g.rot, 0)) > 0.7 && g.worth);
      if (s > SECTOR_LEN) { wall0++; turned += steep; }
      if (steep) for (const k of ALL) { angles++; assert.ok(new Set(row.filter((g) => g.lane === k).map((g) => Math.round(rollDiff(g.rot, 0) * 8))).size >= 2, 'two angles to choose from'); }
    }
    for (let n = 0; n < 9; n++) { const in_ = [...rows.keys()].filter((s) => Math.floor(s / SECTOR_LEN) === n).length; assert.ok(in_ >= 2 && in_ <= 4, `${in_} in sector ${n}`); }
  }
  gaps.sort((a, b) => a - b);
  console.log(`# ${count} walls without a leak, ${(ways / count).toFixed(2)} ways each: ${JSON.stringify(kinds)}`);
  console.log(`# ${across} bulkheads: ${(100 * turned / wall0).toFixed(0)}% leave a level ship no way; from any place the next opening is at most ${(gaps.at(-1) / 2).toFixed(0)} m to the side, 19 times in 20 under ${(gaps[Math.floor(gaps.length * 0.95)] / 2).toFixed(0)} m, half the time under ${(gaps[gaps.length >> 1] / 2).toFixed(0)} m`);
  assert.ok(turned > 0.15 * wall0 && turned < 0.55 * wall0 && angles > 30);
  assert.ok(gaps.at(-1) / 2 < 29 && gaps[Math.floor(gaps.length * 0.95)] / 2 < 20, `${gaps.at(-1) / 2} m`);
});

test('a level wing never fits a turned slot, not even a slanted one', () => {
  for (let i = 0; i < 5; i++) for (const p of make(`fit${i}`, 40 * KM).patterns) for (const g of p.gates) {
    if (g.worth && Math.abs(rollDiff(g.rot, 0)) > 0.7) assert.ok(g.halfGap < (Math.abs(rollDiff(g.rot, 0)) > 1.5 ? SHIP.hw + 0.001 : Math.SQRT1_2 * (SHIP.hw + SHIP.hh)) || p.type === 'lasers', `${p.type} at ${g.s.toFixed(0)}: ${g.halfGap}`);
  }
});

// Not only the golden one: every opening lets the ship through at the roll it shows, in its middle and off it.
test('every opening is a real one', () => {
  let n = 0, tight = Infinity; const at = {};
  for (let i = 0; i < 4; i++) {
    const c = make(`real${i}`, 40 * KM), all = c.patterns.flatMap((p) => p.prims.map((q) => ({ q, r: wide(q) + 2 + (q.motion ? 25 : 0) }))).sort((a, b) => a.q.s - b.q.s);
    let from = 0;
    for (const p of c.patterns) for (const g of p.gates) {
      const thick = 6, co = Math.cos(g.rot), si = Math.sin(g.rot);
      while (from < all.length && all[from].q.s < p.s0 - 300) from++;
      const near = []; for (let k = from; k < all.length && all[k].q.s < p.s1 + 300; k++) { const { q, r } = all[k]; if (Math.abs(q.s - g.s) < q.hs + SHIP.hl + thick && Math.abs(q.x - g.x) < r + Math.min(g.halfLen, 16) + 3) near.push(q); }
      // A little to each side too: what looks like a hole is one. Along a crack, or in a wheel, the bars and blades are the pilot's business.
      const loose = p.type === 'rotor' || p.type === 'knife' || p.type === 'pistons', U = loose ? 0 : Math.min(g.halfLen - SHIP.hw, 3) * 0.5, V = loose ? 0 : (g.halfGap - (g.worth ? SHIP.hh : SHIP.hw)) * 0.5;
      for (const [u, v] of loose ? [[0, 0]] : [[0, 0], [U, V], [-U, -V], [U, -V], [-U, V]]) {
        at.x = g.x + u * co - v * si; at.y = g.y + u * si + v * co;
        for (let s = g.s - thick; s <= g.s + thick; s += 0.5) for (const q of near) {
          if (Math.abs(q.s - s) > reachS(q)) continue;
          const d = primClearance(q, s, at.x, at.y, g.rot, null, 3);
          if (u === 0 && d < tight) tight = d;
          assert.ok(d > 0.02, `${p.type} of lane ${p.lane} at ${g.s.toFixed(0)}: ${g.kind} at ${(g.x - p.lane * LANE).toFixed(1)}, ${g.y.toFixed(1)} is shut (${q.look}, ${d.toFixed(2)})`);
        }
      }
      n++;
    }
  }
  console.log(`# ${n} openings, all open; least air in the middle of one ${tight.toFixed(2)} m`);
});

test('from every opening there is time to spare for one of the next wall, turn and all', () => {
  let worst = 0, n = 0;
  for (let i = 0; i < 6; i++) {
    const c = make(`next${i}`, 60 * KM), at = new Map();
    for (const p of c.patterns) if (WALLS.has(p.type)) for (const w of walls(p)) { const list = at.get(p.lane) ?? []; list.push(w); at.set(p.lane, list); }
    for (const k of ALL) for (let j = 1; j < at.get(k).length; j++) {
      const [a, b] = [at.get(k)[j - 1], at.get(k)[j]], v = 1.5 * speedAt(a.s), time = (b.s - deep(b) - a.s - deep(a) - 2 * SHIP.hl) / v;   // on full boost
      if (time > 2) continue;
      for (const g of a.gates) {
        const need = Math.min(...b.gates.map((h) => {
          const co = Math.cos(h.rot), si = Math.sin(h.rot), dx = h.x - g.x, dy = h.y - g.y, u = Math.max(0, Math.abs(dx * co + dy * si) - Math.max(0, h.halfLen - SHIP.hw - 0.3)), z = Math.max(0, Math.abs(dy * co - dx * si) - (h.worth ? 0 : h.halfGap - SHIP.hw));
          // Moving and turning go on at the same time; a wing on its way round needs a clear moment.
          return Math.max(Math.hypot(u, z) / lateralMax(v) + 3 * STEER.tau, h.worth ? 0.25 * Math.round(Math.abs(rollDiff(h.rot, g.rot)) / (UP / 2)) : 0);
        }));
        worst = Math.max(worst, need / time); n++;
      }
    }
  }
  console.log(`# ${n} openings with another wall close behind: the hardest move takes ${(100 * worst).toFixed(0)}% of the time there is on full boost`);
  assert.ok(n > 500 && worst < 0.85, `${worst}`);
});

// As the camera sees it: 10 m behind the ship and 1.8 m above, with the angle of view of main.js at that speed.
test('two seconds before a wall at least two of its openings can be seen, wherever in the lane the ship is', () => {
  let n = 0, clear = 0, late = 0; const least = [];
  for (let i = 0; i < 3; i++) {
    const c = make(`see${i}`, 40 * KM);
    for (const k of ALL) {
      const mine = c.patterns.filter((p) => Math.abs(p.lane - k) <= 1), lane = inLane(c, k);
      for (const p of lane) for (const w of WALLS.has(p.type) ? walls(p) : []) {
        const v = speedAt(w.s), before = lane.flatMap((q) => (WALLS.has(q.type) || q.type === 'knife' ? q.prims : [])).filter((q) => q.gate && q.s + q.hs < w.s - deep(w) - 1).reduce((m, q) => Math.max(m, q.s + q.hs), 0);
        // Out of the last wall, if that comes later: nobody can see through it.
        const s = Math.max(w.s - deep(w) - 2 * v, before + 12); if (s > w.s - deep(w) - 2 * v) late++;
        const t = Math.tan((64 + 17 * Math.min(1, (v - 60) / 200)) * Math.PI / 360), near = mine.flatMap((q) => q.prims).filter((q) => q.s - q.hs > s && q.s + q.hs < w.s - deep(w) - 0.5);
        // Among the columns along the wall and between the bays there is no view, and no place to be.
        const lo = k * LANE - ([-LANES, 3, -2].includes(k) ? 29 : 33), hi = k * LANE + ([LANES, 2, -3].includes(k) ? 29 : 33);
        for (let x = lo; x <= hi; x += (hi - lo) / 6) for (const y of [-9, 0, 9]) {
          const cam = { s: s - 10, x, y: y + 1.8 };
          let seen = 0;
          for (const g of w.gates) {
            const D = w.s - deep(w) - cam.s, gx = g.x - cam.x, gy = g.y - cam.y;
            // On a wide screen, and on a phone held upright, where the view is at least 56 degrees across.
            if (Math.abs(gy) > D * t || Math.abs(gx) > D * Math.tan(28 * Math.PI / 180)) continue;
            // Any of three points of it in plain view will do.
            const co = Math.cos(g.rot), si = Math.sin(g.rot), e = Math.min(g.halfLen, 8) * 0.7;
            if ([0, e, -e].some((u) => !near.some((q) => { const f = (q.s - cam.s) / D; return primClearance(q, q.s, cam.x + (gx + u * co) * f, cam.y + (gy + u * si) * f, 0, null, 1, 0, 0) <= 0; }))) seen++;
          }
          n++; if (seen >= 2) clear++; else least.push(`${p.type} ${k}/${w.s.toFixed(0)} from ${(x - k * LANE).toFixed(0)}, ${y}: ${seen} of ${w.gates.length}`);
        }
      }
    }
  }
  console.log(`# ${n} views, two openings or more in plain sight in ${(100 * clear / n).toFixed(1)}%; behind another wall in ${late} walls; else e.g. ${least[0]}`);
  assert.ok(clear > 0.97 * n, `${clear} of ${n}`);
});

// ------------------------------------------------------------------------------------------------ pace

test('time to react: after a wall, and between gates', () => {
  const shut = new Set([...WALLS, 'knife']);
  let afterWall = Infinity, between = Infinity;
  for (let i = 0; i < 6; i++) {
    const c = make(`pace${i}`, 60 * KM);
    for (const k of ALL) inLane(c, k).forEach((p, n, list) => {
      const next = list[n + 1], at = walls(p);
      if (next && shut.has(p.type)) afterWall = Math.min(afterWall, (front(next) - back(p)) / speedAt(back(p)));
      if (['slit', 'iris', 'bulkhead'].includes(p.type)) for (let j = 1; j < at.length; j++) afterWall = Math.min(afterWall, (at[j].s - deep(at[j]) - at[j - 1].s - deep(at[j - 1])) / speedAt(at[j - 1].s));
      if (p.type === 'knife') return;
      for (let j = 1; j < at.length; j++) between = Math.min(between, (at[j].s - at[j - 1].s) / speedAt(at[j - 1].s));
    });
  }
  console.log(`# least time after a wall ${afterWall.toFixed(2)} s, between gates ${between.toFixed(2)} s`);
  assert.ok(afterWall >= 1.3, `after a wall ${afterWall}`);
  assert.ok(between >= 0.9, `between gates ${between}`);
});

test('straight on from any opening, there is time to react', () => {
  let after = Infinity, screw = Infinity;
  for (let i = 0; i < 3; i++) {
    const c = make(`view${i}`, 40 * KM);
    for (const k of ALL) {
      const mine = inLane(c, k), all = mine.flatMap((p) => p.prims).sort((a, b) => (a.s - a.hs) - (b.s - b.hs));
      for (const p of mine) for (const w of WALLS.has(p.type) ? walls(p) : []) for (const g of w.gates) {
        const end = w.s + deep(w), v = speedAt(end);
        const next = all.find((q) => q.s - q.hs > end && [-1, 0, 1].some((n) => primClearance(q, q.s + n * reachS(q), g.x, g.y, g.rot) <= 0));
        if (!next) continue;
        const t = (next.s - next.hs - SHIP.hl - end) / v;
        // Inside a corkscrew the next angle is known in advance; everywhere else it comes as news.
        if (p.type === 'corkscrew' && next.s < p.s1) screw = Math.min(screw, t); else after = Math.min(after, t);
      }
    }
  }
  console.log(`# from an opening to the next thing in the way: ${after.toFixed(2)} s, inside a corkscrew ${screw.toFixed(2)} s`);
  assert.ok(after >= 1.25 && screw >= 0.85, `${after} ${screw}`);
});

test('never empty for long, never the same thing three times, and next door is something else', () => {
  let longest = 0, gateway = 0, same = 0, beside = 0, heat = 0, swing = 0;
  for (let i = 0; i < 4; i++) {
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
      // Dense next to open, and the change seen coming.
      if (k < LANES) for (let s = 0; s < 60 * KM; s += 500) { heat += Math.abs(c.heatAt(k, s) - c.heatAt(k + 1, s)) / 480 / 14 / 1; swing = Math.max(swing, Math.abs(c.heatAt(k, s + 100) - c.heatAt(k, s)) ); }
    }
  }
  console.log(`# longest empty stretch ${longest.toFixed(1)} s, through a gateway ${gateway.toFixed(1)} s; lanes side by side look the same ${(100 * same / beside).toFixed(0)}% of the time, their density differs by ${heat.toFixed(2)} on a scale of 2`);
  assert.ok(longest < 6.5 && gateway < 8, `${longest} ${gateway}`);
  assert.ok(same < 0.12 * beside && heat > 0.5 && swing < 0.3, `${same / beside} ${heat} ${swing}`);
});

// Nobody may find a line through the hall that is simply empty: not between two lanes, not along the side wall, not between the bays.
test('no quiet place: straight on from anywhere, however the ship is held', () => {
  const start = [], waits = new Map(), all = []; let long = 0, early = 0;
  // Seconds at cruise, the open gateways not counted.
  const time = (a, b) => { let t = 0; for (let s = a; s < b; s += 40) { const m = s % SECTOR_LEN; if (m >= 200 && m < SECTOR_LEN - 160) t += Math.min(40, b - s) / speedAt(s); } return t; };
  for (let i = 0; i < 2; i++) {
    const c = make(`line${i}`, 34 * KM), strips = new Map();
    for (const p of c.patterns) for (const q of p.prims) { const w = wide(q) + 2; for (let k = Math.floor((q.x - w) / 12); k <= Math.floor((q.x + w) / 12); k++) strips.set(k, [...(strips.get(k) ?? []), q]); }
    for (const l of strips.values()) l.sort((a, b) => a.s - b.s);
    for (let x = -BOUNDS.x + 1; x <= BOUNDS.x; x += 6) for (const y of [-BOUNDS.y, -7, 0, 7, BOUNDS.y]) for (const roll of [0, UP / 2, UP]) {
      const hits = [300];
      for (const q of strips.get(Math.floor(x / 12))) if (q.s < 30 * KM && primClearance(q, q.s, x, y, roll, null, 1) <= 0) hits.push(q.s);
      start.push(300 / speedAt(150) + time(300, hits[1] ?? 9e3));
      for (let k = 1; k < hits.length; k++) { const t = time(hits[k - 1], hits[k]); if (t < 0.05) continue; all.push(t); if (t > 12) hits[k - 1] > 2300 ? long++ : early++; const e = Math.round((x + BOUNDS.x) / (LANE / 2)); waits.set(e, [...(waits.get(e) ?? []), t]); }
    }
  }
  // From a random moment on: how long until something is in the way, half of the time?
  const wait = (l) => { const sum = l.reduce((a, b) => a + b, 0); let lo = 0, hi = 20; for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (l.reduce((a, t) => a + Math.max(0, t - m), 0) > sum / 2) lo = m; else hi = m; } return lo; };
  start.sort((a, b) => a - b); const late = start.filter((t) => t > 12).length / start.length;
  const by = [...waits.keys()].sort((a, b) => a - b).map((e) => wait(waits.get(e))), typical = wait(all), longest = all.reduce((a, b) => Math.max(a, b), 0);
  console.log(`# straight on from the start: median ${start[start.length >> 1].toFixed(1)} s, over 12 s ${(100 * late).toFixed(1)}%, longest ${start.at(-1).toFixed(1)} s; from any moment later: median ${typical.toFixed(2)} s, longest ${longest.toFixed(1)} s, over 12 s ${long} of ${all.length}, and ${early} that begin in the first two kilometres`);
  console.log(`# the same across the hall, wall to wall in steps of half a lane: ${by.map((t) => t.toFixed(1)).join(' ')}`);
  assert.ok(start[start.length >> 1] < 6 && typical < 2 && late < 0.04 && long < all.length / 10000 && longest < 25, `${longest}`);
  assert.ok(Math.max(...by) < 1.45 * typical, 'no strip is quieter than the rest'); assert.ok(Math.min(...by) > 0.55 * typical);
});

test('columns stand between the bays and along the walls, in step', () => {
  assert.equal(BAY, 5 * LANE);
  for (let i = 0; i < 4; i++) {
    const c = make(`arcade${i}`, 40 * KM);
    for (const x of [-WALL_X, -BAY / 2, BAY / 2, WALL_X]) {
      const own = c.patterns.filter((p) => arcade(p) && Math.abs(p.lane * LANE - x) < 5), at = own.flatMap((p) => p.prims).filter((q) => Math.abs(q.y) < 1 && q.hy > 50);
      assert.ok(at.length > 40 && at.every((q) => Math.abs(q.x - x) < 5));
      if (Math.abs(x) === WALL_X) assert.ok(at.every((q) => Math.abs(q.x) - q.hx < BOUNDS.x - 0.8 && q.hy > BOUNDS.y + 5), 'whoever hugs the wall meets them');
      for (let k = 1; k < at.length; k++) if (Math.floor(at[k].s / SECTOR_LEN) === Math.floor(at[k - 1].s / SECTOR_LEN) && sectorInfo(Math.floor(at[k].s / SECTOR_LEN)).def.id !== 'breach') { const t = (at[k].s - at[k - 1].s) / speedAt(at[k].s); assert.ok(t > 1 && t < 1.9, `${t} s apart`); }
      // No opening stands behind one.
      for (const p of c.patterns) for (const g of p.gates) for (const q of at) if (Math.abs(q.s - g.s) < q.hs + 40) assert.ok(Math.abs(g.x - q.x) - q.hx - Math.abs(Math.sin(g.rot)) * g.halfGap - (g.kind === 'gap' ? 0 : Math.abs(Math.cos(g.rot)) * g.halfLen) > 0.3, `${p.type}: ${g.kind} at ${g.x.toFixed(1)}, ${g.s.toFixed(0)}`);
    }
  }
});

// ------------------------------------------------------------------------------------------ start and end

test('the first lessons, in every lane', () => {
  for (let i = 0; i < 10; i++) {
    const c = make(`first${i}`, 3.9 * KM);
    for (const k of ALL) {
      const p = inLane(c, k), types = p.map((e) => e.type), first = types.indexOf('bulkhead'), v = speedAt(p[first].s0);
      assert.ok(first >= 1 && types[first + 1] === 'bulkhead', types.join(' '));
      for (const t of types) assert.ok(['blocks', 'pillars', 'beams', 'lasers', 'bulkhead'].includes(t));
      const [a, b] = [p[first].gates, p[first + 1].gates];
      assert.ok(a.some((g) => g.kind === 'window' && g.halfLen > 6 && g.halfGap > 3) && a.some((g) => g.kind === 'slit') && a.every((g) => g.rot === 0), 'first a wide window next to a level slot');
      assert.ok(b.some((g) => Math.abs(rollDiff(g.rot, UP)) < 1e-9 && g.halfGap > 1.2) && b.some((g) => Math.abs(Math.abs(rollDiff(g.rot, 0)) - UP / 2) < 1e-9 && g.halfGap > 0.95), 'then upright slots and an easy slanted one');
      assert.ok(b.every((g) => g.worth === 1 && Math.abs(rollDiff(g.rot, 0)) > 0.7), 'and no way for a level ship');
      assert.ok((front(p[first + 1]) - back(p[first])) / v >= 3.2);
      // Nothing narrow before that, and time to look around at the start.
      for (const e of p.slice(0, first)) assert.equal(e.gates.length, 0);
      assert.ok(front(p[0]) > 420);
    }
    assert.ok(new Set(ALL.map((k) => inLane(c, k)[0].type)).size >= 3, 'the choice shows at once');
  }
});

test('the way out: the last stretch is open', () => {
  assert.equal(sectorInfo(LAST).def.id, 'breach'); assert.equal((LAST + 1) * SECTOR_LEN, ESCAPE);
  assert.equal(sectorInfo(0).def.id, 'heart');
  // Every sector of a lap once, and the last one looks like none of the two before it.
  for (let lap = 0; lap < 4; lap++) assert.equal(new Set([0, 1, 2, 3, 4, 5].map((n) => sectorInfo(lap * 6 + n).def.id)).size, 6);
  assert.ok(sectorInfo(LAST - 1).def.id !== 'breach' && sectorInfo(LAST - 2).def.id !== 'breach');
  for (let i = 0; i < 3; i++) {
    const c = new Course(`out${i}`, { startSector: LAST - 1 }), at = {};
    c.extend(ESCAPE + 5 * KM); c.extend(ESCAPE + 9 * KM);
    let last = 0;
    for (const p of c.patterns) for (const q of p.prims) last = Math.max(last, q.s + q.hs);
    assert.ok(last <= ESCAPE - OUT + 0.1 && last > ESCAPE - OUT - 700, `the last thing in the way is at ${last}`);
    for (const k of ALL) {
      c.pathAt(ESCAPE - 900, at, k); assert.ok(Math.abs(at.x - k * LANE) < 1e-9 && at.y === 0 && Math.abs(Math.sin(at.roll)) < 1e-9, 'out in the middle, wings level');
      const line = inLane(c, k).filter((p) => p.type === 'sprint'); assert.ok(line.length === 1 && line[0].cells.length >= 7 && line[0].cells.every((e) => e.s > ESCAPE - OUT && e.s < ESCAPE - 700), 'one more boost');
    }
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
  const N = 4, count = {}, prims = {}, rolls = { 0: 0, 45: 0, 90: 0 }, edge = {}, mid = {};
  let rows = 0, slots = 0;
  for (let i = 0; i < N; i++) {
    const c = make(`mix${i}`, 50 * KM), at = new Set();
    for (const p of c.patterns) {
      count[p.type] = (count[p.type] ?? 0) + 1; prims[p.type] = (prims[p.type] ?? 0) + p.prims.length;
      if (Math.abs(p.lane) === LANES) edge[p.type] = (edge[p.type] ?? 0) + 1; else if (Math.abs(p.lane) < 2) mid[p.type] = (mid[p.type] ?? 0) + 1;
      for (const g of p.gates) {
        at.add(`${p.lane}/${g.s}`);
        if (g.kind === 'slit') { slots++; rolls[Math.round(Math.abs(rollDiff(g.rot, 0)) * 180 / Math.PI)]++; }
      }
    }
    rows += at.size;
  }
  const km = N * 50 * ALL.length;
  for (const t of PATTERN_TYPES) if (count[t]) console.log(`# ${t.padEnd(10)} ${(10 * count[t] / km).toFixed(2)} per 10 km of a lane, ${(prims[t] / count[t]).toFixed(0)} prims`);
  console.log(`# gates ${(rows / km).toFixed(2)} per km; slots level ${rolls[0]}, slanted ${rolls[45]}, upright ${rolls[90]}`);
  for (const t of PATTERN_TYPES) if (t !== 'sprint') assert.ok(count[t] > 0.015 * km && (t === 'arcade' || edge[t] > 0 && mid[t] > 0), `${t} is rare: ${count[t]}`);
  assert.ok(rows / km > 1.2 && rolls[45] + rolls[90] > slots * 0.6);
});
