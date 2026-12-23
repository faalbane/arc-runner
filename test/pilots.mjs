// Pilots as slow and as clumsy as people, to find out how far a person would get. They know nothing of the golden
// path. They see prims and gates a few seconds ahead, but not through a wall, take a moment to notice them, plan a
// route on a coarse grid around the ship, steer with a wandering analog stick, and press buttons a little late or,
// now and then, wrong. To print the whole picture: node test/pilots.mjs [runs] [pilot ...]
import { pathToFileURL } from 'node:url';
import { Sim } from '../js/sim.js';
import { makeInput } from '../js/bot.js';
import { primClearance, rollDiff } from '../js/collide.js';
import { SHIP, BOUNDS, LANE, ESCAPE, speedAt, lateralMax } from '../js/config.js';
import { Rng } from '../js/rng.js';

// delay: seconds to notice. think: seconds between decisions. wander: metres the aim drifts. slip: share of turns
// pressed wrong. miss: share of things not noticed until they are half a second away. care: metres of air they like
// to have. taste: metres they go out of their way for a slot that pays rather than a window (less than 0: the easy way, please).
// nerve: how quickly they dare to boost. boost: 'never', 'clear' (when the way ahead is open), 'fear' (only when it burns).
export const PILOTS = {
  careless: { delay: 0.30, think: 0.34, wander: 0.85, jitter: 0.11, slip: 0.07, miss: 0.035, plan: 1.5, care: 0.7, taste: -8, nerve: 0.3, boost: 'fear' },
  normal:   { delay: 0.25, think: 0.24, wander: 0.55, jitter: 0.08, slip: 0.03, miss: 0.015, plan: 1.8, care: 1.0, taste: -2, nerve: 0.25, boost: 'clear' },
  good:     { delay: 0.21, think: 0.17, wander: 0.32, jitter: 0.05, slip: 0.008, miss: 0.006, plan: 2.1, care: 1.2, taste: 4, nerve: 0.5, boost: 'clear' },
  expert:   { delay: 0.18, think: 0.13, wander: 0.2, jitter: 0.035, slip: 0.003, miss: 0.002, plan: 2.3, care: 1.3, taste: 5, nerve: 0.6, boost: 'clear' },
};

// Looking for a quiet place: the pilot keeps to a strip `half` metres to each side of `at`, dodging what comes there.
// Or does not look at all, and just holds the stick: see blind().
export const STRIPS = {
  'the middle of a lane': (lane) => ({ at: () => lane * LANE, half: 14 }),
  'a lane border': (lane) => ({ at: () => (lane + 0.5) * LANE, half: 14 }),
  'the side wall': (lane) => ({ at: () => (lane < 0 ? -1 : 1) * (BOUNDS.x - 14), half: 14 }),
  'between two bays': (lane) => ({ at: () => (lane < 0 ? -2.5 : 2.5) * LANE, half: 14 }),
  'a slow drift': (lane) => ({ at: (sim) => lane * LANE + (lane < 0 ? 1 : -1) * 6 * sim.time, half: 9 }),
};

const Q = Math.PI / 4, DT = 0.13, H = 1.5, NX = 35, NY = 19, NR = 4, PAD = 4;      // cells of 1.5 m; rolls 0, 45, 90, 135 degrees
const PY = NY + 2 * PAD, PC = (NX + 2 * PAD) * PY, SIZE = PC * NR, RADIUS = Math.hypot(SHIP.hw, SHIP.hh);
const Y0 = -((NY - 1) / 2) * H, cell = (r, i, j) => r * PC + (i + PAD) * PY + j + PAD;
const eighth = (roll) => (Math.round(rollDiff(roll, 0) / Q) + 4) % 4;
const buf = { a: new Float32Array(SIZE), b: new Float32Array(SIZE), turned: new Float32Array(SIZE), to: new Uint8Array(SIZE), back: [] };
const HIDES = new Set(['slit', 'iris', 'corkscrew', 'knife', 'bulkhead']);

export class Pilot {
  constructor(sim, seed, person) {
    Object.assign(this, { see: 4.5, comfort: 0.6 }, person);
    this.sim = sim; this.rng = new Rng(`pilot${seed}`); this.inp = makeInput(); this.inp.mode = 'stick';
    this.t = this.next = this.wx = this.wy = 0; this.press = null; this.open = false;
    this.known = new Map();                                         // prim: when it has sunk in
    this.strip ??= null;
    this.edges = [sim.ship.s]; this.first = 0; this.layers = new Map(); this.x0 = null; this.route = [];
  }
  normal() { return Math.sqrt(-2 * Math.log(1 - this.rng.next())) * Math.cos(2 * Math.PI * this.rng.next()); }
  // The course ahead is cut into layers of DT seconds of cruising.
  edge(k) { while (this.edges.length <= k) { const s = this.edges.at(-1); this.edges.push(s + speedAt(s) * DT); } return this.edges[k]; }

  look() {
    const { ship, course } = this.sim, far = ship.s + ship.speed * this.see, lane = Math.round(ship.x / LANE);
    // A wall hides what is behind it in its own lane, and a bulkhead hides everything.
    let limit = far, own = far;
    for (const p of course.patterns) if (HIDES.has(p.type) && p.s0 < far) for (const g of p.gates) {
      if (g.s < ship.s) continue;
      if (p.type === 'bulkhead') limit = Math.min(limit, g.s + 6); else if (p.lane === lane) own = Math.min(own, g.s + (p.type === 'knife' ? 250 : 6));
    }
    for (const p of course.patterns) {
      const to = Math.min(limit, p.lane === lane ? own : far);
      if (p.s0 > to || Math.abs(p.lane * LANE - ship.x) > LANE + 30) continue;
      for (const q of p.prims) if (q.s - q.hs < to && !this.known.has(q)) {
        const late = !q.gate && Math.min(q.hx, q.hy) < 6 && this.rng.chance(this.miss) ? (q.s - q.hs - ship.s) / ship.speed - 0.65 : 0, at = this.t + Math.max(this.delay, late);
        this.known.set(q, at); this.next = Math.min(this.next, at + 0.001);
      }
    }
  }

  // What it costs to be in each cell of a layer: a great deal inside something, a little close to it.
  layer(k) {
    const a = this.edge(k), b = this.edge(k + 1), prims = [], { patterns } = this.sim.course, x0 = this.x0, x1 = x0 + (NX - 1) * H, holes = [];
    for (const p of patterns) {
      if (p.s0 - 2 > b + 1.2 * speedAt(a)) break;
      if (p.s1 + 2 < a || Math.abs(p.lane * LANE - (x0 + x1) / 2) > LANE + 30) continue;
      for (const q of p.prims) if (q.s - q.hs - SHIP.hl < b && q.s + q.hs + SHIP.hl > a && q.x - q.hx - q.hy < x1 + 2 && q.x + q.hx + q.hy > x0 - 2 && (this.known.get(q) ?? 1e9) <= this.t) prims.push(q);
      for (const g of p.gates) if (g.s >= a && g.s < a + 1.2 * speedAt(a) && g.x > x0 && g.x < x1 && p.prims.some((q) => q.gate && Math.abs(q.s - g.s) <= q.hs + 3 && (this.known.get(q) ?? 1e9) <= this.t)) holes.push(g);
    }
    const key = `${prims.length}/${holes.length}`, had = this.layers.get(k);
    if (had?.key === key) return had;
    const first = Math.min(...holes.map((g) => g.s)), row = holes.filter((g) => g.s < first + 1);      // the next row of holes in sight
    const keep = this.strip?.at(this.sim), cost = new Float32Array(SIZE), tight = new Uint8Array(PC), aim = new Map();
    const gap = (x, y, roll, hw, hh, far) => {
      let d = far;
      for (const q of prims) {
        const s0 = Math.max(a, q.s - q.hs - SHIP.hl), s1 = Math.min(b, q.s + q.hs + SHIP.hl);
        if ((d = Math.min(d, primClearance(q, (s0 + s1) / 2, x, y, roll, null, far, hw, hh))) < 0) return d;
        if (q.motion !== null) d = Math.min(d, primClearance(q, s0, x, y, roll, null, far, hw, hh), primClearance(q, s1, x, y, roll, null, far, hw, hh));
      }
      return d;
    };
    for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
      const x = x0 + i * H, y = Y0 + j * H, out = Math.abs(x) > BOUNDS.x, stray = this.strip ? Math.max(0, Math.abs(x - keep) - this.strip.half) : 0;
      let off = row.length ? 18 : 0, spot = null;                   // line up early, and aim for the middle
      for (const g of row) {
        const c = Math.cos(g.rot), n = Math.sin(g.rot), dx = x - g.x, dy = y - g.y, along = dx * c + dy * n, side = dy * c - dx * n;
        off = Math.min(off, Math.max(0, (g.worth ? 0 : this.taste) + Math.hypot(g.worth ? side : Math.max(0, Math.abs(side) - g.halfGap / 3), Math.max(0, Math.abs(along) - Math.max(0, g.halfLen - 3.5)))));
        if (g.worth && Math.abs(side) <= 1.1 && Math.abs(along) < g.halfLen - 1.3) spot = { r: eighth(g.rot), x: x + side * n, y: y - side * c };
      }
      const free = prims.length ? gap(x, y, 0, 0, 0, RADIUS + 1.5) : 9;
      if (free < RADIUS + 0.1) tight[cell(0, i, j)] = 1;
      for (let r = 0; r < NR; r++) {
        const at = spot?.r === r && free < RADIUS + 1 && gap(spot.x, spot.y, r * Q, SHIP.hw, SHIP.hh, 1.5) > 0.1 ? spot : null;
        const d = at ? this.care : free > RADIUS + 1.2 ? 9 : free < 0.1 ? -1 : gap(x, y, r * Q, SHIP.hw, SHIP.hh, 1.5);
        if (at) aim.set(cell(r, i, j), at);
        cost[cell(r, i, j)] = (out ? 500 : 0) + 4 * stray + 0.09 * off + (d < 0.12 ? 500 - 100 * Math.max(-1, d) : 3 * Math.max(0, this.care - d));
      }
    }
    const made = { key, cost, tight, aim, busy: prims.length > 0 }; this.layers.set(k, made);
    return made;
  }

  // The cheapest way through the layers ahead, worked out backwards from the last one.
  think() {
    const { ship } = this.sim, n = Math.round(this.plan / DT), pace = ship.cruise / ship.speed, max = lateralMax(ship.speed) * DT * pace / H, moves = [], price = [];
    while (this.edge(this.first + 1) <= ship.s) this.layers.delete(this.first++);
    if (this.x0 === null || Math.abs(ship.x - this.x0 - (NX - 1) / 2 * H) > 7) { this.x0 = Math.round(ship.x / H - (NX - 1) / 2) * H; this.layers.clear(); }
    for (let i = -PAD; i <= PAD; i++) for (let j = -PAD; j <= PAD; j++) {
      const d = Math.hypot(i, j), u = d / (max * this.comfort);
      if (d < Math.min(max * 0.92, PAD + 0.2)) { moves.push(i * PY + j); price.push(0.3 * u * u + 6 * Math.max(0, u - 1)); }
    }
    const { turned, to } = buf, turning = pace > 0.8 ? 1 : 1.5;
    let after = buf.a.fill(0), now = buf.b;
    for (let m = n - 1; m >= 0; m--) {
      const { cost, tight } = this.layer(this.first + m), back = (buf.back[m] ??= new Int32Array(SIZE));
      turned.fill(1e9); now.fill(1e9);
      for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) for (let r = 0; r < NR; r++) {
        const c = cell(r, i, j); let best = after[c], w = r;
        // A turn needs room for any roll.
        if (!tight[cell(0, i, j)]) for (let z = 0; z < NR; z++) { const v = after[cell(z, i, j)] + (z === r ? 0 : turning); if (v < best) { best = v; w = z; } }
        turned[c] = best; to[c] = w;
      }
      for (let r = 0; r < NR; r++) for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
        const c = cell(r, i, j); let best = Infinity, w = c;
        for (let k = 0; k < moves.length; k++) { const v = turned[c + moves[k]] + price[k]; if (v < best) { best = v; w = c + moves[k]; } }
        now[c] = best + cost[c]; back[c] = to[w] * PC + w % PC;
      }
      [after, now] = [now, after];
    }
    const near = (v, v0, k) => Math.min(k - 1, Math.max(0, Math.round((v - v0) / H)));
    let c = cell(eighth(ship.rollTo), near(ship.x, this.x0, NX), near(ship.y, Y0, NY));
    this.route = []; let easy = true;
    for (let m = 0; m < n; m++) {
      const L = this.layer(this.first + m), at = L.aim.get(c), i = Math.floor((c % PC) / PY) - PAD, j = (c % PY) - PAD;
      this.route.push({ r: Math.floor(c / PC), x: at?.x ?? this.x0 + i * H, y: at?.y ?? Y0 + j * H, s: this.edge(this.first + m) });
      if (m < 1.1 / DT && (L.cost[c] > 1.6 || at)) easy = false;
      c = buf.back[m][c];
    }
    // Is this a moment to push the button?
    const { sim } = this, some = this.open ? 0.03 : 0.35, burns = sim.danger > 0.1, fear = this.boost === 'fear' || burns;
    this.open = this.boost === 'always' ? true : this.boost === 'never' ? false : (easy || fear && this.open || burns && this.rng.chance(0.3)) && sim.fuel > some && (this.boost !== 'fear' || sim.danger > 0) && (this.open || this.rng.chance(burns ? 0.6 : this.nerve));
  }

  // The two ends of the piece of route that the ship is on `sec` seconds from now.
  ahead(sec) {
    const { route, sim: { ship } } = this, s = ship.s + ship.speed * sec; let k = route.findIndex((p) => p.s > s);
    if (k < 0) k = route.length - 1;
    return [route[Math.max(0, k - 1)], route[k], s];
  }

  fly(dt) {
    const { inp, sim: { ship } } = this;
    this.t += dt; this.look();
    if (this.t >= this.next) { this.think(); this.next = this.t + this.think_; }
    const keep = Math.exp(-dt / 0.45), kick = this.wander * Math.sqrt(1 - keep * keep);
    this.wx = this.wx * keep + this.normal() * kick; this.wy = this.wy * keep + this.normal() * kick;
    // Steers for a point a moment ahead on the route: the stick says how fast, so the hand closes the loop.
    const lead = 0.2, [a, b, s] = this.ahead(lead), t = b.s > a.s ? Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s))) : 1, max = lateralMax(ship.speed);
    const vx = (a.x + (b.x - a.x) * t + this.wx - ship.x) / lead, vy = (a.y + (b.y - a.y) * t + this.wy - ship.y) / lead;
    inp.ax += (Math.max(-1, Math.min(1, vx / max)) - inp.ax) * Math.min(1, dt / 0.05);
    inp.ay += (Math.max(-1, Math.min(1, vy / max)) - inp.ay) * Math.min(1, dt / 0.05);
    inp.flip = inp.tapL = inp.tapR = false; inp.boost = this.open;
    const want = this.ahead(0.32)[1].r, turn = (want - eighth(ship.rollTo) + 4) % 4;
    if (turn === 0) this.press = null;
    else if (this.press?.want !== want) this.press = { want, at: this.t + Math.max(0, 0.06 + this.normal() * this.jitter), wrong: this.rng.chance(this.slip) };
    else if (this.t >= this.press.at) {
      if (this.press.wrong) { this.press.wrong = false; this.press.at = this.t + 0.35; inp[turn === 2 ? 'tapL' : 'flip'] = true; }
      else { inp[['', 'tapL', 'flip', 'tapR'][turn]] = true; this.press = null; }
    }
    return inp;
  }
}

// Holds the stick and does nothing else, but takes the fire out of the bargain.
export function blind(seed, { lane = 0, ax = 0, roll = 0, y = 0, startSector = 0 } = {}) {
  const sim = new Sim({ seed, lane, startSector }), inp = makeInput(), s0 = sim.ship.s; inp.mode = 'stick';
  sim.ship.y = y;
  for (let i = 0; sim.alive && !sim.escaped; i++) { inp.ax = ax; inp.flip = roll === 2 && i === 0; inp.tapL = roll === 1 && i === 0; sim.lead = 600; sim.step(1 / 60, inp); }
  return { dist: sim.stats.dist - s0, time: sim.time };
}

export function flight(seed, name, { to = ESCAPE, lane = 0, startSector = 0, ...o } = {}) {
  const { think, ...person } = { ...PILOTS[name], ...o }, sim = new Sim({ seed, lane, startSector }), pilot = new Pilot(sim, seed, { ...person, think_: think });
  let where = null, near = 0, boosted = 0, blast = false;
  while (sim.alive && !sim.escaped && sim.ship.s < to) {
    sim.step(1 / 60, pilot.fly(1 / 60));
    near += sim.danger > 0 ? 1 / 60 : 0; boosted += sim.boosting ? 1 / 60 : 0;
    for (const e of sim.events) if (e.type === 'crash') { blast = e.look === 'blast'; where = blast ? 'fire' : e.look; }
  }
  const p = where && !blast ? sim.course.patterns.find((q) => q.s0 <= sim.ship.s + 3 && q.s1 >= sim.stats.dist - 3 && Math.abs(q.lane * LANE - sim.ship.x) <= LANE / 2 + 2) : null;
  return { dist: sim.stats.dist, time: sim.time, fire: blast, by: p?.type ?? where ?? 'out', near: near / sim.time, boosted: boosted / sim.time, stats: sim.stats, shields: sim.shields, lead: sim.lead };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const runs = +process.argv[2] || 12, names = process.argv.slice(3), extra = {};
  for (const n of names.filter((e) => e.includes('='))) { const [k, v] = n.split('='); extra[k] = isNaN(+v) ? v : +v; }
  for (const name of names.some((e) => PILOTS[e]) ? names.filter((e) => PILOTS[e]) : Object.keys(PILOTS)) {
    const t0 = performance.now(), all = Array.from({ length: runs }, (_, i) => flight(i + 1, name, extra)), d = all.map((r) => r.dist).sort((a, b) => a - b), by = {};
    for (const r of all) by[r.by] = (by[r.by] ?? 0) + 1;
    const mean = (f) => all.reduce((n, r) => n + f(r), 0) / runs, q = (p) => (d[Math.min(runs - 1, Math.floor(p * runs))] / 1000).toFixed(1);
    console.log(`${name.padEnd(9)} median ${q(0.5)} km, quarter ${q(0.25)}, best quarter ${q(0.75)}, best ${q(1)}; ${mean((r) => r.time).toFixed(0)} s; fire ${(100 * mean((r) => +r.fire)).toFixed(0)}%; in danger ${(100 * mean((r) => r.near)).toFixed(0)}% of the time, boosting ${(100 * mean((r) => r.boosted)).toFixed(0)}%; threads ${mean((r) => r.stats.threads).toFixed(1)}, cells ${mean((r) => r.stats.cells).toFixed(1)}, grazes ${mean((r) => r.stats.grazes).toFixed(1)}, shields ${mean((r) => r.shields).toFixed(1)}; ${JSON.stringify(by)} [${((performance.now() - t0) / 1000).toFixed(1)} s]`);
  }
}
