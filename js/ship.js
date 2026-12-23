// The ship: hull geometry, paint, engines, wingtip ribbons, charge arcs and shield.
// Everything is built in code at load. Object space: +x right wing, +y up, nose towards -z. One unit is SCALE metres.
import * as THREE from '../vendor/three.module.min.js';
import { arcMaterial, U as SHARED } from './glsl.js';
import { Rng } from './rng.js';

const { sin, cos, abs, min, max, sign, PI, hypot, exp } = Math;
const mix = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => min(1, max(0, v));
const ease = (dt, tau) => 1 - exp(-dt / tau);   // share of the way to go this frame, whatever the frame rate

// ---------------------------------------------------------------- layout
export const SCALE = 0.83;                          // drawn a little larger than the collision box in config.js
// The bow: one long scimitar blade per side that carries the leading edge. It is the shape people remember,
// and the charge arcs crawl along it, so the shader needs the same curve (see BOW_GLSL).
const BOW = [[0.08, -1.60], [0.90, -1.22], [1.42, -0.24], [1.61, 1.04]];
const NACELLE_X = 0.60;
const NOZZLE_Z = 1.93;
export const TIP = { x: 1.62, y: 0, z: 1.80 };      // wingtip emitter, right side
const MAP = { x0: -1.8, z0: -2.55, w: 3.6, h: 4.65 }; // area covered by the painted texture

function bow(t) {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  const x = a * BOW[0][0] + b * BOW[1][0] + c * BOW[2][0] + d * BOW[3][0];
  const z = a * BOW[0][1] + b * BOW[1][1] + c * BOW[2][1] + d * BOW[3][1];
  const e = 3 * u * u, f = 6 * u * t, g = 3 * t * t;
  let tx = e * (BOW[1][0] - BOW[0][0]) + f * (BOW[2][0] - BOW[1][0]) + g * (BOW[3][0] - BOW[2][0]);
  let tz = e * (BOW[1][1] - BOW[0][1]) + f * (BOW[2][1] - BOW[1][1]) + g * (BOW[3][1] - BOW[2][1]);
  const l = hypot(tx, tz); tx /= l; tz /= l;
  // (nx, nz) points inwards and aft, across the slot
  return { x, z, tx, tz, nx: -tz, nz: tx, w: mix(0.15, 0.06, t) + 0.03 * sin(PI * t), h: mix(0.058, 0.024, t) };
}
const BOW_GLSL = /* glsl */`
  vec3 bowAt(float t){
    float u = 1.-t;
    vec2 p = u*u*u*vec2(${BOW[0].map((v) => v.toFixed(3))}) + 3.*u*u*t*vec2(${BOW[1].map((v) => v.toFixed(3))})
           + 3.*u*t*t*vec2(${BOW[2].map((v) => v.toFixed(3))}) + t*t*t*vec2(${BOW[3].map((v) => v.toFixed(3))});
    return vec3(p.x, 0., p.y);
  }`;

// ---------------------------------------------------------------- paint
// c: linear albedo, r: roughness, m: metal, p: how much of the painted texture shows, g: glow (0.5 engine, 1 emitter)
const WHITE = { c: [0.76, 0.715, 0.63], r: 0.30, m: 0, p: 1 };
const PALE = { c: [0.50, 0.49, 0.455], r: 0.40, m: 0.1, p: 1 };
const GRAPH = { c: [0.050, 0.054, 0.060], r: 0.42, m: 0.45, p: 0.35 };
const SLATE = { c: [0.115, 0.120, 0.128], r: 0.44, m: 0.45, p: 0.35 };
const DARK = { c: [0.012, 0.013, 0.015], r: 0.62, m: 0.1, p: 0 };
const STEEL = { c: [0.42, 0.40, 0.37], r: 0.27, m: 1, p: 0.15 };
const BURNT = { c: [0.20, 0.15, 0.125], r: 0.34, m: 1, p: 0.15 };
const GLASS = { c: [0.030, 0.036, 0.044], r: 0.04, m: 0.75, p: 0 };
const HEAT = { c: [0.05, 0.05, 0.05], r: 0.5, m: 0.6, p: 0, g: 0.5 };
const HOTVANE = { c: [0.10, 0.07, 0.06], r: 0.5, m: 0.8, p: 0, g: 0.2 };   // flame holders, red against the white
const LIGHT = { c: [0.3, 0.3, 0.3], r: 0.5, m: 0, p: 0, g: 1 };

// ---------------------------------------------------------------- geometry kit
// Builders return triangles [a, b, c, paint]. `paint` may be a function of (ring, side) for two-tone parts.
const pick = (paint, i, j) => (typeof paint === 'function' ? paint(i, j) : paint);

function loft(rings, paint, { capA = true, capB = true } = {}) {
  const out = [], n = rings[0].length;
  for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < n; j++) {
    const k = (j + 1) % n, p = pick(paint, i, j);
    if (!p) continue;
    out.push([rings[i][j], rings[i][k], rings[i + 1][k], p], [rings[i][j], rings[i + 1][k], rings[i + 1][j], p]);
  }
  const cap = (ring, flip, p) => {
    const c = [0, 1, 2].map((a) => ring.reduce((s, v) => s + v[a], 0) / n);
    for (let j = 0; j < n; j++) out.push(flip ? [c, ring[(j + 1) % n], ring[j], p] : [c, ring[j], ring[(j + 1) % n], p]);
  };
  if (capA) cap(rings[0], true, pick(paint, 0, 0));
  if (capB) cap(rings[rings.length - 1], false, pick(paint, rings.length - 2, 0));
  return out;
}

// Rounded rectangle (superellipse) in the x/y plane.
function oval(cx, cy, z, hw, hh, n, k, zf) {
  const r = [];
  for (let j = 0; j < k; j++) {
    const a = (j + 0.5) / k * 2 * PI, c = cos(a), s = sin(a);
    const x = hw * sign(c) * abs(c) ** (2 / n), y = hh * sign(s) * abs(s) ** (2 / n);
    r.push([cx + x, cy + y, z + (zf ? zf(x, y, j) : 0)]);
  }
  return r;
}

// Box with chamfered edges: the chamfers are what catches the light. `taper` shrinks the front end.
function box(cx, cy, cz, hx, hy, hz, paint, b = 0.008, taper = 1) {
  const small = hz < 0.045;                                    // too small for its end chamfers to be seen
  const ring = (z, e, s) => {
    const x = hx * s - e, y = hy * s - e, q = b;
    return [[x, -y + q], [x, y - q], [x - q, y], [-x + q, y], [-x, y - q], [-x, -y + q], [-x + q, -y], [x - q, -y]]
      .map((p) => [cx + p[0], cy + p[1], z]);
  };
  return loft(small ? [ring(cz - hz, 0, taper), ring(cz + hz, 0, 1)]
    : [ring(cz - hz, b, taper), ring(cz - hz + b, 0, taper), ring(cz + hz - b, 0, 1), ring(cz + hz, b, 1)], paint);
}

// Thin lifting surface: one closed profile per station. at(i) gives { p, side:[x,y,z] chord half vector, up:[..] }
const FOIL = [[-1, 0], [-0.95, 0.30], [-0.80, 0.68], [-0.45, 1], [0.25, 0.94], [0.80, 0.56], [1, 0.20],
  [1, -0.20], [0.80, -0.56], [0.25, -0.94], [-0.45, -1], [-0.80, -0.68], [-0.95, -0.30]];
function blade(stations, paint, foil = FOIL) {
  return loft(stations.map(({ p, side, up }) => foil.map(([u, v]) =>
    [0, 1, 2].map((a) => p[a] + side[a] * u + up[a] * v))), paint);
}

// Smooth curve through rows of numbers [key, a, b, ...]
function curve(rows, x) {
  let i = 0;
  while (i < rows.length - 2 && x > rows[i + 1][0]) i++;
  const p1 = rows[i], p2 = rows[i + 1], p0 = rows[max(0, i - 1)], p3 = rows[min(rows.length - 1, i + 2)];
  const h = p2[0] - p1[0], t = clamp01((x - p1[0]) / h), t2 = t * t, t3 = t2 * t;
  return p1.slice(1).map((_, a) => {
    a++;
    const m1 = (p2[a] - p0[a]) / (p2[0] - p0[0]) * h, m2 = (p3[a] - p1[a]) / (p3[0] - p1[0]) * h;
    return (2 * t3 - 3 * t2 + 1) * p1[a] + (t3 - 2 * t2 + t) * m1 + (3 * t2 - 2 * t3) * p2[a] + (t3 - t2) * m2;
  });
}
const steps = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => mix(a, b, i / n));

// Collects parts, gives them outward faces, split normals and a wreck piece number.
class Hull {
  constructor() { this.pos = []; this.nor = []; this.paint = []; this.piece = []; this.names = new Map(); }

  add(piece, tris, { mirror = false, inside = false } = {}) {
    // Closed parts: make sure faces point outwards, whatever order the rings came in.
    let vol = 0;
    const o = tris[0][0];
    for (const [a, b, c] of tris) {
      const ax = a[0] - o[0], ay = a[1] - o[1], az = a[2] - o[2], bx = b[0] - o[0], by = b[1] - o[1], bz = b[2] - o[2];
      const cx = c[0] - o[0], cy = c[1] - o[1], cz = c[2] - o[2];
      vol += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    }
    if ((vol < 0) !== inside) tris = tris.map(([a, b, c, p]) => [a, c, b, p]);
    this.#emit(piece, tris);
    if (mirror) {
      const m = (v) => [-v[0], v[1], v[2]];
      this.#emit(piece + '-', tris.map(([a, b, c, p]) => [m(a), m(c), m(b), p]));
    }
  }

  #emit(piece, tris) {
    if (!this.names.has(piece)) this.names.set(piece, this.names.size);
    const id = this.names.get(piece), key = (v) => (Math.round(v[0] * 4000) + 2e4) * 1.6e9 + (Math.round(v[1] * 4000) + 2e4) * 4e4 + Math.round(v[2] * 4000) + 2e4;
    const near = new Map(), fn = [];
    tris.forEach(([a, b, c], f) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      n.push(hypot(n[0], n[1], n[2]) || 1e-9);
      fn.push(n);
      for (const v of [a, b, c]) { const k = key(v); const l = near.get(k); if (l) l.push(f); else near.set(k, [f]); }
    });
    tris.forEach(([a, b, c, p], f) => {
      const n = fn[f];
      if (n[3] < 1e-8) return;                                  // collapsed face
      for (const v of [a, b, c]) {
        let x = 0, y = 0, z = 0;
        for (const g of near.get(key(v))) {                    // smooth across faces that meet at less than ~33 degrees
          const m = fn[g];
          if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] > 0.84 * n[3] * m[3]) { x += m[0]; y += m[1]; z += m[2]; }
        }
        const l = hypot(x, y, z) || 1;
        this.pos.push(v[0], v[1], v[2]); this.nor.push(x / l, y / l, z / l);
        this.paint.push(p); this.piece.push(id);
      }
    });
  }

  // Ambient occlusion from a coarse voxel copy of the hull: grounds every part in its neighbours.
  occlusion() {
    const C = 0.05, X = 74, Y = 22, Z = 98, x0 = -1.85, y0 = -0.55, z0 = -2.6, { pos, nor } = this;
    const vox = new Uint8Array(X * Y * Z);
    const at = (x, y, z) => {
      const i = (x - x0) / C | 0, j = (y - y0) / C | 0, k = (z - z0) / C | 0;
      return i < 0 || j < 0 || k < 0 || i >= X || j >= Y || k >= Z ? -1 : i + X * (j + Y * k);
    };
    for (let t = 0; t < pos.length; t += 9) {
      const e = max(hypot(pos[t] - pos[t + 3], pos[t + 1] - pos[t + 4], pos[t + 2] - pos[t + 5]), hypot(pos[t] - pos[t + 6], pos[t + 1] - pos[t + 7], pos[t + 2] - pos[t + 8]));
      const n = Math.ceil(e / C * 1.4) + 1;
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
        const b = i / n, c = j / n, a = 1 - b - c;
        const v = at(pos[t] * a + pos[t + 3] * b + pos[t + 6] * c, pos[t + 1] * a + pos[t + 4] * b + pos[t + 7] * c, pos[t + 2] * a + pos[t + 5] * b + pos[t + 8] * c);
        if (v >= 0) vox[v] = 1;
      }
    }
    const D = 26, R = [2.1, 3.1, 4.6, 7.0], dirs = new Float64Array(D * 3), ao = new Float32Array(pos.length / 3);
    for (let i = 0; i < D; i++) { const y = 1 - (i + 0.5) / D * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996; dirs[i * 3] = cos(a) * r; dirs[i * 3 + 1] = y; dirs[i * 3 + 2] = sin(a) * r; }
    for (let i = 0, q = 0; i < pos.length; i += 3, q++) {
      const nx = nor[i], ny = nor[i + 1], nz = nor[i + 2], px = (pos[i] - x0) / C, py = (pos[i + 1] - y0) / C, pz = (pos[i + 2] - z0) / C;
      let sum = 0, hit = 0;
      for (let d = 0; d < D * 3; d += 3) {
        const c = dirs[d] * nx + dirs[d + 1] * ny + dirs[d + 2] * nz;
        if (c < 0.12) continue;
        sum += c;
        for (let s = 0; s < 4; s++) {
          const x = px + dirs[d] * R[s] | 0, y = py + dirs[d + 1] * R[s] | 0, z = pz + dirs[d + 2] * R[s] | 0;
          if (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z) break;
          if (vox[x + X * (y + Y * z)]) { hit += c * (1 - s * 0.18); break; }
        }
      }
      ao[q] = max(0.12, 1 - 1.05 * hit / sum);
    }
    return ao;
  }

  geometry() {
    const n = this.paint.length, g = new THREE.BufferGeometry(), ao = this.occlusion();
    const col = new Uint8Array(n * 4), mat = new Uint8Array(n * 4), piece = new Float32Array(n * 4);
    const mid = Array.from({ length: this.names.size }, () => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) { const m = mid[this.piece[i]]; for (let a = 0; a < 3; a++) m[a] += this.pos[i * 3 + a]; m[3]++; }
    for (let i = 0; i < n; i++) {
      const p = this.paint[i], m = mid[this.piece[i]];
      for (let a = 0; a < 3; a++) { col[i * 4 + a] = Math.round(Math.sqrt(p.c[a]) * 255); piece[i * 4 + a] = m[a] / m[3]; }  // sqrt keeps dark tones precise
      col[i * 4 + 3] = p.p * 255;
      mat[i * 4] = p.r * 255; mat[i * 4 + 1] = p.m * 255; mat[i * 4 + 2] = (p.g || 0) * 255; mat[i * 4 + 3] = ao[i] * 255;
      piece[i * 4 + 3] = this.piece[i];
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aCol', new THREE.BufferAttribute(col, 4, true));
    g.setAttribute('aMat', new THREE.BufferAttribute(mat, 4, true));
    g.setAttribute('aPiece', new THREE.BufferAttribute(piece, 4));
    g.userData.pieces = this.names.size;
    return g;
  }
}

// ---------------------------------------------------------------- the design
// Fuselage stations: z, half width, height above and below the chine
const BODY = [
  [-2.44, 0.018, 0.012, 0.010], [-2.30, 0.060, 0.036, 0.026], [-2.00, 0.120, 0.070, 0.048], [-1.50, 0.195, 0.112, 0.075],
  [-0.90, 0.262, 0.150, 0.105], [-0.20, 0.300, 0.172, 0.128], [0.60, 0.300, 0.172, 0.130], [1.20, 0.262, 0.150, 0.118], [1.72, 0.200, 0.112, 0.092],
];
const bodyRing = (z, s = 1) => {
  const [w, t, b] = curve(BODY, z).map((v) => v * s);
  const half = [[0.44 * w, t], [0.80 * w, t * 0.66], [0.985 * w, t * 0.16], [w, t * 0.04], [0.985 * w, -b * 0.12], [0.70 * w, -b * 0.84], [0.36 * w, -b]];
  return [...half, ...half.map(([x, y]) => [-x, y]).reverse()].map(([x, y]) => [x, y, z]);
};
const bodyTop = (z) => curve(BODY, z)[1];

export function makeHullGeometry() {
  const H = new Hull(), rng = new Rng('arc-hull-7');

  // Fuselage in three lengths with real gaps between them
  const body = (name, a, b, n, paint) => H.add(name, loft([bodyRing(a, 0.94), ...steps(a + 0.006, b - 0.006, n).map((z) => bodyRing(z)), bodyRing(b, 0.94)], paint));
  const upper = (top, bottom) => (i, j) => (j >= 4 && j <= 8 ? bottom : top);
  body('nose', -2.44, -2.02, 6, upper(GRAPH, GRAPH));
  body('fore', -2.02, -0.62, 14, upper(WHITE, PALE));
  body('mid', -0.62, 0.86, 12, upper(WHITE, SLATE));
  body('tail', 0.86, 1.72, 8, upper(GRAPH, GRAPH));
  H.add('mid', loft([bodyRing(-2.05, 0.90), ...steps(-2.0, 1.6, 12).map((z) => bodyRing(z, 0.90)), bodyRing(1.7, 0.90)], DARK)); // seen in the gaps

  // Canopy: dark glass with a hoop and a sill
  const CAN = [[-1.36, 0.012, 0.004], [-1.22, 0.062, 0.040], [-0.95, 0.112, 0.092], [-0.60, 0.136, 0.132], [-0.25, 0.128, 0.138], [0.08, 0.095, 0.105]];
  const arch = (z, s, lift = 0) => {
    const [w, h] = curve(CAN, z), y = bodyTop(z) - 0.02, r = [];
    for (let j = 0; j <= 14; j++) { const a = j / 14 * PI; r.push([cos(a) * w * s, y + (0.02 + h * s) * sin(a) ** 0.86 + lift, z]); }
    return r;
  };
  H.add('canopy', loft(steps(-1.36, 0.08, 18).map((z) => arch(z, 1)), GLASS));
  H.add('canopy', loft([arch(-0.60, 1.0), arch(-0.595, 1.045), arch(-0.555, 1.045), arch(-0.55, 1.0)], GRAPH));
  H.add('canopy', loft([arch(0.00, 1.0), arch(0.01, 1.06), arch(0.10, 1.06), arch(0.11, 0.98)], GRAPH));
  for (const s of [1, -1]) H.add('canopy', loft(steps(-1.38, 0.06, 14).map((z) => {
    const w = curve(CAN, max(z, -1.36))[0] + 0.004, y = bodyTop(z) + 0.004;
    return [[w + 0.026, y - 0.02], [w + 0.022, y + 0.008], [w, y + 0.018], [w - 0.012, y - 0.02]].map((p) => [p[0] * s, p[1], z]);
  }), GRAPH));

  // Spine behind the canopy, stepping down to the fin
  const SPINE = [[0.10, 0.108, 0.268], [0.45, 0.100, 0.262], [0.95, 0.080, 0.236], [1.45, 0.055, 0.190], [1.80, 0.030, 0.140]];
  H.add('spine', loft(steps(0.10, 1.80, 14).map((z) => {
    const [w, t] = curve(SPINE, z), y = 0.09;
    return [[w * 1.5, y], [w * 1.12, t * 0.80], [w * 0.62, t], [-w * 0.62, t], [-w * 1.12, t * 0.80], [-w * 1.5, y]].map((p) => [p[0], p[1], z]);
  }), (i, j) => (i > 9 ? GRAPH : WHITE)));
  for (let i = 0; i < 5; i++) H.add('spine', box(0, 0.262 - i * 0.004, 0.30 + i * 0.052, 0.052, 0.012, 0.013, GRAPH, 0.004));

  // Dorsal fin and twin ventral keels: the only things that tell top from bottom
  const fin = (x, y0, y1, za, zb, zc, zd, t, lean, paint) => blade(steps(0, 1, 5).map((k) => ({
    p: [x + lean * k, mix(y0, y1, k), mix((za + zb) / 2, (zc + zd) / 2, k)],
    side: [0, 0, mix(zb - za, zd - zc, k) / 2], up: [mix(t, t * 0.45, k), 0, 0],
  })), paint);
  H.add('fin', fin(0, 0.12, 0.365, 0.72, 1.70, 1.44, 1.90, 0.022, 0, WHITE));
  H.add('keel', fin(0.17, -0.09, -0.285, 0.40, 1.42, 0.95, 1.52, 0.018, 0.05, GRAPH), { mirror: true });

  // Bow blades
  const bowFoil = [[-1, 0], [-0.86, 0.34], [-0.55, 0.86], [-0.15, 1], [0.62, 0.92], [0.92, 0.62], [1, 0.25], [1, -0.25], [0.92, -0.62], [0.62, -0.92], [-0.15, -1], [-0.55, -0.86], [-0.86, -0.34]];
  const bowPart = (a, b, n) => blade(steps(a, b, n).map((t) => {
    const q = bow(t);
    return { p: [q.x, 0, q.z], side: [q.nx * q.w, 0, q.nz * q.w], up: [0, q.h, 0] };
  }), (i, j) => (j === 0 || j === 12 || j === 6 ? GRAPH : j > 6 ? PALE : WHITE), bowFoil);
  H.add('bowIn', bowPart(0, 0.52, 18), { mirror: true });
  H.add('bowOut', bowPart(0.525, 1, 18), { mirror: true });

  // Main wing panel follows the inner edge of the bow across the slot; elevon behind it
  const trail = (x) => 1.17 + 0.42 * clamp01((x - 0.8) / 0.75) ** 1.7;
  const panel = [], flap = [];
  for (const t of steps(0.355, 0.905, 14)) {
    const q = bow(t), gap = q.w + mix(0.085, 0.045, t), x = q.x + q.nx * gap, z0 = q.z + q.nz * gap, z1 = trail(x) - 0.235;
    const k = clamp01((x - 0.7) / 0.8), th = mix(0.062, 0.022, k);
    if (z1 - z0 > 0.02) panel.push({ p: [x, 0, (z0 + z1) / 2], side: [0, 0, (z1 - z0) / 2], up: [0, th, 0] });
  }
  for (const x of steps(0.86, 1.535, 8)) {
    const k = clamp01((x - 0.7) / 0.8), z1 = trail(x), c = mix(0.215, 0.15, k);
    flap.push({ p: [x, 0, z1 - c / 2], side: [0, 0, c / 2], up: [0, mix(0.036, 0.014, k), 0] });
  }
  H.add('wing', blade(panel, (i, j) => (j === 0 || j === 12 || j === 5 || j === 6 || j === 7 ? GRAPH : j > 6 ? PALE : WHITE)), { mirror: true });
  // A thin light along the trailing edge: seen from straight behind it draws the wing as one line, so roll always reads
  H.add('elevon', blade(flap.map(({ p, side }) => ({ p: [p[0], 0, p[2] + side[2] + 0.004], side: [0, 0, 0.007], up: [0, 0.006, 0] })), LIGHT, [[-1, 1], [-1, -1], [1, -1], [1, 1]]), { mirror: true });
  H.add('elevon', blade(flap, (i, j) => (i === 0 || i === 7 ? GRAPH : j > 6 ? GRAPH : SLATE)), { mirror: true });
  H.add('wing', loft(steps(0.80, 1.50, 5).map((x) => oval(0, 0, 0, 0.018, 0.018, 2, 8).map((p) => [x, p[1], trail(x) - 0.225 + p[0]])), STEEL), { mirror: true });

  // Struts across the slot, with arc studs beside them
  for (const t of [0.40, 0.56, 0.72, 0.86]) {
    const q = bow(t), L = 0.10, s = 0.016;
    const c = [q.x + q.nx * (q.w + 0.03), 0, q.z + q.nz * (q.w + 0.03)];
    const ring = (d) => [[1, 0], [0.6, 1], [-0.6, 1], [-1, 0], [-0.6, -1], [0.6, -1]].map(([a, b]) => [c[0] + q.nx * d + q.tx * a * s, b * mix(0.020, 0.012, t), c[2] + q.nz * d + q.tz * a * s]);
    H.add('wing', loft([ring(-L), ring(L)], STEEL), { mirror: true });
    H.add('bowOut', box(q.x + q.nx * q.w * 0.55, q.h * 0.86, q.z + q.nz * q.w * 0.55, 0.014, 0.010, 0.014, LIGHT, 0.004), { mirror: true });
  }

  // Wingtip pod with the ribbon emitter, and a small end plate
  const POD = [[0.62, 0.006, 0.006], [0.78, 0.028, 0.026], [1.05, 0.044, 0.040], [1.45, 0.046, 0.042], [1.68, 0.036, 0.034], [1.76, 0.030, 0.028]];
  H.add('pod', loft(steps(0.62, 1.76, 14).map((z) => { const [w, h] = curve(POD, z); return oval(TIP.x, 0, z, w, h, 2.6, 14); }), (i) => (i === 9 || i > 11 ? GRAPH : i < 2 ? STEEL : WHITE)), { mirror: true });
  H.add('pod', loft([oval(TIP.x, 0, 1.755, 0.024, 0.022, 2.4, 12), oval(TIP.x, 0, 1.80, 0.017, 0.015, 2.4, 12)], LIGHT), { mirror: true });
  H.add('pod', fin(TIP.x, 0.02, 0.150, 1.02, 1.56, 1.36, 1.70, 0.013, 0.02, WHITE), { mirror: true });
  H.add('pod', fin(TIP.x, -0.02, -0.125, 1.08, 1.54, 1.36, 1.66, 0.013, 0.02, GRAPH), { mirror: true });

  // Engines: flat rounded nacelles, raked intakes, notched nozzles
  const X = NACELLE_X, K = 28, N = 3.3, Y = -0.004;
  const NAC = [[-0.66, 0.196, 0.118], [-0.62, 0.212, 0.132], [-0.40, 0.228, 0.152], [0.10, 0.236, 0.166], [0.70, 0.232, 0.166], [1.20, 0.220, 0.154]];
  const rake = (z) => (x, y) => -y * 0.75 * clamp01((-0.1 - z) / 0.56) ** 1.4;
  const nac = (z, s = 1) => { const [w, h] = curve(NAC, z); return oval(X, Y, z, w * s, h * s, N, K, rake(z)); };
  const underside = (j) => j >= K / 2 + 2 && j < K - 2;
  H.add('cowl', loft([oval(X, Y, -0.655, 0.183, 0.106, N, K, rake(-0.66)), ...steps(-0.66, -0.36, 5).map((z) => nac(z))], (i, j) => (i < 2 ? STEEL : underside(j) ? PALE : WHITE), { capA: false }), { mirror: true });
  H.add('nacelle', loft([nac(-0.36, 0.96), ...steps(-0.35, 1.19, 16).map((z) => nac(z)), nac(1.20, 0.95)], (i, j) => (i === 0 || i === 17 ? DARK : underside(j) ? PALE : WHITE)), { mirror: true });
  H.add('cowl', loft([oval(X, Y, -0.655, 0.183, 0.106, N, K, rake(-0.66)), oval(X, Y, -0.45, 0.176, 0.104, N, K, rake(-0.45)), oval(X, Y, -0.12, 0.165, 0.110, N, K)], DARK, { capA: false }), { mirror: true, inside: true });
  for (let i = 0; i < 9; i++) {                                 // guide vanes inside the intake
    const x = X - 0.14 + i * 0.035;
    H.add('cowl', box(x, Y, -0.36, 0.004, 0.105, 0.10, SLATE, 0.002), { mirror: true });
  }
  // Exposed hot section with ribs
  const ribs = [];
  for (let i = 0; i <= 5; i++) { const z = 1.19 + i * 0.068; ribs.push(oval(X, Y, z, 0.196, 0.130, N, K), oval(X, Y, z + 0.012, 0.210, 0.143, N, K), oval(X, Y, z + 0.034, 0.210, 0.143, N, K), oval(X, Y, z + 0.046, 0.196, 0.130, N, K)); }
  H.add('nozzle', loft(ribs, (i) => (i % 4 === 3 ? DARK : i > 15 ? BURNT : GRAPH)), { mirror: true });
  const notch = (d) => (x, y, j) => -d * abs(((j + 0.5) % 4) - 2) / 2;
  H.add('nozzle', loft([
    oval(X, Y, 1.56, 0.200, 0.134, N, K), oval(X, Y, 1.59, 0.214, 0.142, N, K), oval(X, Y, 1.70, 0.212, 0.136, N, K), oval(X, Y, 1.71, 0.205, 0.130, N, K),
    oval(X, Y, NOZZLE_Z, 0.186, 0.106, N, K, notch(0.05)), oval(X, Y, NOZZLE_Z + 0.004, 0.176, 0.097, N, K, notch(0.05)),
    oval(X, Y, 1.80, 0.176, 0.098, N, K), oval(X, Y, 1.62, 0.160, 0.088, N, K),
  ], (i, j) => (i > 4 ? HEAT : i === 3 ? (j % 4 < 2 ? BURNT : STEEL) : i === 4 ? STEEL : BURNT)), { mirror: true });

  for (const x of [-0.062, 0.062]) H.add('nozzle', box(X + x, Y, 1.70, 0.005, 0.092, 0.040, HOTVANE, 0.002), { mirror: true });

  // Bridge between hull and engines, then small machinery on it
  H.add('bridge', box(0.33, 0, 0.55, 0.10, 0.075, 0.95, GRAPH, 0.02, 0.8), { mirror: true });
  H.add('bridge', box(0.80, 0, 0.42, 0.06, 0.05, 0.62, GRAPH, 0.012), { mirror: true });
  const pipe = (piece, x, y, za, zb, r, paint) => H.add(piece, loft([oval(x, y, za, r * 0.6, r * 0.6, 2, 8), ...steps(za + r, zb - r, 3).map((z) => oval(x, y, z, r, r, 2, 8)), oval(x, y, zb, r * 0.6, r * 0.6, 2, 8)], paint), { mirror: true });
  pipe('bridge', 0.335, 0.092, -0.12, 1.30, 0.014, STEEL);
  pipe('bridge', 0.360, 0.080, 0.10, 1.45, 0.010, BURNT);
  pipe('bridge', 0.335, -0.092, -0.05, 1.35, 0.016, STEEL);
  for (const top of [1, -1]) for (let i = 0; i < 15; i++) {
    const z = -0.18 + i * 0.105 + rng.range(-0.01, 0.01), h = rng.range(0.010, 0.028);
    H.add('bridge', box(rng.range(0.325, 0.350), top * (0.074 + h * 0.6), z, rng.range(0.018, 0.034), h, rng.range(0.018, 0.042), rng.pick([GRAPH, SLATE, SLATE, STEEL]), 0.005), { mirror: true });
  }
  // Louvres let into the top of each nacelle, a hatch and two sensor blisters
  for (let i = 0; i < 6; i++) H.add('nacelle', box(X, 0.156, 0.66 + i * 0.062, 0.095, 0.014, 0.016, GRAPH, 0.005), { mirror: true });
  H.add('nacelle', box(X, 0.160, -0.02, 0.075, 0.010, 0.17, PALE, 0.006, 0.8), { mirror: true });
  H.add('nacelle', box(X, -0.166, 0.30, 0.080, 0.010, 0.30, GRAPH, 0.006, 0.8), { mirror: true });
  H.add('nacelle', box(X + 0.10, -0.160, 0.86, 0.030, 0.016, 0.06, SLATE, 0.006), { mirror: true });
  H.add('fore', box(0.115, 0.062, -1.72, 0.018, 0.010, 0.050, GRAPH, 0.004), { mirror: true });
  // Belly: radiator slats and a long skid
  for (let i = 0; i < 9; i++) H.add('mid', box(0, -0.130, -0.42 + i * 0.075, 0.085, 0.010, 0.020, i % 3 ? GRAPH : STEEL, 0.004));
  H.add('fore', box(0, -0.088, -1.10, 0.040, 0.020, 0.34, GRAPH, 0.010, 0.4));
  // Tail block between the nozzles, with a thin formation light
  H.add('tail', box(0, 0.012, 1.745, 0.150, 0.062, 0.05, SLATE, 0.012));
  H.add('tail', box(0, 0.012, 1.800, 0.105, 0.008, 0.008, LIGHT, 0.003));

  return H.geometry();
}

// ---------------------------------------------------------------- painted texture
// Left half: seen from above. Right half: from below. R: tone (0.8 = clean paint), G: roughness shift, B: orange mask.
function paintTexture() {
  const S = 1024, cv = document.createElement('canvas');
  cv.width = S * 2; cv.height = S;
  const g = cv.getContext('2d'), rng = new Rng('arc-paint-3');
  const CLEAN = 'rgb(204,128,0)', LINE = 'rgb(46,190,0)', EDGE = 'rgb(248,100,0)', ORANGE = 'rgb(204,118,255)', INK = 'rgb(30,150,0)';
  const both = (fn) => { for (const s of [1, -1]) { g.save(); g.scale(s, 1); fn(s); g.restore(); } };
  const path = (pts, close) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); if (close) g.closePath(); };
  const fill = (pts, style, a = 1) => { g.globalAlpha = a; g.fillStyle = style; path(pts, true); g.fill(); g.globalAlpha = 1; };
  // A panel gap: dark line with a lit lip on its aft side, so it reads as a step and not as ink.
  const seam = (pts, w = 0.010) => {
    g.lineJoin = 'round';
    g.save(); g.translate(0, w * 0.8); g.globalAlpha = 0.7; g.strokeStyle = EDGE; g.lineWidth = w; path(pts); g.stroke(); g.restore();
    g.strokeStyle = LINE; g.lineWidth = w; path(pts); g.stroke();
  };
  const rect = (x, z, w, h) => [[x, z], [x + w, z], [x + w, z + h], [x, z + h], [x, z]];
  const bowLine = (t, k) => { const q = bow(t); return [q.x + q.nx * q.w * k, q.z + q.nz * q.w * k]; };

  for (let side = 0; side < 2; side++) {
    g.setTransform(S / MAP.w, 0, 0, S / MAP.h, S * side + (0 - MAP.x0) / MAP.w * S, (0 - MAP.z0) / MAP.h * S);
    g.save(); g.beginPath(); g.rect(MAP.x0, MAP.z0, MAP.w, MAP.h); g.clip();
    g.fillStyle = CLEAN; g.fillRect(MAP.x0, MAP.z0, MAP.w, MAP.h);
    // Panels that were painted on different days
    for (let i = 0; i < 90; i++) {
      const w = rng.range(0.08, 0.42), h = rng.range(0.08, 0.5), v = rng.chance(0.5) ? 168 : 222;
      fill(rect(rng.range(-1.7, 1.6), rng.range(-2.4, 1.9), w, h), `rgb(${v},${rng.int(96, 176)},0)`, rng.range(0.10, 0.34));
    }
    // The one marking: a signal-orange slash over the right wing, through bow and slot. On both faces, because
    // the ship spends half its life on its back.
    fill([[1.02, -1.4], [1.30, -1.4], [1.30, 1.7], [1.02, 1.7]], ORANGE);
    fill([[1.345, -1.4], [1.375, -1.4], [1.375, 1.7], [1.345, 1.7]], ORANGE);
    if (side === 0) {
      fill([[-0.030, 0.98], [0.030, 0.98], [0.030, 2.0], [-0.030, 2.0]], ORANGE);
      // Number and stencils on the left
      g.fillStyle = INK; g.textAlign = 'center'; g.textBaseline = 'middle';
      const text = (s, x, z, size, rot = 0, a = 1) => { g.save(); g.translate(x, z); g.rotate(rot); g.scale(0.01, 0.01); g.globalAlpha = a; g.font = `800 ${size * 100}px "Arial Narrow", Arial, sans-serif`; g.fillText(s, 0, 0); g.restore(); };
      text('07', -1.115, 0.66, 0.36);
      text('ARC', -NACELLE_X, 0.42, 0.135, 0, 0.85);
      text('ARC', NACELLE_X, 0.42, 0.135, 0, 0.85);
      text('NO STEP', -1.10, 0.86, 0.045, 0, 0.8);
      text('NO STEP', 1.16, 0.86, 0.045, 0, 0.8);
      text('INTAKE', NACELLE_X, -0.40, 0.040, 0, 0.7); text('INTAKE', -NACELLE_X, -0.40, 0.040, 0, 0.7);
    }
    both(() => {
      // Fuselage
      for (const z of [-1.72, -1.18, -0.40, 0.18, 0.62]) seam([[0, z], [0.20, z + 0.05], [0.40, z + 0.05]]);
      seam([[0.155, -1.62], [0.205, -0.7], [0.225, 0.2], [0.215, 0.8]], 0.008);
      seam(rect(0.12, -1.02, 0.09, 0.16), 0.006);
      // Nacelle: hoops, long seams, access doors
      for (const z of [-0.13, 0.20, 0.60, 1.06]) seam([[0.36, z], [0.84, z]]);
      seam([[NACELLE_X - 0.14, -0.35], [NACELLE_X - 0.14, 1.2]], 0.008); seam([[NACELLE_X + 0.14, -0.35], [NACELLE_X + 0.14, 1.2]], 0.008);
      seam(rect(NACELLE_X + 0.155, 0.26, 0.06, 0.26), 0.006); seam(rect(NACELLE_X - 0.10, 0.245, 0.20, 0.09), 0.006);
      // Wing: ribs parallel to the flight path, one spar, two doors
      for (const x of [0.98, 1.20, 1.40]) seam([[x, -0.6], [x, 1.6]]);
      seam([[0.80, 0.28], [1.14, 0.60], [1.50, 1.16]]);
      seam(rect(1.04, 0.70, 0.11, 0.14), 0.006);
      seam(rect(0.87, 0.52, 0.08, 0.26), 0.006);
      // Bow: splits across the blade and a seam along it
      for (const t of [0.13, 0.27, 0.40, 0.66, 0.80, 0.92]) seam([bowLine(t, -1.3), bowLine(t, 1.3)]);
      seam(steps(0.03, 0.99, 30).map((t) => bowLine(t, -0.30)), 0.007);
      g.fillStyle = LINE;                                      // fasteners
      for (let i = 0; i < 60; i++) { const [x, z] = bowLine(0.02 + i / 61, 0.74); g.fillRect(x - 0.005, z - 0.005, 0.010, 0.010); }
      for (let i = 0; i < 34; i++) for (const x of [NACELLE_X - 0.165, NACELLE_X + 0.115]) g.fillRect(x, -0.3 + i * 0.044, 0.008, 0.009);
      for (let i = 0; i < 26; i++) for (const x of [1.005, 1.225]) g.fillRect(x, 0.2 + i * 0.044, 0.008, 0.009);
    });
    // Soot behind the vents and streaks pulled back by the air
    for (let i = 0; i < 260; i++) {
      const x = rng.range(-1.65, 1.65), z = rng.range(-1.9, 1.5), l = rng.range(0.08, 0.5), gr = g.createLinearGradient(0, z, 0, z + l);
      gr.addColorStop(0, `rgba(70,190,0,${rng.range(0.10, 0.34)})`); gr.addColorStop(1, 'rgba(70,190,0,0)');
      g.fillStyle = gr; g.fillRect(x, z, rng.range(0.003, 0.012), l);
    }
    both(() => {
      const gr = g.createLinearGradient(0, 0.85, 0, 1.25);
      gr.addColorStop(0, 'rgba(40,200,0,0)'); gr.addColorStop(1, 'rgba(40,200,0,0.6)');
      g.fillStyle = gr; g.fillRect(NACELLE_X - 0.24, 0.85, 0.48, 0.4);
    });
    g.restore();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace; t.flipY = false; t.anisotropy = 8;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  return t;
}

// ---------------------------------------------------------------- hull material
const HULL_VERT = /* glsl */`
  in vec3 position, normal; in vec4 aCol, aMat, aPiece;
  uniform float uBreak; uniform vec3 uKick;
  out vec3 vP, vNo, vN, vW; out vec4 vCol, vMat; flat out float vSeed;
  vec3 turn(vec3 v, vec3 k, float a){ float c = cos(a), s = sin(a); return v*c + cross(k,v)*s + k*dot(k,v)*(1.-c); }
  void main(){
    vec3 p = position, n = normal;
    vP = p; vNo = n; vCol = aCol; vMat = aMat; vSeed = aPiece.w;
    if (uBreak >= 0.) {                       // each piece leaves on its own path and tumbles about its own centre
      vec3 r = hash33(vec3(aPiece.w*1.7 + 3., aPiece.w*.9 + 11., 5.)), q = hash33(r*91. + 2.);
      vec3 dir = normalize(aPiece.xyz*vec3(1.,2.4,.55) + (r - .5)*vec3(1.3,1.7,1.5));
      float d = (1. - exp(-1.5*uBreak))/1.5;
      vec3 k = normalize(q - .5 + vec3(.001));
      float a = mix(2.5, 9., r.y)*(1. - exp(-.8*uBreak))/.8*(q.x < .5 ? -1. : 1.);
      p = turn(p - aPiece.xyz, k, a) + aPiece.xyz + dir*mix(3.5, 13., r.z*r.z)*d + uKick*d*mix(.3, 1., r.x);
      n = turn(n, k, a);
    }
    vec4 w = modelMatrix*vec4(p, 1.);
    vW = w.xyz; vN = mat3(modelMatrix)*n;
    gl_Position = projectionMatrix*viewMatrix*vec4(arcBend(w.xyz), 1.);
  }`;

const HULL_FRAG = /* glsl */`
  in vec3 vP, vNo, vN, vW; in vec4 vCol, vMat; flat in float vSeed;
  uniform sampler2D uPaint;
  uniform float uT, uThrust, uCough, uCharge, uShield, uPhase, uBreak;
  // Soft light from a small lamp fixed to the ship (object space).
  float near(vec3 c, vec3 n, float k){ vec3 l = c - vP; float d2 = dot(l,l); return max(dot(n,l)/sqrt(d2) + .15, 0.)/(d2*k + .06); }
  float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(hash21(i), hash21(i+vec2(1,0)), f.x), mix(hash21(i+vec2(0,1)), hash21(i+vec2(1,1)), f.x), f.y); }
  void main(){
    vec3 V = normalize(cameraPosition - vW), N = normalize(vN), No = normalize(vNo);
    float inside = gl_FrontFacing ? 0. : 1.;
    if (inside > .5) N = -N;

    vec2 p = vec2((vP.x - (${MAP.x0.toFixed(2)}))/${MAP.w.toFixed(2)}, (vP.z - (${MAP.z0.toFixed(2)}))/${MAP.h.toFixed(2)});
    vec2 hx = dFdx(p)*vec2(.5,1.), hy = dFdy(p)*vec2(.5,1.);
    vec3 tx = textureGrad(uPaint, vec2(p.x*.5 + (No.y < 0. ? .5 : 0.), p.y), hx, hy).rgb;
    float show = vCol.a;
    vec3 alb = vCol.rgb*vCol.rgb;
    float white = smoothstep(.8, .95, show);
    alb = mix(alb, vec3(.94,.115,.012), tx.b*white);
    alb *= mix(1., tx.r*1.25, mix(.35, 1., show)*step(.01, show));
    float rough = clamp(vMat.r + (tx.g - .5)*.55*show, .04, 1.), metal = vMat.g*(1. - tx.b*white), ao = vMat.a;
    float heat = vMat.b;

    if (uBreak >= 0.) { float soot = n2(vP.xz*2.6 + vSeed)*.7 + n2(vP.xz*9.)*.3; alb *= mix(1., .10, smoothstep(.38, .66, soot)); rough = mix(rough, .8, .5); }
    if (inside > .5) { alb = vec3(.02); rough = .8; metal = 0.; ao = .5; }

    vec3 c = arcShade(vW, N, V, alb, rough, metal, ao);
    c += alb*ao*vec3(.085,.10,.125)*max(dot(N, V), 0.);          // a little fill from the camera: the hull must never vanish

    // Light the ship makes itself: engines wash the tail, emitters the wingtips, charge the bow.
    vec3 m = vec3(abs(vP.x), vP.yz), nm = vec3(vP.x < 0. ? -No.x : No.x, No.yz);
    vec3 blue = vec3(.30,.58,1.);
    float live = uBreak >= 0. ? 0. : 1.;
    c += alb*ao*blue*live*(near(vec3(${NACELLE_X.toFixed(2)},0.,2.25), nm, 9.)*.22*uThrust + near(vec3(${TIP.x.toFixed(2)},0.,2.0), nm, 40.)*.05);
    c += alb*ao*vec3(1.,.62,.36)*live*uBoost*(1. - uCough)*near(vec3(${NACELLE_X.toFixed(2)},0.,2.6), nm, 4.)*.5;
    // The fire behind: it licks at everything that faces it.
    if (uFire > .001) {
      float lick = .62 + .38*n2(vP.xz*vec2(1.7, 1.1) + vec2(0., uT*7.)), f = uFire*uFire*(3. - 2.*uFire);
      c += (alb*(1. - .6*metal) + .04)*ao*vec3(3.4,1.15,.24)*f*lick*(max(N.z*.85 + .15, 0.) + .30*max(-N.y, 0.));
    }
    float glim = uCharge*(.45 + .55*hash11(floor(uT*19.) + floor(m.z*3.))) + uShield*1.3;
    c += alb*blue*live*glim*.55*smoothstep(.35, 1.5, m.x)*ao;

    if (heat > .25 && heat < .75) {             // nozzle throat: white-hot deep inside, red at the lip
      float deep = smoothstep(${(NOZZLE_Z - 0.01).toFixed(2)}, 1.66, vP.z), wob = .85 + .15*n2(vec2(vP.x*30., uT*24.));
      vec3 hot = mix(vec3(1.5,.42,.10), vec3(4.6,5.4,7.0), smoothstep(.1, .8, deep));
      c += hot*(.05 + .95*smoothstep(0., .85, deep))*(mix(.45, 1.15, uThrust) + .9*uBoost)*(1. - .8*uCough)*wob*live;
    }
    else if (heat > .1 && heat < .25) c += vec3(2.6,1.05,.42)*mix(.4, 1.1, uThrust)*live;
    if (heat > .75) c += vec3(1.5,2.9,4.6)*(m.x > 1.58 ? 1.6 : .7 + .8*uShield)*live;

    // Break-up: torn edges glow and cool, cut interiors stay lit for longer.
    if (uBreak >= 0.) {
      float e = n2(vP.xz*vec2(11.,8.) + vP.y*9. + vSeed*7.), crack = smoothstep(.13, .02, abs(e - .5))*n2(vP.xz*4. + vSeed), cool = exp(-uBreak*1.3);
      vec3 ember = mix(vec3(1.6,.16,.01), vec3(7.,3.2,1.1), cool*cool);
      c += ember*(inside*(.35 + e)*1.5 + crack*crack*1.6)*cool;
    }
    // Phase noise while invulnerable: slices of the hull drop out and their edges burn blue.
    if (uPhase > .001) {
      float f = floor(uT*28.), band = n2(vec2(vP.z*9. + f*3.7, vP.x*1.6 + f*1.3)), cut = uPhase*.50;
      if (band < cut) discard;
      c = mix(c, c*vec3(.55,.85,1.25) + vec3(.02,.06,.12), uPhase);
      c += vec3(.5,1.5,3.6)*smoothstep(cut + .07, cut, band)*uPhase;
      c += vec3(.25,.7,1.6)*pow(max(1. - max(dot(N,V), 0.), 0.), 3.)*uPhase;
    }
    outColor = vec4(min(c, vec3(12.)), 1.);
  }`;

// ---------------------------------------------------------------- engine plumes
// Unit tubes along +z. The shader treats them as glowing gas: brighter where the view passes through more of it.
function plumeGeometry() {
  const p = [], idx = [], R = 18, K = 20;
  for (const s of [1, -1]) {
    const o = p.length / 4;
    for (let i = 0; i <= R; i++) for (let j = 0; j <= K; j++) p.push(j / K * 2 * PI, 0, i / R, s);
    for (let i = 0; i < R; i++) for (let j = 0; j < K; j++) { const a = o + i * (K + 1) + j, b = a + K + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('aTube', new THREE.Float32BufferAttribute(p, 4));
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p.length / 4 * 3), 3));
  g.setIndex(idx);
  return g;
}
const PLUME_VERT = /* glsl */`
  in vec4 aTube; uniform float uThrust, uT, uCough;
  out vec3 vN, vW; out float vT, vS, vL; flat out vec3 vAxis;
  void main(){
    float hot = uBoost*uBoost*(3. - 2.*uBoost), wave = hash11(floor(uT*37.) + aTube.w*3.);
    float t = aTube.z, a = aTube.x, L = (mix(.9, 2.9, uThrust) + hot*(4.6 + .7*wave))*(1. - .85*uCough*step(.35, wave));
    vec2 e = vec2(cos(a), sin(a));
    float sw = 1. - .30*t - .52*t*t, puff = 1. + .10*sin(min(t*L*5., 9.) + 1.2)*(1.-t);
    sw = mix(sw, (1. + 1.1*sqrt(t)*(1. - t))*(1. - .75*t*t), hot); vL = L;
    vec2 half_ = vec2(.165, .088)*sw*puff;
    half_ = mix(half_, vec2(length(half_)*.55), t*.6);
    vec3 p = vec3(e*half_, ${(NOZZLE_Z - 0.16).toFixed(2)} + t*L);
    p.x += ${NACELLE_X.toFixed(2)}*aTube.w;
    vT = t; vS = aTube.w; vAxis = normalize(mat3(modelMatrix)*vec3(0.,0.,1.));
    vN = mat3(modelMatrix)*normalize(vec3(e/half_, .0));
    vec4 w = modelMatrix*vec4(p, 1.); vW = w.xyz;
    gl_Position = projectionMatrix*viewMatrix*vec4(arcBend(w.xyz), 1.);
  }`;
const PLUME_FRAG = /* glsl */`
  in vec3 vN, vW; in float vT, vS, vL; flat in vec3 vAxis; uniform float uThrust, uT, uGlow, uCough;
  float n1(float x){ float i = floor(x), f = fract(x); f = f*f*(3.-2.*f); return mix(hash11(i), hash11(i+1.), f); }
  void main(){
    vec3 V = normalize(cameraPosition - vW);
    float k = abs(dot(normalize(vN), V)), thick = pow(k, 1.6);
    float z = vT*vL, hot = uBoost*uBoost*(3. - 2.*uBoost);
    float flick = .78 + .30*n1(z*3. - uT*46. + vS*9.) + .14*n1(uT*31. + vS*4.);
    float cells = 1. + .55*pow(max(.5 + .5*cos(z*9.5), 0.), 6.)*smoothstep(1., .1, vT);     // standing shock cells
    float fall = pow(max(1. - vT, 0.), 1.7);
    vec3 fringe = vec3(.05,.20,.85), core = vec3(1.5,2.1,3.0);
    vec3 c = mix(fringe, core, smoothstep(.55, 1., k)*fall)*thick*fall*flick*cells;
    if (hot > .001) {                          // lit: white at the throat, then gold, then a ragged red-orange tail
      float lick = n1(z*1.7 - uT*38. + vS*5.)*.6 + n1(z*4.1 - uT*61.)*.4, tail = pow(max(1. - vT, 0.), .85);
      float cone = pow(max(.5 + .5*cos(z*5.2 - .5), 0.), 9.)*smoothstep(.75, .05, vT);
      vec3 burn = mix(vec3(2.6,.62,.12), vec3(3.6,2.3,1.15), smoothstep(.75, .15, vT)); burn = mix(burn, vec3(3.6,4.2,5.6), smoothstep(.32, .0, vT));
      vec3 P = V - vAxis*dot(V, vAxis); float across = max(length(P), .3); k = abs(dot(normalize(vN), P/across)); thick = k*k/across;    // looking along the flame there is more of it
      vec3 b = burn*(thick*.62 + .05)*tail*(.45 + .8*lick) + vec3(2.6,3.2,4.6)*cone*pow(k, 3.);
      c = mix(c, b, hot);
    }
    outColor = vec4(c*uGlow*mix(.55, 1.25, uThrust)*(1. - .7*uCough), 0.);
  }`;

// ---------------------------------------------------------------- ribbons
// History of both wingtips, newest first. The trail is squeezed along the flight path (`trailLength`): at real scale
// a spin would be stretched over a hundred metres and be far behind the camera before anybody saw the helix.
const TRAIL_N = 54, TRAIL_LIFE = 0.9, HIST = 10;
function ribbonGeometry() {
  const a = [], idx = [];
  for (let tip = 0; tip < 2; tip++) for (let layer = 0; layer < 2; layer++) {
    const o = a.length / 4;
    for (let i = 0; i < TRAIL_N; i++) a.push(i, tip, layer, 0, i, tip, layer, 1);
    for (let i = 0; i < TRAIL_N - 1; i++) { const q = o + i * 2; idx.push(q, q + 1, q + 2, q + 2, q + 1, q + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('aStrip', new THREE.Float32BufferAttribute(a, 4));
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(a.length / 4 * 3), 3));
  g.setIndex(idx);
  return g;
}
const RIBBON_VERT = /* glsl */`
  in vec4 aStrip; uniform vec4 uTrail[${TRAIL_N * 2}]; uniform float uFrac;
  out float vAge, vSide, vLayer, vGain;
  void main(){
    int i = int(aStrip.x), o = int(aStrip.y)*${TRAIL_N}, far = (1 - int(aStrip.y))*${TRAIL_N};
    vec4 a = uTrail[o + i];
    vec3 q = uTrail[o + min(i+1, ${TRAIL_N - 1})].xyz - uTrail[o + max(i-1, 0)].xyz;
    vec3 T = length(q) > 1e-5 ? normalize(q) : vec3(0.,0.,1.);
    vAge = aStrip.x < .5 ? 0. : (aStrip.x - 1. + uFrac)/${(TRAIL_N - 2).toFixed(1)};
    vec3 p = a.xyz, v = cameraPosition - p; float d = length(v);
    vLayer = aStrip.z; vSide = aStrip.w; vGain = a.w*smoothstep(.8, 4.5, d);
    if (vLayer < .5) {                                         // the bright thread faces the camera, never thinner than a pixel
      vec3 s = cross(T, v/d); s /= max(length(s), .05);
      float w = max(mix(.026, .011, vAge)*(1. + .8*uBoost), d/projectionMatrix[1][1]*.0011);
      p += s*w*(aStrip.w*2. - 1.)*2.2;
    } else {                                                   // the veil lies in the wing plane, so it shows the twist
      vec3 in_ = normalize(uTrail[far + i].xyz - a.xyz);
      p += in_*aStrip.w*mix(.10, .52, sqrt(vAge));
    }
    gl_Position = projectionMatrix*viewMatrix*vec4(arcBend(p), 1.);
  }`;
const RIBBON_FRAG = /* glsl */`
  in float vAge, vSide, vLayer, vGain; uniform float uGlow;
  void main(){
    float fade = pow(max(1. - vAge, 0.), mix(4., 1.1, min(vGain, 1.)));   // calm flight leaves a short trail, a roll a long one
    vec3 c; float x = abs(vSide*2. - 1.);
    if (vLayer < .5) {
      float core = exp(-x*x*22.), halo = exp(-x*x*4.5)*max(1. - x, 0.);
      c = (vec3(2.6,3.5,4.4)*core + vec3(.16,.42,1.05)*halo)*(.30 + vGain*1.5);
    } else c = vec3(.07,.18,.43)*pow(max(1. - vSide, 0.), 2.)*smoothstep(0., .06, vAge)*(.05 + vGain*1.4);
    // Light cannot show against the White Archive, so there the thread also shades what is behind it.
    float day = smoothstep(.10, .28, uFogC.g), show = fade*uGlow*min(1., vGain*7.);
    x = min(x, 1.); float dark = vLayer < .5 ? .85*exp(-x*x*3.)*(1.-x*x) : .22*(1.-vSide)*(1.-vSide);
    outColor = vec4(c*show*mix(vec3(1.), vec3(.10,.38,.8), day), dark*day*show);
  }`;

// ---------------------------------------------------------------- charge arcs
// Every arc is a strip whose vertices the GPU places along a jagged path on the bow or across the slot.
const ARC_COUNT = 22, ARC_SEG = 22;
function arcsGeometry() {
  const a = [], idx = [];
  for (let k = 0; k < ARC_COUNT; k++) {
    const o = a.length / 3;
    for (let i = 0; i <= ARC_SEG; i++) a.push(k, i / ARC_SEG, -1, k, i / ARC_SEG, 1);
    for (let i = 0; i < ARC_SEG; i++) { const q = o + i * 2; idx.push(q, q + 1, q + 2, q + 2, q + 1, q + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('aArc', new THREE.Float32BufferAttribute(a, 3));
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(a.length), 3));
  g.setIndex(idx);
  return g;
}
const ARCS_VERT = /* glsl */`
  in vec3 aArc; uniform float uT, uCharge, uShield;
  out float vX, vB;
  ${BOW_GLSL}
  float n1(float x){ float i = floor(x), f = fract(x); return mix(hash11(i), hash11(i+1.), f); }
  vec3 jag(float t, float seed, float amp){
    vec3 r = vec3(0.); float f = 5., a = amp;
    for (int k = 0; k < 3; k++) { r += a*(vec3(n1(t*f + seed), n1(t*f + seed + 31.), n1(t*f + seed + 67.)) - .5); f *= 2.3; a *= .55; }
    return r*smoothstep(0., .12, t)*smoothstep(1., .88, t);
  }
  vec3 path(float t, float id, float seed, float steady){
    float s = mod(id, 2.) < 1. ? 1. : -1.;
    vec3 h = hash33(vec3(seed*1.3, id*7.1 + 1., 3.7)); vec3 p; float amp;
    if (steady > .5) { p = bowAt(mix(.04, .99, t)); p.y += id < 1.5 ? .05 : -.05; amp = .075; }
    else if (h.x < .6) {                                       // crawl along the blade
      float a = h.y*.72 + .02; p = bowAt(a + t*mix(.12, .30, h.z)); p.y += (h.x < .4 ? 1. : -1.)*(.045 + .035*sin(PI*t)); amp = .085;
    } else {                                                   // jump the slot to the wing
      float a = mix(.36, .88, h.y); vec3 q = bowAt(a), e = bowAt(a + .02);
      vec2 n = normalize(vec2(-(e.z - q.z), e.x - q.x));
      p = q + vec3(n.x, 0., n.y)*t*mix(.24, .40, h.z); p.y += .035 + .06*sin(PI*t); amp = .08;
    }
    p += jag(t, seed*17. + id*5.3, amp);
    p.x *= s; return p;
  }
  void main(){
    float id = aArc.x, t = aArc.y, steady = id < 3.5 && uShield > .5 ? 1. : 0.;
    float rate = steady > .5 ? 17. : mix(7., 15., hash11(id + .5)), c = uT*rate + id*.37, ep = floor(c), f = c - ep;
    float want = uShield > .5 ? (steady > .5 ? 1. : .55) : uCharge;
    float on = steady > .5 ? 1. : step(hash11(ep*1.7 + id*3.1), want*.85)*step((id + .5)/${ARC_COUNT.toFixed(1)}, want*1.05 + .02);
    vB = on*(steady > .5 ? .75 + .25*(1.-f) : pow(1.-f, 1.4)); vX = aArc.z;
    vec3 a = (modelMatrix*vec4(path(t, id, ep, steady), 1.)).xyz;
    vec3 b = (modelMatrix*vec4(path(min(t + .02, 1.02), id, ep, steady), 1.)).xyz;
    vec3 v = cameraPosition - a; float d = length(v);
    vec3 side = cross(b - a, v/d); side /= max(length(side), 1e-4);
    a += side*aArc.z*max(.020, d/projectionMatrix[1][1]*.0032)*(on > .5 ? 1. : 0.);
    gl_Position = projectionMatrix*viewMatrix*vec4(arcBend(a), 1.);
  }`;
const ARCS_FRAG = /* glsl */`
  in float vX, vB;
  void main(){ float x = abs(vX); vec3 c = vec3(5.4,7.2,9.)*exp(-x*x*38.) + vec3(.25,.65,1.9)*exp(-x*x*5.)*max(1.-x, 0.); outColor = vec4(c*vB, smoothstep(.10, .28, uFogC.g)*.6*exp(-x*x*8.)*vB); }`;

// ---------------------------------------------------------------- shield film
const SHIELD_VERT = /* glsl */`
  in vec3 position; out vec3 vN, vW, vO; uniform float uGrow;
  void main(){
    vec3 r = vec3(2.02,.52,2.62); vO = position;
    vec4 w = modelMatrix*vec4(position*r*uGrow + vec3(0.,0.,-.20), 1.); vW = w.xyz;
    vN = mat3(modelMatrix)*normalize(position/r);
    gl_Position = projectionMatrix*viewMatrix*vec4(arcBend(w.xyz), 1.);
  }`;
const SHIELD_FRAG = /* glsl */`
  in vec3 vN, vW, vO; uniform float uT, uFilm;
  void main(){
    float f = max(1. - abs(dot(normalize(vN), normalize(cameraPosition - vW))), 0.);
    float rim = pow(f, 11.), film = f*f;
    float wave = .5 + .5*sin(vO.z*9. + uT*5. + 1.8*sin(vO.x*4. - uT*2.));
    vec3 thin = .5 + .5*cos(6.2832*(f*1.6 + vO.z*.25 + vec3(0.,.33,.62)));   // soap-film colour shift
    vec3 c = vec3(.30,.74,1.6)*rim*.95 + mix(vec3(.05,.15,.36), thin*vec3(.10,.20,.34), .5)*film*(.03 + .20*wave*wave);
    outColor = vec4(c*uFilm, 0.);
  }`;

// ---------------------------------------------------------------- the view
const GLOW = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.DoubleSide };

export class ShipView {
  constructor() {
    this.trailLength = 10;                      // metres of ribbon behind the tips; raise it for a wide camera. Boost adds to it
    const u = this.u = {
      uT: { value: 0 }, uThrust: { value: 0 }, uCharge: { value: 0 }, uShield: { value: 0 }, uPhase: { value: 0 },
      uBreak: { value: -1 }, uKick: { value: new THREE.Vector3() }, uGlow: { value: 1 }, uFilm: { value: 0 }, uGrow: { value: 1 }, uCough: { value: 0 },
      uTrail: { value: new Float32Array(TRAIL_N * 8) }, uFrac: { value: 0 }, uPaint: { value: paintTexture() },
    };
    const mesh = (geo, vertex, fragment, opts, order) => {
      const m = new THREE.Mesh(geo, arcMaterial({ vertex, fragment, uniforms: u, ...opts }));
      m.frustumCulled = false; m.renderOrder = order;
      return m;
    };
    this.object = new THREE.Group();
    this.body = new THREE.Group();              // carries position and attitude
    this.body.rotation.order = 'YXZ'; this.body.scale.setScalar(SCALE);
    this.hull = mesh(makeHullGeometry(), HULL_VERT, HULL_FRAG, { side: THREE.DoubleSide }, 0);
    this.plume = mesh(plumeGeometry(), PLUME_VERT, PLUME_FRAG, GLOW, 12);
    this.arcs = mesh(arcsGeometry(), ARCS_VERT, ARCS_FRAG, GLOW, 13);
    this.film = mesh(new THREE.SphereGeometry(1, 48, 28), SHIELD_VERT, SHIELD_FRAG, { ...GLOW, side: THREE.FrontSide }, 14);
    this.ribbons = mesh(ribbonGeometry(), RIBBON_VERT, RIBBON_FRAG, GLOW, 11);
    this.body.add(this.hull, this.plume, this.arcs, this.film);
    this.object.add(this.body, this.ribbons);

    this.hist = new Float64Array(TRAIL_N * HIST); // time, centre x y s, right tip offset x y z, gain, tail offset x y
    this.pose = { x: 0, y: 0, s: 0, roll: 0, yaw: 0, pitch: 0, gain: 0 };
    this.prev = { ...this.pose };
    this.euler = new THREE.Euler(0, 0, 0, 'YXZ'); this.vec = new THREE.Vector3();
    this.reset();
  }

  reset() {
    this.fresh = true; this.clock = this.clock ?? 0;
    const u = this.u;
    u.uBreak.value = -1; u.uKick.value.set(0, 0, 0); u.uGlow.value = 1;
    u.uPhase.value = u.uShield.value = u.uFilm.value = u.uCharge.value = u.uCough.value = 0; this.dry = false;
    this.plume.visible = this.arcs.visible = true; this.film.visible = false;
    this.energy = 0;
  }

  setVisible(b) { this.object.visible = b; }

  // Break the hull into its parts. nx, ny: optional direction (course space) away from what was hit.
  // update() calls this by itself when sim.alive turns false.
  explode(nx = 0, ny = 0) {
    if (this.u.uBreak.value >= 0) return;
    this.u.uBreak.value = 0;
    const c = cos(this.pose.roll), n = sin(this.pose.roll);     // pieces move in the ship's own frame
    this.u.uKick.value.set((nx * c + ny * n) * 6, (ny * c - nx * n) * 6, 2);
    this.plume.visible = this.arcs.visible = this.film.visible = false;
  }

  update(dt, sim, U = SHARED) {
    const s = sim.ship, u = this.u, p = this.pose;
    this.clock += dt;
    u.uT.value = this.clock % 512;              // small numbers keep the shader noise crisp on phones
    if (!sim.alive) this.explode();
    const broken = u.uBreak.value >= 0;
    if (broken) u.uBreak.value += dt;

    // Attitude: roll is the rule of the game, yaw and pitch only lean the nose into the move. A scene sets all three.
    const speed = max(s.speed, 1), lean = ease(dt, 0.09), free = s.pitch !== undefined;
    if (free !== this.free) { this.free = free; this.fresh = true; }
    if (free) { p.yaw = s.yaw; p.pitch = s.pitch; p.roll = s.roll; }
    else if (!broken) {
      p.yaw += (max(-0.24, min(0.24, -s.vx / speed * 0.62)) - p.yaw) * lean;
      p.pitch += (max(-0.20, min(0.20, s.vy / speed * 0.55)) - p.pitch) * lean;
      p.roll = s.roll + (s.bank || 0);
    }
    if (this.fresh && !free) p.yaw = p.pitch = 0;
    p.x = s.x; p.y = s.y; p.s = s.s;
    const z = -(p.s - U.uBase.value);
    this.body.position.set(p.x, p.y, z);
    this.body.rotation.set(p.pitch, p.yaw, p.roll);

    const speed01 = clamp01((speed - 60) / 200);
    u.uThrust.value += (0.25 + 0.75 * speed01 - u.uThrust.value) * (this.fresh ? 1 : ease(dt, 0.25));
    if (sim.dry && !this.dry) u.uCough.value = 1;              // the tank ran dry: the engines choke before they settle
    this.dry = sim.dry; u.uCough.value = sim.dry ? max(0, u.uCough.value - dt / 0.9) : u.uCough.value * exp(-dt * 12);
    u.uCharge.value += (clamp01(sim.arc) - u.uCharge.value) * ease(dt, 0.12);
    u.uShield.value += ((sim.shield ? 1 : 0) - u.uShield.value) * ease(dt, sim.shield ? 0.10 : 0.04);
    u.uFilm.value = u.uShield.value; u.uGrow.value = mix(1.5, 1, u.uShield.value);
    u.uPhase.value += ((s.invuln > 0 && !broken ? clamp01(s.invuln / 0.35) : 0) - u.uPhase.value) * ease(dt, 0.05);
    u.uGlow.value += ((broken ? 0 : 1) - u.uGlow.value) * ease(dt, 0.35);
    if (!broken) {
      this.arcs.visible = u.uCharge.value > 0.03 || u.uShield.value > 0.03;
      this.film.visible = u.uFilm.value > 0.02;
    }
    this.ribbons.visible = u.uGlow.value > 0.01;
    this.#trail(dt, s, z, speed);
    this.fresh = false;
  }

  // Store the pose a share k of the way from the last frame to this one, as history entry i with time t.
  #write(i, t, k) {
    const H = this.hist, p = this.pose, q = this.prev, o = i * HIST;
    this.euler.set(mix(q.pitch, p.pitch, k), mix(q.yaw, p.yaw, k), mix(q.roll, p.roll, k), 'YXZ');
    this.vec.set(TIP.x * SCALE, 0, 0).applyEuler(this.euler);
    H[o] = t; H[o + 1] = mix(q.x, p.x, k); H[o + 2] = mix(q.y, p.y, k); H[o + 3] = mix(q.s, p.s, k);
    H[o + 4] = this.vec.x; H[o + 5] = this.vec.y; H[o + 6] = this.vec.z; H[o + 7] = mix(q.gain, p.gain, k);
    this.vec.set(0, 0, TIP.z * SCALE).applyEuler(this.euler);            // where the emitters sit aft of the centre
    H[o + 8] = this.vec.x; H[o + 9] = this.vec.y;
  }

  // Record tip positions on a fixed time grid (so the frame rate does not show) and lay the ribbon out behind the ship.
  #trail(dt, s, z, speed) {
    const H = this.hist, p = this.pose, q = this.prev, step = TRAIL_LIFE / (TRAIL_N - 2), W = HIST, now = this.clock;
    const roll = abs(s.rollVel || 0) / 5.6, push = hypot(s.vx, s.vy) / 45, boost = s.boost || 0, length = this.trailLength + 26 * boost;
    this.energy += (clamp01(0.16 + roll * 0.9 + push * 0.45 + boost * 0.8) - this.energy) * ease(dt, 0.05);
    p.gain = this.energy;
    q.roll += Math.round((p.roll - q.roll) / (2 * PI)) * 2 * PI;   // the sim may wrap its angle; the ribbon must not
    if (this.fresh) { Object.assign(q, p); for (let i = 0; i < TRAIL_N; i++) this.#write(i, now - max(0, i - 1) * step, 1); this.grid = now; }
    for (let n = 0; now - this.grid >= step && n < TRAIL_N; n++) {
      this.grid += step;
      H.copyWithin(W * 2, W, W * (TRAIL_N - 1));
      this.#write(1, this.grid, dt > 0 ? clamp01(1 - (now - this.grid) / dt) : 1);
    }
    this.#write(0, now, 1);
    this.u.uFrac.value = (now - this.grid) / step;

    // Lay it out. Averaging a few neighbours rounds off the corner where a snap roll starts or stops.
    const T = this.u.uTrail.value, squeeze = min(1, length / (speed * TRAIL_LIFE)), aft = TIP.z * SCALE;
    if (this.free) {                            // in a scene the ship points anywhere: straight threads off the tips
      this.euler.set(p.pitch, p.yaw, p.roll, 'YXZ');
      for (let i = 0; i < TRAIL_N; i++) for (let tip = 0; tip < 2; tip++) {
        const d = (tip * TRAIL_N + i) * 4; this.vec.set((tip ? -TIP.x : TIP.x) * SCALE, 0, aft + max(0, i - 1 + this.u.uFrac.value) * step * speed * squeeze).applyEuler(this.euler);
        T[d] = p.x + this.vec.x; T[d + 1] = p.y + this.vec.y; T[d + 2] = z + this.vec.z; T[d + 3] = p.gain;
      }
      Object.assign(q, p); return;
    }
    for (let i = 0; i < TRAIL_N; i++) {
      const r = min(i, 4, TRAIL_N - 1 - i), f = 1 / (2 * r + 1), o = i * W;
      let ax = 0, ay = 0, bx = 0, by = 0, bz = 0;
      for (let j = i - r; j <= i + r; j++) {
        const k = j * W;
        ax += (H[k + 1] - p.x) * squeeze + H[k + 8]; ay += (H[k + 2] - p.y) * squeeze + H[k + 9];
        bx += H[k + 4]; by += H[k + 5]; bz += H[k + 6];
      }
      const back = i ? (now - H[o]) * speed * squeeze : 0;
      for (let tip = 0; tip < 2; tip++) {
        const e = tip ? -f : f, d = (tip * TRAIL_N + i) * 4;
        T[d] = p.x + ax * f + e * bx; T[d + 1] = p.y + ay * f + e * by; T[d + 2] = z + aft + back + e * bz; T[d + 3] = H[o + 7];
      }
    }
    Object.assign(q, p);
  }
}
