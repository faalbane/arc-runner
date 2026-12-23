// The two scenes that are not flown: dropping the bomb into the reactor, and getting away from the Arc.
// Both are pure functions of their clock: any moment can be drawn on its own, and skipping is only a jump in time.
import * as THREE from '../vendor/three.module.min.js';
import { arcMaterial, U, setPalette } from './glsl.js';
import { Pool, Shafts } from './hull.js';
import { LAYER } from './textures.js';
import { Rng } from './rng.js';
import { SPEED, ESCAPE } from './config.js';

const { sin, cos, min, max, abs, PI, exp, sqrt, atan2, hypot } = Math, TAU = PI * 2;
const clamp01 = (v) => min(1, max(0, v)), mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };          // slow in, slow out
const span = (t, a, b) => ease((t - a) / (b - a));
const qAxis = (x, y, z, a) => { const s = sin(a / 2), l = hypot(x, y, z); return [x / l * s, y / l * s, z / l * s, cos(a / 2)]; };
const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
// A smooth curve through [time, value] keys.
function track(keys, t) {
  const n = keys.length; if (t <= keys[0][0]) return keys[0][1]; if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0; while (t > keys[i + 1][0]) i++;
  const p1 = keys[i], p2 = keys[i + 1], p0 = keys[i - 1] || p1, p3 = keys[i + 2] || p2, h = p2[0] - p1[0], u = (t - p1[0]) / h;
  const m1 = i ? (p2[1] - p0[1]) / (p2[0] - p0[0]) * h : 0, m2 = i + 2 < n ? (p3[1] - p1[1]) / (p3[0] - p1[0]) * h : 0;
  return (2 * u ** 3 - 3 * u * u + 1) * p1[1] + (u ** 3 - 2 * u * u + u) * m1 + (3 * u * u - 2 * u ** 3) * p2[1] + (u ** 3 - u * u) * m2;
}

// ---- light and air of the sets --------------------------------------------------------------------------
// One great light (the core, later the blast), fire welling up from below, and air that both of them light up.
const S = {
  uCoreP: { value: new THREE.Vector3() }, uCoreC: { value: new THREE.Vector3() }, uCoreR: { value: 34 }, uGlow: { value: 1.5 }, uCoreX: { value: new THREE.Vector3() }, uGate: { value: new THREE.Vector4(0, 0, 0, -9) }, uNeon: { value: 1 },
  uAirC: { value: new THREE.Vector3() }, uAirD: { value: 0.001 }, uFlameC: { value: new THREE.Vector3() }, uFlame: { value: new THREE.Vector2(-1e4, 60) },
  uRage: { value: 0 }, uWave: { value: -1e4 }, uTear: { value: 0 }, uPower: { value: 1 }, uClock: { value: 0 }, uFront: { value: -1 }, uMouth: { value: -1 },
};
const AIR = /* glsl */`
  uniform vec3 uCoreP, uCoreC, uCoreX, uAirC, uFlameC; uniform float uCoreR, uGlow, uAirD, uRage, uWave, uPower, uClock, uFront, uMouth, uNeon, uTear; uniform vec2 uFlame; uniform vec4 uGate;
  // The light may also be a bar as wide as the hall, uCoreX being half of it: what counts then is its nearest point.
  float along(vec3 q, vec3 x){ return clamp(-dot(q, x)/max(dot(x, x), 1e-3), -1., 1.); }
  // Light scattered towards the camera on the way to w: a point light in thin air has a closed form.
  vec3 airLight(vec3 w){
    vec3 v = w - cameraPosition; float d = max(length(v), .01); v /= d;
    vec3 q = uCoreP - cameraPosition; q += uCoreX*along(q - v*dot(q, v), uCoreX - v*dot(uCoreX, v)); float m = dot(q, v), h = sqrt(max(dot(q, q) - m*m, uCoreR*uCoreR));
    vec3 c = uCoreC*uGlow*(atan((d - m)/h) + atan(m/h))/h;
    float a = max((cameraPosition.y - uFlame.x)/uFlame.y, 0.), b = max((w.y - uFlame.x)/uFlame.y, 0.), k = b - a;
    return c + uFlameC*d*.0010*(abs(k) < .01 ? exp(-a) : (exp(-a) - exp(-b))/k);
  }
  vec3 air(vec3 c, vec3 w){ float f = exp(-length(w - cameraPosition)*uAirD); return c*f + uAirC*(1.-f) + airLight(w); }
  float h3(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y)*p.z); }
  float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); vec2 e = vec2(0.,1.);
    return mix(mix(mix(h3(i), h3(i+e.yxx), f.x), mix(h3(i+e.xyx), h3(i+e.yyx), f.x), f.y), mix(mix(h3(i+e.xxy), h3(i+e.yxy), f.x), mix(h3(i+e.xyy), h3(i+e.yyy), f.x), f.y), f.z); }
  float fbm3(vec3 p){ return n3(p)*.5 + n3(p*2.07 + 9.)*.26 + n3(p*4.3 + 17.)*.14 + n3(p*8.9 + 3.)*.10; }`;

// The hull shader of the sets: same instances and textures as the world's, but it can be turned, torn apart, and lit by the core.
const SET_VERT = /* glsl */`
  in vec3 position, aBev, normal; in float aEdge; in vec4 iA, iB, iQ, iC, iD;
  uniform float uTear; uniform vec3 uCoreP;
  out vec3 vW, vN, vT, vB; out vec2 vUv; out float vEdge; flat out vec4 vC; flat out vec3 vD;
  vec3 rot(vec4 q, vec3 v){ return v + 2.*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
  void main(){
    vec3 h = iB.xyz, p, n = normal, t, b; vec2 uv; float loose = 0.; vec3 at = iA.xyz;
    #if defined(SHAPE_ARCH)
      float a = iD.x + position.x*iD.w; vec2 e = vec2(cos(a), sin(a)); float r = h.x + position.y*h.y;
      p = vec3(e*r, position.z*h.z); n = vec3(e*normal.x, normal.y); t = vec3(-e.y, e.x, 0.); b = abs(normal.y) > .5 ? vec3(e, 0.) : vec3(0.,0.,1.);
      uv = vec2(a*h.x, abs(normal.y) > .5 ? r : p.z);
      #ifndef BURN
        if (iD.y > .5) { loose = 1.; float m = iD.x + iD.w*.5; vec3 k = vec3(cos(m), sin(m), 0.)*h.x; p -= k; at += rot(iQ, k); }      // it turns about its own middle
      #endif
    #elif defined(SHAPE_CYL)
      p = position*h; n = normalize(normal/vec3(h.x, 1., h.z)); loose = iD.w;
      if (aBev.x < -.5) { uv = p.xz; t = vec3(1.,0.,0.); b = vec3(0.,0.,1.); n = normal; }
      else { uv = vec2(aBev.x*max(h.x, h.z), p.y); t = vec3(-position.z, 0., position.x); b = vec3(0.,1.,0.); }
    #else
      p = position*h + aBev*min(iD.x, min(h.x, min(h.y, h.z))*.45); vec3 an = abs(n); loose = iD.w;
      if (an.x > an.y && an.x > an.z) { uv = p.zy; t = vec3(0.,0.,1.); b = vec3(0.,1.,0.); }
      else if (an.y > an.z) { uv = p.xz; t = vec3(1.,0.,0.); b = vec3(0.,0.,1.); }
      else { uv = p.xy; t = vec3(1.,0.,0.); b = vec3(0.,1.,0.); }
    #endif
    vUv = uv/iB.w + vec2(fract(iD.z*7.13), fract(iD.z*3.71));
    n = rot(iQ, n); t = rot(iQ, t); b = rot(iQ, b); p = rot(iQ, p);
    mat3 m = mat3(modelMatrix); vec3 c = (modelMatrix*vec4(at, 1.)).xyz; p = m*p; n = m*n; t = m*t; b = m*b;
    if (loose > 0. && uTear > 0.) {             // blown off: the nearer the blast, the sooner and the faster
      vec3 o = c - uCoreP, r = hash33(vec3(iD.z*91., iA.x*.13 + 5., iA.y*.17)); float d = length(o), T = max(uTear - d*.0011/loose, 0.);
      vec3 k = normalize(r - .5 + vec3(.001)); float a = T*mix(.6, 3.2, r.x), cs = cos(a), sn = sin(a);
      #define TURN(v) (v*cs + cross(k, v)*sn + k*dot(k, v)*(1. - cs))
      p = TURN(p); n = TURN(n); t = TURN(t); b = TURN(b);
      c += (o/d + (r - .5)*.9)*loose*mix(60., 190., r.y)*T;
    }
    vN = n; vT = t; vB = b; vEdge = aEdge*iD.y; vC = iC; vD = vec3(iA.w, iD.y, iD.z);
    vW = arcBend(c + p); gl_Position = projectionMatrix*viewMatrix*vec4(vW, 1.);
  }`;
const SET_FRAG = /* glsl */`
  uniform sampler2DArray uMapN, uMapC; ${AIR}
  in vec3 vW, vN, vT, vB; in vec2 vUv; in float vEdge; flat in vec4 vC; flat in vec3 vD;
  float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hash21(i), hash21(i+vec2(1.,0.)), f.x), mix(hash21(i+vec2(0.,1.)), hash21(i+vec2(1.,1.)), f.x), f.y); }
  void main(){
    float hit = smoothstep(uWave + 4., uWave - 4., vW.y);        // the shock has been here: the lamps are out, the alarm is on
    // Outside: the fire spreads through the ring both ways from its heart. Parts carry their place along it (0..1) as seed.
    float lit = uFront > 0. ? max(smoothstep(uFront + .004, uFront - .016, abs(vD.z - .52)), smoothstep(uMouth + .003, uMouth - .012, vD.z)*smoothstep(-4., 4., dot(vW, uGate.xyz) - uGate.w)) : 0.;
    if (vD.x < -.5) {
      #ifdef BURN                           // the fire inside. After the blast it goes to pieces and dies down
        // At the mouth it is seen from close by: finer, deeper in colour, and not there at all before it has come through
        bool close = vC.r > 1.5 && uTear <= 0.; if (vC.r > 1.5 && lit < .02) discard; vec3 p = vW*(close ? vC.r : 1.);
        float q = n3(p*.045 + vec3(0.,0.,uClock*2.2))*.6 + n3(p*.17 - vec3(0.,uClock*3.1,0.))*.4, die = exp(-uTear*.33); if (close) q = clamp((q - .5)*2.6 + .40, 0., 1.);
        if (uTear > .2 && n3(vW*.021 + 3.) + .25*n3(vW*.08) < .18 + (1. - die)*.85) discard;
        vec3 c = close ? mix(vec3(1.6,.26,.02), vec3(5.4,2.1,.42), q*q*1.4) : mix(vec3(2.6,.50,.06), vec3(7.,3.2,1.), q*q*1.6*die);
        outColor = vec4(air(c*vC.a*lit*(.30 + 1.4*q)*(.12 + .88*die)*(vD.z < .1 ? .55 : 1.), vW), 1.); return;
      #endif
      float beat = pow(.5 + .5*sin(uClock*7.2 - vW.y*.035 + vD.z*1.5), 3.);
      vec3 g = mix(vC.rgb*uPower, vec3(1.3,.075,.02)*(.10 + beat), hit*step(vD.y, .5))*vC.a; if (vD.z < .068) g *= uNeon;
      outColor = vec4(air(g, vW), 1.); return;
    }
    vec4 n0 = texture(uMapN, vec3(vUv, vD.x)), c0 = texture(uMapC, vec3(vUv, vD.x)), n1 = texture(uMapN, vec3(vUv*5.17 + .37, vD.x > 4.5 ? vD.x : 0.));
    vec3 v = cameraPosition - vW; float dist = length(v), near = smoothstep(130., 20., dist); vec3 V = v/dist;
    vec2 nxy = (n0.xy*2.-1.) + (n1.xy*2.-1.)*.55*near;
    vec3 N = normalize(normalize(vN) + normalize(vT)*nxy.x*1.15 + normalize(vB)*nxy.y*1.15);
    float big = n2(vUv*1.7 + vD.z*31.)*.6 + n2(vUv*.31 + vD.z*13.)*.4, on = vD.x > 4.5 && vD.x < 5.5 ? 0. : smoothstep(.75, .95, c0.a);
    vec3 alb = uHull*c0.r*vC.rgb*mix(.62, 1.28, big); alb = mix(alb, vec3(.62,.16,.03)*c0.r*.8, on);
    float rough = clamp(c0.g + (n1.b-1.)*-.1*near + (big-.5)*.12, .09, 1.), metal = c0.b, ao = n0.b*mix(1., n1.b, near*.6);
    vec3 col = arcShade(vW, N, V, alb, rough, metal, ao);
    vec3 F0 = mix(vec3(.04), alb, metal), dif = alb*(1.-metal*.9), L = uCoreP - vW; L += uCoreX*along(L, uCoreX); float d2 = dot(L, L); L /= sqrt(d2);
    col += uCoreC*(30000./(d2 + 900.))*arcLobe(L, N, V, dif, F0, max(rough, uCoreX == vec3(0.) ? .3 : .55))*mix(ao, 1., .3);
    col += alb*ao*vec3(.55,.62,.72)*max(dot(N, V), 0.)*smoothstep(30., 4., dist);          // what is close must read
    float low = exp(-max(vW.y - uFlame.x, 0.)/uFlame.y);
    col += uFlameC*low*(alb*.9 + .05)*ao*(.35 + .9*max(-N.y, 0.) + .5*pow(max(1. - max(dot(N, V), 0.), 0.), 3.));
    col += vec3(3.2,.95,.17)*uFire*(alb + .04)*ao*max(N.z*.85 + .15, 0.);                 // the fire that follows
    float w = (vW.y - uWave)/7.; col += (uCoreC*.35 + .3)*exp(-w*w)*(alb + .12)*ao;      // the shock front itself
    vec3 win = mix(mix(uLamp, vec3(.75,.92,1.1), .7)*uPower, vec3(1.6,.12,.03)*(.35 + .25*sin(uClock*7.2 - vW.y*.035)), hit);
    if (lit > 0.) win = mix(win, vec3(6.,1.9,.35)*(.5 + n3(vW*.03 + uClock*1.7)), lit);
    col += win*n0.a*n0.a*(vC.a + lit*2.)*(1. + min(dist, 900.)*.0022);
    col += (uCoreC*.55 + .02)*vEdge*(1. + smoothstep(400., 60., dist));
    outColor = vec4(air(col, vW), 1.);
  }`;
const SHAPES = { box: 'SHAPE_BOX', plain: 'SHAPE_BOX', cyl: 'SHAPE_CYL', arch: 'SHAPE_ARCH' }, materials = {};
const setMaterial = (shape) => (materials[shape === 'plain' ? 'box' : shape] ??= arcMaterial({ vertex: SET_VERT, fragment: SET_FRAG, uniforms: S, defines: shape === 'fire' ? { SHAPE_ARCH: 1, BURN: 1 } : { [SHAPES[shape]]: 1 }, side: shape === 'arch' || shape === 'fire' ? THREE.DoubleSide : THREE.FrontSide }));

// A piece of scenery with a transform of its own. Parts are described as for the world's pools.
class Kit {
  // An arch has 40 cuts along it. One that turns only a little can do with fewer: steps says how many of them make one.
  constructor(sizes, steps = {}) {
    this.object = new THREE.Group(); this.pools = {};
    for (const k in sizes) {
      const p = this.pools[k] = new Pool(k === 'fire' ? 'arch' : k, sizes[k]), n = steps[k], f = []; p.mesh.material = setMaterial(k); p.mesh.renderOrder = -5; this.object.add(p.mesh);
      if (n) for (const face of [3, 0, 1, 2]) for (let i = 0; i < 40; i += n) { const a = face * 82 + i * 2, b = a + 2 * n; f.push(a, b, a + 1, a + 1, b, b + 1); }      // its front first, for that hides the rest
      if (n) p.geometry.setIndex(f);
    }
  }
  put(pool, o) { return this.pools[pool].add(o); }
  lamp(x, y, z, hx, hy, hz, col, gain, o) { return this.put('plain', { x, y, z, hx, hy, hz, layer: -1, tint: col, glow: gain, ...o }); }
  flush() { for (const p of Object.values(this.pools)) p.flush(); return this; }
  // For sets that stay as they are: the parts a camera meets first are drawn first, so what they hide costs nothing.
  sort(key) {
    for (const [k, p] of Object.entries(this.pools)) {
      const n = p.data.length / p.max, rows = Array.from({ length: p.top }, (_, i) => { const row = p.data.slice(i * n, i * n + n); return [key(row, k), row]; });
      rows.sort((a, b) => a[0] - b[0]).forEach(([, row], i) => p.data.set(row, i * n));
    }
    return this;
  }
}
const glowing = (geometry, vertex, fragment, opts = {}, order = -4) => { const m = new THREE.Mesh(geometry, arcMaterial({ vertex, fragment, uniforms: { ...S, ...opts.uniforms }, ...opts.material })); m.frustumCulled = false; m.renderOrder = order; return m; };

// ---- the reactor ----------------------------------------------------------------------------------------
// A shaft 300 m across and more than a kilometre deep, standing on its end behind the start of the course. At the
// bottom an iris of steel blades looks up, with a star for a pupil. Angles run so that the door to the hall is at PI/2.
const SHAFT = { r: 150, z: 195, core: -430, top: 710 }, DOOR = { w: 46, h: 21, z: 45 };
const COLD = [0.72, 0.92, 1.1], AMBER = [1, 0.62, 0.25], FLAT = qAxis(1, 0, 0, -PI / 2);
const facing = (a) => qAxis(0, 1, 0, a + PI / 2);                    // turns a part's z axis outwards at angle a

function buildShaft() {
  const K = new Kit({ box: 2600, plain: 2600, cyl: 260, arch: 230 }), r = new Rng('arc-reactor-1'), { r: R, core, top } = SHAFT;
  const at = (a, d) => [cos(a) * d, -sin(a) * d], T = (a = 0.6, b = 1.05) => { const t = r.range(a, b); return [t, t, t]; };
  const ring = (y, rad, w, h, o) => K.put('arch', { x: 0, y, z: 0, hx: rad, hy: w, hz: h, q: FLAT, layer: LAYER.rib, uv: 24, tint: T(), bevel: 0, len: TAU, seed: r.next(), ...o });
  const wall = (pool, a, d, y, hx, hy, hz, o) => { const [x, z] = at(a, d); return K.put(pool, { x, y, z, hx, hy, hz, q: facing(a), layer: LAYER.greeble, uv: 40, tint: T(), seed: r.next(), bevel: 0.5, ...o }); };
  const door = (a, y, pad = 0) => abs(y) < 33 && abs(((a - PI / 2 + PI) % TAU + TAU) % TAU - PI) < 0.40 + pad;
  const lamp = (a, d, y, hx, hy, hz, col, gain, o) => { const [x, z] = at(a, d); K.lamp(x, y, z, hx, hy, hz, col, gain, { q: facing(a), ...o }); };

  // Tiers: a deck, its rim of lamps, machinery between one deck and the next. The one with the door is taller.
  const decks = []; for (let y = -33 - 44 * 8; y < -30; y += 44) decks.push(y); for (let y = 33; y < top; y += 44) decks.push(y);
  decks.forEach((y, i) => {
    const next = decks[i + 1] ?? y + 44, mid = (y + next) / 2, half = (next - y) / 2, far = y > 420;
    ring(y, R + 9, 13, 1.3, { layer: LAYER.rib }); ring(y - 1.8, R - 3.2, 1.1, 2.6, { layer: i % 3 ? LAYER.greeble : LAYER.hazard, uv: 14 });
    ring(y - 5, R + 12, 3, 3.4, { layer: LAYER.pipes, uv: 30 });
    for (let k = 0, a = r.range(0, 6); k < 5; k++) { const len = r.range(0.5, 1.15); ring(y + 0.2, R - 4.5, 0.16, 0.22, { layer: -1, tint: COLD, glow: i % 4 ? 2.6 : 4.5, bevel: a, len }); a += len + r.range(0.05, 0.35); }
    for (let k = 0; k < 26; k++) {
      const a = (k + 0.5) / 26 * TAU; if (door(a, mid)) continue;
      const d = r.range(-3, 7), layer = r.weighted([[LAYER.windows, 6], [LAYER.greeble, 5], [LAYER.pipes, 3], [LAYER.rib, 2]]);
      wall('box', a, R + 24 + d, mid, 18.4, half - 1.6, 12, { layer, uv: r.pick([40, 56, 80]), glow: r.chance(0.7) ? 1.8 : 0.3, bevel: 0.7, tint: T(0.45, 1.1) });
      if (far) continue;
      for (let j = 0; j < 2; j++) { const hy = r.range(2, half * 0.7), b = a + r.range(-0.1, 0.1); if (!door(b, mid, 0.06)) wall('plain', b, R + 9 + r.range(0, 4), y + hy + 1, r.range(1.4, 6), hy, r.range(1.5, 4), { layer: r.pick([LAYER.greeble, LAYER.panel, LAYER.pipes]), uv: 22 }); }
      if (r.chance(0.5)) lamp(a + r.range(-0.08, 0.08), R + 11 + d, y + r.range(6, 20), r.range(0.8, 3.2), 0.16, 0.3, r.chance(0.8) ? COLD : AMBER, r.range(2, 6));
    }
  });
  // What holds it up, and what feeds it
  for (let k = 0; k < 18; k++) {
    const a = (k + 0.5) / 18 * TAU;
    for (let y = -418; y < top; y += 88) {
      const c = y + 44; if (abs(c) < 40 && door(a, 0, 0.12)) continue;
      wall('box', a, R - 1, c, 2.6, 43.4, 5.2, { layer: LAYER.rib, uv: 18, tint: T(0.8, 1), bevel: 0.6 });
      for (const h of [-26, 18]) if (!door(a, c + h, 0.1)) lamp(a, R - 6.4, c + h, 0.18, r.range(5, 13), 0.15, COLD, 3.4);
    }
  }
  for (let k = 0; k < 34; k++) {
    const a = r.range(0, TAU), n = r.int(1, 3); if (door(a, 0, 0.12)) continue;
    for (let j = 0; j < n; j++) { const rad = r.range(0.5, 2.4), [x, z] = at(a + j * 0.036, R - 7 - rad); K.put('cyl', { x, y: 140, z, hx: rad, hy: 560, hz: rad, layer: LAYER.pipes, uv: 16, tint: T(), seed: r.next() }); }
  }
  // Bridges and booms reach into the shaft: they are what rushes past
  for (let k = 0; k < 17; k++) {
    const y = -190 + k * 47 + r.range(-8, 8), a = k * 2.4 + r.range(-0.3, 0.3), D = r.range(62, 122), L = sqrt(R * R - D * D) + 4, [x, z] = at(a, D);
    if (abs(y) < 60) continue;
    K.put('box', { x, y, z, hx: L, hy: 1.5, hz: 2.6, q: facing(a), layer: LAYER.rib, uv: 14, tint: T(0.8, 1), seed: r.next(), bevel: 0.3 });
    K.put('plain', { x, y: y - 3.4, z, hx: L, hy: 0.5, hz: 0.5, q: facing(a), layer: LAYER.pipes, uv: 10, tint: T(), seed: r.next() });
    for (let j = -3; j <= 3; j++) { const u = j * L / 3.6, c = -sin(a), s = -cos(a); K.lamp(x + c * u, y - 1.7, z + s * u, 1.6, 0.14, 0.3, COLD, 4.5, { q: facing(a) }); K.put('plain', { x: x + c * (u + 6), y: y - 2.4, z: z + s * (u + 6), hx: 0.3, hy: 1.4, hz: 0.3, q: facing(a), layer: LAYER.rib, uv: 8, seed: r.next() }); }
  }
  for (let k = 0; k < 26; k++) {
    const y = -345 + k * 38 + r.range(-10, 10), a = k * 2.05 + r.range(-0.3, 0.3), L = r.range(20, 40); if (door(a, y * 0.5, 0.3)) continue;
    wall('box', a, R + 4 - L, y, 2.4, 2.2, L, { layer: r.pick([LAYER.rib, LAYER.hazard]), uv: 18, bevel: 0.4 });
    wall('box', a, R + 2 - 2 * L, y - 2.5, 4.6, 4.2, 5, { layer: LAYER.greeble, uv: 16 }); lamp(a, R - 4 - 2 * L, y - 3, 2.6, 0.2, 0.2, k % 3 ? COLD : AMBER, 7);
    const [x, z] = at(a, R + 8 - 2 * L); if (y > 40 || y < -160) K.put('cyl', { x, y: y + 70, z, hx: 0.16, hy: 70, hz: 0.16, layer: LAYER.rib, uv: 6 });
  }
  // The shell behind it all, open only at the door
  const shell = (y, h, o) => ring(y, R + 40, 2, h, { layer: LAYER.greeble, uv: 90, tint: [0.4, 0.4, 0.4], ...o });
  shell((-520 - 33) / 2, (520 - 33) / 2); shell((top + 33) / 2, (top - 33) / 2); shell(0, 33, { bevel: PI / 2 + 0.42, len: TAU - 0.84 });
  K.put('cyl', { x: 0, y: top + 4, z: 0, hx: R + 42, hy: 2, hz: R + 42, layer: LAYER.greeble, uv: 120, tint: [0.25, 0.25, 0.25] });
  K.put('cyl', { x: 0, y: -520, z: 0, hx: R + 42, hy: 2, hz: R + 42, layer: LAYER.greeble, uv: 60, tint: [0.5, 0.5, 0.5] });

  // The iris
  const N = 34;
  for (let j = 0; j < N; j++) for (let k = 0; k < 4; k++) {
    const a = j / N * TAU + k * 0.17, d = 134 - k * 23, [x, z] = at(a, d);
    K.put('box', { x, y: core + 44 - k * 9 + (j % 2) * 1.4, z, hx: 10.6 - k * 2.0, hy: 0.7, hz: 14.5, q: qMul(facing(a + 0.42), qAxis(1, 0, 0, -0.34)), layer: k % 2 ? LAYER.panel : LAYER.mono, uv: 26, tint: [0.8, 0.85, 0.9], edge: 0.16 + 0.10 * k, seed: r.next(), bevel: 0.22, len: 1 });
  }
  for (const [d, y, w, g] of [[143, 50, 0.7, 4], [66, 8, 0.5, 5], [78, -14, 0.8, 3], [100, -22, 0.8, 2.2], [122, -30, 0.8, 1.6]]) ring(core + y, d, w, 0.5, { layer: -1, tint: COLD, glow: g });
  ring(core + 47, 147, 5, 5, { layer: LAYER.hazard, uv: 20 });
  // Pylons that hold the star, each with a needle of light
  for (let k = 0; k < 8; k++) {
    const a = (k + 0.5) / 8 * TAU; wall('box', a, 112, core - 6, 5, 7, 40, { uv: 24, bevel: 1 }); wall('box', a, 84, core - 6, 3, 4, 16, { layer: LAYER.rib, uv: 12, edge: 0.4 });
    lamp(a, 53, core - 4, 0.28, 0.28, 18, [0.6, 0.9, 1.2], 9);
  }

  // The door: a wall of armour, a passage 45 m deep, light at the end
  const put = (x, y, z, hx, hy, hz, o) => K.put('box', { x, y, z: z - SHAFT.z, hx, hy, hz, layer: LAYER.panel, uv: 30, tint: T(0.75, 0.95), seed: r.next(), bevel: 0.8, ...o }), { w, h } = DOOR, deep = DOOR.z / 2;
  for (const m of [-1, 1]) {
    put(m * (w + 8), 0, DOOR.z + 3, 8, 34, 9, { layer: LAYER.rib, uv: 26, bevel: 1.4 }); put(m * (w + 20), 0, DOOR.z + 6, 6, 32, 7, { layer: LAYER.greeble, uv: 24 });
    put(0, m * (h + 7), DOOR.z + 3, w + 2, 7, 9, { layer: LAYER.greeble, uv: 30, bevel: 1.4 }); put(0, m * (h + 1.4), DOOR.z + 12.5, w, 1.4, 1, { layer: LAYER.hazard, uv: 16, bevel: 0.2 });
    put(m * (w + 1), 0, 26, 3.4, h, 3, { layer: LAYER.hazard, uv: 16 });                                  // the leaves, run back
    put(m * (w + 5), 0, deep, 4, h + 4, deep - 0.5, { layer: LAYER.rib, uv: 20 }); put(0, m * (h + 4), deep, w + 9, 4, deep - 0.5, { layer: LAYER.panel, uv: 34 });
    for (let k = -4; k <= 4; k++) K.lamp(k * 10, m * (h - 0.1), 12.6 + DOOR.z - SHAFT.z, 2.6, 0.12, 0.3, COLD, 5);
    for (const z of [5, 14, 23, 32, 41]) {                                                                // frames down the passage, a line of light on each
      put(m * (w + 0.2), 0, z, 1.6, h + 1, 1.5, { layer: LAYER.rib, uv: 12, bevel: 0.4 }); put(0, m * (h + 0.2), z, w + 1, 1.6, 1.5, { layer: LAYER.rib, uv: 12, bevel: 0.4 });
      K.lamp(m * (w - 1.5), 0, z - SHAFT.z, 0.12, h * 0.82, 0.3, COLD, 6); K.lamp(0, m * (h - 1.5), z - SHAFT.z, w * 0.9, 0.10, 0.3, COLD, 6);
    }
    for (let k = 0; k < 5; k++) put(m * (w + 12), -26 + k * 13, DOOR.z + 13, 3.6, 2.6, 1.4, { layer: LAYER.greeble, uv: 10, bevel: 0.3 });
  }
  return K.sort((p) => -p[1]).flush();
}

// Star, rings, bomb
const STAR_VERT = /* glsl */`in vec3 position; out vec3 vN, vW; uniform float uStar; void main(){ vN = position; vW = (modelMatrix*vec4(position*uStar, 1.)).xyz; gl_Position = projectionMatrix*viewMatrix*vec4(vW, 1.); }`;
const STAR_FRAG = /* glsl */`in vec3 vN, vW; uniform float uHot; ${AIR}
  void main(){
    vec3 n = normalize(vN), V = normalize(cameraPosition - vW); float t = uClock*(.35 + uRage);
    float a = fbm3(n*3.1 + vec3(0.,t*.6,t*.3)), b = fbm3(n*7. + a*2.6 - vec3(t,0.,t*.5)), veins = pow(1. - abs(b*2. - 1.), 5.), rim = pow(max(1. - dot(n, V), 0.), 2.);
    vec3 cold = mix(vec3(.16,.50,.95), vec3(2.4,3.3,4.0), smoothstep(.30, .72, a*.55 + b*.5)) + vec3(1.2,2.1,2.8)*veins + vec3(.5,1.3,2.4)*rim;
    vec3 fury = mix(vec3(1.3,.14,.012), vec3(4.2,1.7,.36), smoothstep(.34, .68, a*.5 + b*.5)) + vec3(2.4,.9,.18)*veins;
    outColor = vec4(min(mix(cold, fury, uRage)*uHot + airLight(vW)*.5, vec3(40.)), 1.);
  }`;
function buildStar(u) {
  const o = new THREE.Group(), rings = [];
  o.add(glowing(new THREE.SphereGeometry(1, 48, 32), STAR_VERT, STAR_FRAG, { uniforms: u }));
  for (const R of [45, 53, 62]) {
    const K = new Kit({ arch: 3, box: 8 });
    K.put('arch', { x: 0, y: 0, z: 0, hx: R, hy: 1.5, hz: 2.3, layer: LAYER.greeble, uv: 12, tint: [0.7, 0.7, 0.75], bevel: 0, len: TAU });
    K.put('arch', { x: 0, y: 0, z: 0, hx: R + 1.7, hy: 0.16, hz: 0.3, layer: -1, tint: COLD, glow: 5, edge: 0, bevel: 0.3, len: 4.4 });
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; K.put('box', { x: cos(a) * R, y: sin(a) * R, z: 0, hx: 3, hy: 4.4, hz: 3.4, rot: a, layer: LAYER.rib, uv: 9, bevel: 0.5, edge: 0.2 }); }
    K.object.rotation.order = 'YXZ'; rings.push(K.flush()); o.add(K.object);
  }
  o.rings = rings; return o;
}
function buildBomb() {
  const K = new Kit({ cyl: 8, box: 12, plain: 8 }), steel = [2.6, 2.6, 2.7];
  K.put('cyl', { x: 0, y: 0, z: 0, hx: 0.20, hy: 0.62, hz: 0.20, layer: LAYER.panel, uv: 2.2, tint: steel }); K.put('cyl', { x: 0, y: -0.70, z: 0, hx: 0.155, hy: 0.10, hz: 0.155, layer: LAYER.rib, uv: 1, tint: [0.4, 0.4, 0.4] });
  K.put('cyl', { x: 0, y: -0.83, z: 0, hx: 0.09, hy: 0.05, hz: 0.09, layer: LAYER.rib, uv: 1, tint: steel }); K.put('cyl', { x: 0, y: 0.72, z: 0, hx: 0.13, hy: 0.14, hz: 0.13, layer: LAYER.rib, uv: 1, tint: [0.5, 0.5, 0.5] });
  for (const y of [-0.42, 0.30]) K.put('cyl', { x: 0, y, z: 0, hx: 0.207, hy: 0.045, hz: 0.207, layer: LAYER.hazard, uv: 1.4, tint: [1.2, 1.2, 1.2] });
  for (let i = 0; i < 4; i++) { const a = i / 4 * TAU + 0.4; K.put('box', { x: cos(a) * 0.27, y: 0.78, z: -sin(a) * 0.27, hx: 0.008, hy: 0.20, hz: 0.15, q: facing(a), layer: LAYER.panel, uv: 1.5, tint: steel, bevel: 0.004 }); }
  K.lamp(0, 0.90, 0, 0.05, 0.03, 0.05, [1, 0.12, 0.04], 14, { edge: 1 }); for (let i = 0; i < 4; i++) { const a = i / 4 * TAU + 1.2; K.lamp(cos(a) * 0.2, 0.06, -sin(a) * 0.2, 0.018, 0.10, 0.018, [1, 0.45, 0.1], 9, { q: facing(a), edge: 1 }); }
  return K.flush();
}

// The fire that fills the shaft: one boiling surface. Soot rides on the bulges, and the light comes from the creases between.
const BOIL_VERT = /* glsl */`in vec2 aDisc; out vec3 vW, vQ; out float vR; uniform float uLevel, uSwell, uChop; ${AIR}
  void main(){
    float r = aDisc.x, a = aDisc.y; vec2 e = vec2(cos(a), sin(a))*r*149.; vR = r;
    vQ = vec3(e.x, uLevel*.75, e.y)*.021; vQ.y -= uClock*.9; float n = fbm3(vQ), m = n3(vQ*2.3 + n*2.)*.6 + n3(vQ*4.9 + n*3.)*.4;
    vec3 p = vec3(e.x, uLevel + uSwell*(1. - r*r) + ((n - .5)*70. + (m - .5)*30.)*uChop, e.y);
    vW = (modelMatrix*vec4(p, 1.)).xyz; gl_Position = projectionMatrix*viewMatrix*vec4(vW, 1.);
  }`;
const BOIL_FRAG = /* glsl */`in vec3 vW, vQ; in float vR; uniform float uBright; ${AIR}
  void main(){
    float n = fbm3(vQ*2.1), m = fbm3(vQ*5.3 + n*2.2 + vec3(0.,-uClock*.8,0.)), f = fbm3(vQ*13. + m*3. - vec3(0.,uClock*1.6,0.));
    vec3 N = normalize(cross(dFdx(vW), dFdy(vW))); if (N.y < 0.) N = -N; float V = max(dot(N, normalize(cameraPosition - vW)), 0.);
    float crease = 1. - abs(m*2. - 1.), hot = smoothstep(.46, .92, crease*.55 + f*.42 + (1. - vR)*.18 + .12*(1. - V));
    vec3 c = mix(vec3(.05,.010,.004), vec3(1.25,.17,.014), smoothstep(.0, .55, hot)); c = mix(c, vec3(4.2,1.65,.32), smoothstep(.50, 1., hot));
    c *= uBright*(.65 + .7*n); outColor = vec4(c*exp(-length(vW - cameraPosition)*uAirD) + airLight(vW)*.6, 1.);
  }`;
function buildBoil(u) {
  const R = 56, A = 132, v = [], f = [];
  for (let i = 0; i <= R; i++) for (let j = 0; j <= A; j++) v.push(i / R, j / A * TAU);
  for (let i = 0; i < R; i++) for (let j = 0; j < A; j++) { const a = i * (A + 1) + j, b = a + A + 1; f.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('aDisc', new THREE.Float32BufferAttribute(v, 2)); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v.length / 2 * 3), 3)); g.setIndex(f);
  return glowing(g, BOIL_VERT, BOIL_FRAG, { uniforms: u, material: { side: THREE.DoubleSide } }, -3);
}

// ---- outside ----------------------------------------------------------------------------------------------
// The Arc itself, drawn at a twentieth of its size: a broken ring of hull 40 km across. It lies in its own x/y plane.
// The way out is at angle 0, the reactor near the middle. Every part is loose, so that the blast can take it apart.
const RING = { r: 1000, a: 3.95, h: 0.52, n: 116 };
// Its last segments spread out into the mouth of the hall: three bays side by side, each under low arches, just as they
// looked from within (gateway() in scenes.js), only larger than life, or from out here it would be a crack in the hull.
// bay: from pier to pier, open: half an opening, foot, rise and sill: how high it is at the piers, and how much more in the
// middle, above and below, wide: half of it all, far: where the camera stands at first
const MOUTH = { segs: 8, bay: 62, open: 28.5, foot: 6.5, rise: 5, sill: 1.2, wide: 100, far: 86 }, FRONT = qAxis(1, 0, 0, PI / 2), OUTER = qAxis(0, 0, 1, -PI / 2);
function buildArc(hall) {
  const K = new Kit({ box: 2300, plain: 6000, arch: 90, fire: 180 }, { arch: 4, fire: 10 }), r = new Rng('arc-hull-outside-3'), { r: R, a: A, n: N } = RING, T = (a = 0.75, b = 1.15) => { const t = r.range(a, b); return [t, t, t * 1.02]; };
  const step = A / N, W = R * step / 2, first = MOUTH.segs * step;
  // One part at angle a, d from the middle line of the hull (outwards), z above its plane. The mouth has parts of its own
  const part = (pool, a, d, z, hx, hy, hz, o = {}) => { const p = { x: cos(a) * (R + d), y: sin(a) * (R + d), z, hx, hy, hz, q: o.tilt ? qMul(qAxis(0, 0, 1, a - PI / 2), o.tilt) : null, rot: a - PI / 2, layer: LAYER.panel, uv: 46, tint: T(), glow: 0.05, bevel: 0.5, len: 1, ...o, seed: clamp01(a / A) }; if (a > first) K.put(pool, p); };
  for (let i = 0; i < N; i++) {
    const a = (i + 0.5) * step, end = min(i, N - 1 - i), torn = end < 7 ? 0.75 - end * 0.1 : 0.07 + 0.10 * max(0, sin(i * 0.31)), skip = () => r.chance(torn);
    const skin = () => r.weighted([[LAYER.panel, 5], [LAYER.greeble, 5], [LAYER.windows, 4], [LAYER.pipes, 2], [LAYER.rib, 1]]);
    for (const m of [-1, 1]) {                    // four rows of armour on each face, and the rims
      for (let k = 0; k < 4; k++) if (!skip()) part('box', a, -33 + k * 22 + r.range(-1, 1), m * (58 - abs(k - 1.5) * 9 + r.range(0, 7)), W * r.range(0.86, 0.985), 10.4, r.range(4, 9), { layer: skin(), uv: r.pick([34, 52, 80]), glow: r.chance(0.12) ? 1.6 : 0.03 });
      for (let k = 0; k < 3; k++) if (!skip()) part('box', a, m * (47 + r.range(0, 5)), -36 + k * 36, W * r.range(0.86, 0.985), r.range(3, 7), 17, { layer: skin(), uv: r.pick([34, 52]) });
      if (r.chance(0.5)) part('box', a + r.range(-0.01, 0.01), m * r.range(4, 30), m * 66, W * r.range(0.3, 0.7), r.range(5, 12), r.range(5, 15), { layer: LAYER.greeble, uv: 30 });
    }
    if (i % 6 === 0) for (const [d, z, hy, hz] of [[56, 0, 5, 66], [-56, 0, 5, 66], [0, 68, 58, 4], [0, -68, 58, 4]]) part('box', a, d, z, 5, hy, hz, { layer: LAYER.rib, uv: 24, tint: [0.7, 0.7, 0.72] });   // frames
    for (let k = 0; k < 2; k++) if (r.chance(end < 5 ? 0.15 : 0.62)) {                                       // towers: outwards, and up from the upper face
      const h = r.range(6, 22) * (r.chance(0.16) ? 2.6 : 1), b = a + r.range(-0.014, 0.014), up = r.chance(0.5), w = r.range(2, 7);
      if (up) part('box', b, r.range(-36, 36), 62 + h, w, w * r.range(0.6, 1.4), h, { layer: LAYER.windows, uv: 26, glow: r.chance(0.3) ? 1.8 : 0.05 }); else part('box', b, 50 + h, r.range(-44, 44), w, h, w * r.range(0.6, 1.4), { layer: LAYER.windows, uv: 26, glow: r.chance(0.3) ? 1.8 : 0.05 });
    }
    for (let k = 0; k < 34; k++) {                 // the small stuff that gives it its size
      const b = a + r.range(-0.5, 0.5) * step, s = r.range(0.6, 2.6), long = r.range(1, 4), f = r.int(0, 3), h = r.range(0.6, 3.2);
      if (end < 4 && r.chance(0.6)) continue;
      const p = f === 0 ? [r.range(-42, 42), 64 + h, h] : f === 1 ? [r.range(-42, 42), -64 - h, h] : f === 2 ? [54 + h, r.range(-50, 50), 0] : [-52 - h, r.range(-50, 50), 0];
      part('plain', b, p[0], p[1], s * long, f < 2 ? s : h, f < 2 ? h : s, { layer: r.pick([LAYER.greeble, LAYER.panel, LAYER.windows, LAYER.pipes]), uv: 14, tint: T(0.5, 1.2), glow: r.chance(0.1) ? 2.5 : 0.05 });
    }
    if (r.chance(0.55)) part('plain', a, r.range(-40, 40), r.sign() * r.range(63, 70), 0.7, 0.7, 0.7, { layer: -1, tint: r.chance(0.7) ? [1, 0.7, 0.35] : [0.5, 0.8, 1], glow: 7, edge: 1 });
  }
  // The fire inside, dark until it comes through: seen in every gap
  for (let i = 6; i < 76; i++) { const a = i / 76 * A, o = { x: 0, y: 0, layer: -1, glow: 1, edge: 2, bevel: a, len: A / 76 + 0.002, seed: (i + 0.5) / 76 }; K.put('fire', { ...o, z: 0, hx: R, hy: 43, hz: 34 }); K.put('fire', { ...o, z: 0, hx: R, hy: 27, hz: 49 }); }
  for (let i = 0; i < 26; i++) {                   // bare ribs and torn deck at both broken ends
    const m = i % 2, a = m ? A + r.range(0, 0.05) : -r.range(0, 0.05), q = r.range(0, TAU);
    part('box', a, cos(q) * 46, sin(q) * 58, r.range(12, 46), r.range(1, 3), r.range(1, 5), { layer: LAYER.rib, uv: 16, tilt: qAxis(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1), r.range(0, 0.6)) });
  }
  buildMouth(K, hall);
  // What stands in front is drawn first, as seen from where the camera starts. An arch is known only by the middle of its circle: how deep in it stands will do
  const near = ([x, y, z, , , , hz], pool) => (pool === 'arch' ? y - hz : hypot(x - R, y + MOUTH.far, z - 8)); hall.sort(near).flush();
  [K.pools.arch, hall.pools.arch, hall.pools.plain, K.pools.box, K.pools.plain, K.pools.fire].forEach((p, i) => { p.mesh.renderOrder = -5 + i * 0.1; });
  return K.sort(near).flush();
}
// The mouth. Whole on the ring's inner side, more and more torn open towards the outer one, as the hall was: that is the Breach.
// `ring` takes what is seen from outside, `hall` what lies behind the openings, which can be put away once the fire is through.
function buildMouth(ring, hall) {
  const r = new Rng('arc-mouth-1'), { r: R, a: A, n: N } = RING, { segs, bay: B, open, foot, rise, sill, wide } = MOUTH, Y = LAYER, sides = [-1, 1], bays = [-1, 0, 1];
  const T = (a, b) => { const t = r.range(a, b); return [t, t, t * 1.02]; }, CYAN = [0.42, 0.82, 1.1], WARM = [1, 0.7, 0.35], RED = [1, 0.12, 0.05];
  const S0 = A / N * R, L = segs * S0, ruin = (u) => ease((u - 12) / 84);                     // how badly it is torn at u, 0..1
  // Places: u across, v up, w in from the opening, all of it bent along the ring. A part's own axes: with put() x across, y up, z out of the mouth; with skin() x out, y across, z up
  let K = ring;
  const add = (turn, pool, u, v, w, hx, hy, hz, o) => { const a = w / R, q = qMul(qAxis(0, 0, 1, a), turn); return K.put(pool, { x: cos(a) * (R + u), y: sin(a) * (R + u), z: v, hx, hy, hz, layer: Y.rib, uv: 12, tint: T(0.7, 1.05), glow: 0.05, bevel: 0.25, len: 1, seed: clamp01(a / A + r.range(0, 0.02)), ...o, q: o?.q ? qMul(q, o.q) : q }); };
  const put = (...a) => add(FRONT, ...a), skin = (...a) => add(OUTER, ...a), lamp = (u, v, w, hx, hy, hz, col, gain) => put('plain', u, v, w, hx, hy, hz, { layer: -1, tint: col, glow: gain });
  // A band along a low arch: h high over a chord of half width c that lies at height y. s: 1 over the opening, -1 under it. d0 to d1: how far from the edge, w0 to w1: how deep, k0 to k1: which part of the way
  const arc = (u, y, c, h) => { const C = (c * c + h * h) / (2 * h); return { u, C, low: y + h - C }; };
  const band = ({ u, C, low }, reach, s, d0, d1, w0, w1, o, k0 = 0, k1 = 1) => {
    const rad = C + (d0 + d1) / 2, half = Math.asin(reach / rad), len = 2 * half * (k1 - k0);      // counted from the left hand; angles run the other way over the opening
    return put('arch', u, s * low, (w0 + w1) / 2, rad, (d1 - d0) / 2, (w1 - w0) / 2, { edge: 1, ...o, bevel: s > 0 ? PI / 2 + half - 2 * half * k1 : -PI / 2 - half + 2 * half * k0, len });
  };
  const over = arc(0, foot, open, rise), under = arc(0, foot, open, sill), at = (m, a) => ({ ...a, u: m * B });
  const edge = (u, d = 0) => over.low + sqrt(max(0, (over.C + d) ** 2 - (u - B * max(-1, min(1, Math.round(u / B)))) ** 2));      // height of the opening at u, or of a line d above it
  const line = (m, a, s, d, w, gain, end = 1) => { for (let k = 0; k < end;) { const n = min(end, k + r.range(0.12, 0.5)); if (r.chance(0.88)) band(at(m, a), B / 2, s, d, d + 0.2, w - 0.2, w, { layer: -1, tint: CYAN, glow: gain }, k, n - 0.006); k = n; } };      // of light, dead here and there

  for (const m of bays) {
    // Over the opening frame stands behind frame, every one further out than the last. In the outer bay they are broken off: k
    for (const [d0, d1, w0, w1, layer, uv, k, o] of [[0, 2.2, 9, 25, Y.rib, 6, 1], [2, 5, 5.5, 25, Y.pipes, 10, 0.94], [4.8, 7.4, 2, 22, Y.hazard, 10, 0.8], [7.2, 12, -2, 18, Y.windows, 13, 0.72, { glow: 2.6, tint: T(0.5, 0.7) }], [11.6, 15, -7, 12, Y.panel, 14, 0.6], [14.6, 16.6, -9, 4, Y.greeble, 9, 0.55]])
      band(at(m, over), B / 2, 1, d0, d1, w0, w1, { layer, uv, ...o }, 0, m > 0 ? min(1, k + r.range(-0.06, 0.06)) : 1);
    for (const [d, w, gain, k] of [[0.1, 8.9, 6, 1], [4.9, 1.9, 6, 0.78], [11.7, -7.1, 7, 0.57]]) line(m, over, 1, d, w, gain, m > 0 ? k : 1);
    for (let i = 0; i < 24; i++) {                 // the teeth of the doors, and what hangs from the frame before them
      const u = m * B + (i - 11.5) * 2.36; if (i % 2) put('plain', u, edge(u) - 0.7, 13.5, 1, 1.3, 1.4, { layer: Y.hazard, uv: 6 });
      if (!r.chance(ruin(u))) put('plain', u, edge(u, 7.3) - 0.2, r.range(-1, 6), 0.5, r.range(0.4, 1), 0.7, { uv: 5 });
    }
    for (let i = 0; i < 11; i++) { const u = m * B + (i - 5) * 5.1; if (!r.chance(0.1 + ruin(u))) lamp(u, edge(u, 11.6) - 0.1, -4.5, 0.55, 0.1, 0.25, WARM, 9); }
    // Under it the deck runs on, plank by plank, and breaks off
    band(at(m, under), B / 2, -1, 0, 1.2, 14, 28, { uv: 8 }); band(at(m, under), B / 2, -1, 1, 3.6, 0, 8, { layer: Y.hazard, uv: 9 }); line(m, under, -1, 1.3, -0.1, 5);
    for (let i = 0; i < 24; i++) {
      const x = (i - 11.5) * 2.59, u = m * B + x, h = (27 + r.range(1, 6) + 9 * ruin(u) * r.next()) / 2;
      put('plain', u, -foot - sill * (1 - (x / 31) ** 2) - 0.5 + r.range(-0.12, 0.12), 27 - h, 1.27, 0.3, h, { layer: r.pick([Y.panel, Y.panel, Y.hazard, Y.rib]), uv: 9, tint: T(0.75, 1.1) });
      if (r.chance(0.5)) put('plain', u, -foot - sill - 1.3, 20 - h, 0.2, 0.4, 7 + h, { uv: 5 });
    }
  }
  // Piers between the bays and at both ends
  for (let j = 0; j < 4; j++) {
    const u = (j - 1.5) * B;
    for (const [v, w, hx, hy, hz, layer, uv, t] of [[6, 9, 2.4, 18, 16, Y.greeble, 10], [5, -7.4, 1.3, 15, 1.6, Y.panel, 8], [23.5, -5.5, 3.6, 4.4, 6.5, Y.panel, 13], [31, -8, 2.6, 6, 7, Y.greeble, 12], [-14, -2.5, 3.4, 6, 7, Y.hazard, 11], [-26, 5, 2.6, 8, 5, Y.greeble, 10, 0.45]]) put('box', u, v, w, hx, hy, hz, { layer, uv, bevel: 0.4, tint: t ? [t, t, t] : T(0.7, 1.05) });
    for (const e of bays) put('box', u + e * 2.4, -27 - abs(e), 0.5 + abs(e) * 1.5, 0.6, 9, 1.4, { uv: 6, bevel: 0.2, tint: T(0.5, 0.7) });
    for (let i = 0; i < 4; i++) put('box', u, -21.5 - i * 3.6, 1.4, 3.6 - i * 0.2, 0.4, 3, { layer: Y.hazard, uv: 7, bevel: 0.15, tint: T(0.45, 0.65) });
    for (const e of sides) { put('plain', u + e * 2.5, 8, 0, 0.35, 16, 8.2, { uv: 4 }); lamp(u + e * 1.55, 5, -9.1, 0.07, 12.5, 0.1, CYAN, 7); for (let i = 0; i < 9; i++) put('plain', u + e * 2.7, -6 + i * 3.4, -3, 0.7, 0.2, 5, { uv: 5 }); }
    for (let i = 0; i < 7; i++) lamp(u + r.range(-3, 3), 20.5 + i, -12.1, 0.16, 0.16, 0.1, r.chance(0.7) ? WARM : CYAN, 8);
  }
  // One great lintel over all three, a lip under them, and a chin further back: armour from side to side, broken off where the hull is open
  const brow = arc(0, 19.5, wide, 9), lip = arc(0, 8, wide, 2.5), chin = arc(0, 23, wide, 8), top = (u) => 28.5 - 9 * (u / wide) ** 2;
  for (const [a, s, d0, d1, w0, w1, layer, uv, t, k] of [[brow, 1, 0, 1.6, -9.5, 2, Y.hazard, 8, 0.9, 0.93], [brow, 1, 1.5, 7.6, -13, 4, Y.panel, 17, 0.95, 0.86], [brow, 1, 7.4, 8.6, -14, -4, Y.rib, 6, 0.9, 0.84], [brow, 1, 8.5, 12.6, -9, 6, Y.windows, 13, 0.5, 0.8], [brow, 1, 12.4, 14, -11, 0, Y.greeble, 9, 0.9, 0.77],
    [lip, -1, 0, 3.8, -3.5, 8, Y.panel, 13, 0.85, 1], [lip, -1, 3.6, 4.8, -5, 4, Y.hazard, 8, 0.85, 1], [lip, -1, 4.7, 9.5, 1, 9, Y.windows, 13, 0.45, 1], [chin, -1, 0, 4.6, 13, 24, Y.panel, 15, 0.6, 1], [chin, -1, 4.4, 6.4, 11, 20, Y.hazard, 9, 0.6, 0.9], [chin, -1, -1.4, 0.2, 12, 18, Y.greeble, 8, 0.5, 1]])
    band(a, wide, s, d0, d1, w0, w1, { layer, uv, tint: [t, t, t * 1.02], glow: 2.4 }, 0, k);
  for (let i = 0; i < 25; i++) { const u = (i - 14) * 7.75, v = top(u) + 4.6; if (u > 70 || (i + 2) % 8 === 0) continue; put('plain', u, v, -13.4, 0.35, 2.7, 0.9, { uv: 5 }); if (r.chance(0.6)) lamp(u + 1.2, v + r.range(-2, 2), -13.1, 0.14, 0.14, 0.1, r.chance(0.8) ? WARM : CYAN, 8); }
  for (let i = 0; i < 46; i++) { const u = (i - 22.5) * 4.3; if (r.chance(0.9) && u < 66) lamp(u, top(u) - 0.2, -8 + r.range(-0.4, 0.4), 0.3, 0.1, 0.2, i % 6 ? WARM : RED, 9); if (r.chance(0.8)) lamp(u, -10.6 + 2.5 * (u / wide) ** 2, -3.7, 0.22, 0.1, 0.1, CYAN, 6); }
  for (const m of sides) for (let k = 0; k < 11; k++) {      // the cheeks at both ends
    const v = -19 + k * 4.3, out = r.range(-1.5, 1.5) - (m > 0 ? r.range(0, 3) : 0); if (m < 0 || r.chance(0.72)) put('box', m * (wide - 2.4), v, 0.5 + out, 2.6, 2.05, 6, { layer: r.pick([Y.panel, Y.greeble, Y.hazard, Y.windows]), glow: 2, bevel: 0.3, tint: T(0.5, 0.9) });
    if (r.chance(0.5)) lamp(m * (wide - 4.6), v, -5.8 + out, 0.12, 0.7, 0.1, r.chance(0.6) ? CYAN : WARM, 6);
  }
  // What is broken is splintered: thin plates and bars where the bands end, and torn edges all along the top
  for (let i = 0; i < 70; i++) {
    const u = 52 + 47 * sqrt(r.next()), v = i % 3 ? top(u) + r.range(-2, 15) : r.range(9, top(u)), turn = qMul(qAxis(0, 0, 1, r.range(-0.67, 0.33)), qAxis(r.range(-1, 1), 1, 0, r.range(-0.9, 0.9)));
    put('box', u, v, r.range(-12, 7), r.range(0.8, 3.6), r.range(0.25, 1.2), r.range(0.12, 0.7), { layer: r.pick([Y.panel, Y.greeble, Y.rib, Y.hazard]), uv: r.pick([8, 13]), bevel: 0.1, tint: T(0.45, 1), q: turn });
  }
  for (let i = 0; i < 64; i++) { const u = r.range(-98, 74), h = r.range(0.4, 1.5) * (1 + ruin(u)); put('plain', u, top(u) + 13.6 + h * 0.6, r.range(-10.5, -4), r.range(0.3, 2.2), h, r.range(0.12, 0.6), { layer: r.pick([Y.panel, Y.greeble, Y.rib]), uv: 8, q: qMul(qAxis(0, 0, 1, r.range(-0.12, 0.12) - 0.0018 * u), qAxis(1, 0, 0, r.range(-0.6, 0.2))) }); }

  // The hull round it. W: its half width, H: how high it stands over the middle plane at u, both as far in as w. Its slopes: along the ring, and across
  const W = (w) => mix(wide, 54, ease((w - 20) / (L - 20))), H = (u, w) => { const q = min(1, abs(u) / W(w)), k = ease(w / L); return mix(44 - 13 * q * q, 58 - 24 * q * q, k); };
  const along = (u, w) => Math.atan((H(u, w - 1) - H(u, w + 1)) / 2), across = (u, w) => Math.atan((H(u + 1, w) - H(u - 1, w)) / 2);
  const kind = () => r.weighted([[Y.panel, 5], [Y.greeble, 5], [Y.windows, 4], [Y.pipes, 2], [Y.rib, 1]]);
  for (let i = 0; i < segs * 2; i++) {
    const hw = S0 / 4, w = (2 * i + 1) * hw, wi = W(w) - 4, n = Math.round(wi / 8.5), hu = wi / n, gap = (u) => 0.24 - 0.008 * i + 0.5 * ruin(u) * max(0, 1 - i / 12);
    for (const s of sides) {
      for (let k = 0; k < n; k++) {                 // the faces. Below, they begin behind the chin
        const u = -wi + (2 * k + 1) * hu, peel = i < 1 && r.chance(0.3) ? r.range(0.05, 0.5) : 0; if (r.chance(gap(u)) || (s < 0 && i < 1)) continue;
        skin('box', u, s * (H(u, w) - 3 + r.range(-1.5, 2) + peel * 6), w - r.range(0, i < 1 ? 6 : 0.4), hw * r.range(0.88, 0.985), hu * 0.96, r.range(1.5, 3.5), { layer: kind(), uv: r.pick([24, 36, 52]), tint: s < 0 && i < 4 ? T(0.35, 0.6) : T(0.75, 1.15), glow: r.chance(0.2) ? 1.6 : 0.03, q: qMul(qAxis(0, 1, 0, -s * (along(u, w) + peel)), qAxis(1, 0, 0, s * across(u, w))) });
      }
      const hh = mix(33, 50, ease(w / L)), turn = qAxis(0, 0, 1, s * Math.atan((W(w - 1) - W(w + 1)) / 2));      // the rims
      for (let k = -2.5; k < 3; k++) if (!r.chance(gap(s * W(w)) * 0.8)) skin('box', s * (W(w) - 3 + r.range(-1, 2)), k * hh / 3, w + (i < 1 ? r.range(2, 6) : 0), hw * r.range(0.88, 0.985), r.range(2, 4), hh / 6 * 0.96, { layer: kind(), uv: r.pick([14, 24]), tint: i < 1 ? T(0.45, 0.7) : T(0.75, 1.15), q: turn });
    }
    for (let k = 0; k < 34; k++) {                 // the small stuff
      const u = r.range(-1, 1) * W(w), b = w + r.range(-1, 1) * hw, s = r.sign(), h = r.range(0.4, 2.2), e = r.range(0.4, 1.8); if (r.chance(gap(u)) || (s < 0 && b < 24)) continue;
      skin('plain', u, s * (H(u, b) + h - 0.5), b, e * r.range(1, 4), e, h, { layer: r.pick([Y.greeble, Y.panel, Y.windows, Y.pipes]), tint: T(0.5, 1.2), glow: r.chance(0.1) ? 2.5 : 0.05 });
    }
    if (i % 4 === 2) for (const s of sides) for (let k = 0; k < 8; k++) { const u = (k - 3.5) / 4 * W(w); skin('plain', u, s * (H(u, w) + 0.6), w, 2, W(w) / 8, 1.8, { uv: 10, q: qAxis(1, 0, 0, s * across(u, w)) }); }        // frames
  }
  // Where the armour is gone, under the lip and at the broken end of the lintel, the decks show in section, with lit rooms between them
  for (const s of sides) for (let i = s > 0 ? 32 : 0; i < 48; i++) {
    const u = (i - 23.5) * 4.05, from = s > 0 ? edge(u, 15) : 19.5, to = H(u, 0) - 1, back = s > 0 ? 8 : 15;
    for (let v = from - (from % 3) + 1.5; v < to; v += 3) {
      const d = back + r.range(0, 3) + (s < 0 ? (v - 20) * 0.35 : 0);
      put('plain', u, s * v, d, 2, 1.4, 1, { layer: Y.windows, uv: 9, glow: r.chance(0.6) ? 3 : 0.2, tint: T(0.2, 0.36) }); put('plain', u, s * (v - 1.45), d - 1.6, 2.03, 0.12, r.range(0.8, 2) + 3 * r.next() * ruin(u), { uv: 6, tint: T(0.3, 0.5) });
      if (r.chance(0.4)) put('plain', u + r.range(-1.6, 1.6), s * v, d - r.range(1.4, 3), r.range(0.2, 0.7), 1.5, r.range(0.3, 1.2), { layer: r.pick([Y.greeble, Y.pipes, Y.rib]), uv: 6, tint: T(0.25, 0.5) });
    }
    if (s > 0) continue;
    if (i % 4 === 1) put('box', u, -29 + r.range(-1, 1), 13 + r.range(0, 1.5), 0.8, 9.5, 2.4, { uv: 9, tint: T(0.3, 0.5) });
    if (i % 2) for (let v = 24; v < to; v += 6.5) if (!r.chance(0.42 + 0.5 * ruin(u))) put('box', u + r.range(-0.4, 0.4), -v - r.range(0, 1), 11.5 + (v - 20) * 0.35 + r.range(-0.6, 0.6), r.range(3.2, 4), r.range(2.2, 3.2), 0.6, { layer: r.weighted([[Y.panel, 5], [Y.greeble, 3], [Y.hazard, 1]]), uv: r.pick([12, 17]), tint: T(0.32, 0.55), q: qAxis(1, 0, 0, -0.33) });
  }
  for (let i = 0; i < 40; i++) {                   // girders that stick out over the edge, some of them bent
    const u = i < 16 ? r.range(-96, 30) : r.range(30, 99), l = r.range(1.5, 4) + ruin(u) * r.range(0, 13), t = r.range(0.2, 0.6), v = H(u, 0) - r.range(0, 8), a = r.range(-0.12, 0.12), b = r.range(-0.06, 0.18);
    skin('plain', u, v, 4 - l, l, t, t * r.range(0.6, 1.6), { uv: 5, q: qMul(qAxis(0, 0, 1, a), qAxis(0, 1, 0, -b)) });
    if (r.chance(0.5)) { const c = r.range(2, 6), d = b + r.range(0.2, 0.8); skin('plain', u + a * l, v + b * l + sin(d) * c, 4 - 2 * l - cos(d) * c, c, t, t * 0.8, { uv: 5, q: qMul(qAxis(0, 0, 1, a), qAxis(0, 1, 0, -d)) }); }
  }
  // Its fire: behind the armour, clear of the hall, and a sheet of it across every bay once it has come through
  const n = 16, l = (L - 14) / n, o = { layer: -1, edge: 2, tint: [2.2, 1, 1] };
  for (let i = 0; i < n; i++) { const w = 16 + (i + 0.5) * l; for (const [hy, hz] of [[W(w) - 3.5, 27], [B / 2, H(0, w) - 9]]) ring.put('fire', { ...o, x: 0, y: 0, z: 0, hx: R, hy, hz, bevel: (w - l / 2) / R, len: l / R, glow: 1, seed: w / R / A }); }
  for (const m of bays) { const a = 8 / R, half = Math.asin(B / 2 / over.C); ring.put('fire', { ...o, x: cos(a) * (R + m * B), y: sin(a) * (R + m * B), z: over.low, hx: over.C - 9, hy: 11, hz: 0.5, bevel: PI / 2 - 1.1 * half, len: 2.2 * half, glow: 1.8, seed: 0.004, q: qMul(qAxis(0, 0, 1, a), FRONT) }); }

  // The hall: ribs, the plates between them, columns, walls, and lines of light running in
  K = hall;
  for (let k = 0; k < 9; k++) {
    const w = 33 + k * 20;
    for (const m of bays) for (const s of sides) {
      const a = at(m, s > 0 ? over : under); band(a, B / 2, s, 0.2, 2.6, w - 1.2, w + 1.2, { uv: 7 }); band(a, B / 2, s, 2.4, 3.2, w - 18.8, w - 1, { layer: r.pick([Y.greeble, Y.panel, Y.pipes]), uv: 15, glow: 1 });
      for (const e of sides) lamp(m * B + e * (open - 0.6), s * (foot - 0.4), w - 10, 0.1, 0.1, 7.6, CYAN, 7);
    }
    for (let j = 0; j < 4; j++) put('plain', (j - 1.5) * B, 0, w, 1.8, foot + 3, 2, { layer: Y.panel, uv: 10 });
    for (const m of sides) put('plain', m * (1.5 * B + 3), 0, w - 10, 2, foot + 5, 9.6, { layer: Y.windows, uv: 14, glow: 1.6 });
  }
}
// What is left of it, close by: turned and moved one by one, for this is what the eye rests on in the end
function buildWreck() {
  const K = new Kit({ box: 150 }), r = new Rng('arc-wreck-1'); K.bits = [];
  for (let i = 0; i < 150; i++) {
    const s = r.range(0.25, 1.1) * (r.chance(0.10) ? 4 : 1), id = K.put('box', { x: 0, y: 0, z: 0, hx: s * r.range(0.6, 2.4), hy: s * r.range(0.08, 0.5), hz: s * r.range(0.5, 1.8), layer: r.pick([LAYER.greeble, LAYER.greeble, LAYER.rib, LAYER.pipes]), uv: 5, tint: [0.42, 0.42, 0.46], glow: 0.05, bevel: 0.06, seed: 2 + r.next() });
    K.bits.push({ id, x: r.range(-1, 1), y: r.range(-1, 1), z: r.next(), ax: r.range(-1, 1), ay: r.range(-1, 1), az: r.range(-1, 1) || 1, w: r.range(0.15, 1.1), a: r.range(0, 6), v: r.range(0.6, 1.5) });
  }
  return K.flush();
}
// The fire that comes down the hall behind the ship and bursts out of all three bays: one sheet from wall to wall and from sill to arch, all of
// it rolling lobes, as the boil in the reactor. Its rim stays in the opening while the rest billows out, thins and is gone.
const GUST_VERT = /* glsl */`in vec2 aDisc; out vec3 vW, vQ, vN; out vec2 vS; uniform float uReach, uPush; ${AIR}
  const float R = ${RING.r.toFixed(1)}, B = ${MOUTH.bay.toFixed(1)};
  vec3 bend(vec3 p){ float a = p.z/R; return vec3(vec2(cos(a), sin(a))*(R + p.x), p.y); }
  // Round heads that push each other aside: 1 on top of one, 0 in the creases between
  float lobes(vec2 p){ vec2 i = floor(p), f = fract(p); float m = 1.;
    for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 g = vec2(x, y), o = .5 + .36*sin(uClock*2.1 + 6.28*vec2(hash21(i + g), hash21(i + g + 57.))), r = g + o - f; m = min(m, dot(r, r)); }
    return 1. - m; }
  // Across, up and in from the opening, for a point of the sheet
  vec3 roll(vec2 d, out vec2 s){
    float u = d.x*(1.5*B - 1.), x = u - B*clamp(floor(u/B + .5), -1., 1.), e = min(abs(x)/${MOUTH.open.toFixed(1)}, 1.);
    float y = d.y*(${(MOUTH.foot + 0.6).toFixed(1)} + (d.y > 0. ? ${MOUTH.rise.toFixed(1)} : ${MOUTH.sill.toFixed(1)})*(1. - e*e));
    vec2 q = d*d; float dome = sqrt(max(1. - q.x*q.x*q.x, 0.)*max(1. - q.y*q.y, 0.)), held = 1. - .85*smoothstep(.70, 1.02, e)*smoothstep(46., 12., uPush);      // the piers part it at first
    vec2 g = vec2(u/15., d.y*1.7); float big = lobes(g + 3.), small = lobes(g*2.7 + big*.6), n = n3(vec3(g*.55, uClock*.7));
    float bump = big*.62 + small*.38, far = uPush*dome*held*(.22 + .55*bump + .62*n) + (bump - .5)*dome*(9. + uPush*.16);
    vec3 dir = normalize(vec3(d.x*.55 + (e > 0. ? sign(x)*e*.35 : 0.), d.y*.85 + .10, -1.));
    vec3 p = vec3(u, y, uReach + (1. - dome)*22.) + dir*far; if (dome < .02) p.z = max(p.z, 7.);
    s = vec2(bump, dome); return p;
  }
  void main(){
    vec2 s; vec3 p = roll(aDisc, vS), a = roll(aDisc + vec2(.007, 0.), s), b = roll(aDisc + vec2(0., .035), s);
    vN = mat3(modelMatrix)*normalize(cross(bend(a) - bend(p), bend(b) - bend(p))); vQ = vec3(p.x, p.y*1.2, p.z - uReach + uPush*.7)*.021/(1. + uPush*.006); vQ.z += uClock*.5;      // the pattern goes along with the gas, or it would only flicker
    vW = (modelMatrix*vec4(bend(p), 1.)).xyz; gl_Position = projectionMatrix*viewMatrix*vec4(vW, 1.);
  }`;
const GUST_FRAG = /* glsl */`in vec3 vW, vQ, vN; in vec2 vS; uniform float uBright, uFade; ${AIR}
  void main(){
    float n = fbm3(vQ*2.3), m = fbm3(vQ*5.6 + n*2.4 + vec3(0.,0.,uClock*.8)), f = fbm3(vQ*14. + m*3.2 + vec3(0.,0.,uClock*1.5));
    float v = abs(dot(normalize(vN), normalize(cameraPosition - vW))), crease = 1. - abs(m*2. - 1.);
    float hot = crease*.42 + f*.50 + (.62 - vS.x)*.42 + .05 - uFade*.34;
    vec3 c = mix(vec3(.030,.008,.004), vec3(1.05,.115,.010), smoothstep(.34, .60, hot)); c = mix(c, vec3(2.7,.78,.10), smoothstep(.54, .74, hot)); c = mix(c, vec3(4.6,2.5,.85), smoothstep(.72, .92, hot));
    float a = smoothstep(.0, .5, v + (f - .5)*.5)*smoothstep(uFade*1.3 - .45, uFade*1.3, n*.45 + m*.35 + f*.2 + .12)*(1. - uFade*uFade);
    if (a < .004) discard;
    outColor = vec4((c*uBright + airLight(vW)*.4)*a, a);
  }`;
function buildGust(u) {
  const X = 200, Y = 36, v = [], f = [];
  for (let i = 0; i <= Y; i++) for (let j = 0; j <= X; j++) v.push(j / X * 2 - 1, sin((i / Y - 0.5) * PI));
  for (let i = 0; i < Y; i++) for (let j = 0; j < X; j++) { const a = i * (X + 1) + j, b = a + X + 1; f.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('aDisc', new THREE.Float32BufferAttribute(v, 2)); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v.length / 2 * 3), 3)); g.setIndex(f);
  return glowing(g, GUST_VERT, GUST_FRAG, { uniforms: u, material: { transparent: true, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } }, 3);
}
// The blast: a ball of burning gas, drawn as two shells of a sphere on one card that faces the camera
const BALL_VERT = /* glsl */`in vec3 position; out vec2 vP; uniform vec3 uAtBall; uniform float uSize; void main(){ vP = position.xy; vec3 p = uAtBall + (vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0])*vP.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1])*vP.y)*uSize; gl_Position = projectionMatrix*viewMatrix*vec4(p, 1.); }`;
const BALL_FRAG = /* glsl */`in vec2 vP; uniform float uAge; ${AIR}
  void main(){
    float r = length(vP); if (r > 1. || uAge < 0.) discard;
    float cool = exp(-uAge*.42), T = uClock*.06; vec3 c = vec3(0.); float a = 0.;
    for (int i = 0; i < 4; i++) {                                                             // shells, from the outside in
      float R = 1. - float(i)*.17, q = r/R; if (q > 1.) continue;
      vec3 n = vec3(vP/R, sqrt(1. - q*q)), s = n*(2.2 + float(i)*.35) + float(i)*5.3 + vec3(0.,-T,T); s += (vec3(n3(s*1.6 + T), n3(s*1.6 + 7.), n3(s*1.6 - T + 13.)) - .5)*1.1;
      float f = n3(s)*.52 + n3(s*2.3)*.27 + n3(s*5.1)*.14 + n3(s*11.)*.07, edge = smoothstep(0., .55, 1. - q*q), den = smoothstep(.34, .66, f + .10*edge)*edge*(i == 3 ? .95 : .55);
      float hot = clamp((f - .40)*2.6 + float(i)*.17 - .22 + .55*cool - q*.12, 0., 1.4);
      vec3 e = vec3(.085,.017,.012) + vec3(2.3,.42,.055)*hot*hot + vec3(3.4,2.4,1.1)*pow(hot, 5.) + vec3(.03,.06,.15)*edge*(1. - cool);
      float o = den*(1. - a); c += e*(.34 + 1.7*cool)*o; a += o;
    }
    float glow = exp(-r*3.4)*(1. - r); c += vec3(2.4,1.0,.34)*glow*(.10 + 1.6*cool)*(1. - a*.6);
    outColor = vec4(min(c, vec3(30.)), a*.92);
  }`;
// and its shock: a sheet of light in the plane of the ring
const SHOCK_VERT = /* glsl */`in vec3 position; out vec2 vP; out vec3 vW; uniform float uSpread; void main(){ vP = position.xy; vW = (modelMatrix*vec4(position.xy*uSpread*1.12, 0., 1.)).xyz; gl_Position = projectionMatrix*viewMatrix*vec4(vW, 1.); }`;
const SHOCK_FRAG = /* glsl */`in vec2 vP; in vec3 vW; uniform float uAge; ${AIR}
  void main(){
    float r = length(vP)*1.12, d = r - 1.; if (d > .10 || uAge < 0.) discard;
    float a = atan(vP.y, vP.x), n = n3(vec3(cos(a)*9., sin(a)*9., r*5. - uAge)), line = exp(-d*d*6000.), veil = d < 0. ? exp(d*9.)*(.25 + .75*n)*pow(max(1. + d, 0.), 1.5) : 0.;
    float k = exp(-uAge*.75)*smoothstep(2., 60., length(vW - cameraPosition));
    outColor = vec4((vec3(1.7,2.0,2.7)*line*(.5 + n) + vec3(.55,.36,.42)*veil*.34)*k*1.6, 0.);
  }`;
const ADD = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
function buildBlast(u) {
  const q = () => new THREE.PlaneGeometry(2, 2), ball = glowing(q(), BALL_VERT, BALL_FRAG, { uniforms: u, material: ADD }, 3), shock = glowing(q(), SHOCK_VERT, SHOCK_FRAG, { uniforms: u, material: ADD }, 4);
  return { ball, shock };
}

// ---- the player -----------------------------------------------------------------------------------------
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), rgb = (r, g, b, k = 1) => V(r * k, g * k, b * k);
// The intro, in seconds
const CUT = { fall: 1.5, bomb: 2.75, hit: 3.7, flash: 3.92, rise: 5.05, ignite: 7.05, launch: 7.22, end: 8.3 };
// The outro: out into the sun, the fire bursts out behind, the long way back, the fire is everywhere, and it goes
const OUT = { sun: 1.25, burst: 1.64, fire: 2.5, dim: 5.35, blast: 5.62, pass: 6.62, end: 10 };
const V0 = SPEED.start;

export class Cinema {
  constructor({ world, ship, fx, post, audio, ui, reduced }) {
    Object.assign(this, { world, ship, fx, post, audio, ui, reduced });
    this.object = new THREE.Group();        // sets, in render space; added to the scene once
    this.active = null;                     // null | 'intro' | 'outro'
    this.actor = null;                      // stands in for the sim while a scene runs: same shape, own `ship`
    this.t = 0;
    this.u = { uStar: { value: 34 }, uHot: { value: 1 }, uLevel: { value: -600 }, uSwell: { value: 0 }, uBright: { value: 1 }, uChop: { value: 1 },
      uAtBall: { value: V() }, uSize: { value: 1 }, uAge: { value: -1 }, uSpread: { value: 1 }, uReach: { value: 0 }, uPush: { value: 0 }, uFade: { value: 0 } };
    this.reactor = new THREE.Group(); this.reactor.position.z = SHAFT.z;
    this.shaft = buildShaft(); this.star = buildStar(this.u); this.star.position.y = SHAFT.core; this.boil = buildBoil(this.u); this.beams = new Shafts(24);
    this.reactor.add(this.shaft.object, this.star, this.boil);
    this.bomb = buildBomb(); this.object.add(this.reactor, this.bomb.object, this.beams.mesh);
    this.outside = new THREE.Group(); this.inner = new Kit({ arch: 110, plain: 170 }, { arch: 4 }); this.arc = buildArc(this.inner); this.wreck = buildWreck(); this.blast = buildBlast(this.u); this.gust = buildGust(this.u);
    this.outside.add(this.arc.object, this.inner.object, this.gust, this.blast.shock); this.object.add(this.outside, this.wreck.object, this.blast.ball); this.show(null);
    // Where the last picture is taken from, in the ring's own space, and how that stands in the sky
    const eye = V(560, -2350, 1080), at = V(120, 40, 0), m = new THREE.Matrix4().lookAt(eye, at, V(-0.42, 0.1, 1).normalize()), w = new THREE.Matrix4().lookAt(V(), V(0.16, 0.03, -1), V(0, 1, 0));
    this.turn = new THREE.Quaternion().setFromRotationMatrix(w.multiply(m.transpose())); this.eye = eye; this.look = at; this.heart = V(); this.near = V();
    this.blast.shock.position.set(cos(RING.a * RING.h) * RING.r, sin(RING.a * RING.h) * RING.r, 0);                // the reactor, where the fire starts
    this.pos = V(); this.aim = V(); this.up = V(0, 1, 0); this.p = V(); this.q = V(); this.w = V(); this.was = V();
    this.scene = { wind: V(), still: V(), motes: 0, heat: 0, light: (u) => this.light(u) };
    this.smear = { value: 0 };              // how much the picture is blurred by the boost: out there a scene decides that, not the ship
    this.air = { k: 0 };                    // how much of the hall's own light is let in
  }

  play(name, sim) {
    this.end(); this.active = name; this.t = 0; this.done = new Set(); this.fresh = true;
    this.actor = Object.create(sim); this.actor.scene = this.scene; this.actor.nextGate = null; this.actor.align = 0;
    this.actor.ship = { ...sim.ship, yaw: 0, pitch: 0 };
    this.show(name); this.base = this.world.base; this.start = this.shot = this.wasOut = null;
  }
  show(name) { this.object.visible = name !== null; this.reactor.visible = this.beams.mesh.visible = name === 'intro'; this.outside.visible = this.wreck.object.visible = this.blast.ball.visible = name === 'outro'; this.bomb.object.visible = false; }
  // Once, when its moment has come.
  at(t, name, fn) { if (this.t >= t && !this.done.has(name)) { this.done.add(name); fn(); } }
  cue(t, name) { this.at(t, name, () => this.audio.cue?.(name)); }
  say(t, id) { this.at(t, 'say ' + id, () => this.audio.say?.(id)); }

  // Moves the actor and the camera. Returns false once the scene is over.
  update(dt, camera) {
    this.t += dt; S.uClock.value = this.t;
    const end = this.active === 'intro' ? CUT.end : OUT.end; if (this.active === 'intro' && this.t >= end) return false;
    this.was.copy(camera.position);
    if (this.active === 'intro') this.intro(this.t, dt, camera); else this.outro(this.t, dt, camera);
    // The camera's own speed streaks the dust; a cut must not
    const v = this.scene.still; if (this.fresh || this.cut) v.set(0, this.fall || 0, 0); else v.copy(camera.position).sub(this.was).divideScalar(max(dt, 1e-3)); this.fresh = this.cut = false;
    return this.t < end;
  }
  // Skipping the outro leaves its last picture up: end() puts it away.
  skip() { this.t = this.active === 'intro' ? 1e3 : max(this.t, OUT.end); }
  end() {
    if (!this.active) return;
    this.hall(true); if (this.lens) { this.lens.far = this.far; this.lens = null; } if (this.active === 'outro') { this.show(null); this.post.rays.uniforms.knee.value = 0.5; this.post.final.uniforms.boost = U.uBoost; }
    this.active = null; this.actor = null; this.post.aim = null; this.post.final.uniforms.expo.value = 1; this.ship.setVisible(true); this.bomb.object.visible = false; S.uTear.value = 0; S.uFront.value = -1; S.uCoreX.value.set(0, 0, 0); S.uGate.value.set(0, 0, 0, -9); S.uNeon.value = 1;
  }
  // While a run is on: the set behind the start is put away once it is out of sight.
  tidy(sim) { if (this.object.visible && sim.ship.s > 30) this.show(null); }
  hall(on) { const w = this.world, b = w.bursts; for (const m of [...Object.values(w.pools).map((p) => p.mesh), w.shafts.mesh, b?.puffs, b?.pieces]) if (m) m.visible = on; }

  frame(camera, pos, aim, fov, { roll = 0, up = null, shake = 0 } = {}) {
    const a = this.reduced ? shake * 0.15 : shake, t = this.t, tall = camera.aspect < 1 ? min(1, (1 - camera.aspect) / 0.55) : 0;
    const n = (f, s) => sin(t * f + s) * 0.6 + sin(t * f * 2.31 + s * 3) * 0.4;                    // heavy: slow swings carry the fast ones
    camera.position.set(pos.x + a * n(23, 1), pos.y + a * n(27, 4), pos.z + a * n(21, 7));
    camera.fov = 2 * Math.atan(Math.tan(fov * PI / 360) * (1 + 0.75 * tall)) * 180 / PI;
    camera.up.copy(up || this.up.set(0, 1, 0)); camera.lookAt(aim);
    camera.rotateZ(roll + a * 0.012 * n(17, 2)); camera.rotateX(a * 0.010 * n(19, 5)); camera.rotateY(a * 0.010 * n(16, 9));
  }
  place(x, y, z, pitch, yaw, roll, speed, boost = 0) { const s = this.actor.ship; s.x = x; s.y = y; s.s = this.base - z; s.pitch = pitch; s.yaw = yaw; s.roll = roll; s.speed = speed; s.boost = boost; s.vx = s.vy = s.rollVel = 0; }

  intro(t, dt, camera) {
    const u = this.u, Z = SHAFT.z, sc = this.scene, core = SHAFT.core, bomb = this.bomb.object, { pos, aim } = this;
    this.cue(0, 'dive'); this.say(0.75, 'drop'); this.cue(1.98, 'release'); this.cue(CUT.bomb, 'fall'); this.cue(CUT.hit, 'impact'); this.cue(CUT.flash + 0.6, 'alarm');
    this.say(CUT.flash + 0.26, 'hit'); this.say(6.3, 'out'); this.cue(CUT.ignite, 'ignite'); this.cue(CUT.launch, 'launch');
    this.at(CUT.launch, 'light', () => this.fx.handle({ type: 'boost', on: true }, this.actor));
    const shot = t < CUT.fall ? 1 : t < CUT.bomb ? 2 : t < CUT.hit ? 3 : t < CUT.rise ? 4 : 5; if (shot !== this.shot) { this.shot = shot; this.cut = true; this.hall(shot === 5); }      // the hall costs nothing until it can be seen

    // The state of the reactor
    const after = t - CUT.flash, rage = after > 0 ? 1 : 0, pull = clamp01((t - CUT.hit) / (CUT.flash - CUT.hit)), flash = after > 0 ? exp(-after * 5.5) * (this.reduced ? 0.4 : 1) : 0;
    S.uCoreP.value.set(0, core, Z); S.uRage.value = rage; S.uPower.value = after > 0 ? 0 : 1 - pull * pull * 0.97;
    u.uStar.value = after > 0 ? 34 + 70 * (1 - exp(-after * 3)) : 34 * (1 - 0.86 * pull * pull); u.uHot.value = after > 0 ? 1 + 12 * flash : (1 - 0.6 * pull) + 6 * pull ** 8;
    S.uCoreR.value = max(20, u.uStar.value * 0.9);
    const hum = 1 + 0.05 * sin(t * 9), cc = S.uCoreC.value;
    if (after > 0) cc.set(3.4, mix(0.74, 2.9, flash * flash), mix(0.12, 2.6, flash * flash)).multiplyScalar(0.62 + 24 * flash); else cc.set(1.0, 1.9, 2.9).multiplyScalar(1.9 * hum * (1 - 0.93 * pull * pull));
    S.uWave.value = after > 0 ? core + after * 640 : -1e4; S.uTear.value = max(0, after) * 1.2;
    S.uAirC.value.set(mix(0.006, 0.05, rage), mix(0.013, 0.012, rage), mix(0.022, 0.008, rage)); S.uAirD.value = 0.0011; S.uGlow.value = 1.15;
    const level = after > 0 ? track([[CUT.flash, core - 90], [CUT.rise, -330], [6.2, -175], [7.05, -66], [7.35, -30], [7.7, -21], [CUT.end, -19]], t) : -900;
    this.boil.visible = after > 0; u.uLevel.value = level; u.uSwell.value = 34; u.uChop.value = 1 - 0.55 * span(t, 6.7, 7.4); u.uBright.value = 0.85 + 2 * flash;
    S.uFlame.value.set(level, 62); S.uFlameC.value.set(2.6, 0.72, 0.13).multiplyScalar(after > 0 ? 1.2 - 0.55 * span(t, 6.2, 7.0) : 0);
    this.star.rings.forEach((K, i) => { K.object.rotation.set(PI / 2 + 0.34 + 0.24 * i, 0.6 + i * 2.2 + t * (0.7 - 0.5 * i), t * 0.3); K.object.visible = after < 0.5; });
    this.star.visible = level < core + 40 || after < 0.6;

    sc.motes = 0.5; sc.heat = 0; sc.wind.set(0, 0, 0); this.fall = 0; this.air.k = 0; this.blur = 0; bomb.visible = shot > 1 && shot < 4; this.ship.setVisible(shot !== 3);
    let boost = 0;
    if (shot === 1) {                           // down the shaft; it falls past us, out of the dark behind
      const y = 655 - 270 * t - 60 * t * t, cy = y + track([[0, -20], [0.22, 0], [0.36, 6], [0.75, 11.5], [1.1, 23], [CUT.fall, 74]], t), wide = min(1, camera.aspect / 1.6);
      pos.set(-15 + 4 * t, cy, Z + 20 - 5 * t); const away = min(1, max(0, cy - y) / 74) ** 1.4;
      this.place(mix(pos.x + 2.6 - 0.3 * wide, 2, away), y, mix(pos.z - 3.2 + 2 * wide, Z + 2, away), -PI / 2, 0.5, 2.9 - 1.6 * t, 260, 0.6); aim.set(mix(26, 0, ease(t / 1.3)), core, Z - mix(26, 0, ease(t / 1.3))); this.fall = -200; const fade = this.post.final.uniforms.fade; fade.value = max(fade.value, ease(t / 0.3));
      this.frame(camera, pos, aim, 58, { up: this.up.set(sin(0.5 + t * 0.12), 0, -cos(0.5 + t * 0.12)), shake: 0.25 * exp(-(((t - 0.29) / 0.16) ** 2)) + 0.03 }); this.blur = 0.5;
    } else if (shot === 2) {                    // from below: the whole craft in the light of the core, the bomb under it
      const k = t - CUT.fall, y0 = 330 - 330 * k, out = max(0, t - 2.12), lift = 78 * out * out;
      const p = -PI / 2 + 1.35 * span(t, 2.12, 2.85); this.place(0, y0 + lift, Z + 6 - 46 * out * out, p, 0, 0.35 - 0.5 * k, 330, 0.25 + 0.75 * span(t, 2.1, 2.25)); boost = 1;
      const f = max(0, t - 1.98), drop = 9 * f * f + 1.4 * f;
      bomb.position.set(0.0 - 0.6 * f, y0 - 0.55 - drop, Z + 6.52 + 0.8 * f); bomb.rotation.set(0.1 * f, 1.3 * f, 0.12 * f);
      pos.set(-3.0 + 1.0 * k, y0 - 6.0 + 0.8 * k, Z + 11.0 - 1.3 * k); aim.set(mix(0.2, 0, k), y0 + 0.2 + lift * 0.62, Z + 5.6 - 22 * out * out); this.fall = -330;
      this.frame(camera, pos, aim, 46, { roll: -0.35 + 0.3 * k, shake: 0.035 + 0.12 * exp(-out * 6) * (out > 0) }); this.blur = 0.15;
    } else if (shot === 3) {                    // riding the bomb into the eye
      const k = (t - CUT.bomb) / (CUT.hit - CUT.bomb), y = mix(-20, core + 30, 0.62 * k + 0.38 * k * k), away = 4.4 + 5 * k * k + 340 * max(0, k - 0.74) ** 2;
      this.place(0, y, Z, 0, 0, 0, 200); bomb.position.set(0, y, Z); bomb.rotation.set(0.05 * sin(t * 6), 2.4 * t, 0.05 * cos(t * 5));
      pos.set(-1.5 + 1.2 * k, y + away, Z + 1.7 - 1.3 * k); aim.set(0, core, Z); this.fall = -400;
      this.frame(camera, pos, aim, mix(64, 52, k), { up: this.up.set(sin(2.2 + 0.7 * k), 0, -cos(2.2 + 0.7 * k)), shake: 0.05 + 0.25 * k ** 4 }); this.blur = 0.8;
    } else if (shot === 4) {                    // silence. Then everything
      const k = t - CUT.hit, e = max(0, after);
      pos.set(84 - 3 * k, -262 + 12 * k + 26 * e * e, Z + 92 - 2 * k); aim.set(-10, -404 + 30 * e, Z - 22);
      this.frame(camera, pos, aim, 62, { roll: 0.05, shake: after > 0 ? 3.2 * exp(-e * 2.4) + 0.35 : 0 });
      camera.updateMatrixWorld(); const run = (x) => this.q.set(15 - 30 * x, -9.5 + 34 * x * x + 8 * x, -24 - 80 * x).applyMatrix4(camera.matrixWorld), c = clamp01(k / 1.35);   // the ship outruns it
      const a = run(c), ax = a.x, ay = a.y, az = a.z, b = run(c + 0.01), dx = b.x - ax, dy = b.y - ay, dz = b.z - az; this.place(ax, ay, az, atan2(dy, hypot(dx, dz)), atan2(-dx, -dz), 0.7 - 0.5 * c, 200, 1); sc.motes = after > 0 ? 0.9 : 0.15; sc.heat = rage; sc.wind.set(0, 60, 0); this.blur = after > 0 ? 0.6 * flash : 0;
    } else boost = this.leap(t, camera);
    this.post.aim = { at: shot === 5 ? this.w.copy(aim) : S.uCoreP.value, blur: this.blur * (this.reduced ? 0.25 : 1) };
    this.alarm(t, rage);
  }

  // The last shot: the ship swings level before the door, lights up and goes. It ends as the chase camera, to the metre.
  leap(t, camera) {
    const { pos, aim } = this, sc = this.scene, T = CUT.end, go = (x) => { const a = CUT.launch, b = a + 0.32; return x < a ? 12 * x : x < b ? 12 * x + (V0 - 12) * (x - a) ** 2 / (2 * (b - a)) : 12 * x + (V0 - 12) * (x - (a + b) / 2); };
    const arc = (x) => { const e = 1 - span(x, CUT.rise - 0.9, 6.75); return [-120 * e * e, -58 * e * e - 1.2 * (1 - span(x, 6.6, 7.3)), go(T) - go(x) + 96 * e * e * (1 - 0.2 * e)]; };
    const a = arc(t), b = arc(t + 0.02), dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], yaw = atan2(-dx, -dz), pitch = atan2(dy, hypot(dx, dz)) * 0.8;
    const bank = track([[CUT.rise - 0.4, 0.5], [5.3, 1.0], [5.65, 0.8], [6.0, -0.1], [6.35, -0.62], [6.8, -0.16], [7.02, 0.05], [7.25, 0]], t);       // into the turn, over the other way, level
    const flare = 0.35 * span(t, CUT.ignite, CUT.ignite + 0.1) + 0.65 * span(t, CUT.launch, CUT.launch + 0.12) - span(t, T - 0.65, T);
    const speed = t < CUT.launch ? 30 : V0; this.place(a[0], a[1], a[2], pitch * (1 - span(t, 7, 7.3)), yaw * (1 - span(t, 7, 7.3)), bank, speed, max(0, flare));
    // Round it in one move
    const k = span(t, 7.45, T - 0.12), az = track([[CUT.rise - 0.4, 3.9], [CUT.rise, 3.75], [5.9, 2.55], [6.7, 0.62], [7.3, 0.06], [7.6, 0]], t), el = track([[CUT.rise, 0.52], [5.7, 0.30], [6.35, 0.40], [6.9, 0.20], [7.5, 0.18]], t);
    const kick = t > CUT.launch ? 7.5 * (t - CUT.launch) * exp(-(t - CUT.launch) * 3.4) * 2.7 * (1 - span(t, 7.7, T - 0.04)) : 0, d = track([[CUT.rise, 9.5], [6.0, 8.2], [6.8, 9.6], [7.4, 10]], t) + kick;
    const tall = max(0, 1 - camera.aspect / 1.2), wideness = 1 + 0.35 * tall;
    const back = 9.8 - 0.9 * min(1, (V0 - 60) / 200) + tall * 1.6, up = 1.8 + tall * 0.8;        // placeCamera() in main.js
    const ox = sin(az) * cos(el) * d * wideness, oy = sin(el) * d * wideness, oz = cos(az) * cos(el) * d * wideness;
    pos.set(a[0] + mix(ox, 0, k), a[1] + mix(oy, up, k), a[2] + mix(oz, back + kick, k)); const f = span(t, 6.1, 7.3);
    aim.set(a[0], a[1] + mix(0.1, 0.35, f), a[2] - 60 * f * f); if (tall > 0) aim.lerp(this.p.set(a[0], a[1], a[2]), min(1, 1.6 * tall) * (1 - span(t, 6.7, 7.4)));      // a narrow picture stays with the ship
    const chase = max(66, 2 * Math.atan(Math.tan(28 * PI / 180) / camera.aspect) * 180 / PI), fov = track([[CUT.rise, 54], [6.2, 50], [7.1, 60], [7.6, 74], [T, 66]], t);
    const rumble = 0.06 + 0.10 * span(t, 6.4, 7.2) + 0.35 * exp(-(((t - CUT.launch - 0.08) / 0.16) ** 2)), kf = span(t, 6.9, T - 0.1);
    this.frame(camera, pos, aim, fov, { shake: rumble * (1 - span(t, T - 0.5, T - 0.05)) });
    camera.fov = Math.min(104, mix(camera.fov, camera.aspect < 1.09 ? chase : fov, kf));
    sc.motes = 1; sc.heat = 1; sc.wind.set(0, mix(46, 20, f), -30 - 150 * span(t, CUT.launch, T)); this.air.k = span(t, 5.6, 6.5);
    U.uFire.value = 0.42 * span(t, 6.9, 7.7); this.blur = 0.25 + 0.3 * span(t, CUT.launch, 7.5); return 1;
  }

  // Turning beams of the alarm, and the column of light over the star.
  alarm(t, rage) {
    const B = this.beams, Z = SHAFT.z; B.clear();
    if (!rage) { const g = S.uPower.value; B.add(0, SHAFT.core, Z, 0, 900, 0, 16, 60, [0.5, 0.85, 1.2], 0.10 * g); B.add(0, SHAFT.core, Z, 0, 420, 0, 7, 16, [0.7, 1, 1.2], 0.14 * g); }
    else for (const [x, y, s] of [[-58, 27, 1], [58, 27, -1], [-58, -27, -1], [58, -27, 1]]) { const a = t * 3.6 * s + x; for (const m of [0, PI]) B.add(x, y, DOOR.z + 15, cos(a + m) * 74, sin(a + m) * 74, 16, 0.5, 9, [1, 0.06, 0.02], 0.22); }
    B.flush();
  }

  // Called by fx.update(), after the world has set the light of its sector.
  light(u) {
    if (this.active !== 'intro') return this.lightOutside(u);
    setPalette(0, 0, 0); const k = 1 - this.air.k, hot = S.uRage.value, cold = 1 - hot, f = S.uFlame.value, s = this.actor.ship, near = hot * exp(-max(0, s.y - f.x) / 110);
    const to = (name, r, g, b) => u[name].value.lerp(this.p.set(r, g, b), k);
    to('uFogA', 0.05 * hot, 0.02, 0.03 * cold); to('uFogB', 0.012 + 0.22 * near, 0.03 + 0.03 * near, 0.05 * cold + 0.01); to('uFogC', 0.004 + 0.10 * near, 0.010 + 0.015 * near, 0.018 * cold + 0.004);
    to('uAmbT', 0.03 + 0.10 * hot, 0.055, 0.08 * cold + 0.03); to('uAmbB', 0.05 + 0.9 * near, 0.13 * cold + 0.22 * near, 0.22 * cold + 0.04);
    to('uLamp', 0.5, 0.62 * cold + 0.06, 0.75 * cold + 0.02); to('uHull', 0.105, 0.115, 0.13);
    const d = this.p.set(-s.x, SHAFT.core - s.y, SHAFT.z + s.s).normalize(); u.uKeyDir.value.lerp(d, k).normalize();
    const e = 2.2 * k; u.uKey.value.multiplyScalar(1 - k).add(this.q.set((0.9 * cold + 2.6 * hot) * e, (1.6 * cold + 0.9 * hot) * e, (2.3 * cold + 0.22 * hot) * e));
    u.uHead.value *= 1 - k; u.uBend.value.multiplyScalar(1 - k); u.uSpace.value = 0;
  }

  // ---- the way out ---------------------------------------------------------------------------------------
  // The sets stand still in the ring's own space and the camera travels through it, but what moves in the world is the ring:
  // the ship keeps its place on the course.
  outro(t, dt, camera) {
    const { pos, aim } = this, sc = this.scene, u = this.u, s0 = this.start ??= { x: this.actor.ship.x, y: this.actor.ship.y, z: this.base - this.actor.ship.s, roll: this.actor.ship.roll, speed: this.actor.ship.speed, boost: this.actor.ship.boost, off: camera.position.clone().sub(V(this.actor.ship.x, this.actor.ship.y, this.base - this.actor.ship.s)), fov: camera.fov };
    this.at(OUT.sun, 'glint', () => { if (t < OUT.burst) this.fx.pulse(0, 0, 1.2, 0.36, 9, 5, 1, 1.5, 2.1, 3, 0.1); });      // so that the eye finds the ship at once, small as it is
    this.cue(0, 'burst'); this.say(OUT.sun + 0.5, 'clear'); this.cue(OUT.blast, 'finale'); sc.wind.set(0, 0, 0); sc.heat = 0; sc.motes = 0; this.blur = 0;
    const expo = this.post.final.uniforms.expo, sun = t < OUT.sun ? ease((t - OUT.sun + 0.45) / 0.45) : 0.7 * exp(-(t - OUT.sun) * 6), out = t >= OUT.sun; if (out !== this.wasOut) { this.wasOut = out; this.cut = true; }
    this.hall(!out); this.outside.visible = out; this.post.rays.uniforms.knee.value = out ? mix(4.4, 2.2, span(t, 1.9, 2.8)) : 0.5;            // only fire throws rays out here
    this.post.final.uniforms.boost = out ? this.smear : U.uBoost;                                                  // see below
    const after = t - OUT.blast, dim = clamp01((t - OUT.dim) / (OUT.blast - OUT.dim)), flash = after > 0 ? exp(-after * 3.2) : 0;
    expo.value = (1 + (this.reduced ? 0.4 : out ? 5 : 2.4) * sun * sun) * (1 - 0.72 * (after > 0 ? 0 : dim)) + (this.reduced ? 0.3 : 1.6) * flash;
    U.uFire.value = 0.35 * (1 - span(t, 0, 0.8));
    if (!out) {                                 // still the chase camera; the ship runs away from it into the light
      const k = ease(t / OUT.sun), z = s0.z - s0.speed * t - 14 * k; this.place(s0.x, s0.y, z, 0, 0, s0.roll * (1 - k), s0.speed, mix(s0.boost, 1, span(t, 0, 0.3)));
      pos.set(s0.x + s0.off.x, s0.y + s0.off.y + 1.4 * k, s0.z - s0.speed * t + s0.off.z + 3 * k); aim.set(s0.x, s0.y + 0.35, pos.z - 60); this.wreck.object.visible = this.blast.ball.visible = false; sc.motes = 0.6; sc.heat = 1; sc.wind.set(0, 0, -s0.speed - 60);
      this.frame(camera, pos, aim, 60, { shake: 0.12 * (1 - k) }); camera.fov = mix(s0.fov, max(s0.fov, camera.fov), k); this.post.aim = { at: this.w.copy(aim), blur: 0.8 }; return true;
    }
    // The long way back: every second puts several times the distance between us and the door
    const tall = max(0, 1 - camera.aspect), e = track([[OUT.sun, 0], [2.0, 0.17], [3.4, 0.78], [4.6, 0.97], [6.5, 1]], t), mouth = this.p.set(RING.r, 0, 0), far = this.q.copy(this.eye).multiplyScalar(1 + 0.75 * tall).sub(mouth), len = far.length(), near = MOUTH.far * (1 + 0.7 * tall);
    const late = max(0, t - 4.6), dir = this.w.set(0.10, -1, 0.09).normalize().lerp(far.normalize(), ease(e * 1.1)).normalize(), eye = V().copy(mouth).addScaledVector(dir, near * (len / near) ** e * (1 + 0.012 * late / (1 + 0.05 * late)));
    const to = V(RING.r - 6, 130, 0).lerp(this.look, ease(e * 1.15 - 0.1)), up = V(0, 0.05, 1).lerp(V(-0.42, 0.1, 1), e).normalize();
    // Into the world: the camera stays with the ship, the ring moves
    if (!this.lens) { this.lens = camera; this.far = camera.far; camera.far = 12000; }                          // nothing in the game is as far away as this
    const Q = this.turn, home = pos.set(0, 0, this.base - ESCAPE - 50), o = this.outside; o.quaternion.copy(Q); o.position.copy(home).sub(eye.clone().applyQuaternion(Q));
    aim.copy(to).applyQuaternion(Q).add(o.position);
    const rock = after > 0 ? 1.1 * exp(-(((t - OUT.pass) / 0.5) ** 2)) + 0.9 * exp(-after * 3) : 0.02 + 0.7 * exp(-(((t - OUT.burst - 0.06) / 0.1) ** 2));
    this.frame(camera, pos, aim, mix(58, 46, e), { up: up.applyQuaternion(Q), shake: rock * 0.35 }); camera.updateMatrixWorld();
    if (tall > 0) { camera.rotateX(-0.12 * tall * e); camera.updateMatrixWorld(); }
    // The fire, and the end
    const heart = this.heart.copy(this.blast.shock.position).applyQuaternion(Q).add(o.position);
    S.uFront.value = 0.55 * span(t, OUT.fire - 0.4, OUT.dim) ** 1.2 + 0.001; S.uMouth.value = 0.03 + 0.05 * span(t, 2, OUT.dim); S.uPower.value = after > 0 ? 0 : 1; S.uWave.value = -1e4; S.uFlameC.value.set(0, 0, 0); S.uAirC.value.set(0, 0, 0); S.uAirD.value = 0;
    S.uCoreP.value.copy(heart); S.uCoreX.value.set(0, 0, 0); S.uCoreR.value = 60; S.uGlow.value = 1.6; const pre = span(t, OUT.fire, OUT.dim) * span(t, 3.3, 3.9) * (1 - dim);
    S.uCoreC.value.set(3.2, mix(1.25, 2.8, flash), mix(0.32, 2.6, flash)).multiplyScalar(after > 0 ? 5 * exp(-after * 0.5) + 150 * flash + 1.2 : 2.2 * pre);
    this.burst(t, after);
    S.uTear.value = max(0, after); u.uAge.value = after; u.uAtBall.value.copy(heart); u.uSize.value = 90 + 1180 * (1 - exp(-max(0, after) * 0.55)) + 14 * min(60, max(0, after)); u.uSpread.value = 60 + 2300 * max(0, after);
    this.blast.ball.visible = after > 0; this.blast.shock.visible = after > 0 && after < 6;
    this.fly(t, camera, tall, rock); this.drift(t, after, camera, heart);
    this.smear.value = this.actor.ship.boost * track([[1.9, 0.12], [2.8, 0.6], [4.4, 1]], t);                             // what is huge moves slowly: hardly a blur at first
    this.post.aim = { at: this.near.copy(S.uCoreP.value).lerp(heart, span(t, 1.9, 2.9)), blur: after > 0 ? 0.5 * flash * (this.reduced ? 0.2 : 1) : 0.03 + 0.4 * e * (1 - e) * (1 - e) };
    return true;
  }
  // The fire at the mouth: it comes down the hall behind the ship, bursts out of all three bays at once, and they go on burning until the blast.
  burst(t, after) {
    const u = this.u, q = this.outside.quaternion, G = S.uGate.value, k = clamp01((t - OUT.sun) / (OUT.burst - OUT.sun)), past = max(0, t - OUT.burst);
    const reach = 190 * (1 - k), push = 54 * (1 - exp(-past * 5)) * mix(1, 0.4, span(t, 2.3, 3.1));          // how far in it still is, how far out it has got
    this.gust.visible = after < 0.8; this.inner.object.visible = t < 1.78;      // behind the fire nothing is to be seen of the hall any more
    u.uReach.value = max(4, reach); u.uPush.value = push;
    u.uFade.value = track([[1.88, 0], [2.42, 0.56], [2.9, 0], [3.8, -0.22]], t) + 1.2 * span(after, 0.4, 0.8);      // it is gone when the shock of the blast goes over it
    u.uBright.value = 0.5 * exp(-((past / 0.14) ** 2)) * k + track([[1.88, 1.15], [2.42, 0.95], [2.9, 1.7], [3.8, 2.4]], t);
    // What it has passed burns too: first what lies deep in, then, under cover of the smoke, the front
    const d = this.w.set(0, 1, 0).applyQuaternion(q), from = k < 1 ? max(reach, 14) : 14 - 50 * span(t, 1.72, 2);
    if (after < 0) G.set(d.x, d.y, d.z, d.dot(this.inside(from))); else G.set(0, 0, 0, -9);
    S.uNeon.value = past > 0 ? 0.7 * span(t, 2.25, 2.6) : k > 0.8 && !this.reduced ? 0.6 + 0.4 * sin(t * 160) : 1;            // the lights go out as it comes, and some of them find their way back
    const sparks = span(t, OUT.burst, 1.8) * (1 - span(t, 1.9, 2.5)); if (sparks > 0) { this.scene.motes = 0.7 * sparks; this.scene.heat = 1; this.scene.wind.copy(d).multiplyScalar(-150); }      // they fly past us
    if (t > 3.3 || after > 0) return;                                                                        // until then it is the light of the scene, as wide as the hall
    S.uCoreP.value.copy(this.inside(k < 1 ? reach - 14 : -push * 0.45)); S.uCoreX.value.set(1.12 * MOUTH.bay, 0, 0).applyQuaternion(q); S.uCoreR.value = 22; S.uGlow.value = 1.1;
    S.uCoreC.value.set(3.2, 1.25, 0.32).multiplyScalar(mix(0.42, 0.17, k) * (1 - span(t, 1.9, 3.3)));
  }
  // A place in the hall behind the mouth, in the world
  inside(w, u = 0, v = 0) { const a = w / RING.r, o = this.outside; return this.near.set(cos(a) * (RING.r + u), sin(a) * (RING.r + u), v).applyQuaternion(o.quaternion).add(o.position); }
  // The ship in the picture: out of the depth of the hall and towards us at first, then rocked by the shock, then away into the light.
  fly(t, camera, tall, rock) {
    const at = (x) => { const e = 1 - (1 - clamp01((x - OUT.sun) / 0.95)) ** 2.2, d = span(x, 2.2, 5.4), g = ease((x - 6.4) / 4.4), h = max(0, x - 6.4); return this.q.set(mix(mix(mix(-2, 3.0 - 2.6 * tall, e), -0.4, d), 4.1 - 3.3 * tall, g) + 0.02 * h, mix(mix(mix(1.5, -2.1, e), -1.5, d), -2.5, g) - 0.4 * tall, mix(mix(-9.5, -10.5, d), -21, g) - 0.12 * h); };
    const a = at(t), p = this.q.set(a.x, a.y, a.z).applyMatrix4(camera.matrixWorld), turn = span(t, 5.9, 7.6);
    p.lerp(this.inside(34, 0, 4), exp(-(t - OUT.sun) * 4.4) * (1 - span(t, 2.2, 3)));                       // it starts in the middle bay, wherever in the hall it was flown
    // Heading in the camera's space: out of the picture to the left first, then over to the right, away from the fire
    const yaw = track([[OUT.sun, 3.05], [2.1, 2.75], [3.2, 2.1], [5.4, 1.0]], t) - 2.05 * turn, e = this.e ??= new THREE.Euler(0, 0, 0, 'YXZ'), q = this.k ??= new THREE.Quaternion();
    const near = 1 - span(t, 2.0, 3.3);
    e.set(0.05 - 0.05 * turn - 0.5 * near, yaw, 0.42 * sin(turn * PI) * 1.6 + 0.12 + 0.6 * near * sin((t - 1.1) * 2.6) + 0.35 * rock * sin(t * 9), 'YXZ'); q.setFromEuler(e).premultiply(camera.quaternion); e.setFromQuaternion(q, 'YXZ');
    this.place(p.x, p.y, p.z, e.x, e.y, e.z, 150, max(1 - 0.75 * span(t, 1.9, 2.8), 0.25 + 0.5 * span(t, 5.7, 6.0) * (1 - span(t, 8.5, 10))));
  }
  // Wreckage sails past, unhurried.
  drift(t, after, camera, heart) {
    const K = this.wreck, on = after > 0.5; K.object.visible = on; if (!on) return;
    const P = K.pools.box, d = this.p.copy(camera.position).sub(heart).normalize(), T = after - 0.5;
    for (const b of K.bits) {
      const run = (b.z * 420 + T * 26 * b.v) % 420, k = run - 300, side = this.w.set(b.x * 150, b.y * 110, 0).applyQuaternion(camera.quaternion), f = min(1, T * 0.8);
      const near = hypot(b.x * 150, b.y * 110) < 24 ? 1e4 : 0;                                               // nothing through the lens
      P.move(b.id, camera.position.x + side.x + d.x * k, camera.position.y + side.y + d.y * k + near, camera.position.z + side.z + d.z * k - (1 - f) * 400);
      const a = b.a + t * b.w, n = hypot(b.ax, b.ay, b.az), s = sin(a / 2) / n; P.turn(b.id, b.ax * s, b.ay * s, b.az * s, cos(a / 2));
    }
    K.flush();
  }
  lightOutside(u) {
    if (this.t < OUT.sun) return; setPalette(5, 5, 0); u.uPlanet?.value.set(-0.36, -0.60, -1, 0.5);
    const zero = this.p.set(0, 0, 0); for (const n of ['uFogA', 'uFogB', 'uLamp']) u[n].value.copy(zero); u.uFogC.value.set(0.0010, 0.0016, 0.0032); u.uHull.value.set(0.30, 0.31, 0.33);
    u.uAmbT.value.set(0.010, 0.015, 0.028); u.uAmbB.value.set(0.020, 0.040, 0.075); u.uHead.value = 0; u.uBend.value.set(0, 0); u.uSpace.value = 1; u.uCore.value = 40; u.uKey.value.multiplyScalar(mix(0.22, 1, span(this.t, 1.7, 2.9)));      // the first look back is into the dark
    // The blast is a second sun
    const w = S.uCoreC.value, a = this.t - OUT.blast; if (a > 0) { const h = this.q.copy(S.uCoreP.value).sub(this.pos).normalize(); u.uBoom.value.set(this.pos.x + h.x * 60, this.pos.y + h.y * 60, this.pos.z + h.z * 60, min(20, 3 + w.x * 0.08)); } else u.uBoom.value.w = 0;
  }
}
