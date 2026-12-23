// The course generator. Pure: Node and browser.
//
// It always works in the same order: first the golden path (where a good pilot would be, and at what
// roll), then the obstacles around it. An obstacle that would come within the margin of the ship as it
// flies that path is dropped, so every course can be flown. Each pattern has its own random stream made
// from the seed and its number, so a course does not depend on how far ahead it was asked for.
import { SHIP, SECTOR_LEN, speedAt, lateralMax } from './config.js';
import { Rng, hashSeed } from './rng.js';
import { sectorInfo } from './sectors.js';
import { primClearance, rollDiff, reachS } from './collide.js';

const PI = Math.PI, Q = PI / 4, UP = PI / 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const RUN_IN = 260;                 // empty start of a run
const CLEAR_AFTER = 200;            // empty after a gateway
const CLEAR_BEFORE = 160;           // empty before the next one
const MAX_PRIMS = 88;               // per pattern
const PATH = { x: 18.5, y: 8.8 };   // the golden path stays this close to the centre line
const PATH_LOAD = 0.45;             // share of the ship's sideways speed the golden path may use
const SHIP_R = Math.hypot(SHIP.hw, SHIP.hh);

// 0 at the start, towards 1 with distance. Speed keeps rising too, so laps never repeat in feel.
export const difficultyAt = (s) => 1 - Math.exp(-Math.max(0, s) / 7000);
// Least gap between the golden path's ship box and any obstacle.
export const marginAt = (s) => lerp(0.55, 0.28, difficultyAt(s));

// What each sector builds with.
const LOOKS = {
  intake:  { block: ['panel', 'panel', 'panel', 'hazard'], bar: 'column', girder: 'beam', wall: 'panel', cap: 'hazard', slab: 'panel', round: true },
  spine:   { block: ['greeble', 'greeble', 'panel'], bar: 'greeble', girder: 'beam', wall: 'greeble', cap: 'panel', slab: 'greeble', round: false },
  foundry: { block: ['rib', 'rib', 'hazard'], bar: 'rib', girder: 'rib', wall: 'rib', cap: 'hazard', slab: 'rib', round: true },
  archive: { block: ['mono'], bar: 'mono', girder: 'mono', wall: 'mono', cap: 'panel', slab: 'mono', round: false },
  breach:  { block: ['panel', 'greeble'], bar: 'panel', girder: 'beam', wall: 'panel', cap: 'greeble', slab: 'greeble', round: false },
  heart:   { block: ['mono', 'mono', 'greeble'], bar: 'mono', girder: 'mono', wall: 'mono', cap: 'rib', slab: 'mono', round: false },
};

// Pattern weights per sector. `open` is the pattern a sector introduces itself with on the first lap.
const MIX = {
  intake:  { open: 'blocks',    w: { blocks: 3, pillars: 2.5, beams: 2, slit: 3 },            rots: [0, UP] },
  spine:   { open: 'knife',     w: { slit: 3, pillars: 2.5, knife: 2.5, beams: 2 },           rots: [0, UP] },
  foundry: { open: 'rotor',     w: { rotor: 3, pistons: 3, slit: 3 },                         rots: [0, UP, Q, -Q] },
  archive: { open: 'monoliths', w: { monoliths: 3.5, corkscrew: 2, slit: 2, beams: 1.5 },     rots: [0, UP, UP, Q, -Q] },
  breach:  { open: 'debris',    w: { debris: 3.5, slit: 3, knife: 1.5 },                      rots: [Q, -Q, Q, -Q, UP] },
  heart:   { open: 'lasers',    w: { lasers: 3.5, iris: 2.5, corkscrew: 1.5, rotor: 1.5 },    rots: [0, UP, Q, -Q] },
};

// ---------------------------------------------------------------------------------------- golden path

class Path {
  constructor(s) {
    this.knots = [{ s, x: 0, y: 0, mx: 0, my: 0 }];   // cubic Hermite, slopes in metres per metre
    this.turns = [];                                  // { s0, s1, r0, r1 }
    this.i = 0; this.j = 0;                           // where the last lookup ended
  }
  get last() { return this.knots[this.knots.length - 1]; }

  // Smooth curve from the current end through `points`, at rest at both ends. Slopes follow the
  // monotone rule, so the path never swings wider than the points it was given.
  add(points) {
    const p = [this.last, ...points], n = p.length;
    for (let k = 1; k < n; k++) { p[k].mx = 0; p[k].my = 0; }
    for (const [v, m] of [['x', 'mx'], ['y', 'my']]) {
      for (let k = 1; k < n - 1; k++) {
        const a = (p[k][v] - p[k - 1][v]) / (p[k].s - p[k - 1].s), b = (p[k + 1][v] - p[k][v]) / (p[k + 1].s - p[k].s);
        if (a * b > 0) p[k][m] = Math.sign(a) * Math.min(2 * a * b / (a + b) * Math.sign(a), 1.4 * Math.abs(a), 1.4 * Math.abs(b));
      }
    }
    this.knots.push(...points);
  }

  // turning: the ship may be at any roll here
  at(s, out) {
    const k = this.knots;
    let i = Math.min(this.i, k.length - 1);
    while (i > 0 && k[i].s > s) i--;
    while (i < k.length - 1 && k[i + 1].s <= s) i++;
    this.i = i;
    const a = k[i], b = k[i + 1];
    if (b === undefined || s <= a.s) { out.x = a.x; out.y = a.y; }
    else {
      const h = b.s - a.s, t = (s - a.s) / h, u = 1 - t;
      const h0 = u * u * (1 + 2 * t), h1 = t * t * (3 - 2 * t), g0 = u * u * t * h, g1 = -t * t * u * h;
      out.x = a.x * h0 + b.x * h1 + a.mx * g0 + b.mx * g1;
      out.y = a.y * h0 + b.y * h1 + a.my * g0 + b.my * g1;
    }
    const r = this.turns;
    out.roll = 0; out.turning = false;
    if (r.length > 0) {
      let j = Math.min(this.j, r.length - 1);
      while (j > 0 && r[j].s0 > s) j--;
      while (j < r.length - 1 && r[j + 1].s0 <= s) j++;
      this.j = j;
      const e = r[j], t = clamp((s - e.s0) / (e.s1 - e.s0), 0, 1);
      out.roll = e.r0 + (e.r1 - e.r0) * t * t * (3 - 2 * t);
      out.turning = t > 0 && t < 1;
    }
    return out;
  }

  prune(s) {
    let n = 0;
    while (n < this.knots.length - 2 && this.knots[n + 1].s < s) n++;
    if (n > 0) this.knots.splice(0, n);
    n = 0;
    while (n < this.turns.length - 1 && this.turns[n].s1 < s && this.turns[n + 1].s0 < s) n++;
    if (n > 0) this.turns.splice(0, n);
    this.i = this.j = 0;
  }
}

// ----------------------------------------------------------------------------------- pattern builder

const at = { x: 0, y: 0, roll: 0, turning: false };

class Builder {
  constructor(course, type, rng, s0, lo, hi, easy) {
    this.course = course; this.path = course.path; this.type = type; this.rng = rng;
    this.s0 = s0; this.hi = hi; this.easy = easy;
    this.v = speedAt(s0 + 1300);                      // a little fast, so times err on the kind side
    this.d = difficultyAt(s0);
    this.info = sectorInfo(course.sectorAt(s0));
    this.looks = LOOKS[this.info.def.id];
    this.rots = MIX[this.info.def.id].rots;
    this.prims = []; this.gates = []; this.cells = [];
    this.dropped = 0;                                // structural pieces lost to the margin (should stay 0)
    this.blocked = false;                            // ends with something that hid the view
    // Where the first obstacle's front may stand.
    this.runUp = easy?.runUp ?? (course.blocked ? 1.3 : lerp(1.15, 0.85, this.d));
    this.front = Math.max(lo, s0 + this.m(this.runUp));
    this.free = s0;                                  // the ship has room to turn from here on
    this.path.add([{ s: s0, x: this.x, y: this.y }]);
  }
  get x() { return this.path.last.x; }
  get y() { return this.path.last.y; }
  m(sec) { return sec * this.v; }
  // Longest move the golden path may make in `sec` seconds, at rest at both ends (peak = 1.5 x mean).
  reach(sec) { return 0.96 * PATH_LOAD * lateralMax(this.v) * Math.max(0, sec) / 1.5; }
  between(a, b) { return lerp(a, b, this.d); }
  // Time between holes that need aiming. Longer after a wall, since the next one was hidden behind it.
  gateTime(wall) { return wall ? this.between(1.75, 1.22) : this.between(1.6, 0.8); }
  full(n = 1) { return this.prims.length + n > MAX_PRIMS; }

  // A place to go next: at most `far`, at least `near` away, inside the path bounds.
  hop(near, far, bx = PATH.x, by = PATH.y, x = this.x, y = this.y) {
    const { rng } = this;
    let best = null, score = -1;
    for (let k = 0; k < 12; k++) {
      const a = rng.range(0, 2 * PI), r = rng.range(Math.min(near, far), far);
      const nx = clamp(x + Math.cos(a) * r, -bx, bx), ny = clamp(y + Math.sin(a) * r, -by, by);
      const got = Math.hypot(nx - x, ny - y);
      if (got > score) { score = got; best = { x: nx, y: ny }; }
      if (got >= near) break;
    }
    return best;
  }

  // Turn the golden path to the nearest roll that fits `rot`, done a moment before `by`.
  turn(rot, by, from = this.free) {
    const c = this.course;
    let diff = rollDiff(rot, c.roll);
    if (Math.abs(diff) < 1e-6) return;
    if (Math.abs(diff) > UP - 1e-6) diff = UP * (this.lean < 0 ? 1 : -1);   // moving right rolls clockwise
    const end = by - this.m(0.1), len = Math.min(this.m(Math.abs(diff) > 1 ? 0.44 : 0.34), end - from);
    const s1 = end - Math.min((end - from - len) * 0.5, this.m(0.5));
    this.path.turns.push({ s0: s1 - len, s1, r0: c.roll, r1: c.roll + diff });
    c.roll += diff;
  }

  // True if the golden path keeps its margin from the prim, over every metre where the two overlap.
  clear(p) {
    const r = reachS(p), z = p.s + r, m = marginAt(p.s) + 0.01;
    for (let s = p.s - r; ;) {
      this.path.at(s, at);
      let d;
      if (at.turning) d = primClearance(p, s, at.x, at.y, 0, null, Infinity, 0, 0, true) - SHIP_R;
      else d = primClearance(p, s, at.x, at.y, at.roll, null, 12, SHIP.hw, SHIP.hh, true);
      if (d < m) return false;
      if (s >= z) return true;
      // Nothing closes in faster than about 1.6 m per metre flown; far away, look less often.
      s = Math.min(z, s + Math.max(0.4, (d - m - 1.4) / 1.6));
    }
  }

  prim(s, x, y, hs, hx, hy, look, o = {}) {
    return { s, x, y, hs, hx, hy, rot: o.rot ?? 0, kind: o.kind ?? 'box', look, shape: o.shape ?? 'box',
      tint: this.rng.next(), motion: o.motion ?? null, gate: o.gate ?? false, grazed: false };
  }
  // Add a prim if the golden path stays clear of it.
  put(p, must = false) {
    if (this.full() || p.s - p.hs < this.front - 0.01 || p.s + p.hs > this.hi) { if (must) this.dropped++; return false; }
    if (!this.clear(p)) { if (must) this.dropped++; return false; }
    this.prims.push(p);
    return true;
  }
  // The same for loose pieces, which must not grow into each other either.
  scatter(p) {
    const ex = (q) => Math.abs(q.hx * Math.cos(q.rot)) + Math.abs(q.hy * Math.sin(q.rot));
    const ey = (q) => Math.abs(q.hx * Math.sin(q.rot)) + Math.abs(q.hy * Math.cos(q.rot));
    const px = ex(p), py = ey(p);
    for (const q of this.prims) {
      if (Math.abs(q.s - p.s) < q.hs + p.hs && Math.abs(q.x - p.x) < ex(q) + px && Math.abs(q.y - p.y) < ey(q) + py) return false;
    }
    return this.put(p);
  }

  gate(s, x, y, rot, halfLen, halfGap, kind = 'slit') {
    const g = { id: this.course.gateId++, s, x, y, rot, halfLen, halfGap, kind, from: s };   // from: where the hole begins
    this.gates.push(g);
    return g;
  }

  // A run of pickups on the golden path that ends at `s`.
  cellRun(s, n = this.rng.int(4, 8)) {
    for (let k = n - 1; k >= 0; k--) {
      const cs = s - k * 14;
      if (cs < this.s0 + 20 || cs > this.path.last.s) continue;
      this.path.at(cs, at);
      this.cells.push({ id: this.course.cellId++, s: cs, x: at.x, y: at.y, taken: false });
    }
  }

  // A line of pickups through the gateway, so that the longest empty stretch still asks for a hand on the stick.
  welcome() {
    const stop = Math.min(this.s0 + 108, ...this.cells.map((c) => c.s - 14));
    for (let s = this.s0 + 24; s <= stop; s += 14) {
      this.path.at(s, at);
      this.cells.push({ id: this.course.cellId++, s, x: at.x, y: at.y, taken: false });
    }
  }

  // Fly to (x, y), arriving settled just before `s - half`, and hold still until `s + half`.
  settle(s, half, x, y) {
    const a = s - half - SHIP.hl - this.m(0.07), b = s + half + SHIP.hl;
    this.lean = x - this.x;
    this.path.add([{ s: this.free, x: this.x, y: this.y }, { s: a, x, y }, { s: b, x, y }]);
    this.free = b + this.m(0.02);
  }

  // A wall over the whole area with one slot. Four pieces turned with the slot: two slabs beside it and
  // two caps in line with it, in another look, so the slot's angle can be read from far away.
  // `open`: the pieces slide shut on arrival. `dial`: the whole wall turns, and stops being wrong at `s`.
  slot(s, x, y, rot, halfLen, halfGap, hs, { size = 115, open = null, dial = 0 } = {}) {
    const ux = Math.cos(rot), uy = Math.sin(rot);
    const L = this.looks, h = size / 2, c = (size - halfLen) / 2;
    for (const k of [-1, 1]) {
      const v = k * (halfGap + h), u = k * (halfLen + c);
      const move = (dx, dy) => open ? { type: 'slide', dx, dy, range: open.range } : dial ? { type: 'spin', rate: dial, cx: x, cy: y } : null;
      this.put(this.prim(s, x - uy * v, y + ux * v, hs, size, h, L.wall,
        { rot, gate: true, motion: move(-uy * k * open?.side, ux * k * open?.side) }), true);
      this.put(this.prim(s, x + ux * u, y + uy * u, hs, c, halfGap, L.cap,
        { rot, gate: true, motion: move(ux * k * open?.end, uy * k * open?.end) }), true);
    }
    return this.gate(s, x, y, rot, halfLen, halfGap);
  }

  finish() {
    let s1 = Math.max(this.s0, this.path.last.s);
    for (const p of this.prims) s1 = Math.max(s1, p.s + p.hs + SHIP.hl);
    this.path.add([{ s: s1 + 0.01, x: this.x, y: this.y }]);
    this.gates.sort((a, b) => a.s - b.s); this.cells.sort((a, b) => a.s - b.s);
    return { s0: this.s0, s1, prims: this.prims, gates: this.gates, cells: this.cells };
  }
}

// ------------------------------------------------------------------------------------------ patterns
// Each takes a Builder and returns nothing. `need` is the least time, in seconds, it must have to run.

// Which roll the next slot asks for. Mostly not the same as the last one, so the player keeps turning.
function nextRot(b) {
  let r;
  do r = b.rng.pick(b.rots); while (Math.abs(rollDiff(r, b.course.slotRot)) < 0.1 && !b.rng.chance(0.2));
  return (b.course.slotRot = r);
}

// A city of cubes on a lattice. Lanes run straight through it and get blocked one after the other: the
// lane you are in is always the next one to close.
function blocks(b) {
  const { rng, d, looks } = b, beat = b.easy ? 1.3 : b.between(1.02, 0.76), gx = 8.5, gy = 7;
  const n = b.easy ? 4 : rng.int(4, 5), reach = b.reach(beat), x0 = b.x, y0 = b.y;
  b.turn(0, b.front);
  const rows = [], pts = [];
  let x = x0, y = y0, s = b.front + 5, was = null;
  for (let i = 0; i < n && s < b.hi - 8; i++, s += b.m(beat)) {
    const opts = [];
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const nx = x + di * gx, ny = y + dj * gy, far = Math.hypot(di * gx, dj * gy);
      if (far === 0 || far > reach || Math.abs(nx) > PATH.x || Math.abs(ny) > PATH.y) continue;
      if (was && Math.hypot(nx - was.x, ny - was.y) < 1) continue;
      opts.push({ x: nx, y: ny });
    }
    const to = opts.length ? rng.pick(opts) : { x: clamp(x + (x > 0 ? -gx : gx), -PATH.x, PATH.x), y };
    rows.push({ s, x, y });                            // this row closes the lane being left
    was = { x, y }; x = to.x; y = to.y;
    pts.push({ s, x, y });
  }
  b.path.add(pts);
  const cube = (s, x, y, h, o) => b.scatter(b.prim(s, x, y, h * rng.range(0.85, 1.25), h, h * rng.range(0.85, 1.15), rng.pick(looks.block), o));
  const gap = b.m(beat);
  for (const r of rows) cube(r.s, r.x + rng.range(-0.6, 0.6), r.y + rng.range(-0.6, 0.6), rng.range(2.6, 3.7));
  // Then the rest of the city, in random order, so that a full budget thins it evenly. In reach the cubes
  // keep to the lattice. Outside it they grow with distance, up to giants, and the field has no visible edge.
  const fill = b.easy ? 0.2 : b.between(0.29, 0.37), lots = [];
  for (const r of rows) {
    const near = () => r.s + rng.range(-0.3, 0.3) * gap;
    for (let i = -4; i <= 4; i++) for (let j = -3; j <= 3; j++) {
      const cx = x0 + i * gx, cy = y0 + j * gy;
      if (Math.abs(cx) > 34 || Math.abs(cy) > 22 || !rng.chance(fill)) continue;
      lots.push({ k: rng.next(), s: near(), x: cx, y: cy, inner: true, h: rng.weighted([[rng.range(1.5, 2.1), 3], [rng.range(2.2, 3.2), 5], [rng.range(3.3, 4.2), 2]]) });
    }
    if (rng.chance(0.4)) lots.push({ k: 0, s: r.s + 0.5 * gap, x: x0 + (rng.int(-3, 2) + 0.5) * gx, y: y0 + (rng.int(-2, 1) + 0.5) * gy, h: rng.range(7, 7.6) });
    for (let k = 0; k < 8; k++) {
      const side = rng.sign(), wide = rng.chance(0.55), far = rng.next();
      lots.push({ k: rng.next() * 0.8, s: near(), x: wide ? side * (36 + 36 * far) : rng.range(-60, 60), y: wide ? rng.range(-42, 42) : side * (25 + 22 * far),
        h: k === 0 ? rng.range(8, 11) : 2.5 + 5 * far * rng.next() + rng.range(0, 1.5) });
    }
  }
  lots.sort((p, q) => p.k - q.k);
  for (const c of lots) {
    const sway = c.inner && d > 0.48 && rng.chance(0.18);          // later, some of the city moves
    cube(c.s, c.x, c.y, c.h, {
      rot: rng.chance(0.12) ? Q : 0,
      motion: sway ? { type: 'sway', dx: 0, dy: rng.sign() * rng.range(2, 3.5), freq: 2 * PI * 0.4 / b.v } : null,
    });
  }
  if (rng.chance(0.55) && rows.length > 2) b.cellRun(rng.pick(rows.slice(1)).s + gap * 0.5);
}

// Rows of parallel bars, the common part of pillars, beams and monoliths. The path slaloms:
// a normal row is spaced so that one bar stands exactly where the last gap was. A narrow row is a picket
// fence whose gaps all fit the ship at one roll only, and each of them counts as a gate.
function slalom(b, o) {
  const { rng } = b;
  const rows = [];
  let s = 0, last = null, x = b.x, y = b.y, narrows = 0;
  b.turn(0, b.front);
  for (let i = 0; i < o.rows; i++) {
    const ax = o.swap && i % 2 ? (o.axis === 'x' ? 'y' : 'x') : o.axis;
    const narrow = i > 0 && !last.narrow && rng.chance(o.narrow) || (o.must && narrows === 0 && i === o.rows - 1);
    const hs = narrow ? o.hs() * 0.8 : o.hs();
    const long = narrow || hs > 4;                      // hold the lane for as long as the bars last
    const hold = long ? hs + SHIP.hl + b.m(0.05) : 0;
    const beat = narrow ? Math.max(o.beat, b.gateTime(false)) : last?.narrow ? Math.max(o.beat, b.between(1.2, 0.85)) : o.beat;
    const si = i === 0 ? b.front + hs : Math.max(s + b.m(beat), last.s + last.hs + hs + b.m(beat * 0.72));
    if (si + hs > b.hi) break;
    const reach = b.reach((si - hold - (last ? last.s + last.hold : b.s0)) / b.v - (narrow ? 0.05 : 0));
    const limit = ax === 'x' ? PATH.x : PATH.y, p = ax === 'x' ? x : y, q = ax === 'x' ? y : x;
    const [near, far] = o.step ?? (ax === 'x' ? [5.2, 7.2] : [4.8, 6.4]);
    const step = Math.min(reach, rng.range(near, far));
    let dir = rng.sign();
    if (Math.abs(p + dir * step) > limit) dir = -dir;
    const np = p + dir * step;
    const drift = Math.sqrt(Math.max(0, reach * reach - step * step)) * rng.range(-0.6, 0.6);
    const nq = clamp(q + drift, ax === 'x' ? -PATH.y : -PATH.x, ax === 'x' ? PATH.y : PATH.x);
    x = ax === 'x' ? np : nq; y = ax === 'x' ? nq : np;
    let w, pitch, gap;
    if (narrow) { narrows++; gap = o.slim; w = rng.range(...o.wide); pitch = 2 * w + gap; }
    else { pitch = 2 * step; gap = Math.min(ax === 'x' ? rng.range(...o.gap) : rng.range(...o.gap) * 0.8, pitch - 1.6); w = (pitch - gap) / 2; }
    last = { s: si, hs, hold, ax, x, y, p: np, w, pitch, gap, narrow, long };
    rows.push(last);
    s = si;
  }
  if (rows.length === 0) return;
  // Path: straight through short rows, held still along long ones.
  const pts = [];
  for (const r of rows) {
    if (r.long) pts.push({ s: r.s - r.hold, x: r.x, y: r.y }, { s: r.s + r.hold, x: r.x, y: r.y });
    else pts.push({ s: r.s, x: r.x, y: r.y });
  }
  b.lean = pts[0].x - b.x;
  b.path.add(pts);
  // Rolls: only a narrow row demands one, and girders ask for a level wing.
  rows.forEach((r, i) => {
    const prev = rows[i - 1], from = prev ? prev.s + prev.hs + SHIP.hl : b.front;
    b.lean = prev ? r.x - prev.x : 0;
    if (r.narrow) b.turn(r.ax === 'x' ? UP : 0, r.s - r.hs - SHIP.hl, from);
    else if (r.ax === 'y' && i > 0) b.turn(0, r.s - r.hs - SHIP.hl, from);
  });
  for (const r of rows) {
    for (let k = -14; k < 14; k++) {
      const pos = r.p + (k + 0.5) * r.pitch, beside = k === 0 || k === -1;   // one of these closes the last lane
      if (Math.abs(pos) > (r.ax === 'x' ? o.span : Math.min(o.span, 46))) continue;
      if (!r.narrow && !beside && rng.chance(o.miss ?? 0.18)) continue;
      const p = o.make(r, pos);
      p.gate = r.narrow;
      b.put(p, beside);
    }
    if (r.narrow) {
      for (let k = -8; k <= 8; k++) {
        const pos = r.p + k * r.pitch;
        if (Math.abs(pos) > (r.ax === 'x' ? 23 : 12.5)) continue;
        if (r.ax === 'x') b.gate(r.s, pos, k === 0 ? r.y : 0, UP, k === 0 ? 14 : 16, r.gap / 2, 'gap');
        else b.gate(r.s, k === 0 ? r.x : 0, pos, 0, 26, r.gap / 2, 'gap');
      }
      if (rng.chance(0.55)) b.cellRun(r.s - r.hs - 8);
    }
  }
  if (b.cells.length === 0 && rng.chance(0.4)) b.cellRun(rng.pick(rows).s);
}

function pillars(b) {
  const { rng, looks, info } = b, round = looks.round && rng.chance(0.7), slab = !round && rng.chance(0.4);
  slalom(b, {
    axis: 'x', rows: b.easy ? 4 : rng.int(5, 7), beat: b.easy ? 1.3 : b.between(1.0, 0.76), step: b.easy ? [6.2, 7.4] : undefined,
    narrow: b.easy || (info.index === 0 && info.lap === 0) ? 0 : b.between(0.3, 0.45), must: info.def.id === 'spine',
    swap: b.d > 0.59 && rng.chance(0.35),
    hs: () => slab ? rng.range(3, 5) : rng.range(1.6, 3), slim: b.between(2.75, 2.1), wide: [3.6, 4.6], gap: b.easy ? [9.4, 11] : [6.2, 8], span: 72,
    make: (r, pos) => {
      const shape = round && !r.narrow ? (r.ax === 'x' ? 'cylY' : 'cylX') : 'box';
      const hs = shape === 'box' ? r.hs : Math.min(r.hs, r.w);
      return r.ax === 'x' ? b.prim(r.s, pos, 0, hs, r.w, 160, looks.bar, { shape }) : b.prim(r.s, 0, pos, hs, 200, r.w, looks.girder, { shape });
    },
  });
}

function beams(b) {
  const { rng, looks, info } = b, round = looks.round && rng.chance(0.4);
  slalom(b, {
    axis: 'y', rows: rng.int(5, 6), beat: b.between(1.0, 0.76),
    narrow: info.index === 0 && info.lap === 0 ? 0 : b.between(0.25, 0.4), swap: b.d > 0.19 && rng.chance(0.45), miss: 0.34,
    hs: () => rng.range(1.2, 2.6), slim: b.between(2.6, 1.9), wide: [3.4, 4.4], gap: [6.8, 8.6], span: 66,
    make: (r, pos) => {
      const shape = round && !r.narrow ? (r.ax === 'x' ? 'cylY' : 'cylX') : 'box';
      const hs = shape === 'box' ? r.hs : Math.min(r.hs, r.w);
      return r.ax === 'y' ? b.prim(r.s, 0, pos, hs, 200, r.w, looks.girder, { shape }) : b.prim(r.s, pos, 0, hs, r.w, 160, looks.bar, { shape });
    },
  });
}

// Shelves of black slabs. Long rows with an aisle across between them; the lanes shift at every aisle.
function monoliths(b) {
  const { rng } = b, tops = rng.range(0, 6);
  slalom(b, {
    axis: 'x', rows: rng.int(5, 6), beat: b.between(1.25, 0.95), narrow: b.between(0.45, 0.6), must: true, miss: 0.08,
    hs: () => b.m(rng.range(0.09, 0.15)), slim: b.between(2.75, 2.15), wide: [1.5, 2.1], gap: [8.6, 10], span: 56,
    make: (r, pos) => {
      // The skyline rolls, but never drops low enough to fly over.
      const top = 24 + 26 * Math.abs(Math.sin(pos * 0.09 + tops)) + rng.range(0, 10), foot = 24 + rng.range(0, 30);
      return b.prim(r.s, pos, (top - foot) / 2, r.hs, r.w, (top + foot) / 2, 'mono');
    },
  });
  // Fallen shelves lying across the aisles.
  const seen = new Set(b.prims.map((p) => p.s)), rows = [...seen].sort((p, q) => p - q);
  for (let i = 1; i < rows.length; i++) {
    if (!rng.chance(0.6)) continue;
    const s = (rows[i] + rows[i - 1]) / 2 + rng.range(-3, 3);
    b.scatter(b.prim(s, rng.range(-20, 20), rng.sign() * rng.range(3, 11), rng.range(1, 2), rng.range(26, 44), rng.range(0.8, 1.3), 'mono'));
  }
}

function slit(b) {
  const { rng, d } = b, teach = b.easy?.rot !== undefined;
  const n = teach ? 1 : d < 0.15 ? 1 : rng.int(1, d > 0.48 ? 3 : 2);
  let s = b.front;
  for (let i = 0; i < n; i++) {
    const hs = teach ? 1.5 : rng.range(1.2, 4), rot = teach ? b.easy.rot : nextRot(b);
    const L = teach ? 8 : b.between(7.5, 4) * rng.range(0.95, 1.1), G = teach ? b.easy.gap / 2 : b.between(1.38, 0.82);
    s += i === 0 ? hs : 2 * hs + b.m(b.gateTime(true));
    if (s + hs > b.hi) break;
    const time = (s - hs - b.free) / b.v - 0.12;
    const to = teach ? b.hop(3, 6, 8, 3) : b.hop(4, Math.min(11, b.reach(time)));
    const from = b.free;
    b.settle(s, hs, to.x, to.y);
    b.turn(rot, s - hs - SHIP.hl, from);
    // Later some walls turn like a dial, and the slot only comes round to its angle as you get there.
    const dial = d > 0.48 && rng.chance(b.between(0.05, 0.4)) ? rng.sign() * rng.range(0.35, 0.75) / b.v : 0;
    b.slot(s, to.x, to.y, rot, L, G, hs, { size: !teach && rng.chance(0.25) ? 200 : 115, dial });
    if (teach || rng.chance(0.65)) b.cellRun(s - hs - 10);
  }
  b.blocked = true;
}

// A screw through the hull: each slot is an eighth further round than the last, on a gentle helix.
function corkscrew(b) {
  const { rng } = b, n = rng.int(4, 7), dir = rng.sign(), r = rng.range(2, 3.4), pace = b.gateTime(false) * 0.95;
  const r0 = Math.round(b.course.roll / Q) * Q, c = b.hop(2, 7, 12, 5);
  let s = b.front;
  for (let i = 0; i < n; i++) {
    const hs = rng.range(1.2, 2.2), rot = r0 + dir * i * Q;
    s += i === 0 ? hs : hs * 2 + b.m(pace);
    if (s + hs > b.hi) break;
    const from = b.free;
    b.settle(s, hs, c.x + Math.cos(rot) * r, c.y + Math.sin(rot) * r);
    b.turn(rot, s - hs - SHIP.hl, from);
    b.slot(s, c.x + Math.cos(rot) * r, c.y + Math.sin(rot) * r, rot, b.between(7.5, 4.6), b.between(1.4, 0.92), hs);
    if (i === 0 && rng.chance(0.7)) b.cellRun(s - hs - 10);
  }
  b.blocked = true;
}

// Two slabs the size of buildings with a crack between them. Fly it on edge; bars cross the crack.
function knife(b) {
  const { rng, d, info } = b;
  const rot = UP + (d > 0.54 && rng.chance(info.lap > 0 ? 0.45 : 0.25) ? rng.sign() * Q : 0);
  const ux = Math.cos(rot), uy = Math.sin(rot), G = b.between(1.7, 1.32);
  const len = Math.min(clamp(b.m(rng.range(1.75, 2.3)), 120, 260), b.hi - b.front);
  const front = b.front, back = front + len, s = front + len / 2;
  const c = b.hop(3, Math.min(9, b.reach((front - b.s0) / b.v - 0.15)), 14, 4);
  b.lean = c.x - b.x;
  b.turn(rot, front - SHIP.hl);
  const inside = (w) => Math.abs(c.x + ux * w) <= PATH.x && Math.abs(c.y + uy * w) <= PATH.y;
  // Weave along the crack: each bar stands where the ship would be if it did not move.
  const pts = [{ s: front - SHIP.hl - b.m(0.06), x: c.x, y: c.y }, { s: front + b.m(0.08), x: c.x, y: c.y }], bars = [];
  const spacing = b.between(0.95, 0.72), margin = marginAt(front);
  let w = 0;
  for (let t = front + b.m(0.6); t < back - b.m(0.22); t += b.m(spacing)) {
    const half = rng.range(0.5, 1.1), step = Math.min(b.reach(bars.length ? spacing : 0.52), half + SHIP.hw + margin + rng.range(0.4, 1.4));
    let k = rng.sign();
    if (!inside(w + k * step)) k = -k;
    // If the step is too short to clear it, the bar gives way a little.
    const spare = step - half - SHIP.hw - margin - 0.12;
    bars.push({ s: t, w: w + k * Math.min(0, spare), half });
    // Later a second bar turns "over or under" into a window.
    if (d > 0.42 && rng.chance(0.5)) bars.push({ s: t, w: w + k * (step + SHIP.hw + margin + rng.range(0.9, 1.6) + half), half });
    w += k * step;
    pts.push({ s: t, x: c.x + ux * w, y: c.y + uy * w });
  }
  pts.push({ s: back + SHIP.hl, x: c.x + ux * w, y: c.y + uy * w });
  b.path.add(pts);
  b.free = back + SHIP.hl;
  for (const k of [-1, 1]) {
    const v = k * (G + 45);
    b.put(b.prim(s, c.x - uy * v, c.y + ux * v, len / 2, 100, 45, b.looks.slab, { rot, gate: true }), true);
  }
  for (const r of bars) {
    b.put(b.prim(r.s, c.x + ux * r.w, c.y + uy * r.w, Math.min(r.half, 1), r.half, G, 'hazard', { rot }));
  }
  b.gate(front + 2, c.x, c.y, rot, 40, G, 'gap');
  // The way out counts too: `from` tells the aim assist that the whole crack belongs to this gate.
  b.gate(back - 2, c.x + ux * w, c.y + uy * w, rot, 40, G, 'gap').from = front;
  if (rng.chance(0.7)) b.cellRun(back - b.m(0.15), clamp(Math.floor(len / 14) - 2, 4, 9));
  b.blocked = true;
}

// Great wheels, rim and all. The blades sweep past, and at the moment you cross, a wedge is open.
function rotor(b) {
  const { rng, d } = b, n = rng.int(1, 3), R = 47, RIM = 12;
  let s = b.front + b.m(0.35), spin = rng.sign();
  for (let i = 0; i < n; i++, spin = -spin) {
    const hs = rng.range(1.2, 2);
    if (i > 0) s += b.m(b.between(1.75, 1.2)) + 2 * hs;
    if (s + 8 > b.hi) break;
    const time = (s - hs - b.free) / b.v - 0.12, reach = Math.min(12, b.reach(time));
    let count = rng.int(4, d > 0.54 ? 7 : d > 0.25 ? 6 : 5);
    // A tight wheel wants the wing in line with the wedge.
    const tight = count >= 6, r = tight ? rng.range(7, 8) : rng.range(9, 11), w = tight ? rng.range(1.2, 1.5) : rng.range(1.5, 2.4);
    let best = null;
    for (let k = 0; k < 16; k++) {
      const to = b.hop(3, reach, 15, 7.5), phi = rng.int(0, 7) * Q, hx = to.x - Math.cos(phi) * r, hy = to.y - Math.sin(phi) * r;
      const cost = Math.max(0, Math.abs(hx) - 12) + Math.max(0, Math.abs(hy) - 9);
      if (best === null || cost < best.cost) best = { to, phi, hx, hy, cost };
      if (cost === 0) break;
    }
    const { to, phi, hx, hy } = best, from = b.free, rate = spin * b.between(0.6, 1.2) / b.v;
    b.settle(s, hs, to.x, to.y);
    b.turn(tight ? phi : 0, s - hs - SHIP.hl, from);
    const motion = () => ({ type: 'spin', rate, cx: hx, cy: hy });
    const blades = (m) => Array.from({ length: m }, (_, k) => {
      const a = phi + (2 * k + 1) * PI / m, mid = 1 + (R - 1) / 2;
      return b.prim(s, hx + Math.cos(a) * mid, hy + Math.sin(a) * mid, hs, (R - 1) / 2, w, 'blade', { rot: a, motion: motion() });
    });
    let set = blades(count);
    while (count > 3 && !set.every((p) => b.clear(p))) set = blades(--count);
    for (const p of set) b.put(p, true);
    b.put(b.prim(s, hx, hy, rng.range(4, 7), 3.2, 3.2, 'rib', { kind: 'disc', shape: 'cylS' }));
    for (let k = 0; k < RIM; k++) {
      const a = phi + (k + 0.5) * 2 * PI / RIM;
      b.put(b.prim(s, hx + Math.cos(a) * R, hy + Math.sin(a) * R, hs * 1.6, R * Math.tan(PI / RIM), 1.8, k % 3 ? 'rib' : 'hazard', { rot: a + UP, motion: motion() }));
    }
    if (count >= 6) {
      // The largest box in line with the wedge that starts at the inner wing tip.
      const a = PI / count, half = ((r - 1.9) * Math.sin(a) - w) / Math.cos(a);
      if (half > 0.7) b.gate(s, to.x, to.y, phi, 1.9, half, 'gap');
    }
    if (rng.chance(0.5)) b.cellRun(s - hs - 10);
  }
}

// Doors that close on a slot as you arrive.
function iris(b) {
  const { rng } = b, n = rng.int(1, 3);
  let s = b.front;
  for (let i = 0; i < n; i++) {
    const hs = rng.range(1, 2.2), rot = nextRot(b);
    s += i === 0 ? hs : 2 * hs + b.m(b.gateTime(true));
    if (s + hs > b.hi) break;
    const from = b.free, to = b.hop(3, Math.min(9, b.reach((s - hs - from) / b.v - 0.12)));
    b.settle(s, hs, to.x, to.y);
    b.turn(rot, s - hs - SHIP.hl, from);
    b.slot(s, to.x, to.y, rot, b.between(7, 4.4), b.between(1.45, 0.92), hs,
      { size: 130, open: { side: rng.range(13, 18), end: 10, range: b.m(b.between(1.6, 1.15)) } });
    if (rng.chance(0.6)) b.cellRun(s - hs - 10);
  }
  b.blocked = true;
}

// Rams in three storeys that punch in from both sides (or floor and ceiling) and leave one lane each.
function pistons(b) {
  const { rng, looks } = b, n = rng.int(4, 6), beat = b.between(1.3, 0.95);
  b.turn(0, b.front);
  let s = b.front + b.m(0.25), slimBefore = true;
  for (let i = 0; i < n; i++) {
    const hs = rng.range(2.5, 4.5), slim = !slimBefore && rng.chance(b.between(0.3, 0.45));
    if (i > 0) s += b.m(slim ? Math.max(beat, b.gateTime(false)) : beat) + hs;
    if (s + hs > b.hi) break;
    const flat = i % 2 === (b.id & 1);                                    // rams move along x, or along y
    const from = b.free, time = (s - hs - from) / b.v - 0.12, reach = b.reach(time);
    const step = Math.min(reach, flat ? rng.range(6, 9.5) : rng.range(5, 7)), limit = flat ? PATH.x : PATH.y;
    const p = flat ? b.x : b.y, q = flat ? b.y : b.x;
    let dir = rng.sign(); if (Math.abs(p + dir * step) > limit) dir = -dir;
    const np = clamp(p + dir * step, -limit, limit), nq = q + rng.range(-1, 1) * Math.min(3, Math.sqrt(Math.max(0, reach * reach - step * step)));
    const cq = clamp(nq, flat ? -PATH.y : -PATH.x, flat ? PATH.y : PATH.x);
    b.settle(s, hs, flat ? np : cq, flat ? cq : np);
    if (slim) b.turn(flat ? UP : 0, s - hs - SHIP.hl, from);
    else if (!flat) b.turn(0, s - hs - SHIP.hl, from);
    const lane = slim ? b.between(1.4, 1.02) : b.between(4.2, 3), storey = flat ? 6.4 : 7.4, throwBy = rng.range(20, 28), arm = flat ? 40 : 32;
    for (let k = -2; k <= 2; k++) {
      if (flat && Math.abs(k) === 2 && Math.abs(cq + k * 2 * storey) > 22) continue;
      const mid = cq + k * 2 * storey, lk = k === 0 ? np : clamp(np + rng.sign() * rng.range(5, 13), -limit - 3, limit + 3);
      for (const e of [-1, 1]) {
        if (k !== 0 && rng.chance(0.12)) continue;
        const u = lk + e * (lane + arm), motion = { type: 'slide', dx: flat ? e * throwBy : 0, dy: flat ? 0 : e * throwBy, range: b.m(rng.range(0.8, 1.15)) };
        b.put(b.prim(s, flat ? u : mid, flat ? mid : u, hs, flat ? arm : storey - 0.3, flat ? storey - 0.3 : arm,
          k === 0 ? 'hazard' : rng.pick([looks.block[0], 'rib']), { motion, gate: slim && k === 0 }), k === 0);
      }
    }
    if (slim) b.gate(s, flat ? np : cq, flat ? cq : np, flat ? UP : 0, storey - 0.3, lane, 'gap');
    if (rng.chance(slim ? 0.6 : 0.2)) b.cellRun(s - hs - 8, 4);
    slimBefore = slim;
  }
  b.blocked = true;
}

// Threads of light: loose ladders, combs that fit at one roll only, and wheels of light that turn.
function lasers(b) {
  const { rng, d } = b, n = rng.int(6, 8), beat = b.between(1.0, 0.78);
  b.turn(0, b.front);
  const line = (s, x, y, rot, motion) => b.prim(s, x, y, 0.06, 150, 0.06, 'laser', { rot, shape: 'cylX', motion });
  const rows = [];
  let s = b.front + 1, x = b.x, y = b.y, prev = { s: b.s0, comb: true, hold: 0 }, kind = null, used = 0;
  const cost = { level: 11, upright: 12, wheel: 5, comb: 16 };          // prims per row, to stay in the budget
  for (let i = 0; i < n; i++) {
    const next = [['level', 2.4], ['upright', 2.4], ['wheel', 2], ['comb', prev.comb ? 0 : b.between(1.6, 3)]]
      .filter((e) => e[0] !== kind && used + cost[e[0]] <= MAX_PRIMS);
    if (next.length === 0) break;
    kind = rng.weighted(next); used += cost[kind];
    const comb = kind === 'comb', hold = comb ? SHIP.hl + b.m(0.08) : 0;
    if (i > 0) s += b.m(comb ? Math.max(beat, b.gateTime(false)) : prev.comb ? Math.max(beat, 0.9) : beat);
    if (s + 1 > b.hi) break;
    const reach = b.reach((s - hold - prev.s - prev.hold) / b.v);
    let r;
    if (kind === 'level' || kind === 'upright') {
      const flat = kind === 'level', step = Math.min(reach, flat ? rng.range(3.4, 4.6) : rng.range(4.4, 6)), lim = flat ? PATH.y : PATH.x;
      let dir = rng.sign(); const p = flat ? y : x; if (Math.abs(p + dir * step) > lim) dir = -dir;
      if (flat) y = p + dir * step; else x = p + dir * step;
      r = { flat, pitch: 2 * step };
    } else {
      const to = b.hop(3, Math.min(7, reach), PATH.x - 2, PATH.y - 1, x, y);
      x = to.x; y = to.y;
      r = comb ? { rot: rng.pick([UP, Q, -Q, UP, 0]), pitch: b.between(3.1, 2.55) } : { phi: rng.int(0, 7) * Q, dist: rng.range(9, 12), m: rng.int(4, 5) };
    }
    prev = { ...r, kind, comb, s, x, y, hold };
    rows.push(prev);
  }
  if (rows.length === 0) return;
  b.path.add(rows.flatMap((r) => r.comb ? [{ s: r.s - r.hold, x: r.x, y: r.y }, { s: r.s + SHIP.hl, x: r.x, y: r.y }] : [{ s: r.s, x: r.x, y: r.y }]));
  // After a comb the wing goes back to level in time for the next row.
  rows.forEach((r, i) => {
    if (i === 0) return;
    b.lean = r.x - rows[i - 1].x;
    b.turn(r.comb ? r.rot : 0, r.s - SHIP.hl, rows[i - 1].s + SHIP.hl);
  });
  for (const r of rows) {
    const sway = d > 0.31 && rng.chance(0.4) ? rng.sign() * rng.range(1.5, 3) : 0, freq = 2 * PI * 0.45 / b.v;
    if (r.kind === 'level' || r.kind === 'upright') {
      for (let k = -9; k < 9; k++) {
        const pos = (r.flat ? r.y : r.x) + (k + 0.5) * r.pitch;
        if (Math.abs(pos) > (r.flat ? 34 : 48)) continue;
        const motion = sway ? { type: 'sway', dx: r.flat ? 0 : sway, dy: r.flat ? sway : 0, freq } : null;
        b.put(line(r.s, r.flat ? 0 : pos, r.flat ? pos : 0, r.flat ? 0 : UP, motion));
      }
    } else if (r.comb) {
      const vx = -Math.sin(r.rot), vy = Math.cos(r.rot);
      for (let k = -8; k < 8; k++) {
        const v = (k + 0.5) * r.pitch;
        const p = line(r.s, r.x + vx * v, r.y + vy * v, r.rot, null);
        p.gate = Math.abs(k + 0.5) < 1;
        b.put(p, p.gate);
      }
      for (const k of [-1, 0, 1]) b.gate(r.s, r.x + vx * k * r.pitch, r.y + vy * k * r.pitch, r.rot, 14, r.pitch / 2 - 0.06, 'gap');
      if (rng.chance(0.5)) b.cellRun(r.s - 8, 5);
    } else {
      const cx = r.x - Math.cos(r.phi) * r.dist, cy = r.y - Math.sin(r.phi) * r.dist, rate = rng.sign() * b.between(0.35, 0.8) / b.v;
      for (let k = 0; k < r.m; k++) b.put(line(r.s, cx, cy, r.phi + (k + 0.5) * PI / r.m, { type: 'spin', rate, cx, cy }));
    }
  }
}

// The hull is torn open here: tumbling rock and plating, less order than anywhere else.
function debris(b) {
  const { rng, looks } = b, beat = b.between(1.0, 0.76), n = rng.int(4, 5), gap = b.m(beat);
  b.turn(0, b.front);
  const pts = [], rows = [];
  let x = b.x, y = b.y, s = b.front + 6;
  for (let i = 0; i < n && s + 6 < b.hi; i++, s += gap) {
    rows.push({ s, x, y });
    const to = b.hop(6.5, Math.min(11, b.reach(beat)), PATH.x, PATH.y, x, y);
    x = to.x; y = to.y;
    pts.push({ s, x, y });
  }
  b.path.add(pts);
  const slow = (px, py) => ({ type: 'spin', rate: rng.sign() * rng.range(0.15, 0.6) / b.v, cx: px, cy: py });
  const rock = (rs, rx, ry, r) => b.scatter(b.prim(rs, rx, ry, r * 0.75, r, r, 'rock', { kind: 'disc', shape: 'rock', rot: rng.range(0, 2 * PI), motion: slow(rx, ry) }));
  const plate = (rs, px, py, hx, hs) => b.scatter(b.prim(rs, px, py, hs, hx, 0.2 + hx * 0.03, rng.pick([looks.wall, looks.wall, 'greeble']), { rot: rng.range(-UP, UP), motion: slow(px, py) }));
  for (const r of rows) rock(r.s, r.x, r.y, rng.range(3, 4.4));
  for (const r of rows) {
    const near = () => r.s + rng.range(-0.5, 0.5) * gap, a = rng.range(0, 2 * PI);
    // From the largest to the smallest: a moonlet, a torn deck, boulders, plates, gravel.
    rock(near(), Math.cos(a) * rng.range(46, 78), Math.sin(a) * rng.range(38, 54), rng.range(13, 24));
    plate(near(), -Math.cos(a) * rng.range(34, 50), -Math.sin(a) * rng.range(24, 36), rng.range(14, 24), rng.range(6, 14));
    for (let k = 0; k < 2; k++) rock(near(), r.x + rng.sign() * rng.range(13, 26), r.y + rng.range(-14, 14), rng.range(5, 8.5));
    for (let k = 0; k < 4; k++) plate(near(), rng.range(-32, 32), rng.range(-19, 19), rng.range(3, 9), rng.range(1.5, 6));
    for (let k = 0; k < 9; k++) rock(near(), rng.range(-36, 36), rng.range(-21, 21), 1 + 3.2 * rng.next() ** 1.8);
  }
  if (rng.chance(0.5) && rows.length > 2) b.cellRun(rng.pick(rows.slice(1)).s + gap * 0.5);
}

const PATTERNS = {
  blocks: { make: blocks, need: 3.2 }, pillars: { make: pillars, need: 3.2 }, beams: { make: beams, need: 3.2 },
  slit: { make: slit, need: 0.15 }, corkscrew: { make: corkscrew, need: 4.4 }, knife: { make: knife, need: 1.75 },
  rotor: { make: rotor, need: 0.7 }, iris: { make: iris, need: 0.15 }, pistons: { make: pistons, need: 3.4 },
  lasers: { make: lasers, need: 3.2 }, debris: { make: debris, need: 3.4 }, monoliths: { make: monoliths, need: 3.6 },
};
export const PATTERN_TYPES = Object.keys(PATTERNS);

// The first minute teaches: dodge, weave, then a slot you can take level, then one you cannot.
const LESSONS = [
  { type: 'blocks' }, { type: 'pillars' },
  { type: 'slit', rot: 0, gap: 3.2, runUp: 1.9 }, { type: 'slit', rot: UP, gap: 3.0, runUp: 3.5 },
];

// -------------------------------------------------------------------------------------------- course

export class Course {
  constructor(seed, { startSector = 0 } = {}) {
    this.seed = seed;
    this.start = startSector * SECTOR_LEN;
    this.patterns = [];
    this.path = new Path(this.start);
    this.roll = 0;                        // golden roll at the end of what exists
    this.slotRot = UP;                    // roll of the last slot
    this.end = this.start + RUN_IN;       // everything before this is final
    this.count = 0; this.gateId = 0; this.cellId = 0;
    this.blocked = false; this.recent = []; this.opened = -1;
    this.dropped = 0;
  }

  sectorAt(s) { return Math.max(0, Math.floor(s / SECTOR_LEN)); }
  pathAt(s, out = {}) { return this.path.at(s, out); }

  extend(toS) { while (this.end < toS) this.grow(); }

  prune(beforeS) {
    let n = 0;
    while (n < this.patterns.length && this.patterns[n].s1 < beforeS) n++;
    if (n > 0) { this.patterns.splice(0, n); this.path.prune(beforeS - 50); }
  }

  // One more pattern, or on to the next sector if nothing fits before the gateway.
  grow() {
    const n = this.sectorAt(this.end), base = n * SECTOR_LEN, hi = base + SECTOR_LEN - CLEAR_BEFORE;
    const lo = Math.max(base + CLEAR_AFTER, this.start + RUN_IN), s0 = Math.max(this.end, base);
    const { def, lap } = sectorInfo(n), v = speedAt(s0 + 1300);
    const rng = new Rng(hashSeed(`${this.seed}/${this.count}`));
    const lesson = this.start === 0 && n === 0 ? LESSONS[this.count] : undefined;
    const runUp = lesson?.runUp ?? (this.blocked ? 1.3 : 1.15);
    const room = (hi - Math.max(lo, s0 + runUp * v)) / v;            // seconds of space for obstacles
    const type = lesson ? lesson.type : this.choose(rng, n, def, lap, room);
    if (type === null) { this.end = base + SECTOR_LEN; this.blocked = false; return; }

    const b = new Builder(this, type, rng, s0, lo, hi, lesson);
    b.id = this.count;
    PATTERNS[type].make(b);
    if (n > 0 && s0 === base) b.welcome();
    const made = b.finish();
    this.patterns.push({ id: this.count++, type, sector: n, ...made });
    this.end = made.s1 + 0.01;
    this.blocked = b.blocked;
    this.dropped += b.dropped;
    this.recent = [type, ...this.recent].slice(0, 2);
  }

  choose(rng, n, def, lap, room) {
    const fits = (t) => PATTERNS[t].need <= room, mix = MIX[def.id];
    if (this.opened !== n && lap === 0) { this.opened = n; if (fits(mix.open) && this.recent[0] !== mix.open) return mix.open; }
    // From the second lap a sector may borrow from any other.
    const w = { ...mix.w };
    if (lap > 0) for (const t of PATTERN_TYPES) w[t] = (w[t] ?? 0) + 0.35;
    const list = Object.entries(w).filter(([t]) => fits(t) && t !== this.recent[0]);
    if (list.length === 0) {
      // Only the end of a sector gets here. Slits fit anywhere, but three helpings in a row are too many.
      if (this.recent[0] !== 'slit' || this.recent[1] !== 'slit') return fits('slit') ? 'slit' : null;
      return n > 0 && fits('rotor') ? 'rotor' : null;
    }
    for (const e of list) if (e[0] === this.recent[1]) e[1] *= 0.5;
    return rng.weighted(list);
  }
}
