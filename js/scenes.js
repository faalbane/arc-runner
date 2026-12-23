// The inside of the Arc: what stands around the course. The hall is 1080 m from side wall to side wall. It is built
// in pieces of 256 m, and across in slots, each from the seed: three bays of 360 m, the piers where two of them meet, the
// two side walls, and what spans it all. Nothing here may enter the volume the ship can reach: |x| < WALL_X, |y| < 20.
import * as THREE from '../vendor/three.module.min.js';
import { LAYER as Y } from './textures.js';
import { Rng } from './rng.js';
import { sectorInfo, SECTORS, LAST } from './sectors.js';
import { SECTOR_LEN, WALL_X as F, LANE, LANES, ESCAPE } from './config.js';

export const CHUNK = 256;
const PI = Math.PI;
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
export const LAMPS = SECTORS.map((d) => lin(d.lamp)), ACCENTS = SECTORS.map((d) => lin(d.accent));

export const qAxis = (x, y, z, a) => { const s = Math.sin(a / 2), l = Math.hypot(x, y, z); return [x / l * s, y / l * s, z / l * s, Math.cos(a / 2)]; };
export const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const ALONG_S = qAxis(1, 0, 0, PI / 2), ALONG_X = qAxis(0, 0, 1, PI / 2);
const TRUSS_S = qAxis(0, 1, 0, PI / 2);           // a truss lies along x: turn it to run down the hall

const END = ESCAPE - 30;                          // the hull stops here, a breath before the way out counts as reached
const RED = [1, 0.05, 0.03], HOT = [1, 0.32, 0.06];
const SIDES = [-1, 1];
// A bay: five lanes. In its own space the lanes stand at IN, and one meets the next at EDGE: rails, keels and pillars go there.
const BAY = 5 * LANE, HALF = BAY / 2, IN = [-144, -72, 0, 72, 144], EDGE = [-108, -36, 36, 108], MORE = LANES > 2 ? 1 : 0;
// The slots of a chunk, side by side. x: its middle, x0 and x1: how much of the hall it takes up.
export const SLOTS = [];
for (let m = -MORE; m <= MORE; m++) SLOTS.push({ kind: 'bay', m, x: m * BAY, x0: m * BAY - HALF, x1: m * BAY + HALF });
for (let m = -MORE; m < MORE; m++) SLOTS.push({ kind: 'pier', m, x: (m + 0.5) * BAY, x0: (m + 0.5) * BAY - 24, x1: (m + 0.5) * BAY + 24 });
for (const m of SIDES) SLOTS.push({ kind: 'wall', m, x: m * (MORE * BAY + HALF), x0: m > 0 ? F - 8 : -F - 320, x1: m > 0 ? F + 320 : 8 - F });
SLOTS.push({ kind: 'hall', m: 0, x: 0, x0: -F - 700, x1: F + 100 });
SLOTS.forEach((q, i) => { q.i = i; });
// Where something can blow up in sight of the ship, by sector: the lowest and the highest place over x. The vaults come down towards the piers.
const DEPTH = [-58, -50, -54, -46, -56, -50], HEIGHT = [96, 108, 52, 92, 88, 96], bow = (x) => { const u = (x / BAY - Math.round(x / BAY)) * 2; return 1 - u * u; };
export const span = (k, x) => [DEPTH[k], k < 2 ? 30 + (HEIGHT[k] - 30) * bow(x) : HEIGHT[k]];

// Builds one chunk. It keeps what it needs in short names, because the scenes below say little else.
class Kit {
  constructor(w, own, r, s0, k, n, slot) {
    Object.assign(this, { w, own, r, s0, k, n, m: slot.m, x: slot.x, slot, L: LAMPS[k], A: ACCENTS[k], far: s0 / ESCAPE, high: w.high });
    this.lanes = IN.map((x) => x + slot.x); this.edges = EDGE.map((x) => x + slot.x);
  }
  // t: brightness of the surface, a number or a range
  put(pool, x, y, s, hx, hy, hz, layer, uv, { t, ...o } = {}) {
    const e = o.q === ALONG_S ? hy : o.q === TRUSS_S ? hx : hz;
    if (s + e > END) {                              // cut off what would stick out into open space
      const a = s - e, h = (END - a) / 2; if (h < 0.5) return -1;
      s = a + h; if (o.q === ALONG_S) hy = h; else if (o.q === TRUSS_S) hx = h; else hz = h;
    }
    const { r } = this, v = t === undefined ? r.range(0.7, 1.1) : typeof t === 'number' ? t : r.range(t[0], t[1]);
    return this.w.put(this.own, pool, { x, y, z: this.w.z(s), hx, hy, hz, layer, uv, tint: [v, v, v], seed: r.next(), ...o });
  }
  box(...a) { return this.put('box', ...a); }     // with cut edges
  plain(...a) { return this.put('plain', ...a); }
  // round bars: upright, along x, along s. h: half length, a and b: radii
  post(x, y, s, a, h, layer, uv, o) { return this.put(a < 1.2 ? 'rod' : 'cyl', x, y, s, a, h, a, layer, uv, o); }
  barX(x, y, s, a, h, layer, uv, o) { return this.put(a < 1.2 ? 'rod' : 'cyl', x, y, s, a, h, a, layer, uv, { q: ALONG_X, ...o }); }
  barS(x, y, s, a, h, layer, uv, o) { return this.put(a < 1.2 ? 'rod' : 'cyl', x, y, s, a, h, a, layer, uv, { q: ALONG_S, ...o }); }
  arch(x, y, s, R, hy, hz, from, len, layer, uv, o) { return this.put('arch', x, y, s, R, hy, hz, layer, uv, { bevel: from, len, ...o }); }
  // lattice girders, thick: width of the bars
  trussX(x, y, s, h, hy, hz, thick, o) { return this.put('truss', x, y, s, h, hy, hz, Y.rib, 18, { bevel: thick, ...o }); }
  trussS(x, y, s, h, hy, hx, thick, o) { return this.put('truss', x, y, s, h, hy, hx, Y.rib, 18, { bevel: thick, q: TRUSS_S, ...o }); }
  light(x, y, s, hx, hy, hs, col, gain, o) { return this.put('plain', x, y, s, hx, hy, hs, -1, 1, { tint: col, glow: gain, ...o }); }
  // the surface of something molten: glsl in hull.js moves it
  molten(x, y, s, hx, hy, hs, gain, o) { return this.light(x, y, s, hx, hy, hs, HOT, gain, { layer: -4, ...o }); }
  arc(x, y, s, R, hy, hz, from, len, col, gain) { return this.w.put(this.own, 'arch', { x, y, z: this.w.z(s), hx: R, hy, hz, layer: -1, tint: col, glow: gain, bevel: from, len, seed: this.r.next() }); }
  shaft(x, y, s, dx, dy, ds, r0, r1, col, gain) { if (s < END) this.w.shaft(this.own, x, y, s, dx, dy, ds, r0, r1, col, gain); }
  // An alarm beacon: a red lamp and two beams sweeping round.
  beacon(x, y, s, reach = 70) {
    this.light(x, y, s, 0.7, 0.7, 0.7, RED, 14, { layer: -2 });
    for (const m of SIDES) this.shaft(x, y, s, m * reach, 0, 0, 0.6, reach * 0.16, [1, 0.10, 0.05], -0.5);
  }
  // Something burns here.
  fire(x, y, s, size) {
    const { r } = this;
    const top = y < 0 && Math.abs(x) < F + 8 ? (-22 - y) / 1.85 : 1e3;      // no tongue may reach up to where people fly
    for (let i = 0; i < 4; i++) { const h = Math.min(top, size * r.range(0.9, 2)); if (h > 1) this.light(x + r.range(-0.9, 0.9) * size, y + h * 0.85, s + r.range(-1, 1) * size, size * r.range(0.45, 0.9), h, 0.02, HOT, r.range(3, 5.5), { layer: -3 }); }
    this.shaft(x, y - size * 0.3, s, r.range(-4, 4), size * 5, r.range(-8, 8), size * 0.8, size * 2.2, HOT, 0.35);
  }
}

// Rails run the length of the hall along the lane borders, with the lamps of the lighting model (glsl.js) under them.
// top and bottom: how far the posts go that hold them, if there are any.
function rails(b, xs, { gain = 6, layer = Y.rib, top = 0, bottom = 0, step = 128 } = {}) {
  const { s0 } = b;
  for (const x of xs) for (const m of SIDES) {
    if (layer >= 0) b.barS(x, m * 21.7, s0 + 128, 0.32, 128, layer, 12, { t: 0.7 });
    for (let i = 0; i < 4; i++) {
      const s = s0 + 64 * i; if (s < 4) continue;
      const red = ((x - 36) / 72 * 3 + s / 64 * 5 + 700) % 7 === 0;
      b.light(x, m * 20.95, s, 0.17, 0.1, red ? 2.4 : 3.2, red ? RED : b.L, red ? 16 : gain, red ? { layer: -2 } : undefined);
      b.box(x, m * 21.8, s, 0.9, 0.75, 4.2, Y.rib, 10, { t: 0.8 });
    }
    const end = m > 0 ? top : bottom;
    if (end) for (let s = s0 + step / 4; s < s0 + CHUNK; s += step) b.post(x, m * (22 + Math.abs(end)) / 2, s, 0.34, (Math.abs(end) - 22) / 2, Y.rib, 9, { t: 0.6 });
  }
}

// Where two bays meet, a beam runs over the columns (course.js) and another under them, edged with lines of light that
// can be followed as far as the eye reaches.
function lintel(b, { w = 7, h = 4, layer = Y.greeble, uv = 30, cap = Y.rib, gain = 5, col = b.L, t = [0.7, 0.95] } = {}) {
  const { x, s0 } = b;
  for (const m of SIDES) {
    for (let i = 0; i < 4; i++) { const s = s0 + 32 + i * 64; b.box(x, m * (24 + h), s, w, h, 31.6, layer, uv, { t, bevel: 0.8 }); b.box(x, m * (25 + h), s0 + i * 64, w + 2.4, h + 1.6, 5, cap, 20, { t, bevel: 0.8 }); }
    for (const e of SIDES) b.light(x + e * (w - 0.5), m * 23.8, s0 + 128, 0.22, 0.16, 128, col, gain);
  }
}

// A side wall: decks and bays cut to different depths, never nearer than WALL_X. Here and there a bay runs deep
// into the ship, with light at the end of it. mix: layers by weight.
function* wall(b, { y0, y1, deck = [20, 34], bays = [24, 32, 42.7, 64], depth = 34, mix, uvs = [64, 96], glow = 2.4, t = [0.65, 1.1], open = 0.1, ledge = 0.5, greeble = 0.8, lamp = b.L }) {
  const { r, s0, m } = b; let y = y0, count = 0;
  while (y < y1 - 6) {
    let h = r.range(deck[0], deck[1]) / 2; if (y1 - y - 2 * h < deck[0] * 0.6) h = (y1 - y) / 2;
    const mid = y + h, low = Math.abs(mid) < 60;
    for (let s = s0; s < s0 + CHUNK - 1;) {
      let len = r.pick(bays); if (s0 + CHUNK - s - len < 20) len = s0 + CHUNK - s;
      const c = s + len / 2, hs = len / 2;
      if (r.chance(open)) {                         // a side hall
        const d = r.range(70, 130);
        b.plain(m * (F + d), mid, c, 4, h, hs, Y.windows, r.pick(uvs), { t: 0.8, glow: glow * 1.6 });
        for (const e of SIDES) b.plain(m * (F + 8 + d / 2), mid, c + e * (hs - 1.5), d / 2, h, 1.5, Y.panel, 40, { t: 0.6 });
        b.light(m * (F + 26), y + 2 * h - 1.6, c, 14, 0.3, hs * 0.5, lamp, 5); b.light(m * (F + 60), y + 2 * h - 1.6, c, 14, 0.3, hs * 0.5, lamp, 4);
        if (low) for (let i = 0; i < 3; i++) b.plain(m * (F + r.range(16, 60)), y + r.range(3, 7), c + r.range(-0.6, 0.6) * hs, r.range(3, 9), r.range(3, 7), r.range(3, 8), Y.greeble, 26);
      } else {
        const d = r.chance(0.3) ? 0.4 : r.range(3, depth);
        b.box(m * (F + d + 26), mid, c, 26, h - 0.7, hs - 0.5, r.weighted(mix), r.pick(uvs), { t, glow, bevel: 0.9 });
        if (d > 5 && low && r.chance(greeble)) {      // machinery on the ledge that leaves
          const g = Math.min(d - 1, r.range(2, 9)) / 2, gy = r.range(0.2, 0.75) * h;
          b.plain(m * (F + d - g), y + gy, c + r.range(-0.4, 0.4) * hs, g, gy, r.range(0.15, 0.5) * hs, r.pick([Y.greeble, Y.pipes, Y.rib]), 28);
          if (r.chance(0.5)) b.light(m * (F + Math.max(d - 0.3, 0.32)), mid + h * 0.45, c, 0.3, 0.25, hs * r.range(0.3, 0.8), lamp, 4);
        }
        if (b.high && low && r.chance(0.3)) b.barS(m * (F + 1.2), mid + r.range(-0.6, 0.6) * h, c, r.range(0.3, 0.9), hs, Y.pipes, 14);
      }
      s += len; if (++count % 16 === 0) yield;
    }
    y += 2 * h;
    if (r.chance(ledge)) b.box(m * (F + 5), y, s0 + 128, 5, 0.8, 128, Y.rib, 20, { t: 0.8, bevel: 0.2 });
    if (r.chance(ledge)) b.light(m * (F + 0.4), y - 1, s0 + 128, 0.3, 0.16, 124, lamp, 3);
  }
}

// Fires, loose cables and beacons: the further from the reactor, the more of the ship is failing.
function damage(b, spots) {
  const { r, s0, x } = b;
  { const [u, y] = r.pick(spots); b.beacon(x + u, y, s0 + r.range(20, 236), r.range(50, 80)); }
  for (let i = 0; i < 3; i++) if (r.chance(0.08 + b.far * 0.4)) { const [u, y] = r.pick(spots); b.fire(x + u + r.range(-10, 10), y, s0 + r.range(10, 246), r.range(3, 8)); }
}

const PAINT = [[1.15, 0.46, 0.26], [0.42, 0.62, 0.82], [1, 1, 1], [0.95, 0.74, 0.34], [0.42, 0.45, 0.5], [0.36, 0.55, 0.5]];
// A vault over one bay: it springs from the piers at height y and rises h in the middle. mid: how high its circle's middle lies.
const vault = (y, h) => { const R = (HALF * HALF + h * h) / (2 * h), mid = y + h - R, from = Math.atan2(y - mid, HALF); return { R, mid, from, len: PI - 2 * from }; };

// Every sector says what stands in a bay, at a pier between two bays, at a side wall, and across the whole hall.
const SCENES = {
  // Where the freight came in: container yards under portal frames, daylight falling through the roof.
  intake: {
    *bay(b) {
      const { r, s0, x: X, L, lanes, edges } = b, floor = -64, roof = 108;
      rails(b, edges, { top: roof - 14, bottom: floor });
      for (const c of lanes) for (let i = 0; i < 2; i++) b.plain(c, floor - 3 + r.range(-1.2, 0), s0 + 64 + i * 128, 30, 3, 63.5, r.pick([Y.panel, Y.panel, Y.hazard]), r.range(50, 80), { t: [0.5, 0.7], glow: 0.5 });
      for (const x of edges) { b.plain(x, floor - 12, s0 + 128, 7, 2, 128, Y.pipes, 24, { t: 0.5 }); b.light(x, floor - 9.6, s0 + 128, 0.5, 0.3, 128, L, 3); }     // sunken tracks
      yield;
      // the yard: stacks of containers in rows, streets between them
      for (const c of lanes) for (const m of SIDES) {
        let s = s0 + r.range(8, 20); const x = c + m * r.range(15, 21);
        while (s < s0 + CHUNK - 10) {
          const hs = r.pick([7.5, 7.5, 11]), n = r.chance(0.24) ? 0 : r.weighted([[1, 3], [2, 4], [3, 3], [4, 1.5]]);
          for (let j = 0; j < n; j++) { const p = r.pick(PAINT), v = r.range(0.55, 0.95); b.plain(x + r.range(-0.7, 0.7), floor + 3.1 + j * 6.3, s + r.range(-0.8, 0.8), 4.2, 3, hs, Y.rib, 15, { tint: p.map((q) => q * v), glow: 0.6 }); }
          s += hs * 2 + r.pick([1.5, 1.5, 1.5, 9, 22]);
        }
        yield;
      }
      if (r.chance(0.7)) {                            // a crane astride the stacks
        const s = s0 + r.range(30, 226), x = r.pick(lanes), h = 34;
        b.trussX(x, -28, s, h + 6, 2.6, 2.6, 0.5, { t: 1, tint: [1.2, 0.8, 0.3] });
        for (const m of SIDES) for (const e of SIDES) b.plain(x + m * h, (floor - 30) / 2, s + e * 5, 0.9, (-30 - floor) / 2, 0.9, Y.hazard, 12, { t: 0.9 });
        b.box(x + r.range(-20, 20), -33, s, 3.5, 2.2, 4, Y.hazard, 12); b.light(x, -30.8, s, h, 0.12, 0.12, b.A, 5);
      }
      for (let i = 0; i < 2; i++) {                   // portal frames from pier to pier
        const s = s0 + 64 + i * 128;
        for (const m of SIDES) b.box(X + m * 151, roof - 30, s, 38, 4, 5, Y.greeble, 26, { rot: -m * 0.72, bevel: 0.8 });
        lanes.forEach((c, j) => { b.trussX(c, roof - 6, s, 36, 9, 6, 1.2, { t: 0.9 }); b.light(c, roof - 16, s, 11, 0.4, 2.4, L, 8); if ((j + i + b.m + 3) % 3 === 0) b.shaft(c, roof - 17, s, r.range(-6, 6), -170, -30, 8, 32, [0.75, 0.88, 1], 0.05); });
        yield;
      }
      for (const x of edges) for (let i = 0; i < 2; i++) b.trussS(x, roof - 4, s0 + 64 + i * 128, 64, 6, 4, 0.9, { t: 0.8 });
      // the roof: plates with daylight between them
      for (let i = 0; i < 8; i++) {
        const s = s0 + 16 + i * 32; b.plain(X, roof + 22, s, HALF, 2.6, 3, Y.rib, 30, { t: 0.6 });
        for (const c of lanes) if (r.chance(0.55)) b.plain(c, roof + 27, s + 16, 35, 1.2, 13, Y.panel, 40, { t: 0.5 }); else if (r.chance(0.6)) b.light(c, roof + 30, s + 16, 33, 0.3, r.range(3, 10), [0.7, 0.86, 1], 2.2);
      }
      yield;
      if (r.chance(0.3)) freighter(b, X + r.range(-60, 60), r.range(66, 74), s0 + 128);
      else for (let i = 0; i < 3; i++) {              // loads left hanging
        const x = r.pick(lanes) + r.range(-20, 20), s = s0 + r.range(20, 236), y = r.range(38, 72), t = b.high ? 2 : 1;
        b.box(x, y, s, r.range(5, 13), r.range(4, 9), r.range(9, 22), r.pick([Y.hazard, Y.rib]), 30, { bevel: 0.6 });
        for (let j = 0; j < t; j++) b.post(x + (j ? 4 : -4), (y + roof - 14) / 2, s, 0.3, (roof - 14 - y) / 2, Y.rib, 8);
        b.light(x, y - 9.6, s, 5, 0.2, 0.5, b.A, 5);
      }
      damage(b, [[-108, floor + 8], [108, floor + 8], [36, floor + 8], [-72, roof - 18], [72, roof - 18]]);
    },
    // Legs of the portal frames, two by two, with a bridge between each pair
    *pier(b) {
      const { x, s0, L, r } = b, floor = -64, roof = 108;
      lintel(b, { w: 8, layer: Y.panel, uv: 26, cap: Y.hazard, gain: 6 }); rails(b, [x], { layer: -1 });
      for (let i = 0; i < 4; i++) {
        const s = s0 + i * 64;
        for (const e of SIDES) { b.box(x + e * 7, (roof + 32) / 2, s, 2.6, (roof - 32) / 2, 5, Y.hazard, 40, { t: [0.75, 0.9], bevel: 0.8 }); b.box(x + e * 7, (floor - 32) / 2, s, 3.4, (-32 - floor) / 2, 6, Y.hazard, 40, { t: [0.75, 0.9], bevel: 0.8 }); }
        b.light(x, 66, s - 5.4, 0.35, 28, 0.25, L, 4); b.light(x, -48, s - 6.4, 0.35, 13, 0.25, L, 4);
        for (const y of [52, 84]) b.plain(x, y, s, 5, 2, 2, Y.rib, 14);
        if (r.chance(0.6)) b.trussS(x + r.sign() * 7, r.range(60, 90), s + 32, 27, 2.4, 1.6, 0.5, { t: 0.8 });
      }
      yield;
      b.box(x, roof + 4, s0 + 128, 13, 10, 127.6, Y.greeble, 40, { t: 0.7, bevel: 1 });
      b.plain(x, floor - 4, s0 + 128, 6.5, 3, 128, Y.pipes, 24, { t: 0.5 });      // the floors of the bays end short of it
    },
    *wall(b) {
      const { m, x, s0, L } = b, floor = -64, roof = 108;
      rails(b, [x]); yield* wall(b, { y0: floor - 14, y1: 150, mix: [[Y.windows, 5], [Y.greeble, 2], [Y.panel, 2]], uvs: [80, 96] });
      b.plain(m * (F + 12), floor - 4, s0 + 128, 22.5, 3, 128, Y.pipes, 24, { t: 0.5 });      // the floor goes on to the back of the wall's bays
      for (let i = 0; i < 2; i++) { const s = s0 + 64 + i * 128; b.box(m * (F + 8), 24, s, 8, 100, 9, Y.hazard, 40, { t: [0.75, 0.9], bevel: 1 }); b.light(m * (F + 0.4), 0, s - 9.2, 0.35, 18, 0.2, L, 4); b.box(m * (F - 26), roof - 30, s, 38, 4, 5, Y.greeble, 26, { rot: -m * 0.72, bevel: 0.8 }); }
      damage(b, [[m * 7, 44]]);
    },
  },

  // Canyons side by side between towers of machinery, under the ribs and the spinal cords of the ship.
  spine: {
    *bay(b) {
      const { r, s0, x: X, L, lanes, edges } = b, deep = -210;
      rails(b, edges, { gain: 9 });
      yield* towers(b, edges, 8, 13);
      for (const c of lanes) {
        b.light(c, deep, s0 + 128, 13, 1, 128, L, 2.6); for (const m of SIDES) b.light(c + m * 19, deep + 2, s0 + 128, 1.2, 1, 128, L, 6);
        if (r.chance(0.5)) b.shaft(c + r.range(-8, 8), deep, s0 + r.range(0, 256), r.range(-10, 10), 175, 0, 14, 30, L, 0.06);
        for (let i = 0; i < 3; i++) {                 // bridges and conduits over the drop
          const y = r.range(-175, -34), s = s0 + r.range(4, 252);
          if (r.chance(0.45)) b.trussX(c, y, s, 27, 2.4, 2.2, 0.4, { t: 0.9 }); else b.barX(c, y, s, r.range(0.9, 3.6), 28, Y.pipes, 20);
        }
      }
      yield;
      // vertebrae: arches abreast, resting on bosses over the lane borders
      for (let i = 0; i < 4; i++) {
        const s = s0 + 32 + i * 64;
        for (const c of lanes) {
          b.arch(c, 24, s, 43, 7, 7, -0.06, PI + 0.12, Y.greeble, 40, { t: [0.8, 1], glow: 1.4 });
          b.arch(c, 24, s, 34.6, 1.7, 10, 0.02, PI - 0.04, Y.rib, 22, { t: [0.9, 1.1] });
          for (const a of [0.52, 1.05, 2.09, 2.62]) b.light(c + Math.cos(a) * 32.7, 24 + Math.sin(a) * 32.7, s, 0.25, 2.4, 0.5, L, 7, { rot: a });
        }
        for (const x of edges) { b.box(x, 29, s, 6, 6, 12, Y.greeble, 22, { bevel: 1.2 }); b.box(x, 66, s, 4.5, 26, 5, Y.rib, 24, { bevel: 1 }); b.light(x, 22.9, s, 2.6, 0.2, 5, L, 6); }
        yield;
      }
      // the cord above them, and what hangs in the dark beside it
      const cord = b.m ? 25 : 33;
      for (let i = 0; i < 4; i++) { const s = s0 + 32 + i * 64; b.barS(X, 118, s, cord, 27, Y.windows, 60, { t: 0.8, glow: 3 }); b.barS(X, 118, s + 32, cord + 9, 5.5, Y.rib, 24, { t: 0.9 }); for (const m of SIDES) b.box(X + m * 108, 114, s + 32, 72, 5, 5, Y.greeble, 30, { rot: m * 0.12, bevel: 0.8 }); }
      for (let i = 0; i < 6; i++) b.barS(X + r.sign() * r.range(48, 176), r.range(82, 128), s0 + 128, r.range(1, 4.5), 128, Y.pipes, 24);
      damage(b, [[-108, -54], [36, -54], [108, -54], [-36, -54], [0, 84]]);
    },
    // The hips of the ribs: great towers from the bottom of the canyon to the cords
    *pier(b) {
      const { x, s0, L, r } = b; rails(b, [x], { gain: 9, layer: -1 }); lintel(b, { w: 7, h: 3, gain: 7 });
      yield* towers(b, [x], 14, 18, -33, -30);
      for (let i = 0; i < 4; i++) {
        const s = s0 + 32 + i * 64;
        b.box(x, 84, s, 9, 52, 9, Y.windows, 60, { t: [0.7, 1], glow: 3.4, bevel: 1.6 }); b.box(x, 38, s, 11, 6, 13, Y.greeble, 26, { bevel: 1.4 });
        for (const e of SIDES) { b.box(x + e * 11, 88, s, 3, 40, 4, Y.rib, 24, { bevel: 0.8 }); b.light(x + e * 14.2, 84, s, 0.25, 30, 0.4, L, 5); }
        if (r.chance(0.5)) b.trussS(x, r.range(60, 110), s + 32, 23, 3, 3, 0.6);
      }
    },
    *wall(b) {
      const { m, x } = b; rails(b, [x], { gain: 9 });
      yield* wall(b, { y0: -190, y1: 128, deck: [26, 48], bays: [24, 32, 32, 48], depth: 40, mix: [[Y.windows, 6], [Y.greeble, 4], [Y.pipes, 2]], uvs: [70, 96, 128], glow: 3.4, t: [0.55, 1.05], open: 0.08, ledge: 0.35 });
      damage(b, [[m * 7, 40]]);
    },
  },

  // Rivers of molten metal between islands of machinery, a low vault over each bay. It is still running.
  foundry: {
    *bay(b) {
      const { r, s0, x: X, L, edges } = b, floor = -58, { R, mid, from, len } = vault(24, 92);
      rails(b, edges, { gain: 7, bottom: floor });
      const under = (u) => mid + Math.sqrt(R * R - u * u);
      // ribs, and the plates behind them
      for (let i = 0; i < 8; i++) {
        const s = s0 + 16 + i * 32, big = i % 4 === 0;
        b.arch(X, mid, s, big ? R + 6 : R + 10, big ? 12 : 4, big ? 8 : 3, from, len, big ? Y.greeble : Y.rib, 34, { t: [0.7, 1] });
        if (big) { b.arc(X, mid, s - 8.6, R - 5.6, 0.4, 0.4, from + 0.04, len - 0.08, HOT, 9); b.arc(X, mid, s + 8.6, R - 5.6, 0.4, 0.4, from + 0.04, len - 0.08, HOT, 5); }
      }
      for (let i = 0; i < 6; i++) { for (let j = 0; j < 7; j++) { const a = from + (j + 0.5) * len / 7; b.box(X + Math.cos(a) * (R + 38), mid + Math.sin(a) * (R + 38), s0 + 21.3 + i * 42.67, r.range(12, 24), 36, 20.5, r.weighted([[Y.pipes, 4], [Y.greeble, 4], [Y.rib, 3], [Y.windows, 1]]), r.pick([46, 64]), { rot: a, t: [0.6, 1.1], glow: 2.6, bevel: 1 }); } if (i % 2) yield; }
      // the rivers
      for (const c of [X - 144, X, X + 144]) {
        b.molten(c, floor - 6, s0 + 128, 17, 1, 128, 3);
        for (const m of SIDES) { b.box(c + m * 20, floor - 3, s0 + 128, 3.4, 7, 127.6, Y.hazard, 26, { t: 0.6, bevel: 1 }); b.light(c + m * 16.4, floor - 4.7, s0 + 128, 0.4, 0.4, 128, [1, 0.6, 0.2], 7); }
        for (let i = 0; i < 11; i++) b.plain(c + r.range(-14, 14), floor - 5.4, s0 + r.range(0, 256), r.range(1.5, 7), r.range(0.4, 1.1), r.range(2, 9), Y.rock, 14, { tint: [0.3, 0.26, 0.25], rot: r.range(-0.1, 0.1) });
        for (let i = 0; i < 2; i++) b.shaft(c + r.range(-12, 12), floor - 5, s0 + r.range(0, 256), r.range(-10, 10), r.range(45, 80), 0, 16, 34, HOT, 0.08);
        if (r.chance(0.7)) b.trussX(c, floor + 12, s0 + r.range(20, 236), 27, 2.4, 2.4, 0.5);
      }
      yield;
      // the islands: presses, tanks, stacks
      for (const c of [X - 72, X + 72]) {
        for (let i = 0; i < 4; i++) b.plain(c, floor - 5 + r.range(-0.8, 0), s0 + 32 + i * 64, 50, 4, 31.7, r.pick([Y.panel, Y.rib, Y.hazard]), 46, { t: [0.8, 1.1], glow: 0.8 });
        yield* works(b, c, 44, b.high ? 30 : 17);
        for (let i = 0; i < 3; i++) { const x = c + r.range(-40, 40); b.barS(x, floor + r.range(3, 26), s0 + 128, r.range(0.6, 2.2), 128, Y.pipes, 20); }
        yield;
      }
      // cranes with ladles under the vault
      for (let i = 0; i < 2; i++) {
        const s = s0 + 40 + i * 128 + r.range(-20, 40), y = 72;
        for (const c of [X - 72, X, X + 72]) b.trussX(c, y, s, 36, 4, 4, 0.8, { t: 0.8 });
        const x = X + r.range(-96, 96), h = r.range(38, 46);
        b.post(x, h, s, 9, 7.5, Y.rib, 16, { t: 0.8 }); b.post(x, h + 7.6, s, 8, 0.3, -4, 1, { tint: HOT, glow: 5 }); b.post(x, h - 7.8, s, 5, 0.5, Y.rib, 8, { t: 0.9 }); b.post(x, h + 5, s, 9.5, 0.8, Y.rib, 8, { t: 1.1 });
        for (const m of SIDES) b.post(x + m * 9.5, (h + y) / 2, s, 0.45, (y - h) / 2, Y.rib, 8); b.box(x, y + 5, s, 12, 2.4, 6, Y.hazard, 16);
        b.shaft(x, h + 8, s, 0, 40, 0, 8, 18, HOT, 0.3);
      }
      for (let i = 0; i < 6; i++) { const u = r.range(-150, 150); b.barS(X + u, under(u) - r.range(8, 20), s0 + 128, r.range(1, 3.6), 128, Y.pipes, 24); }
      damage(b, [[-72, -30], [72, -30], [-60, 80], [60, 80]]);
    },
    // Blast furnaces, their mouths open to both sides, and the feet of the vaults over them
    *pier(b) {
      const { x, s0, r } = b, floor = -58; rails(b, [x], { gain: 7, layer: -1 });
      lintel(b, { w: 8, h: 4, layer: Y.rib, cap: Y.greeble, col: HOT, gain: 7 });
      for (let i = 0; i < 4; i++) b.plain(x, floor - 5, s0 + 32 + i * 64, 38, 4, 31.7, r.pick([Y.panel, Y.rib]), 46, { t: [0.8, 1.1], glow: 0.8 });
      for (let i = 0; i < 2; i++) {
        const s = s0 + 32 + i * 128;
        b.post(x, -43, s, 15, 14, Y.rib, 26, { t: 0.9 }); b.post(x, -31, s, 11, 3.4, Y.greeble, 18); b.post(x, -51, s, 16.5, 1.4, Y.hazard, 12, { t: 1 });
        for (const e of SIDES) {
          b.put('cyl', x + e * 13.4, -44, s, 7.5, 3, 7.5, Y.greeble, 14, { q: ALONG_X }); b.put('cyl', x + e * 13.8, -44, s, 5.6, 3, 5.6, -4, 1, { q: ALONG_X, tint: HOT, glow: 6 });
          b.molten(x + e * 27, floor - 0.6, s, 11, 0.3, 3.4, 5); b.shaft(x + e * 16, -44, s, e * 46, 9, 0, 6, 17, HOT, 0.22);
        }
        b.box(x, 48, s, 11, 15, 12, Y.greeble, 34, { bevel: 1.4 }); b.box(x, 76, s, 7, 14, 8, Y.rib, 24, { bevel: 1 });
      }
      yield; yield* works(b, x, 34, b.high ? 14 : 8, -39);
      damage(b, [[0, 40]]);
    },
    *wall(b) {
      const { m, x, s0, r } = b, floor = -58; rails(b, [x], { gain: 7 });
      yield* wall(b, { y0: floor - 8, y1: 44, deck: [16, 28], bays: [21.33, 32, 42.7], depth: 26, mix: [[Y.pipes, 4], [Y.greeble, 4], [Y.rib, 3], [Y.windows, 1]], uvs: [46, 64], glow: 2.6, t: [0.6, 1.1], open: 0, ledge: 0.7, lamp: HOT });
      b.plain(m * (F - 24), floor - 5, s0 + 128, 27, 4, 127.7, Y.rib, 46, { t: 0.9, glow: 0.8 });
      // furnace mouths in the wall, pouring
      for (let i = 0; i < 2; i++) {
        const s = s0 + 64 * (i * 2 + 1) + r.range(-20, 20), y = -16, q = ALONG_X;
        b.put('cyl', m * (F + 9), y, s, 25, 8.6, 25, Y.rib, 22, { q, t: 0.9 }); b.put('cyl', m * (F + 7.2), y, s, 18, 7, 18, -4, 1, { q, tint: HOT, glow: 4 });
        for (let j = 0; j < 6; j++) { const a = j / 6 * PI; b.plain(m * (F + 0.55), y, s, 0.5, 19, 0.7, Y.rib, 10, { q: qAxis(1, 0, 0, a), t: 0.35 }); }        // the grate over it, a hand in front
        b.shaft(m * (F + 1), y, s, -m * 90, 8, 0, 15, 34, HOT, 0.14);
        if (r.chance(0.7)) { b.molten(m * (F - 1.2), (floor - 24) / 2 - 6, s, 0.7, (-24 - floor) / 2 + 4, r.range(3, 6), 6); b.shaft(m * (F - 3), floor - 4, s, -m * 6, 44, 0, 9, 20, HOT, 0.25); }
      }
      damage(b, [[m * 6, 27]]);
    },
  },

  // White void, black shelves to the horizon. The floor is a mirror: everything on it is built twice.
  archive: {
    *bay(b) {
      const { r, s0, x: X, lanes, edges } = b, FLOOR = -52;
      for (const x of edges) {                        // low stones under the lane borders, and slabs let down from above
        for (let i = 0; i < 4; i++) if (r.chance(0.84)) { const h = r.range(8, 14.4); twice(b, x, FLOOR + h, s0 + 32 + i * 64, r.range(1.3, 2.2), h, r.range(8, 21), 30, { glow: 1.2 }); }
        for (let i = 0; i < 2; i++) if (r.chance(0.7)) { const y = r.chance(0.5) ? r.range(24, 34) : r.range(34, 80), h = 130; twice(b, x + r.range(-3, 3), y + h, s0 + 128 * i + r.range(16, 112), r.range(2.2, 5), h, r.range(8, 24), 70, { glow: 1 }); }
      }
      yield;
      for (const c of lanes) {
        b.light(c, FLOOR, s0 + 128, 1.7, 0.06, 128, [0.9, 0.02, 0.05], 1.1);
        for (let i = 0; i < 4; i++) for (const m of SIDES) b.light(c + m * 11, FLOOR, s0 + i * 64 + 32, 6, 0.05, 0.35, [0.05, 0.05, 0.06], 1);
      }
      bars(b, edges);
      if (r.chance(0.4)) {                            // a frame one could pass a town through, from pier to pier, its legs ending in the air
        const s = s0 + r.range(60, 200), v = { t: 0.5, bevel: 0.6 }, top = r.range(70, 116);
        b.box(X, top, s, HALF - 12, 2.2, 6, Y.mono, 60, v); for (const m of SIDES) b.box(X + m * (HALF - 14), (top + 25) / 2, s, 2.2, (top - 25) / 2, 6, Y.mono, 60, v);
        b.light(X, top - 2.4, s, HALF - 16, 0.12, 0.3, RED, 4);
      }
      for (let i = 0; i < 2; i++) { const a = r.range(5, 16); b.box(X + r.range(-170, 170), r.range(74, 210), s0 + r.range(0, 256), a, a, a, Y.mono, 40, { q: qAxis(r.range(-1, 1), 1, r.range(-1, 1), r.range(0, 3)), t: 0.55, bevel: 0.3 }); }
      damage(b, [[-108, -34], [36, -34], [108, -34]]);
    },
    // Pairs of monoliths, one standing in the mirror, one hanging over it out of the white
    *pier(b) {
      const { x, s0, r } = b; bars(b, [x]);
      for (let i = 0; i < 4; i++) {
        const s = s0 + 32 + i * 64, h = r.range(150, 260), w = r.range(5, 7), l = r.range(12, 18);
        twice(b, x, 24 + h, s, w, h, l, 80, { glow: 1.3 }); twice(b, x, -38, s, w + 1.5, 14, l + 2, 40, { glow: 1.2 });
        for (const m of SIDES) for (const e of SIDES) b.light(x + e * (w - 0.6), m * 23.9, s, 0.16, 0.12, l - 0.6, RED, 4);
      }
      yield;
    },
    *wall(b) {
      const { m, x, s0, r } = b, FLOOR = -52; bars(b, [x]);
      for (let row = 0; row < 5; row++) {
        const n = row > 1 ? 3 : 4, step = 256 / n;
        for (let i = 0; i < n; i++) {
          const hx = 3.4 + row * 1.7, hy = [66, 120, 180, 250, 330][row] * r.range(0.75, 1.2);
          twice(b, m * (F + hx + row * 58 + (row ? r.range(-9, 9) : 0)), FLOOR + hy, s0 + (i + 0.5) * step, hx, hy, 18 + row * 6, 60 + row * 26, { glow: row < 2 ? 1.1 : 0.4 });
        }
        yield;
      }
    },
  },

  // The side of the ship is gone. Ribs a kilometre wide broken off on the left hand, and a world beyond them. On the way out
  // less and less is left.
  breach: {
    *bay(b) {
      const { r, s0, x: X, lanes, edges, L } = b, left = 1 - gone(s0), deck = -56, keep = (x) => (0.62 + 0.34 * x / F) * Math.min(1, left * 1.3);      // less stands on the open side
      rails(b, edges, { gain: 5 });
      // the deck below: beams, and what plates are left on them
      for (let i = 0; i < 4; i++) for (const c of lanes) if (r.chance(keep(c) * 1.1)) b.trussX(c, deck - 6, s0 + 32 + i * 64, 36, 5, 4, 1, { t: 1 });
      for (const x of edges) for (let i = 0; i < 2; i++) if (r.chance(keep(x) * 1.1)) b.trussS(x, deck - 5, s0 + 64 + i * 128, 64, 4, 3, 0.8, { t: 1 });
      for (let i = 0; i < 8; i++) { for (let j = 0; j < 10; j++) {
        const x = X - 162 + j * 36; if (!r.chance(keep(x) * 0.95)) continue;
        const tilt = r.chance(0.16);
        b.box(x, deck + (tilt ? r.range(-6, 4) : r.range(-0.6, 0.4)), s0 + 16 + i * 32, r.range(13, 17.6), r.range(0.8, 1.6), r.range(12, 15.7), r.weighted([[Y.panel, 6], [Y.rib, 2], [Y.hazard, 1], [Y.greeble, 2]]), r.pick([34, 46]), { q: tilt ? qAxis(r.range(-1, 1), r.range(-0.3, 0.3), r.range(-1, 1), r.range(-0.4, 0.4)) : [0, 0, 0, 1], t: [0.75, 1.15], glow: 0.4, bevel: 0.4 });
        if (r.chance(0.3)) b.box(x + r.range(-9, 9), deck + 4, s0 + 16 + i * 32 + r.range(-8, 8), r.range(2, 7), r.range(2, 8), r.range(2, 8), r.pick([Y.greeble, Y.hazard, Y.rib]), 22, { bevel: 0.4 });
      } if (i % 3 === 2) yield; }
      yield;
      // gantries that hung from the roof, and what still hangs from them
      for (const x of edges) for (let i = 0; i < 2; i++) if (r.chance(keep(x) * 0.7)) {
        const y = r.range(44, 58), s = s0 + 64 + i * 128, tilt = r.range(-0.05, 0.05); b.trussS(x, y, s, 60, 3.4, 3, 0.7, { t: 0.95, q: qMul(TRUSS_S, qAxis(0, 0, 1, tilt)) });
        if (r.chance(0.6)) { b.box(x + r.range(-4, 4), y - 7, s + r.range(-40, 40), r.range(5, 11), r.range(2, 4), r.range(6, 14), r.pick([Y.greeble, Y.panel, Y.windows]), 30, { q: qAxis(r.range(-1, 1), 0.2, 1, r.range(-0.3, 0.3)), glow: 3, bevel: 0.4 }); }
        if (r.chance(0.7)) b.light(x, y - 3.8, s, 0.3, 0.2, r.range(8, 26), L, 5);
      }
      damage(b, [[108, deck + 6], [36, deck + 6], [-72, deck + 6]]);
    },
    // A broken row of trusses standing on the keel, and the roof's own keel over them
    *pier(b) {
      const { r, x, s0, L } = b, left = 1 - gone(s0), deck = -56, keep = (x > 0 ? 0.95 : 0.7) * Math.min(1, left * 1.4); rails(b, [x], { gain: 5, layer: -1 });
      for (let i = 0; i < 4; i++) {
        const s = s0 + 32 + i * 64;
        if (r.chance(keep)) { b.box(x, deck + 1, s, 15, 5, 31, Y.greeble, 34, { bevel: 1 }); b.box(x, -34, s, 6, 11, 9, Y.panel, 26, { t: [0.8, 1.1], bevel: 1 }); }
        if (r.chance(keep)) { b.box(x, 28, s, 8, 4, 31.4, Y.panel, 30, { t: [0.8, 1.1], bevel: 0.8 }); for (const e of SIDES) if (r.chance(0.7)) b.light(x + e * 7.4, 23.8, s, 0.22, 0.16, r.range(14, 31), L, 5); }
        if (r.chance(keep * 0.8)) b.box(x + r.range(-2, 2), 52 + r.range(0, 8), s, 5, r.range(16, 24), 7, r.pick([Y.greeble, Y.rib]), 30, { rot: r.range(-0.06, 0.06), bevel: 1 });
      }
      yield;
    },
    *wall(b) { yield* b.m > 0 ? holed(b) : torn(b); },
    // Ribs from wall to wall, plates that still hang on them, and what drifts outside
    *hall(b) {
      const { r, s0, n, L } = b, out = gone(s0), left = 1 - out, cy = -560, R = 800;      // they leave the right wall at y 27 and stand 240 high over the middle
      for (let i = 0; i < 4; i++) {
        if (out > 0.72 && r.chance((out - 0.72) * 3)) continue;
        const s = s0 + 32 + i * 64, a0 = 0.72, to = (r.chance(0.35) ? r.range(1.9, 2.3) : r.range(1.45, 1.95)) - out * 0.45;
        b.arch(0, cy, s, R + 12, 12, 9, a0, to - a0, Y.greeble, 52, { t: [0.9, 1.1] }); b.arch(0, cy, s, R - 2, 2.4, 13, a0, to - a0 - 0.012, Y.rib, 26, { t: [0.9, 1.1] });
        if (r.chance(0.5)) { const a = r.range(2.2, 2.36); b.arch(0, cy, s, R + 12, 12, 9, a, r.range(0.06, 0.16), Y.greeble, 52, { t: [0.9, 1.1] }); }       // a stump on the open side
        for (let j = 0; j < 13; j++) { const a = 0.84 + j * 0.09; if (a < to - 0.03 && r.chance(0.75)) b.light(Math.cos(a) * (R - 5), cy + Math.sin(a) * (R - 5), s, 0.45, 7, 0.9, L, r.chance(0.7) ? 6 : 0.3, { rot: a }); }
      }
      yield;
      for (let i = 0; i < 4; i++) { for (let j = 0; j < 14; j++) {
        const a = 0.80 + j * 0.094; if (!r.chance((0.9 - j * 0.062) * Math.min(1, left * 1.25))) continue;
        const q = qMul(qAxis(0, 0, 1, a + r.range(-0.02, 0.02)), qAxis(0, 1, 0, r.chance(0.2) ? r.range(-0.3, 0.3) : 0));
        b.box(Math.cos(a) * (R + 52), cy + Math.sin(a) * (R + 52), s0 + 32 + i * 64, r.range(14, 30), r.range(28, 39), 31, r.weighted([[Y.panel, 5], [Y.greeble, 4], [Y.windows, 2], [Y.pipes, 1]]), r.pick([60, 90]), { q, t: [0.8, 1.2], glow: r.chance(0.2) ? 2 : 0.05, bevel: 1.4 });
      } yield; }
      for (let j = 0; j < 7; j++) { const a = 0.86 + j * 0.13; for (let i = 0; i < 2; i++) if (r.chance((0.95 - j * 0.1) * Math.min(1, left * 1.3))) b.trussS(Math.cos(a) * (R - 10), cy + Math.sin(a) * (R - 10), s0 + 64 + i * 128, 64, 5, 5, 1.1, { t: 0.95 }); }
      for (let i = 0; i < 30; i++) {                  // wreckage drifting outside
        const R1 = r.range(620, 1300), a = r.range(2.3, 4.0), h = r.range(1.5, 9) * (R1 > 800 ? 3 : 1), x = Math.cos(a) * R1, y = Math.sin(a) * R1 * 0.5, s = s0 + r.range(0, 256);
        if (Math.abs(x) - h * 2 < F && Math.abs(y) - h * 2 < 22) continue;
        if (r.chance(0.45)) b.put('rock', x, y, s, h, h * r.range(0.6, 1), h * r.range(0.7, 1.3), Y.rock, 20, { q: qAxis(r.range(-1, 1), 1, r.range(-1, 1), r.range(0, 6)), tint: [0.8, 0.76, 0.72] });
        else b.box(x, y, s, h * r.range(0.4, 2), h * r.range(0.1, 0.6), h * r.range(0.5, 2), r.pick([Y.panel, Y.greeble, Y.rib]), 26, { q: qAxis(r.range(-1, 1), r.range(-1, 1), 1, r.range(0, 6)), t: [0.8, 1.2], bevel: 0.3 });
      }
      if (n % 3 === 0 && !out) {                       // another wreck, far off
        const x = -r.range(900, 1150), y = r.range(-60, 220), q = qAxis(0.2, 1, 0.1, r.range(-0.7, 0.7));
        b.box(x, y, s0 + 128, 26, 18, 170, Y.windows, 90, { q, glow: 2.5, bevel: 3 }); b.box(x + 6, y + 24, s0 + 60, 12, 16, 40, Y.greeble, 60, { q, bevel: 2 });
      }
    },
  },

  // The drive: long nested rings of light closing on the core, an eye over each bay.
  heart: {
    *bay(b) {
      const { r, s0, x: X, L, lanes, edges } = b;     // teal is kept for what kills
      rails(b, edges, { gain: 8, layer: Y.mono });
      for (let i = 0; i < 8; i++) {
        const s = s0 + 16 + i * 32, { R, mid, from, len } = vault(28, open(i)), o = { t: [0.7, 0.9], glow: 0 }, col = i % 2 ? L : PINK, gain = i % 2 ? 2.2 : 4.5;
        for (const m of SIDES) {
          const at = m > 0 ? from : -from - len, y = m * mid;
          b.arch(X, y, s, R + 8, 7, 4, at, len, Y.mono, 40, o);
          const cut = r.range(0, 0.3) * len, end = r.range(0, 0.3) * len; b.arc(X, y, s, R - 0.4, 0.45, 0.7, at + cut, len - cut - end, col, gain);
        }
        if (i % 4 === 3) yield;
      }
      // machinery behind the rings
      const { R, mid, from, len } = vault(34, 104), n = 6;
      for (const m of SIDES) for (let j = 0; j < n; j++) {
        const a = m * (from + (j + 0.5) * len / n); for (let i = 0; i < 4; i++) { const d = R + 30 + r.range(-4, 9); b.box(X + Math.cos(a) * d, m * mid + Math.sin(a) * d, s0 + 32 + i * 64, 26, 41, 31.6, KINDS[(j + i + (m > 0 ? 1 : 0)) % 3], 72, { rot: a, t: [0.6, 1.1], glow: 4, bevel: 2 }); }
        if (j) { const e = m * (from + j * len / n); b.light(X + Math.cos(e) * (R + 5), m * mid + Math.sin(e) * (R + 5), s0 + 128, 0.5, 0.9, 128, (j + (m > 0 ? 1 : 0)) % 2 ? PINK : L, 1.8, { rot: e }); }
      }
      yield;
      // rods let down into the hall from above and below, their tips glowing
      for (const x of edges) for (const m of SIDES) for (let i = 0; i < 2; i++) {
        const s = s0 + 64 + i * 128, top = 26;
        b.post(x, m * (top + 30), s, 3.4, 30, Y.mono, 20, { t: 0.7, glow: 0.4 }); b.post(x, m * (top - 1.2), s, 2.2, 1.4, -1, 1, { tint: PINK, glow: 5 });
        for (let j = 0; j < 3; j++) b.put('cyl', x, m * (top + 8 + j * 9), s, 4.6, 0.6, 4.6, j === 1 ? -1 : Y.rib, 10, j === 1 ? { tint: L, glow: 3 } : { t: 0.8 });
      }
      for (let i = 0; i < 2; i++) { const m = r.sign(), s = s0 + r.range(0, 256); b.shaft(X + r.range(-150, 150), m * 98, s, r.range(-160, 160), -m * r.range(8, 30), r.range(-60, 60), 1.8, 1.8, r.chance(0.5) ? PINK : L, 0.5); }
      damage(b, [[-72, 58], [72, 58], [0, -58], [-108, -58], [108, -58]]);
    },
    // The corners of two eyes: coils stacked on both sides of the gap that is left between them
    *pier(b) {
      const { x, s0, L } = b; rails(b, [x], { gain: 8, layer: -1 });
      for (let i = 0; i < 4; i++) for (const m of SIDES) {
        const s = s0 + i * 64; b.box(x, m * 33, s + 32, 7, 6, 30, Y.greeble, 26, { t: 0.8, glow: 3, bevel: 1.4 }); if (!s) continue;
        for (let j = 0; j < 5; j++) b.put('cyl', x, m * (26 + j * 7), s, 11 - j * 0.8, j % 2 ? 1.1 : 2, 11 - j * 0.8, j % 2 ? -1 : Y.mono, 16, j % 2 ? { tint: j === 1 ? PINK : L, glow: j === 1 ? 4 : 2.4 } : { t: 0.8, glow: 0.4 });
        for (const e of SIDES) b.light(x + e * 6.4, m * 26.7, s + 32, 0.25, 0.2, 21, PINK, 4);
      }
      yield;
    },
    *wall(b) {
      const { m, x, s0, r, L } = b, C = m * (F + 1), from = m > 0 ? -PI / 2 : PI / 2; rails(b, [x], { gain: 8, layer: Y.mono });
      for (let i = 0; i < 8; i++) {                   // the eye closes in half a circle
        const s = s0 + 16 + i * 32, R = 28 + open(i) * 0.25; b.arch(C, 0, s, R + 8, 7, 4, from, PI, Y.mono, 40, { t: [0.7, 0.9], glow: 0 });
        const cut = r.range(0, 0.9), end = r.range(0, 0.9); b.arc(C, 0, s, R - 0.4, 0.45, 0.7, from + cut, PI - cut - end, i % 2 ? L : PINK, i % 2 ? 2.2 : 4.5);
      }
      yield;
      for (let j = 0; j < 5; j++) { const a = (j - 2) * 0.62 + (m > 0 ? 0 : PI); for (let i = 0; i < 4; i++) { const d = 78 + r.range(-3, 7); b.box(C + Math.cos(a) * d, Math.sin(a) * d, s0 + 32 + i * 64, 22, 25, 31.6, KINDS[(j + i) % 3], 72, { rot: a, t: [0.8, 1.3], glow: 4, bevel: 2 }); } if (j < 4) b.light(C + Math.cos(a + 0.31) * 58, Math.sin(a + 0.31) * 58, s0 + 128, 0.5, 0.9, 128, j % 2 ? PINK : L, 1.8, { rot: a + 0.31 }); }
    },
  },
};
const PINK = [1, 0.2, 0.42], KINDS = [Y.greeble, Y.windows, Y.pipes];
const open = (i) => 44 + 34 * Math.abs(((i * 0.25 + 0.5) % 1) * 2 - 1);       // the rings of the Heart breathe: wide, narrow, wide
const gone = (s0) => Math.max(0, (s0 - LAST * SECTOR_LEN) / SECTOR_LEN);       // how much of the way out is behind, 0..1

// The towers between the canyons of the Spine.
function* towers(b, xs, w0, w1, top0 = -52, top1 = -31) {
  const { r, s0, L } = b, deep = -210;
  for (const x of xs) {
    for (let i = 0; i < 8; i++) {
      const s = s0 + 16 + i * 32, top = top0 < -40 && r.chance(0.25) ? r.range(-90, -60) : r.range(top0, top1), hx = r.range(w0, w1);
      b.box(x + r.range(-2, 2), (top + deep) / 2, s, hx, (top - deep) / 2, r.range(12, 15.6), r.weighted([[Y.windows, 6], [Y.greeble, 3], [Y.pipes, 1]]), r.pick([64, 80, 96]), { t: [0.6, 1.1], glow: 3.6, bevel: 0.9 });
      b.plain(x + r.range(-3, 3), top + 2, s + r.range(-6, 6), r.range(2, 6), 2.4, r.range(3, 8), Y.greeble, 20);
      if (r.chance(0.4)) b.light(x + r.sign() * (hx + 0.2), top - r.range(4, 30), s, 0.25, 0.3, 12, L, 5);
      if (r.chance(0.5)) b.plain(x + r.sign() * hx, r.range(-150, top - 14), s + r.range(-8, 8), r.range(3, 8), r.range(4, 14), r.range(4, 10), r.pick([Y.greeble, Y.pipes, Y.windows]), 34, { glow: 3 });
    }
    yield;
  }
}

// Presses, tanks and stacks on an island of the Foundry, none higher than `top`.
function* works(b, c, half, n, top = -24) {
  const { r, s0, L } = b, floor = -58, tall = (top - floor) / 2;
  for (let i = 0; i < n; i++) {
    const x = c + r.range(-half, half), s = s0 + r.range(6, 250), kind = r.next();
    if (kind < 0.3) { const a = r.range(3, 9), h = r.range(0.35, 0.88) * tall; b.post(x, floor + h, s, a, h, r.pick([Y.rib, Y.panel, Y.pipes]), 22); b.post(x, floor + 2 * h + 0.6, s, a * 0.72, 0.7, r.chance(0.45) ? -4 : Y.greeble, 9, { tint: HOT, glow: 4 }); for (let j = 1; j < 3; j++) b.post(x, floor + h * j * 0.66, s, a + 0.4, 0.5, Y.rib, 8, { t: 1 }); }
    else if (kind < 0.42) b.post(x, floor + tall - 1, s, r.range(1.2, 2.4), tall, Y.rib, 14);
    else { const h = r.range(0.18, 0.76) * tall; b.box(x, floor + h, s, r.range(3, 11), h, r.range(4, 13), r.pick([Y.greeble, Y.pipes, Y.hazard, Y.greeble]), r.pick([24, 34]), { glow: 4, bevel: 0.6, t: [1, 1.6] }); if (r.chance(0.45)) b.light(x, floor + 2 * h + 0.3, s, r.range(1, 4), 0.2, 0.3, L, 6); }
    if (i % 12 === 11) yield;
  }
}

// A freighter still in its slings under the roof, longer than a street.
function freighter(b, x, y, s) {
  const { r, A, L } = b, p = r.pick(PAINT), t = (v) => ({ tint: p.map((q) => (0.35 + 0.65 * q) * v), bevel: 1.6 });
  b.box(x, y, s, 26, 11, 78, Y.panel, 46, t(0.8)); b.box(x, y - 13, s + 6, 17, 4, 66, Y.greeble, 34, { t: 0.8, bevel: 1.2 }); b.box(x, y + 1, s - 92, 19, 8, 16, Y.panel, 40, t(0.9)); b.box(x, y + 13, s + 58, 12, 5, 14, Y.windows, 40, { glow: 4, bevel: 1 });
  for (const m of SIDES) { b.box(x + m * 30, y - 2, s + 30, 6, 7, 44, Y.hazard, 30, { t: 0.8, bevel: 1.2 }); b.barS(x + m * 30, y - 2, s + 82, 6.4, 9, Y.rib, 14); b.light(x + m * 26.2, y + 4, s - 20, 0.3, 0.3, 50, A, 4); b.light(x + m * 9, y - 17.3, s + 6, 0.4, 0.25, 60, L, 6); }
  for (const e of [-60, 0, 60]) for (const m of SIDES) b.post(x + m * 20, (y + 101) / 2 + 5, s + e, 0.5, (91 - y) / 2, Y.rib, 8);
}

// A slab of the Archive and its image in the floor.
function twice(b, x, y, s, hx, hy, hs, uv, o) {
  const { r, w, own } = b, v = r.range(0.5, 0.6), e = { x, y, z: w.z(s), hx, hy, hz: hs, layer: Y.mono, uv, tint: [v, v * 1.02, v * 1.08], glow: 0.5, seed: r.next(), bevel: 0.35, ...o };
  w.put(own, 'box', e); w.put(own, 'plain', { ...e, y: -104 - y, tint: e.tint.map((c) => c * 2.4 + 0.5), glow: 0.2, bevel: 0 });
}
// The lamps of the Archive have no rails: thin bars that float.
function bars(b, xs) {
  for (let i = 0; i < 4; i++) for (const x of xs) for (const m of SIDES) {
    const s = b.s0 + 64 * i; if (s < 4) continue;
    const red = ((x - 36) / 72 * 3 + s / 64 * 5 + 700) % 7 === 0;
    b.box(x, m * 21.7, s, 0.45, 0.4, 5, Y.mono, 10, { t: 0.4, glow: 0 }); b.light(x, m * 21.1, s, 0.2, 0.12, 4.4, red ? RED : [1, 1, 1], red ? 9 : 4, red ? { layer: -2 } : undefined);
  }
}

// The wall on the right hand of the Breach, holed: beams and pipes show where plates are gone.
function* holed(b) {
  const { r, s0, x, L } = b, left = 1 - gone(s0); rails(b, [x], { gain: 5 });
  for (let i = 0; i < 8; i++) { for (let j = 0; j < 5; j++) {
    const y = -60 + j * 25, s = s0 + 16 + i * 32; if (!r.chance(0.88 * Math.min(1, left * 1.3))) continue;
    const d = r.chance(0.3) ? 0.4 : r.range(2, 26), low = Math.abs(y) < 45;
    b.box(F + d + 20, y, s, 20, 11.8, 15.6, r.weighted([[Y.panel, 4], [Y.greeble, 5], [Y.windows, 4], [Y.pipes, 1]]), r.pick([46, 70]), { t: [0.55, 1.15], glow: r.chance(0.5) ? 3 : 0.05, bevel: 0.9 });
    if (d > 5 && low) b.box(F + d - 1.5, y + r.range(-7, 7), s + r.range(-8, 8), r.range(1, Math.min(4, d - 2.5)), r.range(1.5, 5), r.range(2, 7), r.pick([Y.greeble, Y.pipes, Y.rib]), 22, { bevel: 0.3 });
    if (low && r.chance(0.3)) b.light(F + d + 0.1, y + 9, s, 0.25, 0.25, r.range(4, 13), L, r.chance(0.7) ? 5 : 0.4);
  } if (i % 3 === 2) yield; }
  for (const y of [-48, -22, 26, 52]) if (left > 0.15) for (let i = 0; i < 2; i++) if (r.chance(left + 0.3)) b.trussS(F + 5, y, s0 + 64 + i * 128, 64, 2.6, 2.6, 0.5, { t: 0.9 });
  for (let i = 0; i < 3; i++) if (r.chance(left + 0.2)) b.barS(F + r.range(1.5, 4), r.range(-44, 44), s0 + 128, r.range(0.4, 1.4), 128, Y.pipes, 14);
  damage(b, [[4, 40], [4, -36]]);
}
// The open side: the torn edge of the deck, and stumps of the wall that stood on it.
function* torn(b) {
  const { r, s0, x, L } = b, left = 1 - gone(s0); rails(b, [x], { gain: 5 });
  for (let i = 0; i < 8; i++) {
    const s = s0 + 16 + i * 32; if (!r.chance(0.85 * Math.min(1, left * 1.4))) continue;
    b.box(-F - r.range(2, 26), -56 + r.range(-3, 1), s, r.range(10, 26), 1.4, 15.4, r.pick([Y.panel, Y.rib, Y.greeble]), 40, { q: qAxis(0, 0.2, 1, r.range(-0.1, 0.32)), t: [0.8, 1.15], bevel: 0.4 });
    if (r.chance(0.5)) { const h = r.range(4, 15); b.box(-F - 9, -54 + h, s, 3, h, r.range(5, 14), r.pick([Y.greeble, Y.panel]), 30, { q: qAxis(1, 0, 1, r.range(-0.12, 0.2)), bevel: 0.6 }); }
    if (r.chance(0.35)) b.barS(-F - r.range(2, 10), -46 + r.range(-6, 16), s, r.range(0.4, 1.3), r.range(8, 26), Y.pipes, 14, { q: qMul(ALONG_S, qAxis(r.range(-1, 1), 0, 1, r.range(-0.3, 0.3))) });
    if (r.chance(0.3)) b.light(-F - 6, -53, s, 0.3, 0.3, r.range(4, 13), L, 5);
  }
  yield;
}

// Between sectors: a bulkhead across the whole hall. Its blast doors stopped half way: teeth above and below, and
// between them an opening from wall to wall that rises to a low arch over every bay.
const SPAN = 820, WIDE = Math.asin(HALF / SPAN), RISE = 20, rise = (u) => Math.sqrt(SPAN * SPAN - u * u) - SPAN + RISE;
function* gateway(b, n) {
  const { r, x: X, slot } = b, s = n * SECTOR_LEN, k = sectorInfo(Math.min(n, LAST)).index, col = ACCENTS[k], lamp = LAMPS[k], out = n > LAST;
  b.L = lamp; b.k = k;
  const at = Math.min(s, END - 27) + Math.abs(b.m) * 0.2 * (slot.kind === 'bay');      // the last one stands on this side of the way out. Neighbours overlap a little
  // One arch from pier to pier, y above the middle at its feet; and a line of light along such an arch
  const from = (m) => m * PI / 2 - WIDE, arch = (m, y, s, half, hs, layer, uv, o) => b.arch(X, m * (y + RISE - SPAN), s, SPAN + half, half, hs, from(m), 2 * WIDE, layer, uv, o);
  const line = (m, y, s, w, col, gain) => b.arc(X, m * (y + RISE - SPAN), s, SPAN, w, w, from(m), 2 * WIDE, col, gain);
  if (slot.kind === 'bay') for (const m of SIDES) {
    // frames one behind the other, each a step further out. The way out is all dark mass against the light, with a gap that shows the sun
    const o = { t: out ? [0.5, 0.6] : [0.65, 0.85], glow: out ? 0.15 : 2 };
    for (const [h, half, ds, hs, layer, uv] of out ? [[34, 8, 0, 26, Y.rib, 24], [50, 10, 4, 20, Y.greeble, 44], [70, 12, 0, 16, Y.panel, 40], [98, 20, 6, 11, Y.greeble, 70], [170, 60, 8, 9, Y.panel, 90]]
      : [[34, 8, 0, 26, Y.rib, 24], [50, 10, 4, 20, Y.greeble, 44], [70, 12, 0, 16, Y.hazard, 40], [93, 22, 6, 11, Y.windows, 90], [134, 60, 8, 9, Y.windows, 110]]) arch(m, h, at + ds, half, hs, layer, uv, o);
    yield;
    for (let i = 0; i < 12; i++) {                  // the doors' teeth
      const u = -165 + i * 30, x = X + u, up = rise(u), tall = i % 2 ? r.range(5, 7) : r.range(8.5, 11), tip = (i % 2 ? 28 : 23.4) + up;
      b.box(x, m * (tip + tall), at - 6, i % 2 ? 11.4 : 9.8, tall, 7, i % 3 ? Y.hazard : Y.greeble, 26, { t: [0.75, 0.95], bevel: 1.6 });
      if (i % 2 === 0) b.light(x, m * (23.8 + up), at - 13.2, 6.5, 0.3, 0.3, col, 7);
    }
    for (const e of SIDES) line(m, 33.6, at + e * 26.4, 0.4, col, 7);
    line(m, 69.5, at - 16.6, 0.5, lamp, 3); if (out) { line(m, 97.4, at - 5.4, 0.7, lamp, 5); line(m, 169, at - 1.6, 0.9, lamp, 3); }
    for (const u of [-126, 0, 126]) b.beacon(X + u, m * 62, at - 22, 60);
    for (let i = 0; i < 7; i++) {                   // buttresses
      const u = -150 + i * 50, x = X + u, y = m * (86 + rise(u)); b.box(x, y, at - 22, 3.4, 34, 8, Y.rib, 26, { t: out ? 0.6 : 0.8, bevel: 0.8 }); if (i % 2) b.light(x, y, at - 30.3, 0.4, 24, 0.3, lamp, 5);
      b.box(x + r.range(-14, 14), m * r.range(120, 200), at - 14, r.range(8, 26), r.range(6, 20), r.range(4, 14), out ? Y.greeble : r.pick([Y.greeble, Y.windows]), 60, { ...o, bevel: 0.6 });
    }
    // The sun shines in between the teeth: beams all along one direction, so they fan out from it.
    if (out) for (let i = 0; i < 7; i++) { const l = r.range(420, 900), y = m > 0 ? r.range(6, 40) : r.range(-26, 6), w = r.range(4, 13); b.shaft(X - 165 + (i + r.next()) * 47, y, at - 16, -0.06 * l, -0.052 * l, -l, w, w * 1.5, [1, 0.70, 0.40], r.range(0.025, 0.06)); }
    yield;
  } else if (slot.kind === 'pier') for (const m of SIDES) {
    b.box(X, m * 47, at - 4, 13, 23, 34, Y.greeble, 40, { t: [0.7, 0.9], bevel: 2.4 }); b.box(X, m * 100, at - 4, 9, 34, 30, out ? Y.greeble : Y.windows, 60, { t: out ? 0.6 : 0.9, glow: out ? 0.3 : 3, bevel: 2 });
    for (const e of SIDES) { b.light(X + e * 10.3, m * 23.8, at - 4, 0.4, 0.3, 32, col, 7); b.light(X + e * 13.3, m * 47, at - 36, 0.4, 21, 0.4, col, 8); }      // only its edges: whoever passes is right between the two
  } else if (slot.kind === 'wall') {
    const { m } = b;
    for (const [x, half, hs, layer, uv] of [[F + 3, 9, 26, Y.rib, 24], [F + (out ? 24 : 20), 13, 20, Y.greeble, 44], [F + (out ? 66 : 45), 32, 13, out ? Y.panel : Y.windows, 90], [F + (out ? 170 : 108), 80, 10, out ? Y.panel : Y.windows, 110]])
      for (let j = -1; j <= 1; j++) b.box(m * (x + half), j * 76, at, half, 38, hs, layer, uv, { t: [0.65, 0.85], glow: out ? 0.15 : 2, bevel: 0.8 });
    for (const e of SIDES) b.light(m * (F + 2.6), 0, at + e * 26.4, 0.4, 33.2, 0.4, col, 7);
  }
}

export function* buildChunk(w, own, n, slot) {
  const s0 = n * CHUNK, mid = Math.min(s0 + CHUNK / 2, ESCAPE - 1), k = sectorInfo(Math.floor(mid / SECTOR_LEN)).index;
  const r = new Rng((w.seed * 31 + n * 7919 + slot.i * 104729) >>> 0), b = new Kit(w, own, r, s0, k, n, slot), scene = SCENES[SECTORS[k].id];
  if (scene[slot.kind]) yield* scene[slot.kind](b);
  for (let q = Math.ceil(s0 / SECTOR_LEN); q * SECTOR_LEN < s0 + CHUNK; q++) if (q > 0 && q * SECTOR_LEN <= ESCAPE) yield* gateway(b, q);
}
