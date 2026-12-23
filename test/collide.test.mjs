// The geometry against brute force, and the pose rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boxClearance, discClearance, primClearance, posePrim, rollDiff, reachS } from '../js/collide.js';
import { SHIP } from '../js/config.js';
import { Rng } from '../js/rng.js';
import { Course } from '../js/course.js';
import { Sim } from '../js/sim.js';
import { botInput, makeInput } from '../js/bot.js';

const { hw, hh } = SHIP;
const close = (a, b, e, msg) => assert.ok(Math.abs(a - b) <= e, `${msg}: ${a} vs ${b}`);

// Points in a box: on its outline when `edge`, else over its area.
function points(x, y, rot, hx, hy, n, edge) {
  const c = Math.cos(rot), s = Math.sin(rot), out = [];
  const add = (u, v) => out.push([x + u * c - v * s, y + u * s + v * c]);
  for (let i = 0; i <= n; i++) {
    const t = 2 * i / n - 1;
    if (edge) { add(t * hx, -hy); add(t * hx, hy); add(-hx, t * hy); add(hx, t * hy); }
    else for (let j = 0; j <= n; j++) add(t * hx, (2 * j / n - 1) * hy);
  }
  return out;
}
const inBox = ([px, py], x, y, rot, hx, hy) => {
  const c = Math.cos(rot), s = Math.sin(rot), dx = px - x, dy = py - y;
  return Math.abs(dx * c + dy * s) <= hx && Math.abs(dy * c - dx * s) <= hy;
};

test('box against box agrees with sampling', () => {
  const rng = new Rng(1), out = {};
  let hit = 0, miss = 0;
  for (let k = 0; k < 1500; k++) {
    const roll = rng.range(-4, 4), rot = rng.range(-4, 4), hx = rng.range(0.1, 4), hy = rng.range(0.1, 4);
    const bx = rng.range(-5, 5), by = rng.range(-5, 5);
    const d = boxClearance(0, 0, roll, hw, hh, bx, by, rot, hx, hy, out);
    const overlap = points(0, 0, roll, hw, hh, 24, false).some((p) => inBox(p, bx, by, rot, hx, hy))
      || points(bx, by, rot, hx, hy, 24, false).some((p) => inBox(p, 0, 0, roll, hw, hh));
    if (overlap) { hit++; assert.ok(d <= 0, `overlap not seen, d=${d}`); }
    else if (d <= 0) assert.ok(d > -0.12, `false hit of depth ${d}`);         // a sliver between samples
    else {
      miss++;
      let best = Infinity;
      const P = points(0, 0, roll, hw, hh, 60, true), R = points(bx, by, rot, hx, hy, 60, true);
      for (const p of P) for (const q of R) best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1]));
      assert.ok(best >= d - 1e-9 && best - d < 0.1, `distance ${d}, sampled ${best}`);
      // The contact point lies on the obstacle, and one gap along the normal from it touches the ship.
      assert.ok(inBox([out.px, out.py], bx, by, rot, hx + 1e-6, hy + 1e-6));
      close(Math.hypot(out.nx, out.ny), 1, 1e-6, 'unit normal');
      assert.ok(inBox([out.px + out.nx * d, out.py + out.ny * d], 0, 0, roll, hw + 1e-6, hh + 1e-6));
    }
  }
  assert.ok(hit > 300 && miss > 300, `${hit} hits, ${miss} misses`);
});

test('disc against box agrees with sampling', () => {
  const rng = new Rng(2), out = {};
  for (let k = 0; k < 1500; k++) {
    const roll = rng.range(-4, 4), r = rng.range(0.2, 4), bx = rng.range(-5, 5), by = rng.range(-5, 5);
    const d = discClearance(0, 0, roll, hw, hh, bx, by, r, out);
    let best = Infinity;
    for (const p of points(0, 0, roll, hw, hh, 80, true)) best = Math.min(best, Math.hypot(p[0] - bx, p[1] - by));
    if (inBox([bx, by], 0, 0, roll, hw, hh)) assert.ok(d < -r + 1e-9);
    else assert.ok(best - r >= d - 1e-9 && best - r - d < 0.05, `distance ${d}, sampled ${best - r}`);
    close(Math.hypot(out.px - bx, out.py - by), r, 1e-6, 'contact on the disc');
  }
});

test('penetration is the way out', () => {
  const rng = new Rng(3), out = {};
  for (let k = 0; k < 500; k++) {
    const a = [rng.range(-3, 3), rng.range(-3, 3), rng.range(0, 3), rng.range(1, 4), rng.range(1, 4)], roll = rng.range(0, 3);
    const d = boxClearance(0, 0, roll, hw, hh, ...a, out);
    if (d > 0) continue;
    const e = 1e-6 - d;
    assert.ok(boxClearance(out.nx * e, out.ny * e, roll, hw, hh, ...a) > 0);
  }
});

test('the far cut-off never overstates the gap', () => {
  const rng = new Rng(4);
  for (let k = 0; k < 2000; k++) {
    const a = [0, 0, rng.range(0, 3), hw, hh, rng.range(-30, 30), rng.range(-30, 30), rng.range(0, 3), rng.range(0.1, 9), rng.range(0.1, 9)];
    const exact = boxClearance(...a), fast = boxClearance(...a, null, 5);
    if (fast < 5) close(fast, exact, 1e-12, 'near'); else assert.ok(fast <= exact + 1e-9);
  }
});

test('roll compares modulo a half turn', () => {
  close(rollDiff(Math.PI, 0), 0, 1e-12, 'half turn');
  close(rollDiff(0.1, Math.PI * 5), 0.1, 1e-9, 'many turns');
  close(rollDiff(-0.2, 0.3), -0.5, 1e-12, 'signed');
  close(Math.abs(rollDiff(Math.PI / 2, 0)), Math.PI / 2, 1e-12, 'quarter');
  for (let a = -10; a < 10; a += 0.37) for (let b = -10; b < 10; b += 0.41) assert.ok(Math.abs(rollDiff(a, b)) <= Math.PI / 2 + 1e-12);
});

test('every prim is at its nominal place when the ship is beside it, and motion is bounded', () => {
  let moving = 0;
  for (let i = 0; i < 10; i++) {
    const c = new Course(`pose${i}`);
    c.extend(30000);
    for (const p of c.patterns) for (const q of p.prims) {
      const a = posePrim(q, q.s);
      assert.equal(a.x, q.x); assert.equal(a.y, q.y); assert.equal(a.rot, q.rot);
      if (q.motion) moving++;
      for (const dz of [-reachS(q), 40, 1500]) for (const v of Object.values(posePrim(q, q.s - dz))) assert.ok(Number.isFinite(v));
    }
  }
  assert.ok(moving > 100);
});

test('motions follow their definitions', () => {
  const base = { s: 100, x: 3, y: 4, hs: 1, hx: 1, hy: 1, rot: 0.2, kind: 'box' };
  const spin = posePrim({ ...base, motion: { type: 'spin', rate: 0.1, cx: 0, cy: 0 } }, 100 - Math.PI * 5);
  close(spin.x, -4, 1e-9, 'x'); close(spin.y, 3, 1e-9, 'y'); close(spin.rot, 0.2 + Math.PI / 2, 1e-9, 'rot');
  const slide = { ...base, motion: { type: 'slide', dx: 10, dy: -4, range: 50 } };
  close(posePrim(slide, 75).x, 8, 1e-9, 'half way'); close(posePrim(slide, 0).y, 0, 1e-9, 'fully open'); close(posePrim(slide, 130).x, 3, 1e-9, 'behind');
  close(posePrim({ ...base, motion: { type: 'sway', dx: 2, dy: 0, freq: 0.1 } }, 100 - Math.PI * 5).x, 5, 1e-9, 'sway');
  assert.ok(primClearance({ ...base, motion: null }, 100, 3, 4, 0) < 0);
});

test('round things are judged by their round outline, not by the block around it', () => {
  const column = { s: 100, x: 0, y: 0, hs: 3, hx: 3, hy: 160, rot: 0, kind: 'box', shape: 'cylY', motion: null };
  // The ship's length covers s - hl .. s + hl; the widest part of the ellipse within that is what counts.
  for (let ds = -4.6; ds <= 4.6; ds += 0.1) {
    let half = 0;
    for (let u = -SHIP.hl; u <= SHIP.hl; u += 0.001) half = Math.max(half, 3 * Math.sqrt(Math.max(0, 1 - ((ds + u) / 3) ** 2)));
    close(primClearance(column, 100 + ds, 8, 0, 0), 8 - half - hw, 0.01, `gap at ${ds}`);
  }
  // Past the front corner of the block: air for a round column, a wall for a square one.
  assert.ok(primClearance(column, 95.6, 3.5, 0, 0) > 0.6 && primClearance({ ...column, shape: 'box' }, 95.6, 3.5, 0, 0) < 0);
  assert.ok(primClearance(column, 95.6, 3.5, 0, 0, null, Infinity, hw, hh, true) < 0, 'the generator keeps clear of the block');
  const rock = { ...column, hx: 4, hy: 4, kind: 'disc', shape: 'rock' };
  assert.ok(primClearance(rock, 100, 3.2 + hw + 0.05, 0, 0) > 0 && primClearance(rock, 100, 3.2 + hw - 0.05, 0, 0) < 0, 'rocks are lumpier than their nominal disc');
});

// Everything again from scratch: poses written out from SPEC.md, polygons tested edge against edge, every
// prim near the ship, ten moments per sub-step. The ship is flown badly so that it meets a lot of things.
function touches(p, S, x, y, roll) {
  if (Math.abs(p.s - S) > p.hs + SHIP.hl) return false;
  const m = p.motion, dz = p.s - S; let px = p.x, py = p.y, rot = p.rot, { hx, hy } = p;
  if (m?.type === 'spin') { const r = Math.hypot(px - m.cx, py - m.cy), a = Math.atan2(py - m.cy, px - m.cx) + m.rate * dz; px = m.cx + r * Math.cos(a); py = m.cy + r * Math.sin(a); rot += m.rate * dz; }
  if (m?.type === 'slide') { const k = Math.min(1, Math.max(0, dz / m.range)); px += m.dx * k; py += m.dy * k; }
  if (m?.type === 'sway') { const k = Math.sin(dz * m.freq); px += m.dx * k; py += m.dy * k; }
  if (p.shape !== 'box' && p.shape !== 'cylS' && p.hs > 0.5) {
    const u = Math.max(0, Math.abs(dz) - SHIP.hl) / p.hs, k = Math.sqrt(Math.max(0, 1 - u * u));
    if (p.shape === 'cylX') hy *= k; else hx *= p.shape === 'rock' ? 0.8 * k : k;
  }
  const poly = (cx, cy, a, w, h) => [[w, h], [-w, h], [-w, -h], [w, -h]].map(([u, v]) => [cx + u * Math.cos(a) - v * Math.sin(a), cy + u * Math.sin(a) + v * Math.cos(a)]);
  const side = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const holds = (P, q) => P.every((a, i) => side(a, P[(i + 1) % 4], q) >= 0);
  const A = poly(x, y, roll, hw, hh);
  if (p.kind === 'disc') return holds(A, [px, py]) || A.some((a, i) => {
    const b = A[(i + 1) % 4], ex = b[0] - a[0], ey = b[1] - a[1], t = Math.min(1, Math.max(0, ((px - a[0]) * ex + (py - a[1]) * ey) / (ex * ex + ey * ey)));
    return Math.hypot(px - a[0] - t * ex, py - a[1] - t * ey) <= hx;
  });
  const B = poly(px, py, rot, hx, hy);
  return A.some((q) => holds(B, q)) || B.some((q) => holds(A, q)) || A.some((a, i) => B.some((b, j) => {
    const c = A[(i + 1) % 4], d = B[(j + 1) % 4];
    return side(a, c, b) * side(a, c, d) <= 0 && side(b, d, a) * side(b, d, c) <= 0;
  }));
}

test('in flight, the sim and a check from scratch see the same hits', () => {
  let hits = 0, false_ = 0, missed = 0, steps = 0;
  for (let seed = 0; seed < 12; seed++) {
    const rng = new Rng(seed * 7 + 3), dt = seed % 2 ? 1 / 20 : 1 / 60, inp = makeInput();
    const sim = new Sim({ seed, lane: seed % 15 - 7, startSector: [0, 2, 3, 4, 5, 20][seed % 6] }), end = sim.ship.s + 5000;
    let hit = false, open = 0, wide = 0;                            // open: moments of contact not yet answered by a hit
    sim.hit = () => { hit = true; };
    const advance = sim.advance.bind(sim);
    sim.advance = (h, i) => {
      const { ship } = sim, a = [ship.s, ship.x, ship.y, ship.roll];
      hit = false; advance(h, i); steps++;
      const b = [ship.s, ship.x, ship.y, ship.roll]; let seen = 0;
      for (const p of sim.course.patterns) if (p.s0 < b[0] + 3 && p.s1 > a[0] - 3 && Math.abs(p.lane * 72 - b[1]) < 50) for (const q of p.prims) {
        for (let k = 0; k <= 10; k++) if (touches(q, ...a.map((v, n) => v + (b[n] - v) * k / 10))) seen++;
      }
      if (hit) { hits++; open = 0; if (!seen) false_++; }
      else if (seen) open = wide > 0 ? 0 : seen;                    // the tail of a contact already reported
      else if (open) { missed++; open = 0; }
      wide = hit ? 2 : wide - 1;
    };
    while (sim.ship.s < end) {
      botInput(sim, inp);
      inp.px += 5 * Math.sin(sim.time * 2.1 + seed); inp.py += 4 * Math.sin(sim.time * 1.7 + 2 * seed);
      sim.lead = 400; inp.boost = seed % 4 === 1; if (inp.boost) sim.fuel = 1;
      inp.rollHold = seed % 3 === 0 && rng.chance(0.1) ? 1 : 0;
      sim.step(dt, inp);
    }
  }
  console.log(`# ${steps} sub-steps, ${hits} in contact, ${false_} seen only by the sim, ${missed} brushes it did not see`);
  assert.ok(hits > 2000, `${hits} hits`);
  // Contacts of a hair's width between two samples are all that may differ.
  assert.ok(false_ <= 3 && missed <= 3, `${false_} false, ${missed} missed`);
});
