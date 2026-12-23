// Turns the course into something to look at: solid prims, the light around each gate, pickups, and the
// inside of the Arc itself. Scenery always stays outside the volume the ship can reach.
import * as THREE from '../vendor/three.module.min.js';
import { U, setPalette, arcMaterial } from './glsl.js';
import { Pool, Shafts, makeSky } from './hull.js';
import { LAYER } from './textures.js';
import { Rng } from './rng.js';
import { posePrim } from './collide.js';
import { sectorInfo, SECTORS } from './sectors.js';
import { SECTOR_LEN, REBASE, VIEW_AHEAD, VIEW_BEHIND } from './config.js';

const CHUNK = 256;
const ARC = [0.62, 0.92, 1.0];                    // the colour of the arc: aligned gates, cells, ribbons
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const LAMPS = SECTORS.map((d) => lin(d.lamp)), ACCENTS = SECTORS.map((d) => lin(d.accent));

const qAxis = (x, y, z, a) => { const s = Math.sin(a / 2), l = Math.hypot(x, y, z); return [x / l * s, y / l * s, z / l * s, Math.cos(a / 2)]; };
const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const ALONG_S = qAxis(1, 0, 0, Math.PI / 2), ALONG_X = qAxis(0, 0, 1, Math.PI / 2);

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
    this.object = new THREE.Group();
    this.pools = { box: new Pool('box', 4096), plain: new Pool('plain', 9000), cyl: new Pool('cyl', 1600), rock: new Pool('rock', 260), arch: new Pool('arch', 420) };
    this.shafts = new Shafts(320);
    this.high = high;
    this.sky = makeSky();
    this.object.add(this.sky, ...Object.values(this.pools).map((p) => p.mesh), this.shafts.mesh);
    const spare = makeSign('', '', ARC); spare.visible = false; this.object.add(spare);   // keeps the sign shader compiled between runs
    this.pose = { x: 0, y: 0, rot: 0 };
    this.reset(0, 1);
  }

  reset(s, seed) {
    for (const p of Object.values(this.pools)) p.clear();
    this.shafts.clear();
    this.seed = seed >>> 0; this.from = s; this.base = Math.floor(s / REBASE) * REBASE; U.uBase.value = this.base;
    this.patterns = new Map(); this.lastPattern = -1; this.chunks = new Map(); this.cells = new Map(); this.gates = []; this.gone = [];
    this.flash = 0;
  }

  // ---- building blocks -------------------------------------------------------------------------------
  put(own, pool, o) { const i = this.pools[pool].add(o); if (i >= 0) own.push(pool, i); return i; }
  z(s) { return this.base - s; }
  drop(own) { for (let i = 0; i < own.length; i += 2) own[i] === 'shaft' ? this.shafts.remove(own[i + 1]) : this.pools[own[i]].remove(own[i + 1]); }
  light(own, x, y, s, hx, hy, hs, col, gain, rot = 0) { return this.put(own, 'plain', { x, y, z: this.z(s), hx, hy, hz: hs, rot, layer: -1, tint: col, glow: gain }); }
  shaft(own, x, y, s, dx, dy, ds, r0, r1, col, gain) { const i = this.shafts.add(x, y, this.z(s), dx, dy, -ds, r0, r1, col, gain); if (i >= 0) own.push('shaft', i); }

  // ---- obstacles --------------------------------------------------------------------------------------
  addPattern(p) {
    const own = [], movers = [], r = new Rng(this.seed ^ Math.imul(p.id + 1, 2654435761)), k = sectorInfo(p.sector).index;
    for (const q of p.prims) this.addPrim(own, movers, q, r, k);
    for (const g of p.gates) this.addGate(own, g, p, r, k);
    for (const c of p.cells) {
      const z = this.z(c.s), a = this.put(own, 'plain', { x: c.x, y: c.y, z, hx: 0.34, hy: 0.34, hz: 0.34, q: qMul(qAxis(0, 0, 1, Math.PI / 4), qAxis(1, 0, 0, Math.PI / 4)), layer: -1, tint: ARC, glow: 5 });
      const b = this.put(own, 'arch', { x: c.x, y: c.y, z, hx: 0.95, hy: 0.035, hz: 0.035, layer: -1, tint: ARC, glow: 1.6, bevel: 0, len: Math.PI * 2 });
      this.cells.set(c.s, [a, b]);
    }
    this.patterns.set(p.id, { own, movers, s1: p.s1, gates: p.gates, cells: p.cells });
  }

  addPrim(own, movers, q, r, k) {
    const seed = r.next(), t = 0.78 + 0.34 * (q.tint ?? 0.5), z = this.z(q.s);
    if (q.look === 'laser') {
      const col = ACCENTS[k];
      const i = this.put(own, 'plain', { x: q.x, y: q.y, z, hx: q.hx, hy: q.hy, hz: q.hs, rot: q.rot, layer: -1, tint: col, glow: 9 });
      if (q.motion) movers.push({ q, parts: ['plain', i] });
      return;
    }
    const L = LOOK[q.look] || LOOK.panel, tint = L.tint.map((c) => c * t);
    const o = { x: q.x, y: q.y, z, hx: q.hx, hy: q.hy, hz: q.hs, rot: q.rot, layer: L.layer, uv: L.uv, tint, glow: 1.6, edge: L.edge, seed, bevel: Math.min(0.5, 0.06 + 0.035 * Math.min(q.hx, q.hy, q.hs)) };
    let pool = 'box';
    if (q.shape === 'rock' || q.look === 'rock') {
      pool = 'rock'; o.hx = o.hy = q.hx * 1.04; o.hz = Math.max(q.hs * 1.02, q.hx * 0.8);
      o.q = qMul(qAxis(0, 0, 1, q.rot || 0), qAxis(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1) || 1, r.range(0, 6.28)));
      if (o.hz > q.hs * 1.3) o.q = qAxis(0, 0, 1, r.range(0, 6.28));
    } else if (q.shape === 'cylY') { pool = 'cyl'; }
    else if (q.shape === 'cylX') { pool = 'cyl'; o.hx = q.hy; o.hy = q.hx; o.q = qMul(qAxis(0, 0, 1, q.rot || 0), ALONG_X); }
    else if (q.shape === 'cylS' || q.kind === 'disc') { pool = 'cyl'; o.hx = q.hx; o.hy = q.hs; o.hz = q.hx; o.q = qMul(qAxis(0, 0, 1, q.rot || 0), ALONG_S); }
    const i = this.put(own, pool, o); if (i < 0) return;
    const parts = [pool, i];
    // Relief on big faces: real boxes that catch the light, well clear of any opening's edge.
    const wide = Math.max(q.hx, q.hy);
    if (pool === 'box' && q.hs < 14 && wide > 24 && Math.min(q.hx, q.hy) > 6 && q.look !== 'mono') this.relief(own, q, r, parts, L, tint, k);
    if (q.motion) movers.push({ q, parts });
  }

  relief(own, q, r, parts, L, tint, k) {
    const c = Math.cos(q.rot || 0), s = Math.sin(q.rot || 0), n = this.high ? 34 : 16;
    for (let i = 0; i < n; i++) {
      const hx = r.range(0.8, 5), hy = r.range(0.8, 5), hs = r.range(0.2, 0.9);
      // sample the part of the slab near the flight volume, 3 m in from its rim
      const u = r.range(-1, 1) * Math.min(q.hx - hx - 3, 90), v = r.range(-1, 1) * Math.min(q.hy - hy - 3, 90);
      const near = -(q.x * c + q.y * s), nearV = q.x * s - q.y * c;            // flight axis in slab space
      const lu = Math.max(-q.hx + hx + 3, Math.min(q.hx - hx - 3, near + u * 0.8)), lv = Math.max(-q.hy + hy + 3, Math.min(q.hy - hy - 3, nearV + v * 0.8));
      if (q.hx - hx - 3 < 0 || q.hy - hy - 3 < 0) continue;
      const lit = r.chance(0.12);
      const id = this.put(own, 'box', { x: q.x + lu * c - lv * s, y: q.y + lu * s + lv * c, z: this.z(q.s - q.hs - hs * 0.8), hx, hy: lit ? 0.12 : hy, hz: hs, rot: q.rot, layer: lit ? -1 : r.pick([LAYER.greeble, LAYER.panel, LAYER.rib, L.layer]), uv: 20, tint: lit ? LAMPS[k] : tint, glow: lit ? 3 : 1.4, edge: 0, seed: r.next(), bevel: 0.14 });
      if (id >= 0 && q.motion) parts.push('box', id, lu, lv, -(q.hs + hs * 0.8));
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
      for (const m of [-1, 1]) for (let i = 0; i < 7; i++) bar(m * (g.halfLen + 3.2 + i * 5.6), 0, 2.1, 0.11, 2.6 * (1 - i * 0.1), 1);
    }
    this.gates.push({ g, bars, k, state: -1, hit: 0 });
  }

  // ---- scenery ----------------------------------------------------------------------------------------
  addChunk(n) {
    const own = [], s0 = n * CHUNK, mid = s0 + CHUNK / 2, sec = Math.floor(mid / SECTOR_LEN), k = sectorInfo(sec).index;
    const r = new Rng((this.seed * 31 + n * 7919) >>> 0);
    SCENES[SECTORS[k].id](this, own, r, s0, k, n);
    for (let q = Math.ceil(s0 / SECTOR_LEN); q * SECTOR_LEN < s0 + CHUNK; q++) if (q > 0) this.gateway(own, q, r);
    this.chunks.set(n, own);
  }

  // Between sectors: a wall some 700 m across with a round hole in it.
  gateway(own, n, r) {
    const s = n * SECTOR_LEN, z = this.z(s), k = sectorInfo(n).index, col = ACCENTS[k], lamp = LAMPS[k], full = Math.PI * 2;
    const ring = (R, w, d, ds, o) => this.put(own, 'arch', { x: 0, y: 0, z: z - ds, hx: R, hy: w, hz: d, layer: LAYER.panel, uv: 40, tint: [0.8, 0.8, 0.8], bevel: 0, len: full, seed: r.next(), ...o });
    ring(206, 160, 10, 0, { layer: LAYER.windows, uv: 110, tint: [0.7, 0.7, 0.7], glow: 2 });
    ring(66, 18, 22, 0, { layer: LAYER.greeble, uv: 48 });
    ring(50, 3, 30, 0, { layer: LAYER.rib, uv: 24 });
    ring(46.6, 0.35, 0.5, -30, { layer: -1, tint: col, glow: 7 }); ring(46.6, 0.35, 0.5, 30, { layer: -1, tint: col, glow: 7 });
    ring(86, 0.5, 1, -11, { layer: -1, tint: lamp, glow: 3 });
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * full + 0.13, c = Math.cos(a), q = Math.sin(a);
      this.put(own, 'box', { x: c * 76, y: q * 76, z: z + 20, hx: 26, hy: i % 3 ? 2.2 : 4.6, hz: i % 3 ? 5 : 12, rot: a, layer: i % 3 ? LAYER.rib : LAYER.hazard, uv: 26, tint: [0.8, 0.8, 0.8], seed: r.next(), bevel: 0.5 });
      if (i % 3 === 0) this.light(own, c * 54, q * 54, s - 32.5, 3.6, 0.5, 0.4, col, 6, a);
      this.put(own, 'box', { x: c * r.range(110, 330), y: q * r.range(110, 330), z: z + 14, hx: r.range(6, 26), hy: r.range(6, 20), hz: r.range(4, 14), rot: a, layer: r.pick([LAYER.greeble, LAYER.windows]), uv: 60, seed: r.next(), bevel: 0.6 });
    }
  }

  // ---- per frame --------------------------------------------------------------------------------------
  update(dt, sim) {
    const S = sim.ship.s;
    while (S - this.base > REBASE) { this.base += REBASE; U.uBase.value = this.base; for (const p of Object.values(this.pools)) p.shift(REBASE); this.shafts.shift(REBASE); }
    // stream scenery and patterns; at most two chunks a frame once running
    const c0 = Math.floor((S - VIEW_BEHIND) / CHUNK), c1 = Math.floor((S + VIEW_AHEAD) / CHUNK);
    let budget = this.chunks.size ? 2 : 99;
    for (let n = Math.max(0, c0); n <= c1 && budget; n++) if (!this.chunks.has(n)) { this.addChunk(n); budget--; }
    for (const [n, own] of this.chunks) if (n < c0) { this.drop(own); this.chunks.delete(n); }
    for (const p of sim.course.patterns) if (p.id > this.lastPattern && p.s0 < S + VIEW_AHEAD) { this.addPattern(p); this.lastPattern = p.id; }
    for (const [id, e] of this.patterns) {
      if (e.s1 < S - VIEW_BEHIND) { this.drop(e.own); for (const c of e.cells) this.cells.delete(c.s); this.gates = this.gates.filter((g) => !e.gates.includes(g.g)); this.patterns.delete(id); continue; }
      for (const m of e.movers) this.pose1(m, S);
    }
    this.lightGates(dt, sim); this.showMarks(S);
    // palette
    const n = Math.floor(S / SECTOR_LEN), into = S - n * SECTOR_LEN, a = sectorInfo(n).index;
    if (into > SECTOR_LEN - 130) setPalette(a, sectorInfo(n + 1).index, 0.5 * smooth((into - SECTOR_LEN + 130) / 130));
    else if (into < 130 && this.from < n * SECTOR_LEN) setPalette(sectorInfo(n - 1).index, a, 0.5 + 0.5 * smooth(into / 130));
    else setPalette(a, a, 0);
    for (const p of Object.values(this.pools)) p.flush();
    this.shafts.flush();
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
  showMarks(S) {
    for (const m of this.marks || []) {
      const on = m.s < S + VIEW_AHEAD && m.s > S - VIEW_BEHIND;
      if (on && !m.own.length) for (const [R, a, l] of [[35, 0.35, 2.44], [35, 3.49, 2.44], [36.4, 0.2, 1.2], [36.4, 3.34, 1.2]]) this.put(m.own, 'arch', { x: 0, y: 0, z: this.z(m.s), hx: R, hy: 0.16, hz: 0.2, layer: -1, tint: m.col, glow: 5, bevel: a, len: l });
      if (!on && m.own.length) { this.drop(m.own); m.own.length = 0; }
      m.sign.visible = on; m.sign.position.set(0, 16, this.z(m.s)); m.sign.updateMatrixWorld();
    }
  }
  handle(ev) {
    if (ev.type === 'cell') { const c = this.cells.get(ev.s); if (c) { this.pools.plain.color(c[0], 0, 0, 0, 0); this.pools.plain.move(c[0], 0, 0, 1e4); this.pools.arch.move(c[1], 0, 0, 1e4); } }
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
const smooth = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };

// ---- what each sector looks like. (w, own, r, s0, k, n): fill the 256 m from s0 --------------------------
const T = (r, a = 0.7, b = 1.1) => { const t = r.range(a, b); return [t, t, t]; };

// The lamps the lighting model assumes at x ±30, y ±20, hung on thin rails.
function rails(w, own, r, s0, k, { gain = 6, layer = LAYER.rib } = {}) {
  for (const x of [-30.8, 30.8]) for (const y of [-20.8, 20.8]) {
    w.put(own, 'cyl', { x, y, z: w.z(s0 + 128), hx: 0.35, hy: 128, hz: 0.35, q: ALONG_S, layer, uv: 12, tint: [0.7, 0.7, 0.7], seed: r.next() });
    for (let i = 0; i < 4; i++) {
      const s = s0 + 64 * i;
      w.light(own, x * 0.985, y * 0.985, s, 0.16, 0.16, 3.2, LAMPS[k], gain);
      w.put(own, 'box', { x, y, z: w.z(s), hx: 0.9, hy: 0.9, hz: 4.2, layer: LAYER.rib, uv: 10, tint: [0.8, 0.8, 0.8], seed: r.next() });
    }
  }
}

const SCENES = {
  // A freight hall: portal frames, stacked decks full of windows, daylight falling from the roof.
  intake(w, own, r, s0, k) {
    const L = LAMPS[k];
    rails(w, own, r, s0, k);
    for (const m of [-1, 1]) {
      for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) {
        const h = 26, y = -96 + j * 2 * h + r.range(-3, 3), d = r.range(8, 34), hs = 31;
        w.put(own, 'box', { x: m * (178 - d), y, z: w.z(s0 + 32 + i * 64), hx: 44, hy: h - 1.5, hz: hs, layer: r.weighted([[LAYER.windows, 5], [LAYER.greeble, 2], [LAYER.panel, 2]]), uv: 96, tint: T(r), glow: 2.2, seed: r.next(), bevel: 0.9 });
        if (r.chance(0.6)) w.put(own, 'plain', { x: m * (132 - d + r.range(0, 5)), y: y + r.range(-14, 14), z: w.z(s0 + 32 + i * 64 + r.range(-20, 20)), hx: r.range(3, 9), hy: r.range(1.5, 6), hz: r.range(4, 14), layer: LAYER.greeble, uv: 30, tint: T(r), seed: r.next() });
      }
      for (let j = 0; j < 3; j++) w.light(own, m * 136, -70 + j * 52, s0 + 128, 0.4, 0.35, 118, L, 3.2);
    }
    w.put(own, 'plain', { x: 0, y: -128, z: w.z(s0 + 128), hx: 200, hy: 8, hz: 128, layer: LAYER.panel, uv: 90, tint: [0.6, 0.6, 0.6], seed: 0.2 });
    for (let i = 0; i < 26; i++) {                      // cargo on the floor
      const hx = r.range(4, 16), hy = r.range(3, 14); w.put(own, 'plain', { x: r.range(-125, 125), y: -120 + hy, z: w.z(s0 + r.range(8, 248)), hx, hy, hz: r.range(5, 20), layer: r.pick([LAYER.panel, LAYER.hazard, LAYER.rib, LAYER.greeble]), uv: 34, tint: T(r), seed: r.next() });
    }
    for (let i = 0; i < 2; i++) {                       // portal frames
      const s = s0 + 64 + i * 128;
      for (const m of [-1, 1]) w.put(own, 'box', { x: m * 118, y: 0, z: w.z(s), hx: 7, hy: 130, hz: 9, layer: LAYER.hazard, uv: 40, tint: T(r, 0.75, 0.9), seed: r.next(), bevel: 1 });
      w.put(own, 'box', { x: 0, y: 122, z: w.z(s), hx: 124, hy: 9, hz: 10, layer: LAYER.greeble, uv: 44, tint: T(r, 0.7, 0.8), seed: r.next(), bevel: 1 });
      for (let q = -2; q <= 2; q++) { w.light(own, q * 40, 112, s, 9, 0.4, 2.4, L, 8); if (q % 2 === 0) w.shaft(own, q * 40, 111, s, q * 4, -190, -30, 7, 30, [0.75, 0.88, 1], 0.05); }
    }
    for (let i = 0; i < 9; i++) w.put(own, 'plain', { x: 0, y: 150 + r.range(0, 8), z: w.z(s0 + 14 + i * 28), hx: 190, hy: 2.4, hz: 3, layer: LAYER.rib, uv: 30, tint: [0.6, 0.6, 0.6], seed: r.next() });
    if (r.chance(0.65)) {                               // a crane with something heavy on it
      const x = r.sign() * r.range(56, 90), s = s0 + r.range(40, 210), y = r.range(-60, 50);
      w.put(own, 'cyl', { x, y: (y + 122) / 2, z: w.z(s), hx: 0.6, hy: (122 - y) / 2, hz: 0.6, layer: LAYER.rib, uv: 8 });
      w.put(own, 'box', { x, y, z: w.z(s), hx: 13, hy: 9, hz: 22, layer: LAYER.hazard, uv: 30, seed: r.next(), bevel: 0.6 }); w.light(own, x, y - 9.3, s, 9, 0.2, 0.5, ACCENTS[k], 5);
    }
  },

  // A canyon of machinery inside vertebrae. Deep, dark, sodium light far below.
  spine(w, own, r, s0, k) {
    const L = LAMPS[k];
    rails(w, own, r, s0, k, { gain: 9 });
    for (let i = 0; i < 4; i++) {
      const s = s0 + 32 + i * 64;
      w.put(own, 'arch', { x: 0, y: 6, z: w.z(s), hx: 86, hy: 9, hz: 7, layer: LAYER.greeble, uv: 40, tint: T(r, 0.8, 1), bevel: 0, len: Math.PI * 2, seed: r.next() });
      w.put(own, 'arch', { x: 0, y: 6, z: w.z(s), hx: 75, hy: 2.4, hz: 11, layer: LAYER.rib, uv: 22, tint: T(r, 0.9, 1.1), bevel: 0, len: Math.PI * 2, seed: r.next() });
      for (let q = 0; q < 8; q++) { const a = q / 8 * Math.PI * 2 + 0.39; w.light(own, Math.cos(a) * 72.4, 6 + Math.sin(a) * 72.4, s, 0.3, 4.5, 0.5, L, 7, a); }
      for (const a of [0.45, Math.PI - 0.45, Math.PI + 0.5, -0.5]) w.put(own, 'box', { x: Math.cos(a) * 118, y: 6 + Math.sin(a) * 118, z: w.z(s), hx: 34, hy: 5, hz: 5, rot: a, layer: LAYER.pipes, uv: 30, tint: T(r), seed: r.next(), bevel: 0.8 });
    }
    for (const m of [-1, 1]) for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) {
      const d = r.range(0, 34), hy = r.range(22, 44);
      w.put(own, 'box', { x: m * (170 - d), y: -150 + j * 82 + r.range(-10, 10), z: w.z(s0 + 16 + i * 32), hx: 40, hy, hz: 15.4, layer: r.weighted([[LAYER.windows, 6], [LAYER.greeble, 4], [LAYER.pipes, 2]]), uv: r.pick([70, 96, 128]), tint: T(r, 0.6, 1.1), glow: 3.4, seed: r.next(), bevel: 0.8 });
    }
    for (let i = 0; i < 12; i++) {                      // conduits and bridges
      const y = r.range(-150, 150), s = s0 + r.range(0, 256); if (Math.abs(y) < 40) continue;
      w.put(own, 'cyl', { x: 0, y, z: w.z(s), hx: r.range(1, 5), hy: 140, hz: r.range(1, 5), q: ALONG_X, layer: LAYER.pipes, uv: 24, tint: T(r), seed: r.next() });
    }
    for (let i = 0; i < 6; i++) w.put(own, 'cyl', { x: r.sign() * r.range(48, 66), y: r.range(-46, 52), z: w.z(s0 + 128), hx: r.range(0.8, 2.6), hy: 128, hz: r.range(0.8, 2.6), q: ALONG_S, layer: LAYER.pipes, uv: 20, tint: T(r), seed: r.next() });
    w.light(own, 0, -176, s0 + 128, 26, 1, 128, L, 3.4); w.light(own, -52, -172, s0 + 128, 2, 1, 128, L, 5); w.light(own, 52, -172, s0 + 128, 2, 1, 128, L, 5);
    for (let i = 0; i < 3; i++) w.shaft(own, r.range(-40, 40), -172, s0 + r.range(0, 256), r.range(-20, 20), 150, 0, 22, 60, L, 0.045);
  },

  // Furnaces and turbines around a channel of molten metal.
  foundry(w, own, r, s0, k) {
    const L = LAMPS[k], hot = [1, 0.32, 0.06];
    rails(w, own, r, s0, k, { gain: 7 });
    for (let i = 0; i < 8; i++) {
      const s = s0 + 16 + i * 32, big = i % 4 === 0, R = big ? 104 : 118;
      w.put(own, 'arch', { x: 0, y: 0, z: w.z(s), hx: R, hy: big ? 12 : 4, hz: big ? 8 : 3, layer: big ? LAYER.greeble : LAYER.rib, uv: 34, tint: T(r, 0.7, 1), bevel: -0.75, len: Math.PI + 1.5, seed: r.next() });
      if (big) w.put(own, 'arch', { x: 0, y: 0, z: w.z(s - 8.6), hx: 93.5, hy: 0.35, hz: 0.4, layer: -1, tint: hot, glow: 9, bevel: -0.7, len: Math.PI + 1.4 });
    }
    for (const m of [-1, 1]) {
      for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) { const a = m > 0 ? -0.55 + j * 0.46 : Math.PI + 0.55 - j * 0.46;
        w.put(own, 'box', { x: Math.cos(a) * 146, y: Math.sin(a) * 146, z: w.z(s0 + 21 + i * 42.6), hx: r.range(12, 24), hy: 31, hz: 20.5, rot: a, layer: r.weighted([[LAYER.pipes, 4], [LAYER.greeble, 4], [LAYER.rib, 3], [LAYER.windows, 1]]), uv: r.pick([46, 64]), tint: T(r, 0.6, 1.1), glow: 2.6, seed: r.next(), bevel: 1 }); }
      const s = s0 + r.range(50, 200), x = m * 98;       // furnace mouths
      w.put(own, 'cyl', { x, y: -34, z: w.z(s), hx: 22, hy: 9, hz: 22, q: qAxis(0, 0, 1, Math.PI / 2), layer: LAYER.rib, uv: 22, tint: T(r), seed: r.next() });
      w.put(own, 'cyl', { x: x - m * 5, y: -34, z: w.z(s), hx: 15, hy: 4.6, hz: 15, q: qAxis(0, 0, 1, Math.PI / 2), layer: -1, tint: hot, glow: 5 });
      w.shaft(own, x - m * 9, -34, s, -m * 76, 12, 0, 13, 30, hot, 0.16);
      for (let i = 0; i < 4; i++) w.put(own, 'cyl', { x: m * r.range(50, 84), y: r.range(44, 84), z: w.z(s0 + 128), hx: r.range(1, 4), hy: 128, hz: r.range(1, 4), q: ALONG_S, layer: LAYER.pipes, uv: 24, tint: T(r), seed: r.next() });
      w.put(own, 'box', { x: m * 62, y: -96, z: w.z(s0 + 128), hx: 26, hy: 16, hz: 127.5, layer: LAYER.hazard, uv: 40, tint: [0.6, 0.6, 0.6], seed: r.next(), bevel: 1.2 });
    }
    w.light(own, 0, -101, s0 + 128, 36, 1, 128, hot, 3.4);
    for (let i = 0; i < 5; i++) w.shaft(own, r.range(-28, 28), -99, s0 + r.range(0, 256), r.range(-14, 14), r.range(50, 90), 0, 18, 44, hot, 0.07);
    for (let i = 0; i < 16; i++) w.put(own, 'plain', { x: r.range(-34, 34), y: -100, z: w.z(s0 + r.range(0, 256)), hx: r.range(2, 9), hy: r.range(0.6, 1.4), hz: r.range(2, 9), layer: LAYER.rock, uv: 14, tint: [0.3, 0.26, 0.25], rot: 0, seed: r.next() });
  },

  // White void, black shelves. The floor is a mirror: everything on it is built twice.
  archive(w, own, r, s0, k) {
    const FLOOR = -52, both = (o) => { w.put(own, 'box', o); w.put(own, 'plain', { ...o, y: 2 * FLOOR - o.y, tint: o.tint.map((c) => c * 2.4 + 0.5), glow: 0.2, bevel: 0 }); };
    for (const m of [-1, 1]) for (let row = 0; row < 4; row++) for (let i = 0; i < 4 - (row > 1 ? 1 : 0); i++) {
      const step = row > 1 ? 85.33 : 64, hy = [62, 105, 170, 260][row] * r.range(0.8, 1.15);
      both({ x: m * (58 + row * 62 + (row ? r.range(-9, 9) : 0)), y: FLOOR + hy, z: w.z(s0 + (i + 0.5) * step), hx: 3.2 + row * 1.7, hy, hz: 15 + row * 5, layer: LAYER.mono, uv: 60 + row * 26, tint: [0.55, 0.56, 0.6], glow: row < 2 ? 1.1 : 0.4, seed: r.next(), bevel: 0.35 });
    }
    w.put(own, 'plain', { x: 0, y: FLOOR, z: w.z(s0 + 128), hx: 3, hy: 0.06, hz: 128, layer: -1, tint: [0.9, 0.02, 0.05], glow: 1.1 });
    for (let i = 0; i < 4; i++) for (const m of [-1, 1]) w.light(own, m * 14, FLOOR, s0 + i * 64 + 32, 8, 0.05, 0.35, [0.05, 0.05, 0.06], 1);
    if (r.chance(0.5)) { const s = s0 + r.range(60, 200), R = r.range(66, 84); w.put(own, 'arch', { x: 0, y: 0, z: w.z(s), hx: R, hy: 1.2, hz: 5, layer: LAYER.mono, uv: 60, tint: [0.5, 0.5, 0.54], bevel: 0, len: Math.PI * 2, seed: r.next() }); }
    for (let i = 0; i < 2; i++) { const x = r.sign() * r.range(90, 260), y = r.range(70, 200), a = r.range(4, 12); w.put(own, 'box', { x, y, z: w.z(s0 + r.range(0, 256)), hx: a, hy: a, hz: a, q: qAxis(r.range(-1, 1), 1, r.range(-1, 1), r.range(0, 3)), layer: LAYER.mono, uv: 40, tint: [0.55, 0.56, 0.6], seed: r.next(), bevel: 0.3 }); }
  },

  // The side of the ship is gone. Broken ribs on the right hand, a world on the left.
  breach(w, own, r, s0, k, n) {
    for (let i = 0; i < 4; i++) {
      const s = s0 + 32 + i * 64, full = r.range(0.7, 2.1), a0 = -r.range(0.5, 1.7);
      w.put(own, 'arch', { x: 0, y: 0, z: w.z(s), hx: 112, hy: 7, hz: 6, layer: LAYER.greeble, uv: 36, tint: T(r, 0.9, 1.1), bevel: a0, len: full - a0, seed: r.next() });
      w.put(own, 'arch', { x: 0, y: 0, z: w.z(s), hx: 103, hy: 1.6, hz: 9, layer: LAYER.rib, uv: 20, tint: T(r, 0.9, 1.1), bevel: a0 + 0.1, len: full - a0 - 0.3, seed: r.next() });
    }
    for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) {
      if (r.chance(0.3)) continue; const a = -0.95 + j * 0.45 + r.range(-0.04, 0.04);
      w.put(own, 'box', { x: Math.cos(a) * 144, y: Math.sin(a) * 144, z: w.z(s0 + 21 + i * 42.6), hx: r.range(12, 26), hy: 31, hz: 20.8, q: qMul(qAxis(0, 0, 1, a), qAxis(0, 1, 0, r.chance(0.2) ? r.range(-0.4, 0.4) : 0)), layer: r.weighted([[LAYER.panel, 5], [LAYER.greeble, 4], [LAYER.windows, 2], [LAYER.pipes, 1]]), uv: r.pick([46, 70]), tint: T(r, 0.8, 1.2), glow: r.chance(0.2) ? 2 : 0.05, seed: r.next(), bevel: 1 });
    }
    for (let i = 0; i < 15; i++) {                      // wreckage drifting outside
      const a = r.range(1.9, 5.0), R = r.range(60, 420), h = r.range(1, 9) * (R > 200 ? 3 : 1);
      if (r.chance(0.45)) w.put(own, 'rock', { x: Math.cos(a) * R, y: Math.sin(a) * R, z: w.z(s0 + r.range(0, 256)), hx: h, hy: h * r.range(0.6, 1), hz: h * r.range(0.7, 1.3), q: qAxis(r.range(-1, 1), 1, r.range(-1, 1), r.range(0, 6)), layer: LAYER.rock, uv: 20, tint: [0.8, 0.76, 0.72], seed: r.next() });
      else w.put(own, 'box', { x: Math.cos(a) * R, y: Math.sin(a) * R, z: w.z(s0 + r.range(0, 256)), hx: h * r.range(0.4, 2), hy: h * r.range(0.1, 0.6), hz: h * r.range(0.5, 2), q: qAxis(r.range(-1, 1), r.range(-1, 1), 1, r.range(0, 6)), layer: r.pick([LAYER.panel, LAYER.greeble, LAYER.rib]), uv: 26, tint: T(r, 0.8, 1.2), seed: r.next(), bevel: 0.3 });
    }
    if (n % 3 === 0) {                                  // another wreck, far off
      const x = -r.range(420, 640), y = r.range(-60, 220), q = qAxis(0.2, 1, 0.1, r.range(-0.7, 0.7));
      w.put(own, 'box', { x, y, z: w.z(s0 + 128), hx: 26, hy: 18, hz: 170, q, layer: LAYER.windows, uv: 90, glow: 2.5, seed: r.next(), bevel: 3 }); w.put(own, 'box', { x: x + 6, y: y + 24, z: w.z(s0 + 60), hx: 12, hy: 16, hz: 40, q, layer: LAYER.greeble, uv: 60, seed: r.next(), bevel: 2 });
    }
    for (let i = 0; i < 4; i++) w.light(own, 101.2, r.range(-30, 30), s0 + i * 64, 0.3, 3, 0.6, LAMPS[k], r.chance(0.6) ? 6 : 0.3);
  },

  // The drive: nested rings of light closing on the core.
  heart(w, own, r, s0, k) {
    const L = LAMPS[k], hot = [1, 0.2, 0.42];               // teal is kept for what kills
    rails(w, own, r, s0, k, { gain: 8, layer: LAYER.mono });
    for (let i = 0; i < 8; i++) {
      const s = s0 + 16 + i * 32, R = 70 + 26 * Math.abs(((i * 0.25 + 0.5) % 1) * 2 - 1), a = r.range(0, 6.28);
      w.put(own, 'arch', { x: 0, y: 0, z: w.z(s), hx: R + 8, hy: 7, hz: 4, layer: LAYER.mono, uv: 40, tint: T(r, 0.7, 0.9), bevel: 0, len: Math.PI * 2, glow: 0, seed: r.next() });
      w.put(own, 'arch', { x: 0, y: 0, z: w.z(s), hx: R - 0.4, hy: 0.4, hz: 0.7, layer: -1, tint: i % 2 ? L : hot, glow: i % 2 ? 2.2 : 4.5, bevel: a, len: r.range(1.2, 5.2) });
    }
    for (let i = 0; i < 12; i++) {
      const a = (i + 0.5) / 12 * Math.PI * 2, c = Math.cos(a), q = Math.sin(a);
      w.put(own, 'box', { x: c * 134, y: q * 134, z: w.z(s0 + 128), hx: 24, hy: 27, hz: 127, rot: a, layer: i % 3 === 0 ? LAYER.greeble : i % 3 === 1 ? LAYER.windows : LAYER.pipes, uv: 72, tint: T(r, 0.6, 1), glow: 4, seed: r.next(), bevel: 2 });
      w.light(own, c * 108, q * 108, s0 + 128, 0.4, 0.8, 128, i % 2 ? hot : L, 1.8, a);
    }
    for (let i = 0; i < 3; i++) { const a = r.range(0, 6.28), s = s0 + r.range(0, 256); w.shaft(own, Math.cos(a) * 100, Math.sin(a) * 100, s, -Math.cos(a) * 190, -Math.sin(a) * 190, 0, 2.5, 2.5, r.chance(0.5) ? hot : L, 0.5); }
  },
};
