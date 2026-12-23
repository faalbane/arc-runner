// Instanced hull geometry. Everything built of metal or stone is one of four shapes drawn from one
// instance layout, so a sector with thousands of parts costs a handful of draw calls.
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

function cylinder(seg = 20) {           // axis along y; bev.x carries the angle for texturing
  const g = { sign: [], bev: [], nor: [], edge: [], idx: [] };
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    for (const y of [-1, 1]) { g.sign.push(c, y, s); g.bev.push(a, 0, 0); g.nor.push(c, 0, s); g.edge.push(0); }
    if (i < seg) { const o = i * 2; g.idx.push(o, o + 1, o + 3, o, o + 3, o + 2); }
  }
  for (const y of [-1, 1]) {
    const o = g.sign.length / 3;
    for (let i = 0; i < seg; i++) { const a = (i / seg) * Math.PI * 2; g.sign.push(Math.cos(a), y, Math.sin(a)); g.bev.push(-1, 0, 0); g.nor.push(0, y, 0); g.edge.push(0); }
    for (let i = 2; i < seg; i++) y > 0 ? g.idx.push(o, o + i, o + i - 1) : g.idx.push(o, o + i - 1, o + i);
  }
  return g;
}

function rock() {
  const ico = new THREE.IcosahedronGeometry(1, 5), p = ico.attributes.position, g = { sign: [], bev: [], nor: [], edge: [], idx: [] };
  const n3 = (x, y, z) => Math.sin(x * 2.1 + 1.3 * Math.sin(y * 1.7 + z)) * Math.sin(y * 2.7 + 0.7) * Math.sin(z * 2.3 + x);
  const shape = (v) => {                // facets cut out of a lumpy ball
    const d = v.clone().normalize(); let r = 0.92 + 0.12 * n3(d.x * 1.6, d.y * 1.6, d.z * 1.6) + 0.06 * n3(d.x * 5, d.y * 5, d.z * 5);
    for (const [x, y, z, c] of ROCK_CUTS) { const q = d.x * x + d.y * y + d.z * z; if (q > 0) r = Math.min(r, c / q); }
    return d.multiplyScalar(r);
  };
  for (let i = 0; i < p.count; i += 3) {
    const v = [0, 1, 2].map((k) => shape(new THREE.Vector3().fromBufferAttribute(p, i + k)));
    const n = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize();
    v.forEach((q) => { const m = n.clone().lerp(q.clone().normalize(), 0.35).normalize(); g.idx.push(g.sign.length / 3); g.sign.push(q.x, q.y, q.z); g.bev.push(0, 0, 0); g.nor.push(m.x, m.y, m.z); g.edge.push(0); });
  }
  return g;
}
const ROCK_CUTS = [[1, 0.2, 0.1, 0.74], [-0.7, 0.7, 0.1, 0.78], [0.1, -0.9, 0.4, 0.7], [0.3, 0.4, 0.87, 0.76], [-0.4, -0.2, -0.9, 0.72], [-0.8, -0.5, 0.33, 0.8], [0.5, 0.8, -0.3, 0.8]].map(([x, y, z, c]) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l, c]; });

function arch(seg = 72) {               // rectangular ring; sign.x runs 0..1 along the arc, y,z are the section
  const g = { sign: [], bev: [], nor: [], edge: [], idx: [] };
  const faces = [[[-1, -1], [-1, 1], -1, 0], [[1, 1], [1, -1], 1, 0], [[1, -1], [-1, -1], 0, -1], [[-1, 1], [1, 1], 0, 1]];
  for (const [p, q, nr, nz] of faces) {
    const o = g.sign.length / 3;
    for (let i = 0; i <= seg; i++) for (const [r, z] of [p, q]) { g.sign.push(i / seg, r, z); g.bev.push(0, 0, 0); g.nor.push(nr, nz, 0); g.edge.push(0); }
    for (let i = 0; i < seg; i++) { const a = o + i * 2; g.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  return g;
}

const VERT = /* glsl */`
  in vec3 position, aBev, normal; in float aEdge;
  in vec4 iA, iB, iQ, iC, iD;
  out vec3 vW, vP, vN, vT, vB; out vec2 vUv; out float vEdge;
  flat out vec4 vC; flat out vec3 vD;       // vD: layer, edge glow, seed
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
        n = normalize(normal/h);
      #else
        p += aBev*min(iD.x, min(h.x, min(h.y, h.z))*.45);
      #endif
      vec3 an = abs(n);
      if (an.x > an.y && an.x > an.z) { uv = p.zy; t = vec3(0.,0.,1.); b = vec3(0.,1.,0.); }
      else if (an.y > an.z) { uv = p.xz; t = vec3(1.,0.,0.); b = vec3(0.,0.,1.); }
      else { uv = p.xy; t = vec3(1.,0.,0.); b = vec3(0.,1.,0.); }
    #endif
    vUv = uv/iB.w + vec2(fract(iD.z*7.13), fract(iD.z*3.71));
    vN = rot(iQ, n); vT = rot(iQ, t); vB = rot(iQ, b);
    vW = rot(iQ, p) + iA.xyz; vEdge = aEdge*iD.y;
    vC = iC; vD = vec3(iA.w, iD.y, iD.z);
    vP = arcBend(vW);
    gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.);
  }`;

const FRAG = /* glsl */`
  uniform sampler2DArray uMapN, uMapC;
  in vec3 vW, vP, vN, vT, vB; in vec2 vUv; in float vEdge;
  flat in vec4 vC; flat in vec3 vD;
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(hash21(i), hash21(i+vec2(1.,0.)), f.x), mix(hash21(i+vec2(0.,1.)), hash21(i+vec2(1.,1.)), f.x), f.y); }
  void main(){
    if (vD.x < -.5) {                       // a light source
      vec3 g = vC.rgb*vC.a;
      outColor = vec4(mix(g, arcHaze(normalize(vP - cameraPosition)), arcFogAmt(vP)*.72), 1.);
      return;
    }
    float L = vD.x;
    vec4 n0 = texture(uMapN, vec3(vUv, L)), c0 = texture(uMapC, vec3(vUv, L));
    vec4 n1 = texture(uMapN, vec3(vUv*5.17 + .37, L > 4.5 ? L : 0.));    // fine plating for close passes
    vec3 v = cameraPosition - vP; float dist = length(v); vec3 V = v/dist;
    float near = smoothstep(130., 20., dist);
    vec2 nxy = (n0.xy*2.-1.) + (n1.xy*2.-1.)*.55*near;
    vec3 N = normalize(normalize(vN) + normalize(vT)*nxy.x*1.15 + normalize(vB)*nxy.y*1.15);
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
    outColor = vec4(arcFog(col, vP), 1.);
  }`;

export class Pool {
  constructor(shape, max) {
    const src = shape === 'box' ? chamferBox() : shape === 'plain' ? plainBox() : shape === 'cyl' ? cylinder() : shape === 'rock' ? rock() : arch();
    const g = (this.geometry = new THREE.InstancedBufferGeometry());
    const add = (name, arr, n) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(arr), n));
    add('position', src.sign, 3); add('aBev', src.bev, 3); add('normal', src.nor, 3); add('aEdge', src.edge, 1); g.setIndex(src.idx);
    this.data = new Float32Array(max * STRIDE);
    const ib = (this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE)); ib.setUsage(THREE.DynamicDrawUsage);
    ib.onUpload(() => { this.lo = Infinity; this.hi = -1; });     // changes pile up until the GPU has them
    ['iA', 'iB', 'iQ', 'iC', 'iD'].forEach((n, i) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, i * 4)));
    const def = shape === 'cyl' ? 'SHAPE_CYL' : shape === 'rock' ? 'SHAPE_ROCK' : shape === 'arch' ? 'SHAPE_ARCH' : 'SHAPE_BOX';
    this.mesh = new THREE.Mesh(g, arcMaterial({ vertex: VERT, fragment: FRAG, defines: { [def]: 1 }, side: shape === 'arch' ? THREE.DoubleSide : THREE.FrontSide }));
    this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false;
    this.max = max; this.free = []; this.top = 0; this.lo = Infinity; this.hi = -1; this.dropped = 0; g.instanceCount = 0;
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
  touch(i) { if (i < this.lo) this.lo = i; if (i > this.hi) this.hi = i; }
  move(i, x, y, z) { const p = i * STRIDE, d = this.data; d[p] = x; d[p + 1] = y; d[p + 2] = z; this.touch(i); }
  turn(i, qx, qy, qz, qw) { const p = i * STRIDE + 8, d = this.data; d[p] = qx; d[p + 1] = qy; d[p + 2] = qz; d[p + 3] = qw; this.touch(i); }
  color(i, r, g, b, gain) { const p = i * STRIDE + 12, d = this.data; d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = gain; this.touch(i); }
  remove(i) { if (i < 0) return; this.data.fill(0, i * STRIDE, i * STRIDE + STRIDE); this.touch(i); this.free.push(i); }
  clear() { this.data.fill(0); this.free.length = 0; this.top = 0; this.lo = 0; this.hi = this.max - 1; this.geometry.instanceCount = 0; }
  shift(dz) { for (let i = 0; i < this.top; i++) this.data[i * STRIDE + 2] += dz; this.lo = 0; this.hi = Math.max(this.hi, this.top - 1); }
  flush() {
    if (this.hi < this.lo) return;
    this.buffer.clearUpdateRanges(); this.buffer.addUpdateRange(this.lo * STRIDE, (this.hi - this.lo + 1) * STRIDE); this.buffer.needsUpdate = true;
  }
}
const WHITE = [1, 1, 1];

// Soft beams of light: a strip that turns about its own axis to face the camera.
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
          vec3 a = arcBend(iA.xyz), b = arcBend(iA.xyz + iB.xyz);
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
          outColor = vec4(vC.rgb*vC.a*a*(1.-arcFogAmt(vP)), 0.);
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
          vec3 c = normalize(vec3(-.62, -.34, -1.)); float R = .40;          // planet: angular size by sine
          float b = dot(d, c), h = b*b - (1. - R*R);
          float rim = sqrt(max(0., 1. - b*b));
          if (b > 0.) {                                                      // the glow also lies under the soft edge of the disc
            vec3 n = normalize(d - c*b);
            col += uSpace*vec3(.25,.55,1.)*exp(-max(0., rim - R)*34.)*.9*smoothstep(-.5,.7,dot(n, uKeyDir));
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
