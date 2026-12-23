// Instanced hull geometry. Everything built of metal or stone is one of a few shapes drawn from one
// instance layout, so a hall with thousands of parts costs a handful of draw calls.
import * as THREE from '../vendor/three.module.min.js';
import { arcMaterial, GLSL_COMMON } from './glsl.js';

const STRIDE = 20;

// Box with chamfered edges. Vertices are stored as corner signs plus an inset, so bevels keep their width
// whatever the box size.
function chamferBox() {
  const sign = [], bev = [], nor = [], edge = [], idx = [];
  const quad = (vs, n, e) => {
    const o = sign.length / 3;
    for (const [s, b] of vs) { sign.push(...s); bev.push(...b); nor.push(...n); edge.push(e); }
    for (let i = 2; i < vs.length; i++) idx.push(o, o + i - 1, o + i);
  };
  const ax = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];
  for (const [a, b, c] of ax) for (const s of [-1, 1]) {
    const v = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => { const g = [0, 0, 0], i = [0, 0, 0]; g[a] = s; g[b] = p; g[c] = q; i[b] = -p; i[c] = -q; return [g, i]; });
    const n = [0, 0, 0]; n[a] = s; quad(s > 0 ? v : v.reverse(), n, 0);
  }
  for (const [a, b, c] of ax) for (const p of [-1, 1]) for (const q of [-1, 1]) {   // edges along axis a
    const mk = (l, onB) => { const g = [0, 0, 0], i = [0, 0, 0]; g[a] = l; g[b] = p; g[c] = q; i[a] = -l; if (onB) i[c] = -q; else i[b] = -p; return [g, i]; };
    const v = [mk(-1, true), mk(1, true), mk(1, false), mk(-1, false)], n = [0, 0, 0]; n[b] = p * Math.SQRT1_2; n[c] = q * Math.SQRT1_2;
    quad(p * q > 0 ? v.reverse() : v, n, 1);
  }
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    const v = [[[x, y, z], [0, -y, -z]], [[x, y, z], [-x, 0, -z]], [[x, y, z], [-x, -y, 0]]], k = 1 / Math.sqrt(3);
    quad(x * y * z > 0 ? v : v.reverse(), [x * k, y * k, z * k], 1);
  }
  return { sign, bev, nor, edge, idx };
}

function plainBox() {
  const g = { sign: [], bev: [], nor: [], edge: [], idx: [] }, f = chamferBox();
  g.sign = f.sign.slice(0, 72); g.nor = f.nor.slice(0, 72); g.edge = f.edge.slice(0, 24); g.idx = f.idx.slice(0, 36); g.bev = new Array(72).fill(0);
  return g;
}

function cylinder(seg, caps = true) {   // axis along y; bev.x carries the angle for texturing
  const g = { sign: [], bev: [], nor: [], edge: [], idx: [] };
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    for (const y of [-1, 1]) { g.sign.push(c, y, s); g.bev.push(a, 0, 0); g.nor.push(c, 0, s); g.edge.push(0); }
    if (i < seg) { const o = i * 2; g.idx.push(o, o + 1, o + 3, o, o + 3, o + 2); }
  }
  if (caps) for (const y of [-1, 1]) {
    const o = g.sign.length / 3;
    for (let i = 0; i < seg; i++) { const a = (i / seg) * Math.PI * 2; g.sign.push(Math.cos(a), y, Math.sin(a)); g.bev.push(-1, 0, 0); g.nor.push(0, y, 0); g.edge.push(0); }
    for (let i = 2; i < seg; i++) y > 0 ? g.idx.push(o, o + i, o + i - 1) : g.idx.push(o, o + i - 1, o + i);
  }
  return g;
}

function rock(detail) {
  const ico = new THREE.IcosahedronGeometry(1, detail), p = ico.attributes.position, g = { sign: [], bev: [], nor: [], edge: [], idx: [] };
  const n3 = (x, y, z) => Math.sin(x * 2.1 + 1.3 * Math.sin(y * 1.7 + z)) * Math.sin(y * 2.7 + 0.7) * Math.sin(z * 2.3 + x);
  const shape = (v) => {                // facets cut out of a lumpy ball
    const d = v.clone().normalize(); let r = 0.92 + 0.12 * n3(d.x * 1.6, d.y * 1.6, d.z * 1.6) + 0.06 * n3(d.x * 5, d.y * 5, d.z * 5);
    for (const [x, y, z, c] of ROCK_CUTS) { const q = d.x * x + d.y * y + d.z * z; if (q > 0) r = Math.min(r, c / q); }
    return d.multiplyScalar(r);
  };
  for (let i = 0; i < p.count; i += 3) {
    const v = [0, 1, 2].map((k) => shape(new THREE.Vector3().fromBufferAttribute(p, i + k)));
    const n = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize();
    v.forEach((q) => { const m = n.clone().lerp(q.clone().normalize(), 0.55).normalize(); g.idx.push(g.sign.length / 3); g.sign.push(q.x, q.y, q.z); g.bev.push(0, 0, 0); g.nor.push(m.x, m.y, m.z); g.edge.push(0); });
  }
  return g;
}
const ROCK_CUTS = [[1, 0.2, 0.1, 0.74], [-0.7, 0.7, 0.1, 0.78], [0.1, -0.9, 0.4, 0.7], [0.3, 0.4, 0.87, 0.76], [-0.4, -0.2, -0.9, 0.72], [-0.8, -0.5, 0.33, 0.8], [0.5, 0.8, -0.3, 0.8]].map(([x, y, z, c]) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l, c]; });

function arch(seg) {                    // rectangular ring; sign.x runs 0..1 along the arc, y,z are the section
  const g = { sign: [], bev: [], nor: [], edge: [], idx: [] };
  const faces = [[[-1, -1], [-1, 1], -1, 0], [[1, 1], [1, -1], 1, 0], [[1, -1], [-1, -1], 0, -1], [[-1, 1], [1, 1], 0, 1]];
  for (const [p, q, nr, nz] of faces) {
    const o = g.sign.length / 3;
    for (let i = 0; i <= seg; i++) for (const [r, z] of [p, q]) { g.sign.push(i / seg, r, z); g.bev.push(0, 0, 0); g.nor.push(nr, nz, 0); g.edge.push(0); }
    for (let i = 0; i < seg; i++) { const a = o + i * 2; g.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  return g;
}

// Open lattice girder along x: four chords and a zigzag of flat bars on every side. The bevel is the bar width.
function truss(bays = 6) {
  const g = { sign: [], bev: [], nor: [], edge: [], idx: [] };
  const quad = (vs) => {                // the normal follows from the winding, on a girder of ordinary proportions
    const o = g.sign.length / 3, p = vs.map(([s, b]) => new THREE.Vector3(s[0] * 9 + b[0] * 0.1, s[1] + b[1] * 0.1, s[2] + b[2] * 0.1)), n = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).normalize();
    for (const [s, b] of vs) { g.sign.push(...s); g.bev.push(...b); g.nor.push(n.x, n.y, n.z); g.edge.push(0); }
    g.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  const both = (vs) => { quad(vs); quad([...vs].reverse()); };        // a flat bar has no back
  for (const y of [-1, 1]) for (const z of [-1, 1]) for (const c of [[0, -y * 2, 0], [0, 0, -z * 2]]) both([[[-1, y, z], [0, 0, 0]], [[1, y, z], [0, 0, 0]], [[1, y, z], c], [[-1, y, z], c]]);
  for (const f of [-1, 1]) for (let i = 0; i < bays; i++) {
    const a = (i / bays) * 2 - 1, b = ((i + 1) / bays) * 2 - 1, up = i % 2 ? 1 : -1;
    for (const at of [(x, v) => [x, v, f], (x, v) => [x, f, v]]) both([[at(a, -up), [-0.8, 0, 0]], [at(a, -up), [0.8, 0, 0]], [at(b, up), [0.8, 0, 0]], [at(b, up), [-0.8, 0, 0]]]);
  }
  return g;
}

const VERT = /* glsl */`
  in vec3 position, aBev, normal; in float aEdge;
  in vec4 iA, iB, iQ, iC, iD;
  out vec3 vW, vP, vN, vT, vB; out vec2 vUv; out float vEdge;
  flat out vec4 vC; flat out vec3 vD; flat out float vFar;       // vD: layer, edge glow, seed
  #ifdef SHAPE_ROCK
    out vec3 vO, vON; flat out vec4 vQ;
  #endif
  vec3 rot(vec4 q, vec3 v){ return v + 2.*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
  void main(){
    vec3 h = iB.xyz, p, n = normal, t, b; vec2 uv;
    if (iA.w < -.5) {                         // small lights shrink away before they reach the camera
      float q = smoothstep(2., 8., cameraPosition.z - iA.z);
      #ifdef SHAPE_ARCH
        h.yz *= q;
      #else
        if (max(h.x, h.y) < .6) h *= q;
      #endif
    }
    #if defined(SHAPE_ARCH)
      // h: radius, half width, half depth. iD.x: start angle, iD.w: arc length
      float a = iD.x + position.x*iD.w; vec2 e = vec2(cos(a), sin(a));
      float r = h.x + position.y*h.y;
      p = vec3(e*r, position.z*h.z);
      n = vec3(e*normal.x, normal.y); t = vec3(-e.y, e.x, 0.); b = abs(normal.y) > .5 ? vec3(e, 0.) : vec3(0.,0.,1.);
      uv = vec2(a*h.x, abs(normal.y) > .5 ? r : p.z);
    #elif defined(SHAPE_CYL)
      p = position*h; n = normalize(normal/vec3(h.x, 1., h.z));
      if (aBev.x < -.5) { uv = p.xz; t = vec3(1.,0.,0.); b = vec3(0.,0.,1.); n = normal; }
      else { uv = vec2(aBev.x*max(h.x,h.z), p.y); t = vec3(-position.z, 0., position.x); b = vec3(0.,1.,0.); }
    #else
      p = position*h;
      #ifdef SHAPE_ROCK
        n = normalize(normal/h); vO = p/iB.w + iD.z*7.; vON = n; vQ = iQ;
      #else
        #ifdef SHAPE_TRUSS
          p += aBev*iD.x;
        #else
          p += aBev*min(iD.x, min(h.x, min(h.y, h.z))*.45);
        #endif
      #endif
      vec3 an = abs(n);
      if (an.x > an.y && an.x > an.z) { uv = p.zy; t = vec3(0.,0.,1.); b = vec3(0.,1.,0.); }
      else if (an.y > an.z) { uv = p.xz; t = vec3(1.,0.,0.); b = vec3(0.,0.,1.); }
      else { uv = p.xy; t = vec3(1.,0.,0.); b = vec3(0.,1.,0.); }
    #endif
    vUv = uv/iB.w + vec2(fract(iD.z*7.13), fract(iD.z*3.71));
    #ifdef SHAPE_BOX
      if (abs(iA.w + 3.) < .5) vUv = position.xy;      // a flame is cut out of its card
    #endif
    vN = rot(iQ, n); vT = rot(iQ, t); vB = rot(iQ, b);
    vW = rot(iQ, p) + iA.xyz; vEdge = aEdge*iD.y;
    vC = iC; vD = vec3(iA.w, iD.y, fract(iD.z)); vFar = iD.z >= 1. ? 1500. : uFar;      // seeds from 1 up: the course, built less far ahead than the hall may be
    vP = arcBend(vW);
    gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.);
  }`;

const FRAG = /* glsl */`
  uniform sampler2DArray uMapN, uMapC;
  in vec3 vW, vP, vN, vT, vB; in vec2 vUv; in float vEdge;
  flat in vec4 vC; flat in vec3 vD; flat in float vFar;
  #ifdef SHAPE_ROCK
    in vec3 vO, vON; flat in vec4 vQ;
    // Stone has no sides to lay a texture on: project it from three directions and blend.
    void rock(float L, float s, inout vec4 c, out vec4 n){
      vec3 w = pow(abs(normalize(vON)), vec3(4.)); w /= w.x + w.y + w.z; vec3 p = vO*s;
      vec4 a = texture(uMapN, vec3(p.zy, L)), b = texture(uMapN, vec3(p.xz, L)), d = texture(uMapN, vec3(p.xy, L));
      c = texture(uMapC, vec3(p.zy, L))*w.x + texture(uMapC, vec3(p.xz, L))*w.y + texture(uMapC, vec3(p.xy, L))*w.z;
      vec3 g = vec3(0., a.y - .5, a.x - .5)*w.x + vec3(b.x - .5, 0., b.y - .5)*w.y + vec3(d.xy - .5, 0.)*w.z;
      n = vec4(g + 2.*cross(vQ.xyz, cross(vQ.xyz, g) + vQ.w*g), a.z*w.x + b.z*w.y + d.z*w.z);
    }
  #endif
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(hash21(i), hash21(i+vec2(1.,0.)), f.x), mix(hash21(i+vec2(0.,1.)), hash21(i+vec2(1.,1.)), f.x), f.y); }
  void main(){
    vec3 v = cameraPosition - vP; float dist = length(v); vec3 V = v/dist;
    float fog = max(arcFogAmt(vP), smoothstep(.80, .97, dist/vFar));           // nothing pops into view at the end of what is built
    if (vD.x < -.5) {                       // a light source: -1 steady, -2 an alarm lamp, -3 burning, -4 molten metal
      vec3 g = vC.rgb*vC.a;
      if (vD.x < -3.5) {                    // a crust that drifts and cracks over the glow. Rivers creep, falls pour
        vec2 p = (abs(vN.y) > .5 ? vec2(vW.x, uBase - vW.z + uTime*5.) : vec2(vW.z, vW.y + uTime*26.))/vec2(1., abs(vN.y) > .5 ? 1.7 : 3.)*.16;
        p += 1.6*vec2(vnoise(p*.6 + uTime*.11), vnoise(p*.6 + 9. - uTime*.09));
        float n = vnoise(p)*.55 + vnoise(p*2.3 + 5.)*.28 + vnoise(p*5.1 + 11.)*.17, h = smoothstep(.36, .72, n) + .8*smoothstep(.10, .0, abs(n - .43));
        h = mix(h, .62, smoothstep(200., 900., dist));
        g = mix(vec3(.10,.012,.004), vC.rgb, smoothstep(0., .5, h))*(.25 + 1.2*h*h)*vC.a + vec3(.9,.5,.16)*smoothstep(.6, 1.5, h)*vC.a*.55;
      }
      else if (vD.x < -2.5) {               // tongues that climb, tear off and cool on the way up
        vec2 q = vUv; float y = q.y*.5 + .5, k = vD.z*50.; q.x += (vnoise(vec2(k, y*2.2 - uTime*2.1)) - .5)*.9*y;
        float n = vnoise(vec2(q.x*2.6 + k, y*3. - uTime*3.4))*.62 + vnoise(vec2(q.x*6. - k, y*6.5 - uTime*6.))*.38;
        float e = (1. - q.x*q.x/mix(.9, .22, y))*smoothstep(0., .10, y)*(1.15 - y) + (n - .56)*1.5; if (e < .04) discard;
        g = vec3(1.,.34,.05)*smoothstep(.0, .5, e) + vec3(.35,.42,.10)*smoothstep(.35, 1.1, e); g *= vC.a;
      }
      else if (vD.x < -1.5) g *= .07 + 1.1*uAlarm;
      outColor = vec4(mix(g, arcHaze(-V), min(fog*.72 + smoothstep(.8, 1., dist/vFar), 1.)), 1.);
      return;
    }
    float L = vD.x;
    #ifdef SHAPE_ROCK
      vec4 c0, c1, n0, n1; rock(L, 1., c0, n0); rock(L, 4.3, c1, n1);
      vec3 N = normalize(normalize(vN) + n0.xyz*2.6 + n1.xyz*1.3*smoothstep(160., 20., length(cameraPosition - vP)));
      n0 = vec4(.5, .5, n0.w, 0.); n1 = vec4(.5, .5, n1.w, 0.);
    #else
    vec4 n0 = texture(uMapN, vec3(vUv, L)), c0 = texture(uMapC, vec3(vUv, L));
    vec4 n1 = texture(uMapN, vec3(vUv*5.17 + .37, L > 4.5 ? L : 0.));    // fine plating for close passes
    #endif
    float near = smoothstep(130., 20., dist);
    #ifndef SHAPE_ROCK
    vec2 nxy = (n0.xy*2.-1.) + (n1.xy*2.-1.)*.55*near;
    vec3 N = normalize(normalize(vN) + normalize(vT)*nxy.x*1.15 + normalize(vB)*nxy.y*1.15);
    #endif
    float big = vnoise(vUv*1.7 + vD.z*31.) *.6 + vnoise(vUv*.31 + vD.z*13.)*.4;
    vec3 alb = uHull*c0.r*vC.rgb*mix(.62, 1.28, big);
    float painted = L > 4.5 && L < 5.5 ? 0. : smoothstep(.75, .95, c0.a);   // on mono, hue marks lit script
    alb = mix(alb, uAccent*c0.r*.8, painted);
    float rough = clamp(c0.g + (n1.b-1.)*-.1*near + (big-.5)*.12, .07, 1.);
    float ao = n0.b*mix(1., n1.b, near*.6);
    vec3 col = arcShade(vW, N, V, alb, rough, c0.b, ao);
    vec3 gc = mix(uLamp, uAccent*4., step(.6, c0.a));
    col += gc*n0.a*n0.a*vC.a*(1. + min(dist, 900.)*.0022);
    col += uAccent*vEdge*(1. + smoothstep(260., 40., dist)*1.6);
    outColor = vec4(mix(col, arcHaze(-V), fog), 1.);
  }`;

const BLOCK = 64;                        // instances per dirty block

export class Pool {
  constructor(shape, max, high = true) {
    const src = shape === 'box' ? chamferBox() : shape === 'plain' ? plainBox() : shape === 'cyl' ? cylinder(high ? 20 : 14) : shape === 'rod' ? cylinder(8, false)
      : shape === 'rock' ? rock(high ? 4 : 2) : shape === 'truss' ? truss() : arch(high ? 40 : 24);
    const g = (this.geometry = new THREE.InstancedBufferGeometry());
    const add = (name, arr, n) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(arr), n));
    add('position', src.sign, 3); add('aBev', src.bev, 3); add('normal', src.nor, 3); add('aEdge', src.edge, 1); g.setIndex(src.idx);
    this.data = new Float32Array(max * STRIDE);
    // Changes pile up, block by block, until the GPU has them. A pool is mostly still: only what moved is sent.
    this.dirty = new Uint8Array(Math.ceil(max / BLOCK)); this.any = false;
    const ib = (this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE)); ib.setUsage(THREE.DynamicDrawUsage);
    ib.onUpload(() => { this.dirty.fill(0); this.any = false; });
    ['iA', 'iB', 'iQ', 'iC', 'iD'].forEach((n, i) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, i * 4)));
    const defines = { cyl: { SHAPE_CYL: 1 }, rod: { SHAPE_CYL: 1 }, rock: { SHAPE_ROCK: 1 }, arch: { SHAPE_ARCH: 1 }, truss: { SHAPE_TRUSS: 1 } }[shape] || { SHAPE_BOX: 1 };
    this.mesh = new THREE.Mesh(g, arcMaterial({ vertex: VERT, fragment: FRAG, defines, side: shape === 'arch' || shape === 'rod' ? THREE.DoubleSide : THREE.FrontSide }));
    this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false;
    this.max = max; this.free = []; this.top = 0; this.dropped = 0; g.instanceCount = 0;
  }
  // o: { x, y, z, hx, hy, hz, q:[x,y,z,w] | rot, layer, uv, tint:[r,g,b], glow, bevel, edge, seed, len }
  add(o) {
    const i = this.free.length ? this.free.pop() : this.top < this.max ? this.top++ : -1;
    if (i < 0) { this.dropped++; return -1; }
    const d = this.data, p = i * STRIDE, t = o.tint || WHITE, q = o.q;
    d[p] = o.x; d[p + 1] = o.y; d[p + 2] = o.z; d[p + 3] = o.layer ?? 0;
    d[p + 4] = o.hx; d[p + 5] = o.hy; d[p + 6] = o.hz; d[p + 7] = o.uv ?? 32;
    if (q) { d[p + 8] = q[0]; d[p + 9] = q[1]; d[p + 10] = q[2]; d[p + 11] = q[3]; }
    else { const r = (o.rot || 0) / 2; d[p + 8] = 0; d[p + 9] = 0; d[p + 10] = Math.sin(r); d[p + 11] = Math.cos(r); }
    d[p + 12] = t[0]; d[p + 13] = t[1]; d[p + 14] = t[2]; d[p + 15] = o.glow ?? 1;
    d[p + 16] = o.bevel ?? 0.12; d[p + 17] = o.edge ?? 0; d[p + 18] = o.seed ?? 0; d[p + 19] = o.len ?? 0;
    this.touch(i); this.geometry.instanceCount = this.top;
    return i;
  }
  touch(i) { this.dirty[(i / BLOCK) | 0] = 1; this.any = true; }
  move(i, x, y, z) { const p = i * STRIDE, d = this.data; d[p] = x; d[p + 1] = y; d[p + 2] = z; this.touch(i); }
  turn(i, qx, qy, qz, qw) { const p = i * STRIDE + 8, d = this.data; d[p] = qx; d[p + 1] = qy; d[p + 2] = qz; d[p + 3] = qw; this.touch(i); }
  color(i, r, g, b, gain) { const p = i * STRIDE + 12, d = this.data; d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = gain; this.touch(i); }
  remove(i) { if (i < 0) return; this.data.fill(0, i * STRIDE, i * STRIDE + STRIDE); this.touch(i); this.free.push(i); }
  clear() { this.data.fill(0); this.free.length = 0; this.top = 0; this.dirty.fill(1); this.any = true; this.geometry.instanceCount = 0; }
  shift(dz) { for (let i = 0; i < this.top; i++) this.data[i * STRIDE + 2] += dz; this.dirty.fill(1, 0, Math.ceil(this.top / BLOCK)); this.any = true; }
  flush() {
    if (!this.any) return;
    const { dirty, buffer } = this, n = dirty.length; buffer.clearUpdateRanges();
    for (let i = 0; i < n; i++) {
      if (!dirty[i]) continue;
      let j = i + 1; while (j < n && (dirty[j] || dirty[j + 1] || dirty[j + 2])) j++;       // one call for a few clean blocks more beats two calls
      const a = i * BLOCK, b = Math.min(this.max, j * BLOCK); buffer.addUpdateRange(a * STRIDE, (b - a) * STRIDE); i = j;
    }
    buffer.needsUpdate = true;
  }
}
const WHITE = [1, 1, 1];

// Soft beams of light: a strip that turns about its own axis to face the camera. A negative gain makes it the
// beam of an alarm beacon, sweeping round.
export class Shafts {
  constructor(max) {
    const g = (this.geometry = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.data = new Float32Array(max * 12); const ib = (this.buffer = new THREE.InstancedInterleavedBuffer(this.data, 12)); ib.setUsage(THREE.DynamicDrawUsage);
    ['iA', 'iB', 'iC'].forEach((n, i) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, i * 4)));
    this.mesh = new THREE.Mesh(g, arcMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide,
      vertex: /* glsl */`
        in vec3 position; in vec4 iA, iB, iC; out vec2 vQ; out vec3 vP; flat out vec4 vC;
        void main(){
          vec3 l = iB.xyz;
          if (iC.w < 0.) { float t = uTime*3.4 + iA.x + iA.y; l = vec3(l.x*cos(t) - l.z*sin(t), l.y, l.x*sin(t) + l.z*cos(t)); }     // a beacon turns
          vec3 a = arcBend(iA.xyz), b = arcBend(iA.xyz + l);
          vec3 c = mix(a, b, position.y), side = normalize(cross(b - a, cameraPosition - c));
          vP = c + side*position.x*mix(iA.w, iB.w, position.y); vQ = position.xy; vC = iC;
          gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.);
        }`,
      fragment: /* glsl */`
        in vec2 vQ; in vec3 vP; flat in vec4 vC;
        void main(){
          float x = 1. - vQ.x*vQ.x, d = length(vP - cameraPosition);
          float a = x*x*pow(max(1. - vQ.y, 0.), 1.4)*smoothstep(0., .04, vQ.y)*smoothstep(6., 60., d);
          a *= .8 + .2*sin(vQ.x*9. + vP.z*.05 + uTime*.3);
          a *= vC.a < 0. ? -vC.a*(.45 + .55*uAlarm) : vC.a;
          outColor = vec4(vC.rgb*a*(1.-arcFogAmt(vP))*smoothstep(1., .8, d/uFar), 0.);
        }` }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.max = max; this.free = []; this.top = 0; this.dirty = true; g.instanceCount = 0;
  }
  add(x, y, z, dx, dy, dz, r0, r1, c, gain) {
    const i = this.free.length ? this.free.pop() : this.top < this.max ? this.top++ : -1; if (i < 0) return -1;
    this.data.set([x, y, z, r0, dx, dy, dz, r1, c[0], c[1], c[2], gain], i * 12); this.dirty = true; this.geometry.instanceCount = this.top; return i;
  }
  remove(i) { if (i < 0) return; this.data.fill(0, i * 12, i * 12 + 12); this.free.push(i); this.dirty = true; }
  clear() { this.data.fill(0); this.free.length = 0; this.top = 0; this.geometry.instanceCount = 0; this.dirty = true; }
  shift(dz) { for (let i = 0; i < this.top; i++) this.data[i * 12 + 2] += dz; this.dirty = true; }
  flush() { if (this.dirty) { this.buffer.needsUpdate = true; this.dirty = false; } }
}

// The Arc coming apart: a flash, rolling fire and falling pieces, far off. Everything that moves is worked out
// on the GPU from the moment it began, so a burst costs nothing after its first frame.
const PUFFS = 10, PIECES = 14;
export class Bursts {
  constructor(max) {
    this.max = max; this.next = 0;
    this.puffs = this.make([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], null, [0, 1, 2, 0, 2, 3], max * PUFFS, {
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertex: /* glsl */`
        in vec3 position; in vec4 iA, iB; out vec2 vQ; out vec3 vP; flat out vec4 vC;      // iA: place, size. iB: birth, seed, kind, life
        void main(){
          float t = uTime - iB.x, R = iA.w; vec3 h = hash33(vec3(iB.y*91.7, 3.1, iB.y*17.)); vec3 c = iA.xyz; float size = R*4.2;
          if (iB.z > .5) { c += normalize(h - .5)*R*.9*(1. - exp(-t*2.6)) + vec3(0., R*.10*t, 0.); size = R*mix(.5, 1., h.x)*(.35 + 1.1*(1. - exp(-t*3.2))); }
          if (t < 0. || t > iB.w) size = 0.;
          float a = h.y*6.28 + (h.z - .5)*t; vec2 q = vec2(position.x*cos(a) - position.y*sin(a), position.x*sin(a) + position.y*cos(a))*size;
          vP = arcBend(c) + vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0])*q.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1])*q.y;
          vQ = position.xy; vC = vec4(t, iB.y, iB.z, t/max(iB.w, .01));
          gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.);
        }`,
      fragment: /* glsl */`
        in vec2 vQ; in vec3 vP; flat in vec4 vC;
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hash21(i), hash21(i+vec2(1,0)), f.x), mix(hash21(i+vec2(0,1)), hash21(i+vec2(1,1)), f.x), f.y); }
        void main(){
          float r = length(vQ), t = vC.x, clear = 1. - arcFogAmt(vP)*.85; if (r > 1.) discard;
          if (vC.z < .5) {                                 // the light it throws into the haze
            float g = pow(1. - r, 2.6)*(exp(-t*2.4) + 1.6*exp(-t*14.))*smoothstep(0., .05, t);
            outColor = vec4(vec3(1.,.42,.13)*g*1.9*clear, 0.); return;
          }
          vec2 q = vQ*2. + vC.y*70.; q += (vn(q*1.3 + t*.5) - .5)*1.2;
          float n = vn(q)*.55 + vn(q*2.2 + 3.)*.28 + vn(q*4.6 + 8.)*.17, body = 1. - r*r;
          float den = smoothstep(.14, .74, body*.95 + (n - .5)*1.0 - vC.w*.22)*smoothstep(1., .3, vC.w);
          float e = exp(-t*1.25)*(.30 + 2.1*smoothstep(.30, .82, n)*body);
          vec3 col = vec3(2.8*e, 1.2*e*e, .8*e*e*e*e)*e + (uFogB*.10 + uAmbT*.05)*(.4 + n);
          outColor = vec4(min(col, vec3(7.))*clear + arcHaze(vP - cameraPosition)*(1. - clear), 1.)*den*.95;
        }` });
    const box = plainBox();
    this.pieces = this.make(box.sign, box.nor, box.idx, max * PIECES, {
      vertex: /* glsl */`
        in vec3 position, normal; in vec4 iA, iB; out vec3 vW, vP, vN; flat out vec2 vC;
        vec3 turn(vec3 v, vec3 k, float a){ return v*cos(a) + cross(k, v)*sin(a) + k*dot(k, v)*(1. - cos(a)); }
        void main(){
          float t = uTime - iB.x; vec3 h = hash33(vec3(iB.y*77.1, 9.7, iB.y*23.)), g = hash33(h*61. + 2.), k = normalize(g - .5);
          vec3 s = iA.w*mix(vec3(.02, .01, .03), vec3(.12, .04, .16), h), c = iA.xyz + normalize(h - .5)*iA.w*mix(.5, 2., g.x)*(1. - exp(-t*1.1)) - vec3(0., 7.*t*t, 0.);
          float q = abs(c.x) < 188. ? smoothstep(20., 28., abs(c.y)) : 1.;      // burnt out before it could reach the flight volume
          if (t < 0. || t > iB.w) q = 0.;
          float a = t*mix(-5., 5., g.y); vW = c + turn(position*s, k, a)*q; vN = turn(normal, k, a); vP = arcBend(vW); vC = vec2(t, h.z);
          gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.);
        }`,
      fragment: /* glsl */`
        in vec3 vW, vP, vN; flat in vec2 vC;
        void main(){
          vec3 V = normalize(cameraPosition - vP), col = arcShade(vW, normalize(vN), V, uHull*.5, .6, .4, 1.);
          col += vec3(3.4,.85,.16)*exp(-vC.x*1.3)*step(.35, vC.y)*(.6 + .4*sin(uTime*23. + vC.y*40.));
          outColor = vec4(arcFog(col, vP), 1.);
        }` });
    this.puffs.renderOrder = 4;
  }
  make(position, normal, idx, count, opts) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3)); if (normal) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normal), 3)); g.setIndex(idx);
    const ib = new THREE.InstancedInterleavedBuffer(new Float32Array(count * 8).fill(-1e3), 8); ib.setUsage(THREE.DynamicDrawUsage);
    ['iA', 'iB'].forEach((n, i) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, i * 4))); g.instanceCount = count;
    const m = new THREE.Mesh(g, arcMaterial(opts)); m.frustumCulled = false; m.userData.ib = ib; return m;
  }
  add(x, y, z, size, now, r) {
    const n = this.next; this.next = (n + 1) % this.max;
    for (const [mesh, count, kind] of [[this.puffs, PUFFS, (i) => (i ? 1 : 0)], [this.pieces, PIECES, () => 0]]) {
      const ib = mesh.userData.ib;
      for (let i = 0; i < count; i++) ib.array.set([x, y, z, size, now + (kind(i) ? r.range(0, 0.22) : 0), r.next(), kind(i), kind(i) ? r.range(1.8, 3.4) : 3.2], (n * count + i) * 8);
      ib.needsUpdate = true;
    }
  }
  clear() { for (const m of [this.puffs, this.pieces]) { m.userData.ib.array.fill(-1e3); m.userData.ib.needsUpdate = true; } }
  shift(dz) { for (const m of [this.puffs, this.pieces]) { const a = m.userData.ib.array; for (let i = 2; i < a.length; i += 8) a[i] += dz; m.userData.ib.needsUpdate = true; } }
}

// The sky fills whatever the hull leaves open. In the Breach it holds a planet.
export function makeSky() {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const m = new THREE.Mesh(g, arcMaterial({
    depthTest: false, depthWrite: false,
    vertex: /* glsl */`in vec3 position; out vec3 vD;
      void main(){ vec4 p = inverse(projectionMatrix)*vec4(position.xy, 1., 1.); vD = transpose(mat3(viewMatrix))*(p.xyz/p.w); gl_Position = vec4(position.xy, 1., 1.); }`,
    fragment: /* glsl */`in vec3 vD;
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a*n2(p); p = p*2.03 + 17.; a *= .5; } return s; }
      void main(){
        vec3 d = normalize(vD); vec3 col = arcSky(d);
        if (uSpace > .01) {
          vec3 c = normalize(uPlanet.xyz); float R = uPlanet.w;              // planet: angular size by sine
          float b = dot(d, c), h = b*b - (1. - R*R);
          float rim = sqrt(max(0., 1. - b*b));
          if (b > 0.) {                                                      // the glow also lies under the soft edge of the disc
            vec3 n = normalize(d - c*b);
            col += uSpace*vec3(.25,.55,1.)*exp(-max(0., rim - R)*34.)*.9*smoothstep(-.5,.7,dot(n, uKeyDir));
            col += uSpace*vec3(1.,.40,.12)*exp(-abs(rim - R)*26.)*pow(max(dot(d, uKeyDir), 0.), 16.)*1.6;      // sunrise in the air over the edge
          }
          if (b > 0. && h > 0.) {
            vec3 n = normalize(d*(b - sqrt(h)) - c);
            vec3 tx = normalize(cross(vec3(.3,1.,.1), n)); vec2 q = vec2(atan(n.x, n.z)*2., n.y*3.1);
            float w = fbm(q*vec2(1.3, 4.) + fbm(q*2.3)*1.6);
            vec3 land = mix(vec3(.05,.11,.20), vec3(.50,.42,.34), smoothstep(.35,.72,w));
            land = mix(land, vec3(.92), smoothstep(.55,.85,fbm(q*3.1+4.))*.7);
            float l = dot(n, uKeyDir);
            vec3 day = land*uKey*max(l + .08, 0.)*.30;
            float fr = pow(max(1. - max(dot(n, -d), 0.), 0.), 3.);
            day += vec3(.25,.55,1.)*fr*smoothstep(-.25,.5,l)*2.4;
            day += vec3(1.,.62,.25)*smoothstep(.70,.95,n2(q*90.))*smoothstep(.50,.72,fbm(q*5.))*smoothstep(.02,-.18,l)*.35;   // cities at night
            col = mix(col, day, uSpace*smoothstep(0., .004, h));
          }
        }
        outColor = vec4(col, 1.);
      }` }));
  m.frustumCulled = false; m.renderOrder = -10;
  return m;
}
