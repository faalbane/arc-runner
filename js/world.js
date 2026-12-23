// Turns the course into something to look at: solid prims, the light around each gate, pickups, and the
// inside of the Arc itself. Scenery always stays outside the volume the ship can reach.
import * as THREE from '../vendor/three.module.min.js';
import { U, WAY_OUT, setPalette, arcMaterial } from './glsl.js';
import { Pool, Shafts, Bursts, makeSky } from './hull.js';
import { LAYER } from './textures.js';
import { Rng } from './rng.js';
import { posePrim } from './collide.js';
import { sectorInfo, LAST } from './sectors.js';
import { CHUNK, ACCENTS, LAMPS, FLOORS, qAxis, qMul, ALONG_S, ALONG_X, buildChunk } from './scenes.js';
import { SECTOR_LEN, REBASE, VIEW_AHEAD, VIEW_BEHIND, LANE, WALL_X, ESCAPE } from './config.js';

const ARC = [0.62, 0.92, 1.0];                    // the colour of the arc: aligned gates, cells, ribbons
const RELIEF_AT = 620;                            // metres ahead at which big plates get their detail
const PER_FRAME = 150;                            // parts put up per frame while flying: a chunk takes a few frames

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
    const pool = (shape, max) => new Pool(shape, max, high);
    this.pools = { box: pool('box', 9000), plain: pool('plain', 16000), cyl: pool('cyl', 2400), rod: pool('rod', 3000), rock: pool('rock', 900), arch: pool('arch', 900), truss: pool('truss', 900) };
    this.shafts = new Shafts(480); this.bursts = new Bursts(high ? 10 : 6);
    this.sky = makeSky();
    this.object.add(this.sky, ...Object.values(this.pools).map((p) => p.mesh), this.shafts.mesh, this.bursts.puffs, this.bursts.pieces);
    const spare = makeSign('', '', ARC); spare.visible = false; this.object.add(spare);   // keeps the sign shader compiled between runs
    this.pose = { x: 0, y: 0, rot: 0 };
    this.events = [];                             // { type: 'burst', x, y, s, size }: for whoever wants to hear it; the reader clears it
    this.reset(0, 1);
  }

  reset(s, seed) {
    for (const p of Object.values(this.pools)) p.clear();
    this.shafts.clear(); this.bursts.clear();
    this.seed = seed >>> 0; this.from = s; this.base = Math.floor(Math.max(0, s) / REBASE) * REBASE; U.uBase.value = this.base;
    this.patterns = new Map(); this.chunks = new Map(); this.cells = new Map(); this.gates = []; this.gone = [];
    this.jobs = []; this.parts = 0; this.fresh = true;
    this.rb = new Rng(this.seed ^ 0x5eed1e55); this.burstAt = Math.max(0, s) + 420; this.flare = 0; this.events.length = 0; U.uBurst.value.w = 0;
  }

  // ---- building blocks -------------------------------------------------------------------------------
  put(own, pool, o) { this.parts++; const i = this.pools[pool].add(o); if (i >= 0) own.push(pool, i); return i; }
  z(s) { return this.base - s; }
  drop(own) { for (let i = 0; i < own.length; i += 2) own[i] === 'shaft' ? this.shafts.remove(own[i + 1]) : this.pools[own[i]].remove(own[i + 1]); }
  light(own, x, y, s, hx, hy, hs, col, gain, rot = 0) { return this.put(own, 'plain', { x, y, z: this.z(s), hx, hy, hz: hs, rot, layer: -1, tint: col, glow: gain, seed: 1 }); }
  shaft(own, x, y, s, dx, dy, ds, r0, r1, col, gain) { const i = this.shafts.add(x, y, this.z(s), dx, dy, -ds, r0, r1, col, gain); if (i >= 0) own.push('shaft', i); }

  // ---- obstacles --------------------------------------------------------------------------------------
  // A generator: with five lanes side by side a pattern is put up over several frames, far ahead.
  *addPattern(p, e) {
    const { own } = e, r = new Rng(this.seed ^ Math.imul(p.id + 1, 2654435761)), k = sectorInfo(p.sector).index;
    let n = 0;
    for (const g of p.gates) this.addGate(own, g, p, r, k);
    for (const q of p.prims) { this.addPrim(e, q, r, k, n); if (++n % 16 === 0) yield; }
    for (const c of p.cells) {
      const z = this.z(c.s), a = this.put(own, 'plain', { x: c.x, y: c.y, z, hx: 0.34, hy: 0.34, hz: 0.34, q: qMul(qAxis(0, 0, 1, Math.PI / 4), qAxis(1, 0, 0, Math.PI / 4)), layer: -1, tint: ARC, glow: 5, seed: 1 });
      const b = this.put(own, 'arch', { x: c.x, y: c.y, z, hx: 0.95, hy: 0.035, hz: 0.035, layer: -1, tint: ARC, glow: 1.6, bevel: 0, len: Math.PI * 2, seed: 1 });
      this.cells.set(c, [a, b]);
    }
  }

  addPrim(e, q, r, k, n) {
    const { own, movers } = e, seed = 1 + r.next(), t = 0.78 + 0.34 * (q.tint ?? 0.5), z = this.z(q.s);
    if (q.look === 'laser') {
      const col = ACCENTS[k];
      const i = this.put(own, 'plain', { x: q.x, y: q.y, z, hx: q.hx, hy: q.hy, hz: q.hs, rot: q.rot, layer: -1, tint: col, glow: 9, seed: 1 });
      if (q.motion) movers.push({ q, parts: ['plain', i] });
      return;
    }
    const L = LOOK[q.look] || LOOK.panel, tint = L.tint.map((c) => c * t);
    const o = { x: q.x, y: q.y, z, hx: q.hx, hy: q.hy, hz: q.gate ? q.hs - 0.05 * (n % 6) : q.hs, rot: q.rot, layer: L.layer, uv: L.uv, tint, glow: 1.6, edge: L.edge, seed, bevel: Math.min(0.5, 0.06 + 0.035 * Math.min(q.hx, q.hy, q.hs)) };
    let pool = 'box';                              // (plates of one wall overlap: a few centimetres of depth keep their faces apart)
    if (q.shape === 'rock' || q.look === 'rock') {
      pool = 'rock'; o.hx = o.hy = q.hx * 1.04; o.hz = Math.max(q.hs * 1.02, q.hx * 0.8);
      o.q = qMul(qAxis(0, 0, 1, q.rot || 0), qAxis(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1) || 1, r.range(0, 6.28)));
      if (o.hz > q.hs * 1.3) o.q = qAxis(0, 0, 1, r.range(0, 6.28));
    } else if (q.shape === 'cylY') { pool = 'cyl'; }
    else if (q.shape === 'cylX') { pool = 'cyl'; o.hx = q.hy; o.hy = q.hx; o.q = qMul(qAxis(0, 0, 1, q.rot || 0), ALONG_X); }
    else if (q.shape === 'cylS' || q.kind === 'disc') { pool = 'cyl'; o.hx = q.hx; o.hy = q.hs; o.hz = q.hx; o.q = qMul(qAxis(0, 0, 1, q.rot || 0), ALONG_S); }
    const i = this.put(own, pool, o); if (i < 0) return;
    const parts = [pool, i];
    if (q.motion) movers.push({ q, parts });
    // Relief on big faces: real boxes that catch the light. They can only be seen from fairly near, so they wait.
    if (pool === 'box' && q.hs < 14 && Math.max(q.hx, q.hy) > 14 && Math.min(q.hx, q.hy) > 5 && q.look !== 'mono') e.bare.push({ q, parts, L, tint, k, seed: r.next() });
  }

  relief(own, { q, parts, L, tint, k, seed }) {
    const r = new Rng(seed * 4294967296), rot = q.rot || 0, c = Math.cos(rot), s = Math.sin(rot), lane = Math.round(q.x / LANE) * LANE, front = q.s - q.hs;
    const add = (u, v, hx, hy, hs, o) => {
      const id = this.put(own, 'box', { x: q.x + u * c - v * s, y: q.y + u * s + v * c, z: this.z(front - hs * 0.8), hx, hy, hz: hs, rot, uv: 20, tint, glow: 1.4, seed: 1 + r.next(), bevel: 0.14, ...o });
      if (id >= 0 && q.motion) parts.push('box', id, u, v, -(q.hs + hs * 0.8));
    };
    // Above and below the height people fly at there is room for depth: girders across, and heavy blocks.
    const tall = rot === 0 && q.hy > 34;
    if (tall) for (const y of [26, 58]) for (const m of [-1, 1]) {
      const v = m * (y + r.range(0, 8)) - q.y; if (Math.abs(v) > q.hy - 4) continue;
      add(0, v, q.hx - 0.4, r.range(0.9, 2), r.range(1, 2.2), { layer: r.pick([LAYER.rib, LAYER.hazard]) });
      if (r.chance(0.5)) add(0, v - m * 2.6, q.hx * r.range(0.3, 0.8), 0.16, 0.3, { layer: -1, tint: LAMPS[k], glow: 3.5 });
    }
    // The rest: only the part of the plate inside its own lane, near the height people fly at, 3 m in from its rim.
    const near = (lane - q.x) * c - q.y * s, nearV = (q.x - lane) * s - q.y * c, U0 = Math.min(q.hx, 60), V0 = Math.min(q.hy, 60);
    const n = Math.min(this.high ? 24 : 9, Math.ceil(U0 * V0 / (this.high ? 50 : 130)));
    for (let i = 0; i < n; i++) {
      const big = tall && i % 3 === 0, hx = r.range(0.8, Math.min(big ? 8 : 5, q.hx * 0.45)), hy = r.range(0.8, Math.min(big ? 9 : 5, q.hy * 0.3)), mx = q.hx - hx - (big ? 1 : 2.4), my = q.hy - hy - 2.4;
      const a = r.range(-1, 1), b = r.range(-1, 1), lit = !big && r.chance(0.14), layer = lit ? -1 : r.pick([LAYER.greeble, LAYER.panel, LAYER.rib, L.layer]); if (mx < 0 || my < 0) continue;
      const u = Math.max(-mx, Math.min(mx, near + a * U0)); let v = Math.max(-my, Math.min(my, nearV + b * V0));
      if (big) { v = Math.sign(b) * r.range(23 + hy, 64) - q.y; if (Math.abs(v) > my) continue; }
      if (Math.abs(q.x + u * c - v * s - lane) > LANE / 2 - hx) continue;
      add(u, v, hx, lit ? 0.12 : hy, big ? r.range(0.8, 3) : r.range(0.2, 0.8), { layer, tint: lit ? LAMPS[k] : tint, glow: lit ? 3 : 1.4 });
    }
  }

  // Every gate is framed in light. A long thin line runs out along the slot, so its angle can be read from far away.
  addGate(own, g, p, r, k) {
    const c = Math.cos(g.rot), s = Math.sin(g.rot), bars = [], w = 0.1;
    let front = g.s - 1; for (const q of p.prims) if (q.gate && Math.abs(q.s - g.s) < q.hs + 1) front = Math.min(front, q.s - q.hs);
    const bar = (u, v, hu, hv, gain, kind) => { const i = this.light(own, g.x + u * c - v * s, g.y + u * s + v * c, front - 0.12, hu, hv, 0.14, ACCENTS[k], gain, g.rot); if (i >= 0) bars.push({ i, gain, kind }); };
    if (g.kind === 'gap') { const L = Math.min(g.halfLen, 22); bar(0, g.halfGap + w, L, w * 0.8, 3, 0); bar(0, -g.halfGap - w, L, w * 0.8, 3, 0); }
    else {
      bar(0, g.halfGap + w, g.halfLen + w, w, 5, 0); bar(0, -g.halfGap - w, g.halfLen + w, w, 5, 0);
      bar(g.halfLen + w, 0, w, g.halfGap, 5, 0); bar(-g.halfLen - w, 0, w, g.halfGap, 5, 0);
      // The line stays inside its own lane: the wall next door has a slot of its own.
      const lane = Math.round(g.x / LANE) * LANE;
      for (const m of [-1, 1]) for (let i = 0; i < 7; i++) { const u = m * (g.halfLen + 3.2 + i * 5.6), e = u + m * 2.1; if (Math.abs(g.x + e * c - lane) < LANE / 2 - 0.5) bar(u, 0, 2.1, 0.11, 2.6 * (1 - i * 0.1), 1); }
    }
    this.gates.push({ g, bars, k, state: -1, hit: 0 });
  }

  // ---- per frame --------------------------------------------------------------------------------------
  update(dt, sim) {
    const S = sim.ship.s, X = sim.ship.x, U1 = U.uFar;
    while (S - this.base > REBASE) { this.base += REBASE; U.uBase.value = this.base; for (const p of Object.values(this.pools)) p.shift(REBASE); this.shafts.shift(REBASE); this.bursts.shift(REBASE); U.uBurst.value.z += REBASE; }
    // Near the end the Arc runs straight, and the hall is built further ahead: the way out must be seen from far off.
    U1.value = 1500 + 1700 * smooth((S - (ESCAPE - 3400)) / 900);
    U.uBend.value.multiplyScalar(1 - smooth((S - (ESCAPE - 4600)) / 2000));

    const c0 = Math.max(0, Math.floor((S - VIEW_BEHIND) / CHUNK)), c1 = Math.min(Math.floor((ESCAPE - 1) / CHUNK), Math.floor((S + U1.value) / CHUNK));
    for (let n = c0; n <= c1; n++) if (!this.chunks.has(n)) { const e = { own: [] }; this.chunks.set(n, e); this.jobs.push({ e, it: buildChunk(this, e.own, n) }); }
    for (const [n, e] of this.chunks) if (n < c0) { this.drop(e.own); e.gone = true; this.chunks.delete(n); }
    for (const p of sim.course.patterns) if (p.s0 < S + VIEW_AHEAD && p.s1 > S - VIEW_BEHIND && !this.patterns.has(p)) {
      const e = { own: [], movers: [], bare: [], gates: p.gates, cells: p.cells, s1: p.s1 }; this.patterns.set(p, e); this.jobs.unshift({ e, it: this.addPattern(p, e) });
    }
    for (const [p, e] of this.patterns) {
      if (e.s1 < S - VIEW_BEHIND) { this.drop(e.own); e.gone = true; for (const c of e.cells) this.cells.delete(c); this.gates = this.gates.filter((g) => !e.gates.includes(g.g)); this.patterns.delete(p); continue; }
      for (const m of e.movers) this.pose1(m, S);
      for (let i = e.bare.length - 1; i >= 0; i--) {
        const { q } = e.bare[i]; if (q.s < S) { e.bare.splice(i, 1); continue; }
        if (q.s - S > RELIEF_AT || Math.abs(q.x - X) - Math.min(q.hx, LANE) > 90 || (this.parts > PER_FRAME && !this.fresh)) continue;
        this.relief(e.own, e.bare[i]); e.bare.splice(i, 1);
      }
    }
    // Put up what is planned: everything at once before a run, a few parts a frame during it.
    while (this.jobs.length && (this.fresh || this.parts < PER_FRAME)) { const j = this.jobs[0]; if (j.e.gone || j.it.next().done) this.jobs.shift(); }
    this.parts = 0; this.fresh = false;
    this.lightGates(dt, sim); this.showMarks(S, X); this.alarm(dt, sim); this.paint(S);
    for (const p of Object.values(this.pools)) p.flush();
    this.shafts.flush();
  }

  paint(S) {
    S = Math.max(0, S);                           // the reactor set, before the start, is lit like the Heart
    const at = (n) => (n >= LAST ? WAY_OUT : sectorInfo(n).index), n = Math.floor(S / SECTOR_LEN), into = S - n * SECTOR_LEN, a = at(n);
    if (into > SECTOR_LEN - 130) setPalette(a, at(n + 1), 0.5 * smooth((into - SECTOR_LEN + 130) / 130));
    else if (into < 130 && this.from < n * SECTOR_LEN) setPalette(at(n - 1), a, 0.5 + 0.5 * smooth(into / 130));
    else setPalette(a, a, 0);
  }

  // The Arc coming apart: the alarm's pulse, and explosions far off that come more and more often.
  // Where and when follows from the seed and the distance alone.
  alarm(dt, sim) {
    const { ship } = sim, S = ship.s, t = U.uTime.value, far = Math.min(1, Math.max(0, S / ESCAPE)), b = U.uBurst.value;
    U.uAlarm.value = Math.pow(0.5 + 0.5 * Math.sin(t * (4.4 + 1.6 * (sim.danger > 0 ? 1 : 0))), 2) * (0.62 + 0.38 * Math.max(far, sim.danger || 0));
    b.w *= Math.exp(-dt * 2.3); if (b.w < 0.01) b.w = 0;
    if (S < this.burstAt || S < 0 || S > ESCAPE - 200) return;
    const r = this.rb, [low, high] = FLOORS[at0(S)], k = r.next(), m = r.sign(), size = r.range(13, 24) * (1 + 0.7 * far);
    // Always over before the ship gets there, and never inside the volume it can reach.
    const s = S + ship.speed * r.range(3.4, 6.5) + 60, x = k < 0.45 ? m * (WALL_X + r.range(2, 26)) : m * r.range(20, 170), y = k < 0.45 ? (r.chance(0.6) ? r.range(34, high) : r.range(low, -34)) : k < 0.75 ? high - r.range(0, 10) : low + r.range(0, 8);
    this.burst(x, y, s, size, r);
    this.burstAt += (1050 - 860 * Math.pow(far, 0.7)) * r.range(0.6, 1.4);
  }
  burst(x, y, s, size, r = this.rb) {
    if (s > ESCAPE + 400) return;
    this.bursts.add(x, y, this.z(s), size, U.uTime.value, r);
    U.uBurst.value.set(x - Math.sign(x) * size * 0.4, y - Math.sign(y) * size * 0.5, this.z(s), size / 14);
    if (this.events.length > 24) this.events.shift();
    this.events.push({ type: 'burst', x, y, s, size });
  }

  pose1(m, S) {
    const { q, parts } = m, o = posePrim(q, S, this.pose), z = this.z(q.s), h = o.rot / 2, sn = Math.sin(h), cs = Math.cos(h);
    const pool = this.pools[parts[0]]; pool.move(parts[1], o.x, o.y, z);
    if (parts[0] === 'cyl') { const t = q.shape === 'cylX' ? ALONG_X : q.shape === 'cylY' ? null : ALONG_S, a = [0, 0, sn, cs], b = t ? qMul(a, t) : a; pool.turn(parts[1], b[0], b[1], b[2], b[3]); }
    else if (parts[0] === 'rock') { const a = (q.s - S) * 0.004; const b = qMul([0, 0, sn, cs], qAxis(0.4, 1, 0.2, a + q.s)); pool.turn(parts[1], b[0], b[1], b[2], b[3]); }
    else pool.turn(parts[1], 0, 0, sn, cs);
    const c = Math.cos(o.rot), s = Math.sin(o.rot);
    for (let i = 2; i < parts.length; i += 5) { const u = parts[i + 2], v = parts[i + 3]; this.pools.box.move(parts[i + 1], o.x + u * c - v * s, o.y + u * s + v * c, z - parts[i + 4]); this.pools.box.turn(parts[i + 1], 0, 0, sn, cs); }
  }

  lightGates(dt, sim) {
    const next = sim.nextGate, S = sim.ship.s, t = U.uTime.value;
    for (const e of this.gates) {
      const d = e.g.s - S; if (d > 900) continue;
      const active = next && next.id === e.g.id, fit = active ? sim.align * sim.align : 0;
      e.hit = Math.max(0, e.hit - dt * 2.5);
      const near = 1 - Math.min(1, Math.max(0, d) / 700), col = ACCENTS[e.k];
      const key = active || e.hit > 0 ? -1 : 1; if (key === 1 && e.state === 1) continue; e.state = key;
      const f = Math.min(1, fit + e.hit), R = col[0] + (ARC[0] - col[0]) * f, G = col[1] + (ARC[1] - col[1]) * f, B = col[2] + (ARC[2] - col[2]) * f;
      const pulse = active ? 1 + 0.45 * near * (1 - fit) * Math.sin(t * 16) : 1;
      for (const b of e.bars) this.pools.plain.color(b.i, R, G, B, b.gain * (active ? (1.15 + 0.9 * f) * pulse : 0.75) + e.hit * 9);
    }
  }
  // Rings hung in the course at a distance worth beating.
  setMarks(marks) {
    for (const m of this.marks || []) { this.drop(m.own); this.object.remove(m.sign); m.sign.geometry.dispose(); m.sign.material.uniforms.uTex.value.dispose(); m.sign.material.dispose(); }
    this.marks = marks.map((m) => {
      const own = [], col = m.arc ? [1, 0.75, 0.35] : ARC, sign = makeSign(m.label, Math.round(m.s).toLocaleString('en-US') + ' m', col);
      sign.visible = false; this.object.add(sign); return { s: m.s, col, own, sign };
    });
  }
  showMarks(S, X) {
    for (const m of this.marks || []) {
      const on = m.s < S + VIEW_AHEAD && m.s > S - VIEW_BEHIND;
      if (on && !m.own.length) for (let i = -5; i <= 4; i++) for (const y of [-20.6, 20.6]) this.light(m.own, i * 36 + 18, y, m.s, 15, 0.16, 0.2, m.col, 5);        // from wall to wall
      if (!on && m.own.length) { this.drop(m.own); m.own.length = 0; }
      m.sign.visible = on; m.sign.position.set(Math.round(X / LANE) * LANE, 16, this.z(m.s)); m.sign.updateMatrixWorld();
    }
  }
  handle(ev) {
    if (ev.type === 'cell') { let c = null; for (const [q, v] of this.cells) if (q.s === ev.s && q.x === ev.x) { c = v; break; } if (c) { this.pools.plain.color(c[0], 0, 0, 0, 0); this.pools.plain.move(c[0], 0, 0, 1e4); this.pools.arch.move(c[1], 0, 0, 1e4); } }
    if (ev.type === 'thread' && ev.gate) { const e = this.gates.find((g) => g.g.id === ev.gate.id); if (e) e.hit = 1; }
  }
}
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
const at0 = (S) => sectorInfo(Math.min(LAST, Math.floor(S / SECTOR_LEN))).index;
const smooth = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
