// The course generator. Pure: Node and browser.
//
// The hall is flown in lanes side by side. Each lane is its own stream of patterns with its own golden path
// (where a good pilot would be, and at what roll), and it always works in the same order: first the path, then
// the obstacles around it. An obstacle that would come within the margin of the ship as it flies that path is
// dropped, so every lane can be flown from start to end. Nothing a lane builds leaves its own strip, so no lane
// can block the path of another. Twice per sector a bulkhead, now and then a double one, crosses all of them at one distance.
//
// The lane that is furthest behind always grows next. That keeps the list of patterns in order of both id and
// s0, and makes a course the same whoever asks for it, and however far ahead.
import { SHIP, LANE, LANES, WALL_X, SECTOR_LEN, ESCAPE, speedAt, lateralMax } from './config.js';
import { Rng, hashSeed } from './rng.js';
import { sectorInfo, LAST } from './sectors.js';
import { primClearance, rollDiff, reachS } from './collide.js';

const PI = Math.PI, Q = PI / 4, UP = PI / 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const HALF = LANE / 2;              // a lane builds this far to either side of its middle
const TALL = 90;                    // walls and pillars run this far up and down: past floor and ceiling
const RUN_IN = 300;                 // empty start of a run
const RUN_OUT = 300;                // nothing solid this close to the way out
const CLEAR_AFTER = 200;            // empty after a gateway
const CLEAR_BEFORE = 160;           // empty before the next one
const MAX_PRIMS = 88;               // per pattern
const PATH = { x: 18.5, y: 8.8 };   // the golden path stays this close to the middle of its lane
const PATH_LOAD = 0.45;             // share of the ship's sideways speed the golden path may use
const SHIP_R = Math.hypot(SHIP.hw, SHIP.hh);
// The door a slot is cut into: a square plate that turns with the slot, over a square hole in the wall behind it.
// Turned by any angle it covers the hole, and with the path at its limit its corners still stay in the lane.
const DOOR = (HALF - PATH.x) / Math.SQRT2 - 0.1, HOLE = DOOR / Math.SQRT2 - 0.05;

// 0 at the start, towards 1 with distance. Speed keeps rising too, so laps never repeat in feel.
export const difficultyAt = (s) => 1 - Math.exp(-Math.max(0, s) / 10000);
// Least gap between the golden path's ship box and any obstacle.
export const marginAt = (s) => lerp(0.55, 0.28, difficultyAt(s));

// What each sector builds with.
const LOOKS = {
  intake:  { block: ['panel', 'panel', 'panel', 'hazard'], bar: 'column', post: 'hazard', girder: 'beam', wall: 'panel', cap: 'hazard', slab: 'panel', round: true },
  spine:   { block: ['greeble', 'greeble', 'panel'], bar: 'greeble', post: 'rib', girder: 'beam', wall: 'greeble', cap: 'panel', slab: 'greeble', round: false },
  foundry: { block: ['rib', 'rib', 'hazard'], bar: 'rib', post: 'hazard', girder: 'rib', wall: 'rib', cap: 'hazard', slab: 'rib', round: true },
  archive: { block: ['mono'], bar: 'mono', post: 'mono', girder: 'mono', wall: 'mono', cap: 'panel', slab: 'mono', round: false },
  breach:  { block: ['panel', 'greeble'], bar: 'panel', post: 'rib', girder: 'beam', wall: 'panel', cap: 'greeble', slab: 'greeble', round: false },
  heart:   { block: ['mono', 'mono', 'greeble'], bar: 'mono', post: 'rib', girder: 'mono', wall: 'mono', cap: 'rib', slab: 'mono', round: false },
};

// Pattern weights per sector. `open` is the pattern a sector introduces itself with, in the middle lane, on the first lap.
const MIX = {
  heart:   { open: 'lasers',    w: { lasers: 3.5, iris: 2.5, corkscrew: 1.5, rotor: 1.5 },    rots: [0, UP, Q, -Q] },
  foundry: { open: 'rotor',     w: { rotor: 2.5, pistons: 3, slit: 2, blocks: 1.5 },          rots: [0, UP, UP, Q, -Q] },
  spine:   { open: 'knife',     w: { slit: 2.5, pillars: 2.5, knife: 2.5, beams: 2 },         rots: [0, UP] },
  archive: { open: 'monoliths', w: { monoliths: 3.5, corkscrew: 2, slit: 2, beams: 1.5 },     rots: [0, UP, UP, Q, -Q] },
  intake:  { open: 'blocks',    w: { blocks: 3, pillars: 2.5, beams: 2, slit: 2.5, iris: 1 }, rots: [0, UP, Q, -Q] },
  breach:  { open: 'debris',    w: { debris: 3.5, slit: 3, knife: 1.5 },                      rots: [Q, -Q, Q, -Q, UP] },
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

// How the leaves of a door slide shut.
const doors = (rng, v, d) => ({ side: rng.range(13, 18), end: 10, range: v * lerp(1.6, 1.15, d) });

const at = { x: 0, y: 0, roll: 0, turning: false };
// Half the width and height that a turned prim takes up.
const wide = (q) => Math.abs(q.hx * Math.cos(q.rot)) + Math.abs(q.hy * Math.sin(q.rot));
const high = (q) => Math.abs(q.hx * Math.sin(q.rot)) + Math.abs(q.hy * Math.cos(q.rot));

class Builder {
  constructor(lane, type, rng, s0, lo, hi, { easy = null, bulk = null } = {}) {
    this.lane = lane; this.course = lane.course; this.path = lane.path; this.type = type; this.rng = rng;
    this.L = lane.L; this.R = lane.R;                // the strip it may build in
    this.s0 = s0; this.hi = hi; this.easy = easy; this.bulk = bulk;
    this.v = speedAt(s0 + 1000);                     // a little fast, so times err on the kind side
    this.pitch = Math.max(14, 0.1 * this.v);         // from one pickup of a run to the next
    // Lanes are not equally hard at the same place. The harder ones pay better.
    this.heat = bulk || easy ? 0 : rng.pick([-0.16, -0.05, 0.05, 0.16]);
    this.d = clamp(difficultyAt(s0) + this.heat, 0, 1);
    this.info = sectorInfo(this.course.sectorAt(s0));
    this.looks = LOOKS[this.info.def.id];
    this.rots = MIX[this.info.def.id].rots;
    this.prims = []; this.gates = []; this.cells = [];
    this.dropped = 0;                                // structural pieces lost to the margin (should stay 0)
    this.blocked = false;                            // ends with something that hid the view
    // Where the first obstacle's front may stand.
    this.runUp = bulk ? 1 : lane.blocked ? 1.3 : lerp(1.15, 0.85, this.d);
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
    const c = this.lane;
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
  // Add a prim if it stands inside the lane and the golden path stays clear of it.
  put(p, must = false) {
    const out = p.kind === 'disc' ? p.hx : wide(p), low = p.x - out < this.L - 0.01, high = p.x + out > this.R + 0.01;
    if (low || high || this.full() || p.s - p.hs < this.front - 0.01 || p.s + p.hs > this.hi + 0.01) { if (must) this.dropped++; return false; }
    if (!this.clear(p)) { if (must) this.dropped++; return false; }
    this.prims.push(p);
    return true;
  }
  // The same for loose pieces, which must not grow into each other either.
  scatter(p) {
    const px = wide(p), py = high(p);
    for (const q of this.prims) {
      if (Math.abs(q.s - p.s) < q.hs + p.hs && Math.abs(q.x - p.x) < wide(q) + px && Math.abs(q.y - p.y) < high(q) + py) return false;
    }
    return this.put(p);
  }
  // Keep something this wide inside the lane. What is pushed back stands flush with the border, so the
  // strip between two lanes is as full as the rest of the field.
  keep(x, half) { return clamp(x, this.L + half, this.R - half); }

  // A box between two corners.
  slab(s, x0, x1, y0, y1, hs, look, o) { return this.prim(s, (x0 + x1) / 2, (y0 + y1) / 2, hs, (x1 - x0) / 2, (y1 - y0) / 2, look, o); }
  // Posts at the borders of the lane, for girders to hang on. The side wall of the hall needs none.
  // Returns how far the girders reach.
  posts(s, hs, look, half = 1.1) {
    const ends = [this.L, this.R];
    for (const k of [0, 1]) {
      if (Math.abs(ends[k]) > HALF) continue;
      const x = ends[k] + (k ? -half : half);
      this.put(this.prim(s, x, 0, hs, half, TALL, look), true);
      ends[k] = x + (k ? -half : half) * 0.8;
    }
    return ends;
  }
  // A wall across the lane from floor to ceiling with a square hole in it.
  frame(s, x, y, hole, hs, look) {
    const o = { gate: true };
    this.put(this.slab(s, this.L, x - hole, -TALL, TALL, hs, look, o), true);
    this.put(this.slab(s, x + hole, this.R, -TALL, TALL, hs, look, o), true);
    this.put(this.slab(s, x - hole, x + hole, y + hole, TALL, hs, look, o), true);
    this.put(this.slab(s, x - hole, x + hole, -TALL, y - hole, hs, look, o), true);
  }

  gate(s, x, y, rot, halfLen, halfGap, kind = 'slit') {
    const g = { id: this.course.gateId++, lane: this.lane.k, s, x, y, rot, halfLen, halfGap, kind, from: s };   // from: where the hole begins
    this.gates.push(g);
    return g;
  }

  // Is there a run of pickups here? More often where it is hard.
  treat(p) { return this.rng.chance(p * (1 + 2 * this.heat)); }
  // A run of pickups on the golden path that ends at `s`.
  cellRun(s, n = this.rng.int(4, 8)) {
    for (let k = n - 1; k >= 0; k--) {
      const cs = s - k * this.pitch;
      if (cs < this.s0 + 20 || cs > this.path.last.s) continue;
      this.path.at(cs, at);
      this.cells.push({ id: this.course.cellId++, s: cs, x: at.x, y: at.y, taken: false });
    }
  }

  // A line of pickups through the gateway, so that the longest empty stretch still asks for a hand on the stick.
  welcome() {
    const stop = Math.min(this.s0 + 30 + 6 * this.pitch, ...this.cells.map((c) => c.s - this.pitch));
    for (let s = this.s0 + 24; s <= stop; s += this.pitch) {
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

  // A wall across the lane with one slot, cut into a door plate of four pieces that turn with it: two leaves
  // beside it and two caps in line with it, in another look, so the slot's angle can be read from far away.
  // `open`: the pieces slide shut on arrival. `dial`: the plate turns, and stops being wrong at `s`.
  slot(s, x, y, rot, halfLen, halfGap, hs, { open = null, dial = 0 } = {}) {
    const ux = Math.cos(rot), uy = Math.sin(rot), L = this.looks;
    const v = (DOOR + halfGap) / 2, u = (DOOR + halfLen) / 2;
    const move = (dx, dy) => open ? { type: 'slide', dx, dy, range: open.range } : dial ? { type: 'spin', rate: dial, cx: x, cy: y } : null;
    for (const k of [-1, 1]) {
      this.put(this.prim(s, x - uy * k * v, y + ux * k * v, hs, DOOR, (DOOR - halfGap) / 2, L.wall,
        { rot, gate: true, motion: move(-uy * k * open?.side, ux * k * open?.side) }), true);
      this.put(this.prim(s, x + ux * k * u, y + uy * k * u, hs, (DOOR - halfLen) / 2, halfGap, L.cap,
        { rot, gate: true, motion: move(ux * k * open?.end, uy * k * open?.end) }), true);
    }
    // The wall behind is a little thinner, so the plate stands proud of it.
    this.frame(s, x, y, HOLE, hs - 0.4, L.wall);
    return this.gate(s, x, y, rot, halfLen, halfGap);
  }

  doors() { return doors(this.rng, this.v, this.d); }

  finish() {
    let s1 = Math.max(this.s0, this.path.last.s);
    for (const p of this.prims) s1 = Math.max(s1, p.s + p.hs + SHIP.hl);
    this.path.add([{ s: s1 + 0.01, x: this.x, y: this.y }]);
    this.gates.sort((a, b) => a.s - b.s); this.cells.sort((a, b) => a.s - b.s);
    // From the lane's own space to the hall's.
    const { cx, k } = this.lane;
    for (const p of this.prims) { p.x += cx; if (p.motion?.type === 'spin') p.motion.cx += cx; }
    for (const g of this.gates) g.x += cx;
    for (const c of this.cells) { c.x += cx; c.s += (k + LANES) * 0.003; }     // no two pickups at the same distance
    return { s0: this.s0, s1, prims: this.prims, gates: this.gates, cells: this.cells };
  }
}

// ------------------------------------------------------------------------------------------ patterns
// Each takes a Builder and returns nothing.

// Which roll the next slot asks for. Mostly not the same as the last one, so the player keeps turning.
function nextRot(b) {
  let r;
  do r = b.rng.pick(b.rots); while (Math.abs(rollDiff(r, b.lane.slotRot)) < 0.1 && !b.rng.chance(0.2));
  return (b.lane.slotRot = r);
}

// A city of cubes on a lattice. Streets run straight through it and get blocked one after the other: the
// street you are in is always the next one to close.
function blocks(b) {
  const { rng, d, looks } = b, beat = b.easy ? 1.45 : b.between(1.02, 0.76), gx = 8.5, gy = 7;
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
    rows.push({ s, x, y });                            // this row closes the street being left
    was = { x, y }; x = to.x; y = to.y;
    pts.push({ s, x, y });
  }
  b.path.add(pts);
  const cube = (s, x, y, h, o) => {
    const hx = h * rng.range(0.85, 1.25);
    return b.scatter(b.prim(s, b.keep(x, o?.rot ? hx * 1.42 : hx), y, hx, h, h * rng.range(0.85, 1.15), rng.pick(looks.block), o));
  };
  const gap = b.m(beat);
  for (const r of rows) cube(r.s, r.x + rng.range(-0.6, 0.6), r.y + rng.range(-0.6, 0.6), rng.range(2.6, 3.7));
  // Then the rest of the city, in random order, so that a full budget thins it evenly. In reach the cubes
  // keep to the lattice, right up to the borders of the lane. Above and below they grow into giants.
  const fill = b.easy ? 0.18 : b.between(0.33, 0.42), lots = [];
  for (const r of rows) {
    const near = () => r.s + rng.range(-0.3, 0.3) * gap;
    for (let i = -7; i <= 7; i++) for (let j = -3; j <= 3; j++) {
      const cx = x0 + i * gx, cy = y0 + j * gy;
      if (Math.abs(cx) > HALF + 2 || Math.abs(cy) > 22 || !rng.chance(fill)) continue;
      lots.push({ k: rng.next(), s: near(), x: cx, y: cy, inner: true, h: rng.weighted([[rng.range(1.5, 2.1), 3], [rng.range(2.2, 3.2), 5], [rng.range(3.3, 4.2), 2]]) });
    }
    if (rng.chance(0.4)) lots.push({ k: 0, s: r.s + 0.5 * gap, x: x0 + (rng.int(-3, 2) + 0.5) * gx, y: y0 + (rng.int(-2, 1) + 0.5) * gy, h: rng.range(7, 7.6) });
    for (let k = 0; k < 4; k++) {
      const far = rng.next();
      lots.push({ k: rng.next() * 0.8, s: near(), x: rng.range(-HALF, HALF), y: rng.sign() * (27 + 26 * far), h: k === 0 ? rng.range(8, 11) : 3 + 5 * far * rng.next() + rng.range(0, 1.5) });
    }
  }
  lots.sort((p, q) => p.k - q.k);
  for (const c of lots) {
    const sway = c.inner && d > 0.45 && rng.chance(0.18);          // later, some of the city moves
    cube(c.s, c.x, c.y, c.h, {
      rot: rng.chance(0.12) ? Q : 0,
      motion: sway ? { type: 'sway', dx: 0, dy: rng.sign() * rng.range(2, 3.5), freq: 2 * PI * 0.4 / b.v } : null,
    });
  }
  if (b.treat(0.55) && rows.length > 2) b.cellRun(rng.pick(rows.slice(1)).s + gap * 0.5);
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
    const long = narrow || hs > 4;                      // hold the line for as long as the bars last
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
    const flat = r.ax === 'y', [x0, x1] = flat ? b.posts(r.s, r.hs, b.looks.post) : [b.L, b.R];
    for (let k = -14; k < 14; k++) {
      const pos = r.p + (k + 0.5) * r.pitch, beside = k === 0 || k === -1;   // one of these closes the last gap
      if (!r.narrow && !beside && rng.chance(o.miss ?? 0.18)) continue;
      let p;
      if (flat) { if (Math.abs(pos) > 40) continue; p = o.girder(r, x0, x1, pos); }
      else {
        // A bar on the border of the lane is cut off there; the next lane goes on from it.
        const a = Math.max(b.L, pos - r.w), e = Math.min(b.R, pos + r.w);
        if (e - a < 0.5) continue;
        p = o.bar(r, (a + e) / 2, (e - a) / 2);
      }
      p.gate = r.narrow;
      b.put(p, beside);
    }
    if (r.narrow) {
      for (let k = -8; k <= 8; k++) {
        const pos = r.p + k * r.pitch, own = k === 0;
        if (flat) { if (Math.abs(pos) < 13.5) b.gate(r.s, own ? r.x : 0, pos, 0, HALF - 3 - (own ? Math.abs(r.x) : 0), r.gap / 2, 'gap'); }
        else if (Math.abs(pos) + r.gap / 2 < HALF) b.gate(r.s, pos, own ? r.y : 0, UP, own ? 14 : 16, r.gap / 2, 'gap');
      }
      if (b.treat(0.55)) b.cellRun(r.s - r.hs - 8);
    }
  }
  if (b.cells.length === 0 && b.treat(0.4)) b.cellRun(rng.pick(rows).s);
}
// Full-height bars and lane-wide girders for the slalom, round or square.
const shapes = (b, round) => ({
  bar: (r, x, w) => { const cyl = round && !r.narrow; return b.prim(r.s, x, 0, cyl ? Math.min(r.hs, w) : r.hs, w, 160, b.looks.bar, { shape: cyl ? 'cylY' : 'box' }); },
  girder: (r, x0, x1, y) => { const cyl = round && !r.narrow; return b.prim(r.s, (x0 + x1) / 2, y, cyl ? Math.min(r.hs, r.w) : r.hs, (x1 - x0) / 2, r.w, b.looks.girder, { shape: cyl ? 'cylX' : 'box' }); },
});

function pillars(b) {
  const { rng, looks, info } = b, round = looks.round && rng.chance(0.7), slab = !round && rng.chance(0.4);
  slalom(b, {
    axis: 'x', rows: b.easy ? 4 : rng.int(5, 7), beat: b.easy ? 1.45 : b.between(1.0, 0.76), step: b.easy ? [6.2, 7.4] : undefined,
    narrow: b.easy ? 0 : b.between(0.3, 0.45), must: !b.easy && info.def.id === 'spine',
    swap: b.d > 0.5 && rng.chance(0.35),
    hs: () => slab ? rng.range(3, 5) : rng.range(1.6, 3), slim: b.between(2.36, 1.9), wide: [3.6, 4.6], gap: b.easy ? [9.4, 11] : [6.2, 8],
    ...shapes(b, round),
  });
}

function beams(b) {
  const { rng, looks } = b;
  slalom(b, {
    axis: 'y', rows: b.easy ? 4 : rng.int(5, 6), beat: b.easy ? 1.45 : b.between(1.0, 0.76),
    narrow: b.easy ? 0 : b.between(0.25, 0.4), swap: !b.easy && b.d > 0.15 && rng.chance(0.45), miss: 0.3,
    hs: () => rng.range(1.2, 2.6), slim: b.between(2.36, 1.75), wide: [3.4, 4.4], gap: [6.8, 8.6],
    ...shapes(b, looks.round && rng.chance(0.4)),
  });
}

// Shelves of black slabs. Long rows with an aisle across between them; the ways through shift at every aisle.
function monoliths(b) {
  const { rng } = b, tops = rng.range(0, 6);
  slalom(b, {
    axis: 'x', rows: rng.int(5, 6), beat: b.between(1.25, 0.95), narrow: b.between(0.45, 0.6), must: true, miss: 0.08,
    hs: () => b.m(rng.range(0.09, 0.15)), slim: b.between(2.36, 1.95), wide: [1.5, 2.1], gap: [8.6, 10],
    bar: (r, x, w) => {
      // The skyline rolls, but never drops low enough to fly over.
      const top = 24 + 26 * Math.abs(Math.sin(x * 0.09 + tops)) + rng.range(0, 10), foot = 24 + rng.range(0, 30);
      return b.prim(r.s, x, (top - foot) / 2, r.hs, w, (top + foot) / 2, 'mono');
    },
  });
  // Fallen shelves lying across the aisles, from one side of the lane.
  const seen = new Set(b.prims.map((p) => p.s)), rows = [...seen].sort((p, q) => p - q);
  for (let i = 1; i < rows.length; i++) {
    if (!rng.chance(0.6)) continue;
    const s = (rows[i] + rows[i - 1]) / 2 + rng.range(-3, 3), hx = rng.range(15, 25);
    b.scatter(b.prim(s, rng.sign() * (HALF - hx), rng.sign() * rng.range(3, 11), rng.range(1, 2), hx, rng.range(0.8, 1.3), 'mono'));
  }
}

function slit(b) {
  const { rng, d } = b, n = d < 0.12 ? 1 : rng.int(1, d > 0.45 ? 3 : 2);
  let s = b.front;
  for (let i = 0; i < n; i++) {
    const hs = rng.range(1.4, 4), rot = nextRot(b), L = b.between(7.5, 3.9) * rng.range(0.95, 1.1), G = b.between(1.2, 0.8);
    s += i === 0 ? hs : 2 * hs + b.m(b.gateTime(true));
    if (s + hs > b.hi) break;
    const time = (s - hs - b.free) / b.v - 0.12, to = b.hop(4, Math.min(11, b.reach(time))), from = b.free;
    b.settle(s, hs, to.x, to.y);
    b.turn(rot, s - hs - SHIP.hl, from);
    // Later some doors turn like a dial, and the slot only comes round to its angle as you get there.
    const dial = d > 0.45 && rng.chance(b.between(0.05, 0.4)) ? rng.sign() * rng.range(0.35, 0.75) / b.v : 0;
    b.slot(s, to.x, to.y, rot, L, G, hs, { dial });
    if (b.treat(0.65)) b.cellRun(s - hs - 10);
  }
  b.blocked = true;
}

// A wall across the whole hall with one slot in every lane. Where it stands and what angles it asks for is
// the plan's business; how to get there is each lane's own.
function bulkhead(b) {
  const { rng, bulk, lane } = b;
  for (const w of bulk.walls) {
    const { s, hs } = w, rot = w.rots[lane.k + LANES], time = (s - hs - b.free) / b.v - 0.12;
    const to = b.hop(4, Math.min(bulk.hop, b.reach(time)), PATH.x - 2, PATH.y - 1), from = b.free;
    b.settle(s, hs, to.x, to.y);
    b.turn(rot, s - hs - SHIP.hl, from);
    b.slot(s, to.x, to.y, rot, w.L, w.G, hs, { open: bulk.open });
    lane.slotRot = rot;
    b.cellRun(s - hs - 10, rng.int(5, 8));
  }
  b.blocked = true;
}

// A screw through the hull: each slot is an eighth further round than the last, on a gentle helix.
function corkscrew(b) {
  const { rng } = b, n = rng.int(4, 7), dir = rng.sign(), r = rng.range(2, 3.4), pace = b.gateTime(false) * 0.92;
  const r0 = Math.round(b.lane.roll / Q) * Q, c = b.hop(2, 7, 12, 5);
  let s = b.front;
  for (let i = 0; i < n; i++) {
    const hs = rng.range(1.4, 2.2), rot = r0 + dir * i * Q;
    s += i === 0 ? hs : hs * 2 + b.m(pace);
    if (s + hs > b.hi) break;
    const from = b.free;
    b.settle(s, hs, c.x + Math.cos(rot) * r, c.y + Math.sin(rot) * r);
    b.turn(rot, s - hs - SHIP.hl, from);
    b.slot(s, c.x + Math.cos(rot) * r, c.y + Math.sin(rot) * r, rot, b.between(7.5, 4.4), b.between(1.2, 0.86), hs);
    if (i === 0 && b.treat(0.7)) b.cellRun(s - hs - 10);
  }
  b.blocked = true;
}

// Two slabs the size of buildings with a crack between them. Fly it on edge, or level where the crack lies flat;
// bars cross the crack.
function knife(b) {
  const { rng, d, info, L, R } = b;
  const rot = d > 0.2 && rng.chance(info.lap > 0 ? 0.35 : 0.2) ? 0 : UP;
  const ux = Math.cos(rot), uy = Math.sin(rot), G = b.between(1.24, 1.06);     // never wide enough for a level wing
  const len = Math.min(clamp(b.m(rng.range(1.75, 2.3)), 160, 420), b.hi - b.front);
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
    if (d > 0.4 && rng.chance(0.5)) bars.push({ s: t, w: w + k * (step + SHIP.hw + margin + rng.range(0.9, 1.6) + half), half });
    w += k * step;
    pts.push({ s: t, x: c.x + ux * w, y: c.y + uy * w });
  }
  pts.push({ s: back + SHIP.hl, x: c.x + ux * w, y: c.y + uy * w });
  b.path.add(pts);
  b.free = back + SHIP.hl;
  const slab = (...e) => b.put(b.slab(s, ...e, len / 2, b.looks.slab, { gate: true }), true);
  if (rot === UP) { slab(L, c.x - G, -TALL, TALL); slab(c.x + G, R, -TALL, TALL); }
  else { slab(L, R, -TALL, c.y - G); slab(L, R, c.y + G, TALL); }
  for (const r of bars) {
    b.put(b.prim(r.s, c.x + ux * r.w, c.y + uy * r.w, Math.min(r.half, 1), r.half, G, 'hazard', { rot }));
  }
  const reach = rot === UP ? 40 : HALF - 3 - Math.max(Math.abs(c.x), Math.abs(c.x + ux * w));
  b.gate(front + 2, c.x, c.y, rot, reach, G, 'gap');
  // The way out counts too: `from` tells the aim assist that the whole crack belongs to this gate.
  b.gate(back - 2, c.x + ux * w, c.y + uy * w, rot, reach, G, 'gap').from = front;
  if (b.treat(0.7)) b.cellRun(back - b.m(0.15), clamp(Math.floor(len / b.pitch) - 2, 4, 9));
  b.blocked = true;
}

// Great wheels, each in a housing as wide as the lane. The blades sweep past, and at the moment you cross, a wedge is open.
function rotor(b) {
  const { rng, d } = b, n = rng.int(1, d > 0.45 ? 3 : 2), R = 26, RIM = 12;
  let s = b.front + b.m(0.35), spin = rng.sign();
  for (let i = 0; i < n; i++, spin = -spin) {
    const hs = rng.range(1.2, 2), T = hs * 1.6 + 0.5;                      // blades, and the housing around them
    if (i > 0) s += b.m(b.between(1.75, 1.2)) + 2 * hs;
    if (s + 8 > b.hi) break;
    const time = (s - T - b.free) / b.v - 0.12, reach = Math.min(12, b.reach(time));
    let count = rng.int(4, d > 0.48 ? 7 : d > 0.2 ? 6 : 5);
    // A tight wheel wants the wing in line with the wedge.
    const tight = count >= 6, r = tight ? rng.range(7, 8) : rng.range(9, 11), w = tight ? rng.range(1.2, 1.5) : rng.range(1.5, 2.4);
    let best = null;
    for (let k = 0; k < 24; k++) {
      const to = b.hop(3, reach, 15, 7.5), phi = rng.int(0, 7) * Q, hx = to.x - Math.cos(phi) * r, hy = to.y - Math.sin(phi) * r;
      const cost = Math.max(0, Math.abs(hx) - 5) + Math.max(0, Math.abs(hy) - 5);
      if (best === null || cost < best.cost) best = { to, phi, hx, hy, cost };
      if (cost === 0) break;
    }
    const { to, phi } = best, from = b.free, rate = spin * b.between(0.6, 1.2) / b.v, room = HALF - R - 2.6;
    // The hub cannot leave the housing. Better a shorter way to it than a wheel in the wrong place.
    const hx = clamp(best.hx, -room, room), hy = best.hy;
    to.x = hx + Math.cos(phi) * r;
    b.settle(s, T, to.x, to.y);
    b.turn(tight ? phi : 0, s - T - SHIP.hl, from);
    const motion = () => ({ type: 'spin', rate, cx: hx, cy: hy });
    const blades = (m) => Array.from({ length: m }, (_, k) => {
      const a = phi + (2 * k + 1) * PI / m, mid = 1 + (R - 1) / 2;
      return b.prim(s, hx + Math.cos(a) * mid, hy + Math.sin(a) * mid, hs, (R - 1) / 2, w, 'blade', { rot: a, motion: motion() });
    });
    let set = blades(count);
    while (count > 3 && !set.every((p) => b.clear(p))) set = blades(--count);
    for (const p of set) b.put(p, true);
    b.put(b.prim(s, hx, hy, rng.range(3, 5), 3.2, 3.2, 'rib', { kind: 'disc', shape: 'cylS' }));
    for (let k = 0; k < RIM; k++) {
      const a = phi + (k + 0.5) * 2 * PI / RIM;
      b.put(b.prim(s, hx + Math.cos(a) * R, hy + Math.sin(a) * R, hs * 1.6, R * Math.tan(PI / RIM), 1.4, k % 3 ? 'rib' : 'hazard', { rot: a + UP, motion: motion() }), true);
    }
    // The housing: a tower to each side, and braces across the corners.
    const edge = R + 1.9;
    b.put(b.slab(s, b.L, hx - edge, -TALL, TALL, T, b.looks.wall), true);
    b.put(b.slab(s, hx + edge, b.R, -TALL, TALL, T, b.looks.wall), true);
    for (const [kx, ky] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const v = (edge + 2.5) * Math.SQRT1_2;
      b.put(b.prim(s, hx + kx * v, hy + ky * v, T - 0.4, 7, 2.5, b.looks.cap, { rot: -kx * ky * Q }), true);
    }
    if (count >= 6) {
      // The largest box in line with the wedge that starts at the inner wing tip.
      const a = PI / count, half = ((r - SHIP.hw - 0.4) * Math.sin(a) - w) / Math.cos(a);
      if (half > 0.7) b.gate(s, to.x, to.y, phi, SHIP.hw + 0.4, half, 'gap');
    }
    if (b.treat(0.5)) b.cellRun(s - hs - 10);
  }
}

// Doors that close on a slot as you arrive.
function iris(b) {
  const { rng } = b, n = rng.int(1, 3);
  let s = b.front;
  for (let i = 0; i < n; i++) {
    const hs = rng.range(1.4, 2.4), rot = nextRot(b);
    s += i === 0 ? hs : 2 * hs + b.m(b.gateTime(true));
    if (s + hs > b.hi) break;
    const from = b.free, to = b.hop(3, Math.min(9, b.reach((s - hs - from) / b.v - 0.12)));
    b.settle(s, hs, to.x, to.y);
    b.turn(rot, s - hs - SHIP.hl, from);
    b.slot(s, to.x, to.y, rot, b.between(7, 4.2), b.between(1.2, 0.86), hs, { open: b.doors() });
    if (b.treat(0.6)) b.cellRun(s - hs - 10);
  }
  b.blocked = true;
}

// Rams that punch in from both sides, out of sleeves at the borders of the lane, or down and up from ceiling and
// floor. Each storey leaves one way through.
function pistons(b) {
  const { rng, looks } = b, n = rng.int(4, 6), beat = b.between(1.3, 0.95);
  b.turn(0, b.front);
  let s = b.front + b.m(0.25), slimBefore = true, flat = rng.chance(0.5);
  for (let i = 0; i < n; i++, flat = !flat) {                              // rams move along x, or along y
    const hs = rng.range(2.5, 4.5), slim = !slimBefore && rng.chance(b.between(0.3, 0.45));
    if (i > 0) s += b.m(slim ? Math.max(beat, b.gateTime(false)) : beat) + hs;
    if (s + hs > b.hi || b.prims.length + 16 > MAX_PRIMS) break;
    const from = b.free, time = (s - hs - from) / b.v - 0.12, reach = b.reach(time);
    const step = Math.min(reach, flat ? rng.range(6, 9.5) : rng.range(5, 7)), limit = flat ? PATH.x : PATH.y;
    const p = flat ? b.x : b.y, q = flat ? b.y : b.x;
    let dir = rng.sign(); if (Math.abs(p + dir * step) > limit) dir = -dir;
    const np = clamp(p + dir * step, -limit, limit), nq = q + rng.range(-1, 1) * Math.min(3, Math.sqrt(Math.max(0, reach * reach - step * step)));
    const cq = clamp(nq, flat ? -PATH.y : -PATH.x, flat ? PATH.y : PATH.x);
    b.settle(s, hs, flat ? np : cq, flat ? cq : np);
    if (slim) b.turn(flat ? UP : 0, s - hs - SHIP.hl, from);
    else if (!flat) b.turn(0, s - hs - SHIP.hl, from);
    const gap = slim ? b.between(1.2, 0.92) : b.between(4.2, 3), storey = flat ? 6.4 : 7.4;
    for (let k = -5; k <= 5; k++) {
      const mid = cq + k * 2 * storey, own = k === 0, at = own ? np : clamp(np + rng.sign() * rng.range(5, 13), -limit - 3, limit + 3);
      const look = own ? 'hazard' : rng.pick([looks.block[0], 'rib']), range = b.m(rng.range(0.8, 1.15));
      // How much of this storey lies in the lane, or in reach.
      const a = Math.max(flat ? -26 : b.L, mid - storey), e = Math.min(flat ? 26 : b.R, mid + storey), half = (e - a) / 2 - 0.1, m = (a + e) / 2;
      if (half < 1) continue;
      for (const k of [-1, 1]) {
        if (!own && rng.chance(0.12)) continue;
        const tip = at + k * gap;
        if (flat) {
          // The ram goes home into its sleeve, so it never sticks out into the next lane.
          const end = k > 0 ? b.R : b.L, D = Math.abs(end - tip), S = D / 2 + 0.8, len = D - S + 1;
          b.put(b.prim(s, end - k * S / 2, m, hs, S / 2, half + 0.06, looks.wall, { gate: slim && own }), own);
          b.put(b.prim(s, tip + k * len / 2, m, hs - 0.5, len / 2, half - 0.04, look, { motion: { type: 'slide', dx: k * (D - S), dy: 0, range }, gate: slim && own }), own);
        } else {
          b.put(b.prim(s, m, tip + k * 32, hs, half, 32, look, { motion: { type: 'slide', dx: 0, dy: k * rng.range(20, 28), range }, gate: slim && own }), own);
        }
      }
    }
    if (slim) b.gate(s, flat ? np : cq, flat ? cq : np, flat ? UP : 0, storey - 0.3, gap, 'gap');
    if (b.treat(slim ? 0.6 : 0.2)) b.cellRun(s - hs - 8, 4);
    slimBefore = slim;
  }
  b.blocked = true;
}

// Threads of light: loose ladders strung between posts, barred windows that fit at one roll only, and wheels of light that turn.
function lasers(b) {
  const { rng, d, easy } = b, n = easy ? 4 : rng.int(5, 7), beat = easy ? 1.45 : b.between(1.0, 0.78), WINDOW = 9;
  b.turn(0, b.front);
  const line = (s, x, y, half, rot, motion = null) => b.prim(s, x, y, 0.06, half, 0.06, 'laser', { rot, shape: 'cylX', motion });
  const rows = [];
  let s = b.front + 1, x = b.x, y = b.y, prev = { s: b.s0, comb: true, hold: 0 }, kind = null, used = 0;
  const cost = { level: 12, upright: 13, wheel: 16, comb: 15 };         // prims per row, to stay in the budget
  for (let i = 0; i < n; i++) {
    const next = [['level', 2.4], ['upright', 2.4], ['wheel', easy ? 0 : 1.6], ['comb', prev.comb || easy ? 0 : b.between(1.6, 3)]]
      .filter((e) => e[1] > 0 && e[0] !== kind && used + cost[e[0]] <= MAX_PRIMS);
    if (next.length === 0) break;
    kind = rng.weighted(next); used += cost[kind];
    const comb = kind === 'comb', hold = comb ? 1 + SHIP.hl + b.m(0.06) : 0;
    if (i > 0) s += b.m(comb ? Math.max(beat, b.gateTime(false)) : prev.comb ? Math.max(beat, 0.95) : beat);
    if (s + 2 > b.hi) break;
    const reach = b.reach((s - hold - prev.s - prev.hold) / b.v);
    let r;
    if (kind === 'level' || kind === 'upright') {
      const flat = kind === 'level', step = Math.min(reach, flat ? rng.range(3.6, 4.8) : rng.range(4.6, 6.2)), lim = flat ? PATH.y : PATH.x;
      let dir = rng.sign(); const p = flat ? y : x; if (Math.abs(p + dir * step) > lim) dir = -dir;
      if (flat) y = p + dir * step; else x = p + dir * step;
      r = { flat, pitch: 2 * step };
    } else {
      const to = b.hop(3, Math.min(7, reach), PATH.x - 2, PATH.y - 1, x, y);
      x = to.x; y = to.y;
      r = comb ? { rot: rng.pick([UP, Q, -Q, UP, 0]), pitch: b.between(2.6, 2.1) } : { phi: rng.int(0, 7) * Q, dist: rng.range(9, 12), m: rng.int(4, 5) };
      // The wheel has to fit in the lane.
      if (!comb && Math.abs(x - Math.cos(r.phi) * r.dist) > 14) r.phi = PI - r.phi;
    }
    prev = { ...r, kind, comb, s, x, y, hold };
    rows.push(prev);
  }
  if (rows.length === 0) return;
  b.path.add(rows.flatMap((r) => r.comb ? [{ s: r.s - r.hold, x: r.x, y: r.y }, { s: r.s + 1 + SHIP.hl, x: r.x, y: r.y }] : [{ s: r.s, x: r.x, y: r.y }]));
  // After a window the wing goes back to level in time for the next row.
  rows.forEach((r, i) => {
    if (i === 0) return;
    b.lean = r.x - rows[i - 1].x;
    b.turn(r.comb ? r.rot : 0, r.s - 1 - SHIP.hl, rows[i - 1].s + 1 + SHIP.hl);
  });
  for (const r of rows) {
    const sway = d > 0.28 && rng.chance(0.4) ? rng.sign() * rng.range(1.5, 3) : 0, freq = 2 * PI * 0.45 / b.v;
    if (r.kind === 'level') {
      const [x0, x1] = b.posts(r.s, 0.9, 'rib', 0.9);
      for (let k = -7; k < 7; k++) {
        const y = r.y + (k + 0.5) * r.pitch; if (Math.abs(y) > 33) continue;
        b.put(line(r.s, (x0 + x1) / 2, y, (x1 - x0) / 2, 0, sway ? { type: 'sway', dx: 0, dy: sway, freq } : null));
      }
    } else if (r.kind === 'upright') {
      // Strung between two rails, over and under the space that can be flown.
      const [x0, x1] = b.posts(r.s, 0.9, 'rib', 0.9), top = 19.6;
      for (const k of [-1, 1]) b.put(b.slab(r.s, x0, x1, k * top - 0.8, k * top + 0.8, 0.8, 'rib'), true);
      for (let k = -9; k < 9; k++) {
        const x = r.x + (k + 0.5) * r.pitch, swing = Math.abs(x) + Math.abs(sway) < HALF - 2 ? sway : 0;
        if (Math.abs(x) < HALF - 2) b.put(line(r.s, x, 0, top - 0.8, UP, swing ? { type: 'sway', dx: swing, dy: 0, freq } : null));
      }
    } else if (r.comb) {
      // A barred window. Its bars end in the frame.
      const h = WINDOW, vx = -Math.sin(r.rot), vy = Math.cos(r.rot), diag = Math.abs(vx * vy) > 0.1;
      const reach = (v) => diag ? h * Math.SQRT2 - Math.abs(v) : Math.abs(v) < h ? h : 0;     // from the middle of a bar to the frame
      b.frame(r.s, r.x, r.y, h, 1, b.looks.wall);
      for (let k = -6; k < 6; k++) {
        const v = (k + 0.5) * r.pitch, half = reach(v); if (half < 1) continue;
        const p = line(r.s, r.x + vx * v, r.y + vy * v, half, r.rot);
        p.gate = Math.abs(k + 0.5) < 1;
        b.put(p, p.gate);
      }
      for (const k of [0, -1, 1]) b.gate(r.s, r.x + vx * k * r.pitch, r.y + vy * k * r.pitch, r.rot, reach((Math.abs(k) + (diag ? 0.5 : 0)) * r.pitch), r.pitch / 2 - 0.06, 'gap');
      if (b.treat(0.5)) b.cellRun(r.s - 9, 5);
    } else {
      const cx = r.x - Math.cos(r.phi) * r.dist, cy = r.y - Math.sin(r.phi) * r.dist, rate = rng.sign() * b.between(0.35, 0.8) / b.v;
      const R = Math.min(26, HALF - 1.5 - Math.abs(cx)), motion = () => ({ type: 'spin', rate, cx, cy });
      for (let k = 0; k < r.m; k++) {
        const a = r.phi + (k + 0.5) * PI / r.m;
        b.put(line(r.s, cx, cy, R, a, motion()));
        for (const e of [-R, R]) b.put(b.prim(r.s, cx + Math.cos(a) * e, cy + Math.sin(a) * e, 0.7, 0.9, 0.5, 'rib', { rot: a, motion: motion() }));
      }
      b.put(b.prim(r.s, cx, cy, 1.4, 1.3, 1.3, 'rib', { kind: 'disc', shape: 'cylS' }));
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
  const rock = (rs, x, ry, r) => { const rx = b.keep(x, r); return b.scatter(b.prim(rs, rx, ry, r * 0.75, r, r, 'rock', { kind: 'disc', shape: 'rock', rot: rng.range(0, 2 * PI), motion: slow(rx, ry) })); };
  const plate = (rs, x, py, hx, hs) => { const px = b.keep(x, hx + 0.6); return b.scatter(b.prim(rs, px, py, hs, hx, 0.2 + hx * 0.03, rng.pick([looks.wall, looks.wall, 'greeble']), { rot: rng.range(-UP, UP), motion: slow(px, py) })); };
  for (const r of rows) rock(r.s, r.x, r.y, rng.range(3, 4.4));
  for (const r of rows) {
    const near = () => r.s + rng.range(-0.5, 0.5) * gap, up = rng.sign();
    // From the largest to the smallest: a moonlet, a torn deck, boulders, plates, gravel.
    rock(near(), rng.range(-HALF, HALF), up * rng.range(40, 62), rng.range(12, 21));
    plate(near(), rng.range(-HALF, HALF), -up * rng.range(26, 40), rng.range(14, 24), rng.range(6, 14));
    for (let k = 0; k < 2; k++) rock(near(), r.x + rng.sign() * rng.range(13, 34), r.y + rng.range(-14, 14), rng.range(4.5, 8));
    for (let k = 0; k < 4; k++) plate(near(), rng.range(-HALF, HALF), rng.range(-19, 19), rng.range(3, 9), rng.range(1.5, 6));
    for (let k = 0; k < 10; k++) rock(near(), rng.range(-HALF - 1, HALF + 1), rng.range(-21, 21), 1 + 3.2 * rng.next() ** 1.8);
  }
  if (b.treat(0.5) && rows.length > 2) b.cellRun(rng.pick(rows.slice(1)).s + gap * 0.5);
}

// `need`: the least time, in seconds, a pattern must have to run.
const PATTERNS = {
  blocks: { make: blocks, need: 2 }, pillars: { make: pillars, need: 2 }, beams: { make: beams, need: 2 },
  slit: { make: slit, need: 0.15 }, corkscrew: { make: corkscrew, need: 3 }, knife: { make: knife, need: 1.75 },
  rotor: { make: rotor, need: 0.7 }, iris: { make: iris, need: 0.15 }, pistons: { make: pistons, need: 2.2 },
  lasers: { make: lasers, need: 2 }, debris: { make: debris, need: 2 }, monoliths: { make: monoliths, need: 2.4 },
};
export const PATTERN_TYPES = [...Object.keys(PATTERNS), 'bulkhead'];

// The first minute teaches, in every lane: dodge, weave, then a slot you can take level, then one you cannot,
// then a first taste of the light. Lanes start with different things, so that the choice shows at once.
const LESSONS = [['blocks', 'pillars', 'lasers'], ['pillars', 'blocks', 'beams'], ['lasers', 'beams', 'blocks']];   // by distance from the middle lane, over and over

// -------------------------------------------------------------------------------------------- course

class Lane {
  constructor(course, k) {
    this.course = course; this.k = k; this.cx = k * LANE;
    // The outermost lanes build on to the side wall, so that nobody looks for a way round.
    this.L = k === -LANES ? -WALL_X - 2 - this.cx : -HALF;
    this.R = k === LANES ? WALL_X + 2 - this.cx : HALF;
    this.path = new Path(course.start);
    this.roll = 0;                        // golden roll at the end of what exists
    this.slotRot = UP;                    // roll of the last slot
    this.end = course.start + RUN_IN;     // everything before this is final
    this.count = 0; this.blocked = false; this.recent = []; this.opened = -1;
  }
}

export class Course {
  constructor(seed, { startSector = 0 } = {}) {
    this.seed = seed;
    this.start = startSector * SECTOR_LEN;
    this.patterns = [];                   // of all lanes, in order of id and of s0
    this.lanes = Array.from({ length: 2 * LANES + 1 }, (_, i) => new Lane(this, i - LANES));
    this.plans = new Map();
    this.count = 0; this.gateId = 0; this.cellId = 0;
    this.dropped = 0;
  }

  sectorAt(s) { return Math.min(LAST, Math.max(0, Math.floor(s / SECTOR_LEN))); }
  pathAt(s, out = {}, lane = 0) { const l = this.lanes[lane + LANES]; l.path.at(s, out); out.x += l.cx; return out; }

  // Everything before this is final in every lane.
  get end() { let e = Infinity; for (const l of this.lanes) e = Math.min(e, l.end); return e; }

  // `most`: do at most this many pieces of work now. A run in progress asks far ahead, a little at a time.
  extend(toS, most = Infinity) {
    for (; most > 0; most--) {
      let lane = this.lanes[0];
      for (const l of this.lanes) if (l.end < lane.end) lane = l;
      if (lane.end >= toS) return;
      this.grow(lane);
    }
  }

  prune(beforeS) {
    const { patterns } = this;
    if (patterns.length === 0 || patterns[0].s1 >= beforeS) return;
    let n = 0;
    for (const p of patterns) if (p.s1 >= beforeS) patterns[n++] = p;
    patterns.length = n;
    for (const l of this.lanes) l.path.prune(beforeS - 50);
    for (const k of this.plans.keys()) if ((k + 2) * SECTOR_LEN < beforeS) this.plans.delete(k);
  }

  // Where obstacles may stand in sector n.
  room(n) {
    const base = n * SECTOR_LEN;
    return [Math.max(base + CLEAR_AFTER, this.start + RUN_IN), n === LAST ? ESCAPE - RUN_OUT : base + SECTOR_LEN - CLEAR_BEFORE];
  }

  // The bulkheads of sector n, the same for every lane: { clear: nothing of the lanes stands from here on, walls, ... }.
  plan(n) {
    let plan = this.plans.get(n);
    if (plan) return plan;
    this.plans.set(n, plan = []);
    const [lo, hi] = this.room(n), rng = new Rng(hashSeed(`${this.seed}/hall/${n}`));
    const v = speedAt(n * SECTOR_LEN + 2500), d = difficultyAt(n * SECTOR_LEN + 2500), rots = MIX[sectorInfo(n).def.id].rots;
    const wall = (rot, L = lerp(8, 5, d) * rng.range(0.95, 1.08), G = lerp(1.2, 0.86, d)) => {
      // Neighbours ask for different angles, so there is always a choice.
      const list = [];
      for (let k = 0; k < 2 * LANES + 1; k++) { let r; do r = rot ?? rng.pick(rots); while (rot === undefined && k > 0 && rng.chance(0.9) && Math.abs(rollDiff(r, list[k - 1])) < 0.1); list.push(r); }
      return { s: 0, hs: rng.range(2, 3.6), rots: list, L, G };
    };
    if (n === 0 && this.start === 0) {                  // the lessons
      const a = { clear: 0, hop: 6, walls: [wall(0, 8, 1.4)] }, b = { clear: 0, hop: 7, walls: [wall(UP, 8, 1.24)] };
      a.walls[0].s = 2250; a.clear = 2250 - 2.1 * v;
      b.walls[0].s = a.walls[0].s + 3.6 * v; b.clear = a.walls[0].s;
      plan.push(a, b);
      return plan;
    }
    const count = 2, lead = v * lerp(1.95, 1.2, d), after = v * 1.3;
    let used = 0;
    for (let i = 0; i < count; i++) {
      const walls = [wall()], b = { clear: 0, hop: 11, walls, depth: 2 * walls[0].hs, open: null };
      if (d > 0.1 && rng.chance(0.3)) { walls.push(wall()); b.depth += 2 * walls[1].hs + v * lerp(1.9, 1.3, d); }
      else if (d > 0.1 && rng.chance(0.35)) b.open = doors(rng, v, d);
      plan.push(b); used += lead + b.depth + after;
    }
    // The last one often stands right before the gateway, which leaves the lanes more room of their own.
    const last = v > 205 || rng.chance(0.6), parts = Array.from({ length: count + (last ? 0 : 1) }, () => rng.range(0.85, 1.15));
    const free = (hi - lo - used + (last ? after : 0)) / parts.reduce((p, q) => p + q, 0);
    let s = lo;
    plan.forEach((b, i) => {
      b.clear = s + parts[i] * free;
      let at = b.clear + lead;
      b.walls.forEach((w, j) => { w.s = (j ? at = b.clear + lead + b.depth - 2 * w.hs : at) + w.hs; });
      s = b.clear + lead + b.depth + after;
    });
    return plan;
  }

  // One more pattern in this lane, or on to the next sector if nothing fits before the gateway.
  grow(lane) {
    const n = this.sectorAt(lane.end), base = n * SECTOR_LEN, [lo, end] = this.room(n), s0 = Math.max(lane.end, base);
    const bulk = this.plan(n).find((b) => b.walls[0].s > s0), hi = bulk ? bulk.clear : end;
    const { def, lap } = sectorInfo(n), v = speedAt(s0 + 1000);
    const rng = new Rng(hashSeed(`${this.seed}/${lane.k}/${lane.count}`));
    const lesson = this.start === 0 && n === 0;
    const room = (hi - Math.max(lo, s0 + (lane.blocked ? 1.3 : 1.15) * v)) / v;      // seconds of space for obstacles
    let type;
    if (lesson) type = LESSONS[Math.abs(lane.k) % 3][lane.count - (bulk ? 0 : 2)] ?? null, type = room < 2.6 ? null : type;
    else type = this.choose(rng, lane, n, def, lap, room);
    if (type === null && !bulk) { lane.end = n >= LAST ? Infinity : base + SECTOR_LEN; lane.blocked = false; return; }
    type ??= 'bulkhead';

    const b = new Builder(lane, type, rng, s0, lo, type === 'bulkhead' ? end : hi, { easy: lesson && type !== 'bulkhead' ? {} : null, bulk: type === 'bulkhead' ? bulk : null });
    (type === 'bulkhead' ? bulkhead : PATTERNS[type].make)(b);
    if (n > 0 && s0 === base) b.welcome();
    const made = b.finish();
    this.patterns.push({ id: this.count++, lane: lane.k, type, sector: n, ...made });
    lane.count++;
    lane.end = made.s1 + 0.01;
    lane.blocked = b.blocked;
    this.dropped += b.dropped;
    lane.recent = [type, ...lane.recent].slice(0, 2);
  }

  choose(rng, lane, n, def, lap, room) {
    const fits = (t) => PATTERNS[t].need <= room, mix = MIX[def.id], last = lane.recent.find((t) => t !== 'bulkhead');
    if (lane.k === 0 && lane.opened !== n && lap === 0) { lane.opened = n; if (fits(mix.open) && last !== mix.open) return mix.open; }
    // From the second lap a sector may borrow from any other.
    const w = { ...mix.w };
    if (lap > 0) for (const t of Object.keys(PATTERNS)) w[t] = (w[t] ?? 0) + 0.35;
    const list = Object.entries(w).filter(([t]) => fits(t) && t !== last);
    // At the end of a stretch little more than another wall would fit. Often it is better left open: room to boost.
    if (list.length === 0 || room < 1.7 && rng.chance(0.55)) return null;
    // Side by side the lanes should look different.
    for (const l of this.lanes) if (Math.abs(l.k - lane.k) === 1) for (const e of list) if (e[0] === l.recent[0]) e[1] *= 0.15;
    for (const e of list) if (e[0] === lane.recent[1]) e[1] *= 0.5;
    return rng.weighted(list);
  }
}
