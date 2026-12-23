// Turns the course into something to look at: solid prims, the light around each gate, pickups, and the
// inside of the Arc itself. Scenery always stays outside the volume the ship can reach.
import * as THREE from '../vendor/three.module.min.js';
import { U, WAY_OUT, setPalette, arcMaterial } from './glsl.js';
import { Parts, Shafts, Bursts, makeSky, RELIEF } from './hull.js';
import { LAYER } from './textures.js';
import { Rng } from './rng.js';
import { posePrim } from './collide.js';
import { sectorInfo, LAST } from './sectors.js';
import { CHUNK, SLOTS, ACCENTS, LAMPS, span, qAxis, qMul, ALONG_S, ALONG_X, buildChunk } from './scenes.js';
import { SECTOR_LEN, REBASE, VIEW_AHEAD, VIEW_BEHIND, LANE, WALL_X, ESCAPE } from './config.js';

const ARC = [0.62, 0.92, 1.0];                    // the colour of the arc: aligned gates, cells, ribbons
const LEAD = 260, PAST = 150;                     // everything is planned this far beyond what can be seen, and kept this long: the title looks a little back
const PER_FRAME = 170, IN_HASTE = 1400;           // parts put up per frame: in flight, and while a new run opens up
const HASTE_MS = 3;                               // and never longer than this at a time

// How each look is drawn: texture layer, metres per tile, tint, edge light.
const LOOK = {
  panel:   { layer: LAYER.panel, uv: 26, tint: [1, 1, 1], edge: 0.34 },
  greeble: { layer: LAYER.greeble, uv: 34, tint: [0.95, 0.95, 0.95], edge: 0.3 },
  rib:     { layer: LAYER.rib, uv: 26, tint: [0.85, 0.85, 0.85], edge: 0.34 },
  hazard:  { layer: LAYER.hazard, uv: 26, tint: [1, 1, 1], edge: 0.4 },
  mono:    { layer: LAYER.mono, uv: 44, tint: [0.62, 0.62, 0.66], edge: 0.16 },
  beam:    { layer: LAYER.pipes, uv: 26, tint: [0.9, 0.9, 0.9], edge: 0.34 },
  blade:   { layer: LAYER.hazard, uv: 20, tint: [0.8, 0.8, 0.8], edge: 0.7 },
  column:  { layer: LAYER.windows, uv: 60, tint: [0.95, 0.95, 0.95], edge: 0.3 },
  rock:    { layer: LAYER.rock, uv: 17, tint: [0.85, 0.8, 0.76], edge: 0 },
};

export class World {
  constructor({ high = true } = {}) {
    this.object = new THREE.Group(); this.high = high;
    this.parts = new Parts(high ? 32000 : 28000, high); this.pools = Object.fromEntries(this.parts.lists.map((l) => [l.mesh.name, l]));
    this.shafts = new Shafts(700); this.bursts = new Bursts(high ? 10 : 6);
    this.sky = makeSky(); this.groups = [];
    this.object.add(new Eye((camera) => this.parts.draw(camera, this.groups)), this.sky, ...this.parts.lists.map((l) => l.mesh), this.shafts.mesh, this.bursts.puffs, this.bursts.pieces);
    const spare = makeSign('', '', ARC); spare.visible = false; this.object.add(spare);   // keeps the sign shader compiled between runs
    this.pose = { x: 0, y: 0, rot: 0 };
    this.events = [];                             // { type: 'burst', x, y, s, size }: for whoever wants to hear it; the reader clears it
    this.reset(0, 1);
  }

  reset(s, seed) {
    this.parts.clear(); this.shafts.clear(); this.bursts.clear();
    this.seed = seed >>> 0; this.from = s; this.base = Math.floor(Math.max(0, s) / REBASE) * REBASE; U.uBase.value = this.base;
    this.patterns = new Map(); this.chunks = new Map(); this.cells = new Map(); this.gates = []; this.groups.length = 0; for (const m of this.marks || []) m.own = null;
    this.jobs = []; this.work = 0; this.fresh = true; this.frame = 0; this.far = 0;
    this.rb = new Rng(this.seed ^ 0x5eed1e55); this.burstAt = Math.max(0, s) + 420; this.events.length = 0; U.uBurst.value.w = 0;
  }

  // ---- building blocks -------------------------------------------------------------------------------
  put(own, form, o, moves) { this.work++; const i = this.parts.add(form, o, moves); if (i >= 0) own.ids.push(i); return i; }
  z(s) { return -s; }                             // parts are placed by course distance: the shader takes off the origin
  drop(own) { for (const i of own.ids) this.parts.remove(i); for (const i of own.shafts) this.shafts.remove(i); own.ids.length = own.shafts.length = 0; own.gone = true; }
  light(own, x, y, s, hx, hy, hs, col, gain, rot = 0, layer = -1) { return this.put(own, 'plain', { x, y, z: this.z(s), hx, hy, hz: hs, rot, layer, tint: col, glow: gain, seed: 1 }); }
  shaft(own, x, y, s, dx, dy, ds, r0, r1, col, gain) { const i = this.shafts.add(x, y, this.base - s, dx, dy, -ds, r0, r1, col, gain); if (i >= 0) own.shafts.push(i); }

  // ---- obstacles --------------------------------------------------------------------------------------
  // A generator: with fifteen lanes side by side the patterns are put up over many frames, far ahead.
  *addPattern(p, e) {
    const r = new Rng(this.seed ^ Math.imul(p.id + 1, 2654435761)), k = sectorInfo(p.sector).index;
    let n = 0;
    for (const q of p.prims) { this.addPrim(e, q, r, k, n); if (++n % 16 === 0) yield; }
    // A wall across the lane: beams and pilasters out of the ship's reach, at the same heights in every lane, so that a bulkhead is one thing.
    const walls = new Set(p.gates.filter((g) => g.kind !== 'gap').map((g) => frontOf(p, g.s))), x = p.lane * LANE, L = LOOK[p.prims.find((q) => q.gate)?.look] || LOOK.panel;
    for (const front of walls) {
      const o = { uv: 24, tint: L.tint.map((c) => c * 0.8), glow: 0.4, bevel: 0.4 };
      const put = (u, y, hx, hy, hz, layer, more) => this.put(e, 'box', { x: x + u, y, z: this.z(front - hz + 0.2), hx, hy, hz, layer, seed: 1 + r.next(), ...o, ...more });
      for (const m of [-1, 1]) {
        put(0, m * 26, LANE / 2, 2, 1.5, LAYER.rib); put(0, m * 31, LANE / 2, 1.2, 0.9, LAYER.hazard); put(0, m * 61, LANE / 2, 2.6, 1.9, LAYER.rib);
        for (const u of [-1, 1]) put(u * (LANE / 2 - 1.7), m * 57, 1.6, 33, 1, LAYER.greeble);
        for (const y of [46, 76]) {                 // what fills the fields between them is a matter of chance
          if (r.chance(0.4)) put(r.range(-3, 3), m * y, r.range(1.8, 3), 13, 1.2, LAYER.pipes);
          for (const u of [-17, 17]) if (r.chance(0.55)) put(u + r.range(-3, 3), m * (y + r.range(-3, 3)), r.range(5, 12), r.range(3, 9), r.range(0.6, 2.4), r.pick([LAYER.greeble, LAYER.panel, LAYER.windows, LAYER.pipes]), { uv: 34, glow: 1.6 });
        }
      }
      yield;
    }
    for (const g of p.gates) if (g.from === g.s) this.addGate(e, g, p, k);      // a crack has two, one for each end: its frame belongs to the first
    for (const c of p.cells) {
      const z = this.z(c.s), a = this.put(e, 'plain', { x: c.x, y: c.y, z, hx: 0.34, hy: 0.34, hz: 0.34, q: CELL, layer: -1, tint: ARC, glow: 5, seed: 1 });
      const b = this.put(e, 'arch', { x: c.x, y: c.y, z, hx: 0.95, hy: 0.035, hz: 0.035, layer: -1, tint: ARC, glow: 1.6, bevel: 0, len: Math.PI * 2, seed: 1 });
      this.cells.set(c.id, [a, b]);
    }
  }

  addPrim(e, q, r, k, n) {
    const { movers } = e, seed = 1 + r.next(), t = 0.78 + 0.34 * (q.tint ?? 0.5), z = this.z(q.s);
    if (q.look === 'laser') {
      const col = ACCENTS[k];
      const i = this.put(e, 'plain', { x: q.x, y: q.y, z, hx: q.hx, hy: q.hy, hz: q.hs, rot: q.rot, layer: -1, tint: col, glow: 9, seed: 1 }, q.motion);
      if (q.motion) movers.push({ q, parts: ['plain', i] });
      return;
    }
    const L = LOOK[q.look] || LOOK.panel, tint = L.tint.map((c) => c * t);
    const o = { x: q.x, y: q.y, z, hx: q.hx, hy: q.hy, hz: q.gate ? q.hs - 0.05 * (n % 6) : q.hs, rot: q.rot, layer: L.layer, uv: L.uv, tint, glow: q.gate ? 0.5 : 1.6, edge: q.gate ? L.edge * 0.15 : L.edge, seed, bevel: Math.min(0.5, 0.06 + 0.035 * Math.min(q.hx, q.hy, q.hs)) };
    let pool = 'box';                              // (plates of one wall overlap: a few centimetres of depth keep their faces apart)
    if (q.shape === 'rock' || q.look === 'rock') {
      pool = 'rock'; o.hx = o.hy = q.hx * 1.04; o.hz = Math.max(q.hs * 1.02, q.hx * 0.8);
      o.q = qMul(qAxis(0, 0, 1, q.rot || 0), qAxis(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1) || 1, r.range(0, 6.28)));
      if (o.hz > q.hs * 1.3) o.q = qAxis(0, 0, 1, r.range(0, 6.28));
    } else if (q.shape === 'cylY') { pool = 'cyl'; }
    else if (q.shape === 'cylX') { pool = 'cyl'; o.hx = q.hy; o.hy = q.hx; o.q = qMul(qAxis(0, 0, 1, q.rot || 0), ALONG_X); }
    else if (q.shape === 'cylS' || q.kind === 'disc') { pool = 'cyl'; o.hx = q.hx; o.hy = q.hs; o.hz = q.hx; o.q = qMul(qAxis(0, 0, 1, q.rot || 0), ALONG_S); }
    const i = this.put(e, pool, o, q.motion); if (i < 0) return;
    const parts = [pool, i];
    if (q.motion) movers.push({ q, parts });
    // Relief on big faces: real boxes that catch the light. They can only be seen from fairly near, so they wait.
    if (pool === 'box' && q.hs < 14 && Math.max(q.hx, q.hy) > 14 && Math.min(q.hx, q.hy) > 5 && q.look !== 'mono') e.bare.push({ q, parts, L, tint, k, seed: r.next() });
  }

  relief(own, { q, parts, L, tint, k, seed }) {
    const r = new Rng(seed * 4294967296), rot = q.rot || 0, c = Math.cos(rot), s = Math.sin(rot), lane = Math.round(q.x / LANE) * LANE, front = q.s - q.hs;
    const add = (u, v, hx, hy, hs, o) => {
      const id = this.put(own, 'box', { x: q.x + u * c - v * s, y: q.y + u * s + v * c, z: this.z(front - hs * 0.8), hx, hy, hz: hs, rot, uv: 20, tint, glow: q.gate ? 0.5 : 1.4, seed: 2 + r.next(), bevel: 0.14, ...o }, q.motion);
      if (id >= 0 && q.motion) parts.push(id, u, v, -(q.hs + hs * 0.8));
    };
    // Above and below the height people fly at there is room for depth: girders across, and heavy blocks.
    const tall = rot === 0 && q.hy > 34;
    if (tall && !q.gate) for (const y of [26, 58]) for (const m of [-1, 1]) {
      const v = m * (y + r.range(0, 8)) - q.y; if (Math.abs(v) > q.hy - 4) continue;
      add(0, v, q.hx - 0.4, r.range(0.9, 2), r.range(1, 2.2), { layer: r.pick([LAYER.rib, LAYER.hazard]) });
      if (r.chance(0.5)) add(0, v - m * 2.6, q.hx * r.range(0.3, 0.8), 0.16, 0.3, { layer: -1, tint: LAMPS[k], glow: 3.5 });
    }
    // The rest: only the part of the plate inside its own lane, near the height people fly at, 3 m in from its rim.
    const near = (lane - q.x) * c - q.y * s, nearV = (q.x - lane) * s - q.y * c, U0 = Math.min(q.hx, 60), V0 = Math.min(q.hy, 60);
    const n = Math.min(this.high ? 24 : 9, Math.ceil(U0 * V0 / (this.high ? 50 : 130)));
    for (let i = 0; i < n; i++) {
      const big = tall && i % 3 === 0, hx = r.range(0.8, Math.min(big ? 8 : 5, q.hx * 0.45)), hy = r.range(0.8, Math.min(big ? 9 : 5, q.hy * 0.3)), mx = q.hx - hx - (big ? 1 : 2.4), my = q.hy - hy - 2.4;
      const a = r.range(-1, 1), b = r.range(-1, 1), lit = !q.gate && !big && r.chance(0.12), layer = lit ? -1 : r.pick([LAYER.greeble, LAYER.panel, LAYER.rib, L.layer]); if (mx < 0 || my < 0) continue;      // no lamps on a wall with ways through: there light means a way
      const u = Math.max(-mx, Math.min(mx, near + a * U0)); let v = Math.max(-my, Math.min(my, nearV + b * V0));
      if (big) { v = Math.sign(b) * r.range(23 + hy, 64) - q.y; if (Math.abs(v) > my) continue; }
      if (Math.abs(q.x + u * c - v * s - lane) > LANE / 2 - hx) continue;
      add(u, v, hx, lit ? 0.12 : hy, big ? r.range(0.8, 3) : r.range(0.2, 0.8), lit ? { layer, tint: LAMPS[k], glow: 3 } : { layer });
    }
  }

  // Every way through is framed in light, and its light says what it is worth. A window is a calm, cool outline. A slot
  // is bright, and a line runs out from it along its axis, so its angle can be read from far away. A needle is the
  // brightest: a restless edge, and two lines.
  addGate(own, g, p, k) {
    const c = Math.cos(g.rot), s = Math.sin(g.rot), bars = [], worth = g.worth ?? (g.kind === 'window' ? 0 : 1), { w, gain, layer, tint = ACCENTS[k] } = GATES[worth];
    const wall = p.prims.filter((q) => q.gate && Math.abs(q.s - g.s) < q.hs + 1), rest = p.gates.filter((o) => o !== g && Math.abs(o.s - g.s) < 3);
    const front = frontOf(p, g.s);
    const bar = (u, v, hu, hv, f = 1) => { const i = this.light(own, g.x + u * c - v * s, g.y + u * s + v * c, front - 0.12, hu, hv, 0.14, tint, gain * f, g.rot, layer); if (i >= 0) bars.push({ i, gain: gain * f }); };
    const L = g.halfLen, H = g.halfGap;
    if (g.kind === 'gap') for (const m of [-1, 1]) bar(0, m * (H + w), Math.min(L, 22), w * 0.8, 0.6);      // one of a row: just its two edges
    else if (g.bare !== 'all') {
      // Where the wall ends beside it, or over or under it, there is no edge to light. In a wheel nothing but the blades stands around it.
      const { bare } = g; if (bare !== 'both') { if (bare !== 'up') bar(0, H + w, L + 2 * w, w); if (bare !== 'down') bar(0, -H - w, L + 2 * w, w); }
      for (const m of [-1, 1]) bar(m * (L + w), 0, w, H);
    }
    // The lines keep to the wall and to their own lane, stop short of the next way through, and never cross another line.
    const lane = Math.round(g.x / LANE) * LANE, inside = (q, x, y, dx, dy) => { const a = x - q.x, b = y - q.y, n = Math.cos(q.rot), e = Math.sin(q.rot); return Math.abs(a * n + b * e) < dx && Math.abs(b * n - a * e) < dy; };
    const crossing = rest.flatMap((o) => { const n = Math.sin(o.rot - g.rot); return o.worth && Math.abs(n) > 0.1 ? [((o.x - g.x) * Math.sin(o.rot) - (o.y - g.y) * Math.cos(o.rot)) / n] : []; });
    if (worth && g.kind !== 'gap') for (const m of [-1, 1]) for (let i = 0; i < 6; i++) {
      const u = m * (L + 3.2 + i * 5.6), at = (e) => [g.x + (u + e) * c, g.y + (u + e) * s], [x, y] = at(m * 2.1);
      if (Math.abs(x - lane) > LANE / 2 - 0.5 || crossing.some((e) => e * m > 0 && e * m < u * m + 3) || !wall.some((q) => inside(q, x, y, q.hx, q.hy)) || rest.some((o) => [-2.1, 0, 2.1].some((e) => inside(o, ...at(e), o.halfLen + 1.4, o.halfGap + 1.4)))) break;
      for (const v of worth > 1 ? [-0.55, 0.55] : [0]) bar(u, v, 2.1, 0.11, 0.52 * (1 - i * 0.1));
    }
    this.gates.push({ g, bars, col: tint, state: -1, hit: 0 });
  }

  // ---- per frame --------------------------------------------------------------------------------------
  update(dt, sim) {
    const S = sim.ship.s, X = sim.ship.x; this.frame++;
    while (S - this.base > REBASE) { this.base += REBASE; U.uBase.value = this.base; this.shafts.shift(REBASE); this.bursts.shift(REBASE); U.uBurst.value.z += REBASE; }
    // Near the end the Arc runs straight, and the hall is built further ahead: the way out must be seen from far off.
    const full = VIEW_AHEAD + 1700 * smooth((S - (ESCAPE - 3400)) / 900);
    U.uBend.value.multiplyScalar(1 - smooth((S - (ESCAPE - 4600)) / 2000));
    this.plan(sim, S, full); this.build(dt, S, full);
    for (const e of this.patterns.values()) {
      const near = e.s0 - S, gap = Math.max(0, e.x0 - X, X - e.x1);      // metres ahead, metres to the side
      if (near < 700 || (this.frame + e.id) % 3 === 0) for (const m of e.movers) this.pose1(m, S);           // far off a third of the frames will do
      if (e.bare.length && gap * 1.7 < RELIEF + 60) this.finish(e, S, gap * 1.7);
    }
    this.lightGates(dt, sim); this.showMarks(S, X); this.alarm(dt, sim); this.paint(S);
    this.shafts.flush();
  }

  // What is needed from here on, and what is not any more. The hall is planned in chunks, and each of those in slots
  // side by side.
  plan(sim, S, full) {
    const c0 = Math.max(0, Math.floor((S - PAST) / CHUNK)), c1 = Math.min(Math.floor((ESCAPE - 1) / CHUNK), Math.floor((S + full + LEAD) / CHUNK));
    let changed = this.fresh;
    for (let n = c0; n <= c1; n++) for (const slot of SLOTS) {
      const key = n * 16 + slot.i; if (this.chunks.has(key)) continue;
      const e = { ids: [], shafts: [], s0: n * CHUNK, s1: (n + 1) * CHUNK, x0: slot.x0, x1: slot.x1, gone: false };
      this.chunks.set(key, e); this.jobs.push({ e, it: buildChunk(this, e, n, slot) }); changed = true;
    }
    for (const [key, e] of this.chunks) if (e.s1 < S - PAST) { this.drop(e); this.chunks.delete(key); changed = true; }
    for (const p of sim.course.patterns) {
      if (p.s0 > S + VIEW_AHEAD + LEAD) break;
      if (p.s1 < S - PAST || this.patterns.has(p)) continue;
      const e = { ids: [], shafts: [], movers: [], bare: [], id: p.id, gates: p.gates, cells: p.cells, s0: p.s0, s1: p.s1, x0: p.lane * LANE - LANE / 2, x1: p.lane * LANE + LANE / 2, gone: false };
      this.patterns.set(p, e); this.jobs.push({ e, it: this.addPattern(p, e) }); changed = true;
    }
    for (const [p, e] of this.patterns) if (e.s1 < S - PAST) { this.drop(e); for (const c of e.cells) this.cells.delete(c.id); this.gates = this.gates.filter((g) => !e.gates.includes(g.g)); this.patterns.delete(p); changed = true; }
    if (changed) { this.groups = [...this.patterns.values(), ...this.chunks.values()].sort((a, b) => a.s0 - b.s0); if (this.marks) for (const m of this.marks) if (m.own) this.groups.push(m.own); }
  }

  // Put up what is planned, the nearest first, a little every frame. The haze stands in front of whatever is not there
  // yet: a new run opens up within half a second, and nothing ever pops into view.
  build(dt, S, full) {
    const { jobs } = this, open = this.far >= full * 0.98, most = open ? PER_FRAME * Math.min(3, Math.max(1, dt * 60)) : IN_HASTE, t0 = open ? 0 : performance.now();
    while (jobs.length && this.work < most) {
      let j = 0; for (let i = 1; i < jobs.length; i++) if (jobs[i].e.s0 < jobs[j].e.s0) j = i;
      if (jobs[j].e.gone || jobs[j].it.next().done) { jobs[j] = jobs[jobs.length - 1]; jobs.pop(); }
      if (!open && performance.now() - t0 > HASTE_MS) break;
    }
    this.work = 0;
    let sight = full; for (const j of jobs) sight = Math.min(sight, Math.max(420, j.e.s0 - S));
    this.far = this.fresh ? sight : this.far + (sight - this.far) * (1 - Math.exp(-dt * (sight < this.far ? 14 : 5))); this.fresh = false;
    U.uFar.value = this.far;
  }
  // Relief: a little before it shows.
  finish(e, S, gap) {
    for (let i = e.bare.length - 1; i >= 0 && this.work < PER_FRAME; i--) {
      const d = e.bare[i].q.s - S; if (Math.hypot(d, gap) > RELIEF + 40) continue;
      if (d > 0) this.relief(e, e.bare[i]);
      e.bare[i] = e.bare[e.bare.length - 1]; e.bare.pop();
    }
  }

  paint(S) {
    S = Math.max(0, S);                           // the reactor set, before the start, is lit like the Heart
    const at = (n) => (n >= LAST ? WAY_OUT : sectorInfo(n).index), n = Math.floor(S / SECTOR_LEN), into = S - n * SECTOR_LEN, a = at(n);
    if (into > SECTOR_LEN - 130) setPalette(a, at(n + 1), 0.5 * smooth((into - SECTOR_LEN + 130) / 130));
    else if (into < 130 && this.from < n * SECTOR_LEN) setPalette(at(n - 1), a, 0.5 + 0.5 * smooth(into / 130));
    else setPalette(a, a, 0);
  }

  // The Arc coming apart: the alarm's pulse, and explosions far off that come more and more often.
  // When, follows from the seed and the distance alone.
  alarm(dt, sim) {
    const { ship } = sim, S = ship.s, t = U.uTime.value, far = Math.min(1, Math.max(0, S / ESCAPE)), b = U.uBurst.value;
    U.uAlarm.value = Math.pow(0.5 + 0.5 * Math.sin(t * (4.4 + 1.6 * (sim.danger > 0 ? 1 : 0))), 2) * (0.62 + 0.38 * Math.max(far, sim.danger || 0));
    b.w *= Math.exp(-dt * 2.3); if (b.w < 0.01) b.w = 0;
    if (S < this.burstAt || S < 0 || S > ESCAPE - 200) return;
    // In sight wherever across the hall the ship is: above or below it, to either side, and in the side wall if that is near.
    const r = this.rb, ahead = ship.speed * r.range(0.8, 1.9) + 50, side = Math.min(300, ahead * 0.55), x = ship.x + r.range(-side, side), wall = Math.abs(x) > WALL_X - 24, [low, high] = span(at0(S), x);
    const y = wall ? r.sign() * r.range(38, 60) : r.chance(0.6) ? r.range(Math.max(36, high - 44), high - 6) : low + r.range(0, 5);
    // No larger than it can be without its smoke drifting into the volume that is flown through
    this.burst(wall ? Math.sign(x) * (WALL_X + r.range(0, 12)) : x, y, S + ahead, Math.min(r.range(22, 38) * (1 + 0.6 * far), (Math.abs(y) - 16) / 1.35), r);
    this.burstAt += (900 - 710 * Math.pow(far, 0.7)) * r.range(0.6, 1.4);
  }
  burst(x, y, s, size, r = this.rb) {
    if (s > ESCAPE + 400) return;
    this.bursts.add(x, y, this.base - s, size, U.uTime.value, r);
    U.uBurst.value.set(x - Math.sign(x) * size * 0.4, y - Math.sign(y) * size * 0.5, this.base - s, size / 14);
    if (this.events.length > 24) this.events.shift();
    this.events.push({ type: 'burst', x, y, s, size });
  }

  pose1(m, S) {
    const { q, parts } = m, P = this.parts, o = posePrim(q, S, this.pose), z = this.z(q.s), h = o.rot / 2, sn = Math.sin(h), cs = Math.cos(h);
    P.move(parts[1], o.x, o.y, z);
    if (parts[0] === 'cyl') { const t = q.shape === 'cylX' ? ALONG_X : q.shape === 'cylY' ? null : ALONG_S, a = [0, 0, sn, cs], b = t ? qMul(a, t) : a; P.turn(parts[1], b[0], b[1], b[2], b[3]); }
    else if (parts[0] === 'rock') { const a = (q.s - S) * 0.004; const b = qMul([0, 0, sn, cs], qAxis(0.4, 1, 0.2, a + q.s)); P.turn(parts[1], b[0], b[1], b[2], b[3]); }
    else P.turn(parts[1], 0, 0, sn, cs);
    const c = Math.cos(o.rot), s = Math.sin(o.rot);
    for (let i = 2; i < parts.length; i += 4) { const u = parts[i + 1], v = parts[i + 2]; P.move(parts[i], o.x + u * c - v * s, o.y + u * s + v * c, z - parts[i + 3]); P.turn(parts[i], 0, 0, sn, cs); }
  }

  // The way the ship is heading for stands out: it glows with the arc as the wings line up, the others hold back.
  lightGates(dt, sim) {
    const next = sim.nextGate, S = sim.ship.s, t = U.uTime.value;
    for (const e of this.gates) {
      const d = e.g.s - S; if (d > 900) continue;
      const active = next && next.id === e.g.id, fit = active ? sim.align * sim.align * (e.g.worth === 0 ? 0.35 : 1) : 0;      // a window stays calm
      e.hit = Math.max(0, e.hit - dt * 2.5);
      const key = active || e.hit > 0 ? -1 : 1; if (key === 1 && e.state === 1) continue; e.state = key;
      const near = 1 - Math.min(1, Math.max(0, d) / 700), { col } = e, f = Math.min(1, fit + e.hit), R = col[0] + (ARC[0] - col[0]) * f, G = col[1] + (ARC[1] - col[1]) * f, B = col[2] + (ARC[2] - col[2]) * f;
      const pulse = active ? 1 + 0.45 * near * (1 - fit) * Math.sin(t * 16) : 1;
      for (const b of e.bars) this.parts.color(b.i, R, G, B, b.gain * (active ? (1.15 + 0.9 * f) * pulse : 0.7) + e.hit * 9);
    }
  }
  // Rings hung in the course at a distance worth beating.
  setMarks(marks) {
    for (const m of this.marks || []) { if (m.own) this.drop(m.own); this.object.remove(m.sign); m.sign.geometry.dispose(); m.sign.material.uniforms.uTex.value.dispose(); m.sign.material.dispose(); }
    this.marks = marks.map((m) => {
      const col = m.arc ? [1, 0.75, 0.35] : ARC, sign = makeSign(m.label, Math.round(m.s).toLocaleString('en-US') + ' m', col);
      sign.visible = false; this.object.add(sign); return { s: m.s, col, own: null, sign };
    });
  }
  showMarks(S, X) {
    for (const m of this.marks || []) {
      const on = m.s < S + VIEW_AHEAD && m.s > S - VIEW_BEHIND;
      if (on && !m.own) {                         // a line of light from wall to wall
        m.own = { ids: [], shafts: [], s0: m.s, s1: m.s, x0: -WALL_X, x1: WALL_X }; this.groups.push(m.own);
        for (let x = 18; x < WALL_X; x += 36) for (const e of [-x, x]) for (const y of [-20.6, 20.6]) this.light(m.own, e, y, m.s, 15, 0.16, 0.2, m.col, 5);
      }
      if (!on && m.own) { this.groups = this.groups.filter((g) => g !== m.own); this.drop(m.own); m.own = null; }
      const k = Math.min(3.4, Math.max(1, (m.s - S) / 75));      // large enough to be read from afar
      const room = WALL_X - 13 * k;                             // it goes along with the ship, but not into the side wall
      m.sign.visible = on; m.sign.scale.set(k, k, 1); m.sign.position.set(Math.max(-room, Math.min(room, X)), 20.6 + 3.25 * k, this.base - m.s); m.sign.updateMatrixWorld();      // it stands on the line
    }
  }
  handle(ev) {
    if (ev.type === 'cell') for (const i of this.cells.get(ev.id) || []) { this.parts.color(i, 0, 0, 0, 0); this.parts.move(i, 0, 0, 1e4); }
    if ((ev.type === 'thread' || ev.type === 'pass') && ev.gate) { const e = this.gates.find((g) => g.g.id === ev.gate.id); if (e) e.hit = ev.type === 'pass' ? 0.3 : 1; }
  }
}
// Three asks an LOD which level to show just before it gathers what is to be drawn: the moment to write the lists, for that camera.
class Eye extends THREE.LOD { constructor(look) { super(); this.look = look; } update(camera) { this.look(camera); } }

// How the light around a way through looks, by what it is worth: half width of its lines, brightness, shader.
const GATES = [{ w: 0.26, gain: 4.4, layer: -7, tint: [0.55, 0.78, 1] }, { w: 0.15, gain: 7.5, layer: -5 }, { w: 0.15, gain: 12, layer: -6, tint: [1, 0.82, 0.6] }];
const CELL = qMul(qAxis(0, 0, 1, Math.PI / 4), qAxis(1, 0, 0, Math.PI / 4));       // a pickup stands on its corner
// Floating text for the marks.
function makeSign(label, dist, col) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '600 122px Saira, sans-serif'; g.fillText(dist, 512, 92); g.font = '500 58px Saira, sans-serif'; g.globalAlpha = 0.85; g.fillText(label, 512, 200);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(26, 6.5), arcMaterial({
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide,
    uniforms: { uTex: { value: t }, uCol: { value: new THREE.Vector3(...col) } },
    vertex: 'in vec3 position; in vec2 uv; out vec2 vUv; out vec3 vP; void main(){ vUv = uv; vP = arcBend((modelMatrix*vec4(position,1.)).xyz); gl_Position = projectionMatrix*viewMatrix*vec4(vP,1.); }',
    fragment: 'uniform sampler2D uTex; uniform vec3 uCol; in vec2 vUv; in vec3 vP; void main(){ outColor = vec4(uCol*texture(uTex, vUv).a*3.4*(1.-arcFogAmt(vP)*.8), 0.); }' }));
  m.frustumCulled = false; m.renderOrder = 6; return m;
}
const frontOf = (p, s) => p.prims.reduce((f, q) => (q.gate && q.kind !== 'disc' && Math.abs(q.s - s) < q.hs + 1 ? Math.min(f, q.s - q.hs) : f), s - 1);      // the near face of the wall at s: the hub of a wheel stands out from it
const at0 = (S) => sectorInfo(Math.min(LAST, Math.floor(S / SECTOR_LEN))).index;
const smooth = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
