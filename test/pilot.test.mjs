// How far would a person get? This pilot knows nothing of the golden path. It sees prims and gates up to
// 4.5 s ahead but not through a wall, takes 250 ms to notice them, plans a route on a coarse grid, aims with
// 0.35 m of wander and presses with 60 ms of jitter. The suite only checks that the first kilometres are kind.
// For the whole picture (about a second per kilometre flown): PILOT=24 node --test test/pilot.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../js/sim.js';
import { makeInput } from '../js/bot.js';
import { primClearance, rollDiff } from '../js/collide.js';
import { SHIP, speedAt, lateralMax } from '../js/config.js';
import { Rng } from '../js/rng.js';

const PERSON = { delay: 0.25, see: 4.5, wander: 0.35, jitter: 0.06, plan: 2.2, comfort: 0.55 };
const Q = Math.PI / 4, DT = 0.1, RADIUS = Math.hypot(SHIP.hw, SHIP.hh);
const X0 = -23, Y0 = -12, NX = 47, NY = 25, NR = 4;                 // cells of 1 m; rolls 0, 45, 90, 135 degrees
const PAD = 3, PY = NY + 2 * PAD, PC = (NX + 2 * PAD) * PY, SIZE = PC * NR;
const cell = (r, i, j) => r * PC + (i + PAD) * PY + j + PAD;
const place = (c) => ({ r: Math.floor(c / PC), x: X0 + Math.floor((c % PC) / PY) - PAD, y: Y0 + (c % PY) - PAD });
const eighth = (roll) => (Math.round(rollDiff(roll, 0) / Q) + 4) % 4;
const buf = { a: new Float32Array(SIZE), b: new Float32Array(SIZE), turned: new Float32Array(SIZE), to: new Uint8Array(SIZE), back: [] };
const HIDES = new Set(['slit', 'iris', 'corkscrew', 'knife']);

class Pilot {
  constructor(sim, seed, person = PERSON) {
    Object.assign(this, person);
    this.sim = sim; this.rng = new Rng(`pilot${seed}`); this.inp = makeInput();
    this.t = this.next = this.wx = this.wy = 0; this.press = null;
    this.known = new Map();                                         // prim: when it has sunk in
    this.edges = [sim.ship.s]; this.first = 0; this.layers = new Map();
  }
  normal() { return Math.sqrt(-2 * Math.log(1 - this.rng.next())) * Math.cos(2 * Math.PI * this.rng.next()); }
  sees(q) { return (this.known.get(q) ?? Infinity) <= this.t; }
  // The course ahead is cut into layers of DT seconds of flight.
  edge(k) { while (this.edges.length <= k) { const s = this.edges.at(-1); this.edges.push(s + speedAt(s) * DT); } return this.edges[k]; }

  look() {
    const { ship, course } = this.sim, far = ship.s + ship.speed * this.see;
    let limit = far;
    for (const p of course.patterns) if (HIDES.has(p.type)) for (const q of p.prims) {
      if (q.hx > 45 && q.hy > 20 && q.s + (p.type === 'knife' ? q.hs : -q.hs) > ship.s) limit = Math.min(limit, q.s + q.hs);
    }
    for (const p of course.patterns) for (const q of p.prims) if (q.s - q.hs < limit && !this.known.has(q)) {
      this.known.set(q, this.t + this.delay); this.next = Math.min(this.next, this.t + this.delay + 0.001);
    }
  }

  // What it costs to be in each cell of a layer: a great deal inside something, a little close to it.
  layer(k) {
    const a = this.edge(k), b = this.edge(k + 1), prims = [], { patterns } = this.sim.course;
    for (const p of patterns) if (p.s1 + 2 > a && p.s0 - 2 < b) for (const q of p.prims) if (q.s - q.hs - SHIP.hl < b && q.s + q.hs + SHIP.hl > a && this.sees(q)) prims.push(q);
    const holes = [];                                               // the next row of holes in sight
    for (const p of patterns) for (const g of p.gates) {
      if (g.s < a || g.s > a + 1.3 * speedAt(a) || (holes.length && g.s > holes[0].s + 0.01)) continue;
      if (p.prims.some((q) => q.gate && Math.abs(q.s - g.s) <= q.hs + 3 && this.sees(q))) holes.push(g);
    }
    const key = `${prims.length}/${holes[0]?.id}`, had = this.layers.get(k);
    if (had?.key === key) return had;
    const cost = new Float32Array(SIZE), tight = new Uint8Array(PC), aim = new Map();
    const gap = (x, y, roll, hw, hh) => {
      let d = 9;
      for (const q of prims) {
        const s0 = Math.max(a, q.s - q.hs - SHIP.hl), s1 = Math.min(b, q.s + q.hs + SHIP.hl);
        for (const s of [s0, (s0 + s1) / 2, s1]) if ((d = Math.min(d, primClearance(q, s, x, y, roll, null, 1.5, hw, hh))) < 0) return d;
      }
      return d;
    };
    for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
      const x = X0 + i, y = Y0 + j;
      let off = holes.length ? Infinity : 0, spot = null;           // line up early, and aim for the middle
      for (const g of holes) {
        const c = Math.cos(g.rot), n = Math.sin(g.rot), dx = x - g.x, dy = y - g.y, along = dx * c + dy * n, side = dy * c - dx * n;
        off = Math.min(off, Math.hypot(side, Math.max(0, Math.abs(along) - Math.max(0, g.halfLen - 3.5))));
        if (Math.abs(side) <= 0.75 && Math.abs(along) < g.halfLen - 1.3) spot = { r: eighth(g.rot), x: x + side * n, y: y - side * c };
      }
      if (prims.length && gap(x, y, 0, 0, 0) < RADIUS + 0.1) tight[cell(0, i, j)] = 1;
      for (let r = 0; r < NR; r++) {
        const at = spot?.r === r && gap(spot.x, spot.y, r * Q) > 0.15 ? spot : null, d = at ? 1 : prims.length ? gap(x, y, r * Q) : 9;
        if (at) aim.set(cell(r, i, j), at);
        cost[cell(r, i, j)] = 0.06 * off + (d < 0.12 ? 500 - 100 * Math.max(-1, d) : 2.5 * Math.max(0, 1 - d));
      }
    }
    const made = { key, cost, tight, aim }; this.layers.set(k, made);
    return made;
  }

  // The cheapest way through the layers ahead, worked out backwards from the last one.
  think() {
    const { ship } = this.sim, n = Math.round(this.plan / DT), max = lateralMax(ship.speed) * DT, moves = [], price = [];
    while (this.edge(this.first + 1) <= ship.s) this.layers.delete(this.first++);
    for (let i = -PAD; i <= PAD; i++) for (let j = -PAD; j <= PAD; j++) {
      const d = Math.hypot(i, j), u = d / (max * this.comfort);
      if (d < Math.min(max * 0.9, 3.2)) { moves.push(i * PY + j); price.push(0.25 * u * u + 6 * Math.max(0, u - 1)); }
    }
    const { turned, to } = buf;
    let after = buf.a.fill(0), now = buf.b;
    for (let m = n - 1; m >= 0; m--) {
      const { cost, tight } = this.layer(this.first + m), back = (buf.back[m] ??= new Int32Array(SIZE));
      turned.fill(1e9); now.fill(1e9);
      for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) for (let r = 0; r < NR; r++) {
        const c = cell(r, i, j); let best = after[c], w = r;
        // A turn needs room for any roll.
        if (!tight[cell(0, i, j)]) for (let z = 0; z < NR; z++) { const v = after[cell(z, i, j)] + (z === r ? 0 : 1); if (v < best) { best = v; w = z; } }
        turned[c] = best; to[c] = w;
      }
      for (let r = 0; r < NR; r++) for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
        const c = cell(r, i, j); let best = Infinity, w = c;
        for (let k = 0; k < moves.length; k++) { const v = turned[c + moves[k]] + price[k]; if (v < best) { best = v; w = c + moves[k]; } }
        now[c] = best + cost[c]; back[c] = to[w] * PC + w % PC;
      }
      [after, now] = [now, after];
    }
    const near = (v, v0, k) => Math.min(k - 1, Math.max(0, Math.round(v - v0)));
    let c = cell(eighth(ship.rollTo), near(ship.x, X0, NX), near(ship.y, Y0, NY));
    this.route = [];
    for (let m = 0; m < n; m++) {
      this.route.push({ ...place(c), ...this.layer(this.first + m).aim.get(c), s: this.edge(this.first + m) });
      c = buf.back[m][c];
    }
  }

  // The two ends of the piece of route that the ship is on `sec` seconds from now.
  ahead(sec) {
    const { route, sim: { ship } } = this, s = ship.s + ship.speed * sec, k = Math.max(1, route.findIndex((p) => p.s > s));
    return [route[k - 1], route[k], s];
  }

  fly(dt) {
    const { inp, sim: { ship } } = this;
    this.t += dt; this.look();
    if (this.t >= this.next) { this.think(); this.next = this.t + 0.2; }
    const keep = Math.exp(-dt / 0.5), kick = this.wander * Math.sqrt(1 - keep * keep);
    this.wx = this.wx * keep + this.normal() * kick; this.wy = this.wy * keep + this.normal() * kick;
    const [a, b, s] = this.ahead(0.13), t = Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s)));
    inp.px = a.x + (b.x - a.x) * t + this.wx; inp.py = a.y + (b.y - a.y) * t + this.wy;
    inp.flip = inp.tapL = inp.tapR = false;
    const want = this.ahead(0.3)[1].r, turn = (want - eighth(ship.rollTo) + 4) % 4;
    if (turn === 0) this.press = null;
    else if (this.press?.want !== want) this.press = { want, at: this.t + Math.max(0, 0.06 + this.normal() * this.jitter) };
    else if (this.t >= this.press.at) { inp[['', 'tapL', 'flip', 'tapR'][turn]] = true; this.press = null; }
    return inp;
  }
}

function run(seed, to) {
  const sim = new Sim({ seed }), pilot = new Pilot(sim, seed);
  while (sim.alive && sim.ship.s < to) sim.step(1 / 60, pilot.fly(1 / 60));
  return sim.stats.dist;
}

test('a person survives the first lessons', () => {
  const full = +process.env.PILOT || 0, to = full ? 50000 : 2600, d = Array.from({ length: full || 8 }, (_, seed) => run(seed, to)).sort((a, b) => a - b);
  console.log(`# reached: ${d.map((s) => (s / 1000).toFixed(1)).join(' ')} km`);
  assert.ok(d.filter((s) => s > 1500).length >= d.length * 0.85 && d[d.length >> 1] > (full ? 3000 : 2500), d.join(' '));
});
