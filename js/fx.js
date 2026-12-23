// Effects: dust and speed streaks, embers, sparks, pulses, shield fragments, fireball, and the fire that closes in
// from the edges of the picture. Every system is one draw call with a
// fixed pool; particles are written once when they are born and the GPU works out the rest from the clock.
// Except for the dust, everything lives in the ship's frame: at 100 m/s anything left behind in the world is gone
// before it can be seen.
import * as THREE from '../vendor/three.module.min.js';
import { arcMaterial, U as SHARED } from './glsl.js';
import { SCALE } from './ship.js';

const { sin, cos, min, max, hypot, exp, PI, random } = Math;
const rnd = (a, b) => a + (b - a) * random();
const SHELL = `(vec3(2.02,.52,2.62)*${SCALE.toFixed(3)})`, WING = 1.62 * SCALE, NOZZLE = [0.60 * SCALE, 1.9 * SCALE];   // see ship.js

// Additive light, plus optional shading of what is behind it (alpha) for the White Archive, where light cannot show.
const BLEND = {
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
};
const DAY = 'float day = smoothstep(.10, .28, uFogC.g);';
const PLACE = 'gl_Position = projectionMatrix*viewMatrix*vec4(arcBend(p), 1.);';
// Pull a vertex out of view when its particle is dead.
const DEAD = '{ gl_Position = vec4(0.,0.,2.,1.); return; }';
// Draw a segment a..b as a strip facing the camera, never thinner than about a pixel. corner: x along, y across.
const STREAK = /* glsl */`
  vec3 streak(vec3 a, vec3 b, vec2 corner, float width, out float thin){
    vec3 p = mix(a, b, corner.x), v = cameraPosition - p; float d = length(v), w = max(width, d/projectionMatrix[1][1]*.0013);
    thin = width/w;
    vec3 s = cross(b - a, v); float l = length(s);
    return p + (l > 1e-6 ? s/l : vec3(1.,0.,0.))*w*corner.y;
  }`;

function quads(count, attributes) {            // instanced unit quad; `aQuad`.x 0..1, .y -1..1
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('aQuad', new THREE.BufferAttribute(new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2));
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = count;
  for (const k in attributes) g.setAttribute(k, attributes[k]);
  return g;
}

// Fixed pool of particles, `size` vec4s each, first vec4 = offset from the ship and birth time.
class Pool {
  constructor(count, names) {
    this.count = count; this.stride = names.length * 4; this.next = 0; this.until = -1;
    this.data = new Float32Array(count * this.stride);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, this.stride);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    this.attributes = Object.fromEntries(names.map((n, i) => [n, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4)]));
    this.clear();
  }
  clear() { for (let i = 3; i < this.data.length; i += this.stride) this.data[i] = -1e6; this.until = -1; this.buffer.needsUpdate = true; }
  // Returns the offset to write to; the caller fills in `stride` numbers.
  take(end) {
    const o = this.next * this.stride;
    this.next = (this.next + 1) % this.count; this.until = max(this.until, end); this.buffer.needsUpdate = true;
    return o;
  }
}

// ---------------------------------------------------------------- dust
const DUST = 300, DUST_LEN = 64;                // 64 divides REBASE, so the origin shift does not show
const DUST_VERT = /* glsl */`
  in vec2 aQuad; in vec4 aSeed; uniform float uRate; out float vX, vG; out vec2 vL;
  ${STREAK}
  void main(){
    vec3 box = vec3(52., 36., ${DUST_LEN.toFixed(1)});
    float ahead = mod(cameraPosition.z - aSeed.z*box.z, box.z);
    vec2 r = mod(aSeed.xy*box.xy - cameraPosition.xy, box.xy) - box.xy*.5;
    vec3 a = vec3(cameraPosition.xy + r, cameraPosition.z - ahead);
    float big = step(.80, aSeed.w), len = uRate*mix(.0065, .020, big)*(.45 + .9*uSpeed)*(1. + 1.2*uBoost), thin;
    vec3 p = streak(a, a - vec3(0.,0.,len), aQuad, mix(.007, .013, big), thin);
    float rad = length(r);
    vG = smoothstep(1.5, 9., ahead)*smoothstep(${DUST_LEN.toFixed(1)}, 38., ahead)*smoothstep(1.2, 5., rad)*smoothstep(25., 14., rad);
    vG *= thin*mix(.42, .80, big)*(.35 + 1.4*uSpeed)*(1. + .8*uBoost); vX = aQuad.y; vL = vec2(aQuad.x, big);
    ${PLACE}
  }`;
const DUST_FRAG = /* glsl */`
  in float vX, vG; in vec2 vL;
  void main(){
    ${DAY}
    float a = vG*max(1. - vX*vX, 0.)*max(sin(vL.x*PI), 0.);     // multisampling reads a little past the edge, hence max()
    vec3 c = mix(uFogB, uFogA, .45)*1.3 + uLamp*.10 + .10;
    outColor = vec4(c*a*(1. - day), a*day*.55);
  }`;

// ---------------------------------------------------------------- boost: long lines of air rushing back past the ship
const LINES = 110, LINE_LEN = 128;
const LINE_VERT = /* glsl */`
  in vec2 aQuad; in vec4 aSeed; uniform float uRush; out float vX, vG, vY;
  ${STREAK}
  void main(){
    if (uBoost < .02) ${DEAD}
    float a = aSeed.x*2.*PI, r = mix(6.5, 23., aSeed.y*aSeed.y), thin, len = mix(9., 34., aSeed.w)*uBoost;
    float ahead = ${LINE_LEN.toFixed(1)}*fract(aSeed.z - uRush*mix(.8, 1.25, aSeed.w)) - 8.;
    vec3 c = vec3(cameraPosition.xy + vec2(cos(a), sin(a))*r, cameraPosition.z - ahead);
    vec3 p = streak(c, c - vec3(0.,0.,len), aQuad, mix(.012, .035, aSeed.w*aSeed.w), thin);
    vG = uBoost*uBoost*smoothstep(-6., 6., ahead)*smoothstep(112., 50., ahead)*thin*mix(.4, 1., aSeed.w); vX = aQuad.y; vY = aQuad.x;
    ${PLACE}
  }`;
const LINE_FRAG = /* glsl */`
  in float vX, vG, vY;
  void main(){
    ${DAY}
    float a = vG*max(1. - vX*vX, 0.)*pow(max(sin(vY*PI), 0.), .7);
    outColor = vec4((vec3(.95,1.05,1.25) + uLamp*.35)*a*1.5*(1. - day), a*day*.6);
  }`;

// ---------------------------------------------------------------- embers: driven by a wind of their own through a box that travels with the camera
const MOTES = 380, MOTE_BOX = 64;               // divides REBASE too
const MOTE_VERT = /* glsl */`
  in vec2 aQuad; in vec4 aSeed; uniform vec3 uDrift[3], uTrace[3]; uniform float uMotes, uHeat, uT; out float vX, vG, vY, vS;
  ${STREAK}
  void main(){
    if (aSeed.w >= uMotes) ${DEAD}
    int k = int(fract(aSeed.w*57.)*2.999);
    vec3 at = cameraPosition - vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])*22., s = aSeed.xyz*40. + uT*vec3(2.3,2.9,1.9);
    vec3 a = at + mod(aSeed.xyz*${MOTE_BOX.toFixed(1)} + uDrift[k] + sin(s)*.7*uHeat - at, ${MOTE_BOX.toFixed(1)}) - ${(MOTE_BOX / 2).toFixed(1)};
    float d = length(a - cameraPosition), big = fract(aSeed.w*91.), thin;
    vec3 tail = uTrace[k] + cos(s)*.05*uHeat; float l = length(tail); if (l < .05) tail = vec3(0.,.05,0.);
    vec3 p = streak(a, a - tail, aQuad, mix(.012, .042, big*big*big), thin);
    vG = smoothstep(1.2, 5., d)*smoothstep(48., 22., d)*thin*(.45 + .55*sin(uT*(9. + 20.*big) + aSeed.x*80.)*uHeat); vX = aQuad.y; vY = aQuad.x; vS = big;
    ${PLACE}
  }`;
const MOTE_FRAG = /* glsl */`
  in float vX, vG, vY, vS; uniform float uHeat;
  void main(){
    ${DAY}
    float a = max(vG, 0.)*max(1. - vX*vX, 0.)*smoothstep(1., .3, vY)*smoothstep(0., .12, vY);
    vec3 c = mix(vec3(.55,.75,1.1)*.9, mix(vec3(4.2,.62,.05), vec3(8.,3.6,1.1), vS), uHeat);
    outColor = vec4(c*a, a*day*.7);
  }`;

// ---------------------------------------------------------------- the fire closing in: tongues and smoke from the edges of the picture
// A frame of four strips, so nothing is spent on the middle. uFlood pushes it all the way in when the fire takes the ship.
const EDGE_VERT = /* glsl */`
  in vec3 position; uniform float uFlood; out vec2 vP;
  void main(){ vP = position.xy*mix(1., mix(.42, .0, smoothstep(0., .3, uFlood)), position.z); gl_Position = vec4(vP, 0., 1.); }`;
const EDGE_FRAG = /* glsl */`
  in vec2 vP; uniform float uT, uFlood, uAspect;
  float h3(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y)*p.z); }
  float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); vec2 e = vec2(0.,1.);
    return mix(mix(mix(h3(i), h3(i+e.yxx), f.x), mix(h3(i+e.xyx), h3(i+e.yyx), f.x), f.y), mix(mix(h3(i+e.xxy), h3(i+e.yxy), f.x), mix(h3(i+e.xyy), h3(i+e.yyy), f.x), f.y), f.z); }
  void main(){
    vec2 a = abs(vP), q = vP*vec2(uAspect, 1.); float r = pow(pow(a.x, 4.) + pow(a.y, 4.), .25), len = max(length(q), .02);
    float on = smoothstep(0., .16, uFire), reach = mix(1.22, .86, uFire*uFire*(3. - 2.*uFire)) + .03*sin(uT*2.3) - uFlood*1.35;
    reach -= .05*smoothstep(.3, -1., vP.y)*uFire;            // it climbs from below
    if (r < reach - .52) discard;
    // Coordinates that stream inwards: the direction gives the tongue, the log of the radius carries it along.
    vec3 s = vec3(q/len*2.5, log(len)*1.5 + uT*1.25); s.xy += (n3(s*1.3 + 7.) - .5)*.7;
    float n = n3(s)*.5 + n3(s*vec3(2.3,2.3,1.7) + vec3(3.,1.,uT*.9))*.27 + n3(s*vec3(5.1,5.1,3.1) + vec3(0.,9.,uT*1.9))*.15 + n3(s*vec3(11.,11.,6.) + vec3(5.,0.,uT*3.1))*.08;
    float x = (r - reach)*2.1 + (n - .5)*2.3;                 // > 0: inside the fire
    float den = smoothstep(-.12, .62, x)*on, heat = smoothstep(.10, 1.30, min(x, .62 + .1*uFlood) + (n - .5)*2.1);
    float smoke = smoothstep(-.95, .35, x + (n3(s*vec3(1.7,1.7,1.1) + 20.) - .5)*.9)*on;
    vec3 fire = vec3(1.7*heat, .62*heat*heat, .20*heat*heat*heat*heat)*(.35 + 1.5*heat) + vec3(.34,.045,.005)*den;
    fire *= 1. + .5*uFlood;
    float soot = smoke*mix(.42, .92, max(uFlood, den));
    outColor = vec4(fire*den + vec3(.05,.016,.006)*smoke, clamp(soot, 0., .97));
  }`;

// ---------------------------------------------------------------- sparks
const SPARKS = 420;
const SPARK_VERT = /* glsl */`
  in vec2 aQuad; in vec4 aA, aB, aC;           // offset, birth | velocity, life | width, kind, drag, fall
  uniform float uT; uniform vec3 uAt; out float vX, vK, vAge, vY, vThin;
  ${STREAK}
  vec3 at(float t){ return uAt + aA.xyz + aB.xyz*(1. - exp(-aC.z*t))/aC.z - vec3(0., aC.w*t*t, 0.); }
  void main(){
    float t = uT - aA.w;
    if (t < 0. || t > aB.w) ${DEAD}
    vAge = t/aB.w; vK = aC.y; vX = aQuad.y; vY = aQuad.x;
    vec3 p = streak(at(max(t - .026, 0.)), at(t + .004), aQuad, aC.x*(1. - .5*vAge), vThin);
    ${PLACE}
  }`;
const SPARK_FRAG = /* glsl */`
  in float vX, vK, vAge, vY, vThin; uniform float uT;
  void main(){
    ${DAY}
    float x = max(1. - vX*vX, 0.); x *= x*smoothstep(0., .7, vY);
    float left = 1. - vAge, tw = .7 + .3*sin(uT*70. + vK*91. + vAge*40.);
    vec3 hot = vec3(7.,5.6,3.8), c;
    if (vK < 1.) c = mix(vec3(2.4,.34,.03), hot, left*left);               // steel sparks
    else if (vK < 2.) c = mix(vec3(.10,.45,1.7), vec3(3.4,5.4,7.), left*left);   // charge
    else c = mix(vec3(1.2,.10,.01), vec3(4.,1.5,.35), left)*tw;            // embers
    outColor = vec4(c*x*min(1., left*3.)*mix(.35, 1., vThin), x*day*.5*min(1., left*3.));
  }`;

// ---------------------------------------------------------------- pulses: rings and flashes
const RINGS = 16;
const RING_VERT = /* glsl */`
  in vec2 aQuad; in vec4 aA, aB, aC, aD;       // offset, birth | life, r0, r1, kind | colour, width | velocity, angle
  uniform float uT; uniform vec3 uAt; out vec2 vP; out vec4 vC; out float vR, vW, vKind, vAng, vAge;
  void main(){
    float t = uT - aA.w, k = t/aB.x;
    if (t < 0. || k > 1.) ${DEAD}
    vKind = aB.w; vAge = k; vAng = aD.w;
    float grow = 1. - pow(1. - k, vKind > 1.5 ? 3.5 : 2.2);
    vR = mix(aB.y, aB.z, grow); vW = aC.w; vC = vec4(aC.rgb, 1.);
    vec2 q = vec2(aQuad.x*2. - 1., aQuad.y); float ext = vR + vW*7.; vP = q*ext;
    vec3 c = uAt + aA.xyz + aD.xyz*t, X = vec3(1.,0.,0.), Y = vec3(0.,1.,0.);
    if (vKind > .5 && vKind < 1.5) { X = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); Y = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]); }
    if (vKind > 1.5) { X = vec3(cos(vAng), sin(vAng), 0.); Y = normalize(vec3(-sin(vAng)*.34, cos(vAng)*.34, -1.)); }
    float d = length(cameraPosition - c); vW = max(vW, d/projectionMatrix[1][1]*.0022);
    vec3 p = c + (X*q.x + Y*q.y)*ext;
    ${PLACE}
  }`;
const RING_FRAG = /* glsl */`
  in vec2 vP; in vec4 vC; in float vR, vW, vKind, vAng, vAge;
  void main(){
    ${DAY}
    float r = length(vP), left = 1. - vAge, g;
    if (vKind > .5 && vKind < 1.5) {            // flash: hot centre, long soft skirt, a hint of a flare line
      float x = r/vR; if (x > 1.) discard;
      g = (exp(-x*x*16.) + .22*pow(1. - x*x, 3.)*exp(-x*3.))*left*left;
      g += .35*exp(-abs(vP.y)/vR*60.)*pow(max(1. - abs(vP.x)/vR, 0.), 3.)*left*left;
    } else {
      float d = r - vR, line = exp(-d*d/(vW*vW)*1.6), trail = d < 0. ? exp(d/(vW*5.))*.22 : 0.;
      g = (line + trail)*left*left;
      if (vKind < .5) { float a = atan(vP.y, vP.x) - vAng; g *= .35 + .65*pow(abs(cos(a)), 3.); }   // brightest along the slot just threaded
    }
    if (g < .0002) discard;
    outColor = vec4(vC.rgb*g*mix(1., .35, day), min(g, 1.)*day*.6);
  }`;

// ---------------------------------------------------------------- shield fragments
const SHARD_VERT = /* glsl */`
  in vec3 position, aMid, aBary; uniform float uShard, uRoll; uniform vec3 uAt; out vec3 vB; out float vH;
  void main(){
    if (uShard < 0. || uShard > .75) ${DEAD}
    vec3 h = hash33(aMid*37.1 + 9.), k = normalize(h - .5), r = ${SHELL}; vH = h.x; vB = aBary;
    float t = uShard, d = (1. - exp(-3.2*t))/3.2, a = (h.y*10. + 3.)*t;
    vec3 q = (position - aMid)*r*(1. - .55*t);
    q = q*cos(a) + cross(k, q)*sin(a) + k*dot(k, q)*(1. - cos(a));
    vec3 o = aMid*r + normalize(aMid*vec3(1.,1.8,.5))*mix(5., 17., h.z)*d + q;
    float c = cos(uRoll), s = sin(uRoll);
    vec3 p = uAt + vec3(o.x*c - o.y*s, o.x*s + o.y*c, o.z + 9.*t*t*h.x);
    ${PLACE}
  }`;
const SHARD_FRAG = /* glsl */`
  in vec3 vB; in float vH; uniform float uShard;
  void main(){
    ${DAY}
    float e = min(vB.x, min(vB.y, vB.z)), w = fwidth(e), edge = 1. - smoothstep(w*.6, w*1.8, e), left = max(1. - uShard/.75, 0.);
    float g = (edge*1.1 + .10 + .25*vH*vH)*left*left*(1. + 5.*exp(-uShard*18.));
    outColor = vec4(vec3(.55,1.25,2.3)*g, day*min(g, 1.)*.5);
  }`;

// ---------------------------------------------------------------- fireball and smoke
// One set of billboards goes from white-hot gas to dark smoke. Premultiplied blending lets a puff do both at once.
const PUFFS = 34, WIND = new THREE.Vector3(), STILL = new THREE.Vector3(), smooth = (t) => { t = min(1, max(0, t)); return t * t * (3 - 2 * t); };
const FIRE_VERT = /* glsl */`
  in vec2 aQuad; uniform float uBall; uniform vec3 uAt; out vec2 vP; out float vAge, vS, vDeep;
  void main(){
    float id = float(gl_InstanceID); vec3 h = hash33(vec3(id*1.31, 4.7, id*.77 + 2.)), q = hash33(h*57. + 1.);
    float core = step(id, 11.), life = mix(mix(1.1, 2.7, q.x), .75, core), t = uBall - q.y*mix(.30, .05, core);
    if (uBall < 0. || t < 0. || t > life) ${DEAD}
    vAge = t/life; vS = id; vDeep = core;
    vec3 dir = normalize((h - .5)*vec3(2.4,1.5,1.6));
    float d = (1. - exp(-2.6*t))/2.6;
    vec3 c = uAt + dir*(mix(6., 17., h.x)*mix(1., .45, core)*d + .3) + vec3(0., .55*t*t, 2.4*t);
    float size = mix(.7, 1.3, q.z) + mix(3.0, 1.9, core)*(1. - exp(-2.4*t)), a = q.x*6.28 + (q.y - .5)*1.6*t;
    vec2 v = vec2(aQuad.x*2. - 1., aQuad.y); vP = v;
    vec2 r = vec2(v.x*cos(a) - v.y*sin(a), v.x*sin(a) + v.y*cos(a))*size;
    vec3 p = c + vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0])*r.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1])*r.y;
    ${PLACE}
  }`;
const FIRE_FRAG = /* glsl */`
  in vec2 vP; in float vAge, vS, vDeep; uniform float uBall;
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(hash21(i), hash21(i+vec2(1,0)), f.x), mix(hash21(i+vec2(0,1)), hash21(i+vec2(1,1)), f.x), f.y); }
  void main(){
    float r = length(vP); if (r > 1.) discard;
    vec2 q = vP*2.1 + vS*7.3; q += (vn(q*1.4 + uBall*.7) - .5)*1.1;
    float n = vn(q)*.52 + vn(q*2.1 + 3.)*.27 + vn(q*4.3 + 8.)*.14 + vn(q*8.7)*.07;
    float body = 1. - r*r, den = smoothstep(.22, .60, body*.80 + (n - .5)*1.5 - vAge*.20);
    den *= smoothstep(1., .45, vAge)*mix(.92, 1., vDeep);
    if (den < .004) discard;
    // Bright gas shows through cracks in the soot: heat follows the noise, so a puff never reads as a flat disc.
    float t = exp(-uBall*mix(2.2, 3.0, vDeep))*(.10 + 2.7*smoothstep(.30, .85, n)*body);
    vec3 fire = vec3(2.9*t, 1.35*t*t, 1.0*t*t*t*t)*t;
    vec3 smoke = (uAmbT*.09 + uAmbB*.05 + uFogB*.03)*(.35 + 1.1*n) + vec3(1.,.36,.10)*exp(-uBall*2.)*.16*n;
    den *= mix(1., .55, smoothstep(.25, .65, vAge));
    outColor = vec4(min(smoke + fire, vec3(8.))*den, den*.96);
  }`;

// ---------------------------------------------------------------- the system
export class Fx {
  constructor() {
    this.still = matchMedia('(prefers-reduced-motion: reduce)').matches;      // no rush lines, then
    const u = this.u = {
      uT: { value: 0 }, uAt: { value: new THREE.Vector3() }, uRate: { value: 70 },
      uShard: { value: -1 }, uRoll: { value: 0 }, uBall: { value: -1 }, uRush: { value: 0 }, uAspect: { value: 1.6 }, uFlood: { value: 0 },
      uDrift: { value: [0, 1, 2].map(() => new THREE.Vector3()) }, uTrace: { value: [0, 1, 2].map(() => new THREE.Vector3()) }, uMotes: { value: 0 }, uHeat: { value: 1 },
    };
    this.object = new THREE.Group();
    const add = (geometry, vertex, fragment, order) => {
      const m = new THREE.Mesh(geometry, arcMaterial({ vertex, fragment, uniforms: u, ...BLEND }));
      m.frustumCulled = false; m.renderOrder = order; this.object.add(m);
      return m;
    };
    const seeds = (n) => ({ aSeed: new THREE.InstancedBufferAttribute(new Float32Array(n * 4).map(random), 4) });
    this.dust = add(quads(DUST, seeds(DUST)), DUST_VERT, DUST_FRAG, 10);
    this.lines = add(quads(LINES, seeds(LINES)), LINE_VERT, LINE_FRAG, 10);
    this.motes = add(quads(MOTES, seeds(MOTES)), MOTE_VERT, MOTE_FRAG, 19);
    const frame = new THREE.BufferGeometry(), v = [], f = [];
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) v.push(x, y, 0, x, y, 1);      // z: 1 on the inner edge
    for (let i = 0; i < 8; i += 2) { const j = (i + 2) % 8; f.push(i, j, i + 1, i + 1, j, j + 1); }
    frame.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); frame.setIndex(f);
    this.edge = add(frame, EDGE_VERT, EDGE_FRAG, 40); this.edge.material.depthTest = false;
    this.edge.onBeforeRender = (r, s, camera) => { u.uAspect.value = camera.aspect; };
    this.fire = add(quads(PUFFS, {}), FIRE_VERT, FIRE_FRAG, 15);
    this.sparkPool = new Pool(SPARKS, ['aA', 'aB', 'aC']);
    this.sparks = add(quads(SPARKS, this.sparkPool.attributes), SPARK_VERT, SPARK_FRAG, 17);
    this.ringPool = new Pool(RINGS, ['aA', 'aB', 'aC', 'aD']);
    this.rings = add(quads(RINGS, this.ringPool.attributes), RING_VERT, RING_FRAG, 18);

    const ball = new THREE.IcosahedronGeometry(1, 1), pos = ball.attributes.position.array, mid = new Float32Array(pos.length), bary = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 9) for (let a = 0; a < 3; a++) {
      const m = (pos[i + a] + pos[i + 3 + a] + pos[i + 6 + a]) / 3;
      mid[i + a] = mid[i + 3 + a] = mid[i + 6 + a] = m; bary[i + a * 4] = 1;
    }
    ball.setAttribute('aMid', new THREE.BufferAttribute(mid, 3)); ball.setAttribute('aBary', new THREE.BufferAttribute(bary, 3));
    this.shards = add(ball, SHARD_VERT, SHARD_FRAG, 16);
    this.clock = 0;
    this.reset();
  }

  reset() {
    this.clock = 0;                             // keeps particle times small and exact
    this.sparkPool.clear(); this.ringPool.clear(); this.lit = -9;
    this.u.uShard.value = this.u.uBall.value = -1; this.u.uFlood.value = 0;
    this.boom = this.flood = -1; this.owed = 0;
    SHARED.uBoom.value.w = 0;
  }

  update(dt, sim, U = SHARED) {
    const s = sim.ship, u = this.u;
    this.clock += dt;
    u.uT.value = this.clock;
    u.uAt.value.set(s.x, s.y, -(s.s - U.uBase.value));
    u.uRate.value = s.speed; u.uRush.value = (u.uRush.value + s.speed * dt * 1.5 / LINE_LEN) % 20;
    if (u.uShard.value >= 0) u.uShard.value += dt;
    if (u.uBall.value >= 0) u.uBall.value += dt;
    this.shards.visible = u.uShard.value >= 0 && u.uShard.value < 0.75;
    this.fire.visible = u.uBall.value >= 0 && u.uBall.value < 3.2;
    this.sparks.visible = this.sparkPool.until > this.clock;
    this.rings.visible = this.ringPool.until > this.clock;
    if (this.boom >= 0) {                       // the fire lights the hull around it, flickering as it dies
      this.boom += dt;
      const t = this.boom, w = t > 1.6 ? 0 : 5.5 * exp(-3.1 * t) * (0.86 + 0.14 * sin(t * 71)) * min(1, (1.6 - t) * 4);
      U.uBoom.value.set(u.uAt.value.x, u.uAt.value.y, u.uAt.value.z, w);
      if (t > 1.6) this.boom = -1;
    }
    const scene = sim.scene, fire = U.uFire.value;
    // Embers. The blast throws them forward, faster than the ship flies.
    const wind = scene?.wind || WIND.set(0, 0, -s.speed - 24 - 50 * fire), hold = scene ? scene.still : STILL.set(0, 0, -s.speed);
    for (let k = 0; k < 3; k++) {
      const g = [0.72, 1, 1.4][k], d = u.uDrift.value[k], c = u.uTrace.value[k]; c.copy(wind);
      if (!scene) c.sub(hold).multiplyScalar(g).add(hold); else c.multiplyScalar(g);
      d.addScaledVector(c, dt); d.set(d.x % MOTE_BOX, d.y % MOTE_BOX, d.z % MOTE_BOX); c.sub(hold).multiplyScalar(0.016);
    }
    u.uMotes.value = scene ? scene.motes : max(0, fire * 1.1 - 0.06); u.uHeat.value = scene ? scene.heat : 1;
    this.motes.visible = u.uMotes.value > 0.002; this.dust.visible = !scene; this.lines.visible = U.uBoost.value > 0.02 && !scene && !this.still;
    // The fire takes the ship: it rolls over the camera, then burns down to smoke behind the result.
    if (this.flood >= 0) { this.flood += dt; const t = this.flood; u.uFlood.value = t < 0.3 ? smooth(t / 0.3) : 1 - 0.93 * smooth((t - 0.5) / 0.9); }
    this.edge.visible = fire > 0.002 || u.uFlood.value > 0.002;
    // Lit engines spit.
    if (s.boost > 0.5 && sim.alive) for (this.owed += dt * 70; this.owed >= 1; this.owed--) {
      const m = random() < 0.5 ? -1 : 1, c = cos(s.roll), n = sin(s.roll), x = m * NOZZLE[0], a = random() * 2 * PI, v = rnd(0, 3);
      if (!scene) this.spark(x * c, x * n, NOZZLE[1] + 0.3, cos(a) * v, sin(a) * v, rnd(16, 44), rnd(0.10, 0.26), rnd(0.008, 0.016), 0, 1.2, 0);
    }
    scene?.light(U);                            // a scene has the last word on the light
  }

  // kind: 0 steel, 1 charge, 2 ember
  spark(x, y, z, vx, vy, vz, life, width, kind, drag, fall, delay = 0) {
    const t = this.clock + delay, p = this.sparkPool, d = p.data;
    let o = p.take(t + life);
    d[o++] = x; d[o++] = y; d[o++] = z; d[o++] = t;
    d[o++] = vx; d[o++] = vy; d[o++] = vz; d[o++] = life;
    d[o++] = width; d[o++] = kind + random() * 0.9; d[o++] = drag; d[o] = fall;
  }

  // kind: 0 thin ring across the flight path, 1 flash facing the camera, 2 flat shock ring
  pulse(x, y, z, life, r0, r1, kind, r, g, b, width, { vx = 0, vy = 0, vz = 0, angle = 0, delay = 0 } = {}) {
    const t = this.clock + delay, p = this.ringPool, d = p.data;
    let o = p.take(t + life);
    d[o++] = x; d[o++] = y; d[o++] = z; d[o++] = t;
    d[o++] = life; d[o++] = r0; d[o++] = r1; d[o++] = kind;
    d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = width;
    d[o++] = vx; d[o++] = vy; d[o++] = vz; d[o] = angle;
  }

  handle(e, sim) {
    const s = sim.ship;
    switch (e.type) {
      case 'thread': {
        const angle = e.gate?.rot ?? s.roll, drift = { vx: -s.vx * 0.5, vy: -s.vy * 0.5, angle };
        this.pulse(0, 0, 0, 0.50, 1.5, 11, 0, 0.65, 1.3, 2.2, 0.036, drift);
        if (e.gate?.worth > 1) this.pulse(0, 0, 0, 0.60, 1.2, 14, 0, 2.6, 1.9, 1.2, 0.045, { ...drift, delay: 0.05 });      // a needle leaves a white-hot ring
        if (e.perfect) {
          this.pulse(0, 0, 0, 0.70, 1.2, 15, 0, 1.4, 2.3, 3.3, 0.055, { ...drift, delay: 0.07 });
          this.pulse(0, 0, 0, 0.22, 2.2, 3.0, 1, 0.7, 1.3, 2.2, 0.1, drift);
          for (let i = 0; i < 22; i++) {        // light thrown off both wingtips along the slot
            const side = i & 1 ? 1 : -1, a = s.roll + rnd(-0.35, 0.35), v = side * rnd(8, 26);
            this.spark(side * WING * cos(s.roll), side * WING * sin(s.roll), rnd(0.4, 1.7), cos(a) * v, sin(a) * v, rnd(2, 16), rnd(0.22, 0.5), 0.016, 1, 4, 0);
          }
        }
        break;
      }
      case 'graze': this.#graze(e, s); break;
      case 'cell':                              // fuel: the light is drawn in through the nose and leaves by the engines
        this.pulse(0, 0, -0.6, 0.22, 2.3, 0.5, 0, 0.5, 1.1, 1.7, 0.03, { angle: s.roll });
        for (const m of [-1, 1]) this.pulse(m * NOZZLE[0] * cos(s.roll), m * NOZZLE[0] * sin(s.roll), NOZZLE[1] + 0.2, 0.20, 0.9, 1.3, 1, 1.0, 1.9, 2.8, 0.1, { delay: 0.05 });
        for (let i = 0; i < 7; i++) {
          const a = i / 7 * 2 * PI + random(), v = rnd(4, 10);
          this.spark(cos(a) * 0.4, sin(a) * 0.4, -1.2, cos(a) * v, sin(a) * v, rnd(4, 14), rnd(0.16, 0.34), 0.016, 1, 5, 0);
        }
        break;
      case 'shieldUp':                          // the charge gathers: a ring closes in on the ship
        this.pulse(0, 0, 0, 0.34, 6.5, 2.1, 0, 0.9, 1.9, 3.0, 0.06, { angle: s.roll });
        this.pulse(0, 0, 0, 0.30, 3.2, 4.2, 1, 0.5, 1.0, 1.8, 0.1);
        break;
      case 'shieldBreak': {
        this.u.uShard.value = 0; this.u.uRoll.value = s.roll;
        const x = Number.isFinite(e.x) ? max(-1.8, min(1.8, e.x - s.x)) : 0, y = Number.isFinite(e.y) ? max(-1.8, min(1.8, e.y - s.y)) : 0;
        this.pulse(x, y, -0.5, 0.22, 4, 7, 1, 3.2, 5.0, 7.0, 0.1);
        this.pulse(0, 0, 0, 0.6, 2, 13, 2, 0.8, 1.6, 2.6, 0.12, { angle: s.roll });
        for (let i = 0; i < 40; i++) {
          const a = random() * 2 * PI, v = rnd(6, 34);
          this.spark(x, y, rnd(-1, 1), cos(a) * v, sin(a) * v, rnd(-8, 22), rnd(0.25, 0.7), 0.018, 1, 3, 0);
        }
        break;
      }
      case 'boost': if (e.on) this.#ignite(s); break;
      case 'empty':                             // the engines choke: two late bangs and a cough of sparks
        for (const d of [0, 0.13, 0.31]) for (const m of [-1, 1]) {
          const x = m * NOZZLE[0] * cos(s.roll), y = m * NOZZLE[0] * sin(s.roll), late = d + rnd(0, 0.05);
          this.pulse(x, y, NOZZLE[1] + 0.3, 0.13, 0.7, 1.1, 1, 2.2, 0.95, 0.3, 0.1, { delay: late });
          for (let i = 0; i < 7; i++) { const a = random() * 2 * PI, v = rnd(1, 5); this.spark(x, y, NOZZLE[1], cos(a) * v, sin(a) * v, rnd(5, 24), rnd(0.2, 0.6), rnd(0.010, 0.020), 2, 1.5, 2, late); }
        }
        break;
      case 'crash': if (e.look === 'blast') this.#engulf(s); else this.#crash(e, s); break;
    }
  }

  // Boost lights: a ring of air jumps off the ship and passes over the camera.
  #ignite(s) {
    if (this.clock - this.lit < 0.9 && this.clock >= this.lit) return;         // tapping the button must not fill the view with rings
    this.lit = this.clock;
    const o = { angle: s.roll, vz: 26 };
    this.pulse(0, 0, 1.4, 0.50, 0.7, 8.5, 0, 2.4, 1.9, 1.5, 0.05, o);
    this.pulse(0, 0, 1.8, 0.62, 0.4, 13, 0, 0.8, 0.62, 0.55, 0.14, { ...o, vz: 17, delay: 0.05 });
    for (const m of [-1, 1]) {
      const x = m * NOZZLE[0] * cos(s.roll), y = m * NOZZLE[0] * sin(s.roll);
      this.pulse(x, y, NOZZLE[1] + 0.2, 0.20, 1.2, 2.0, 1, 2.6, 1.7, 0.9, 0.1);
      for (let i = 0; i < 16; i++) { const a = random() * 2 * PI, v = rnd(1, 9); this.spark(x, y, NOZZLE[1] + 0.1, cos(a) * v, sin(a) * v, rnd(14, 52), rnd(0.14, 0.42), rnd(0.010, 0.022), 0, 1.6, 0); }
    }
  }

  #engulf(s) {
    this.flood = 0; this.boom = 0; this.u.uBall.value = 0;
    this.pulse(0, 0, 3, 0.6, 9, 16, 1, 3.6, 1.7, 0.5, 0.1);
    for (let i = 0; i < 200; i++) {             // thrown forward, past the camera and the ship
      const a = random() * 2 * PI, r = rnd(0.5, 9), v = rnd(0, 7);
      this.spark(cos(a) * r, sin(a) * r, rnd(-2, 13), cos(a) * v, sin(a) * v, -rnd(22, 90), rnd(0.35, 1.2), rnd(0.016, 0.036), 2, 0.9, 0, rnd(0, 0.35));
    }
  }

  // Sparks stream back from whichever wing is nearest to the contact.
  #graze(e, s) {
    const c = cos(s.roll), n = sin(s.roll);
    let side = e.side < 0 ? -1 : 1;
    if (Number.isFinite(e.x) && Number.isFinite(e.y)) { const d = (e.x - s.x) * c + (e.y - s.y) * n; if (d) side = d < 0 ? -1 : 1; }
    const x = side * WING * c, y = side * WING * n;
    this.pulse(x, y, 0.9, 0.13, 0.8, 1.2, 1, 3.0, 2.0, 1.1, 0.1);
    for (let i = 0; i < 26; i++) {
      const a = random() * 2 * PI, v = rnd(0.5, 5), out = side * rnd(-1.5, 6);
      this.spark(x, y, rnd(0.2, 1.6), cos(a) * v - s.vx * 0.5 + c * out, sin(a) * v - s.vy * 0.5 + n * out, rnd(14, 46), rnd(0.12, 0.45), rnd(0.012, 0.026), 0, 1.6, 5);
    }
  }

  #crash(e, s) {
    const nx = e.nx || 0, ny = e.ny || 0;
    this.boom = 0; this.u.uBall.value = 0;
    this.pulse(0, 0, 0.4, 0.20, 7, 12, 1, 7.5, 6.3, 5, 0.1);
    this.pulse(0, 0, 0.2, 1.00, 7, 11, 1, 0.9, 0.30, 0.08, 0.1);
    this.pulse(0, 0, 0, 0.95, 0.8, 26, 2, 3.4, 2.3, 1.5, 0.22, { angle: s.roll });
    this.pulse(0, 0, 0, 0.60, 0.8, 15, 0, 1.5, 0.95, 0.55, 0.10, { angle: s.roll, delay: 0.04 });
    for (let i = 0; i < 150; i++) {
      const a = random() * 2 * PI, u = rnd(-1, 1), r = Math.sqrt(1 - u * u), v = rnd(9, 52) * (0.4 + 0.6 * random());
      this.spark(0, 0, rnd(-1, 1), cos(a) * r * v + nx * 9, sin(a) * r * v + ny * 9, u * v * 0.7 + 3, rnd(0.35, 1.3), rnd(0.016, 0.034), 0, 2.0, 2.5);
    }
    for (let i = 0; i < 70; i++) {
      const a = random() * 2 * PI, v = rnd(1.5, 13);
      this.spark(rnd(-1.4, 1.4), rnd(-0.4, 0.4), rnd(-1.6, 1.6), cos(a) * v + nx * 4, sin(a) * v + ny * 4, rnd(-6, 8), rnd(1.0, 2.8), rnd(0.018, 0.034), 2, 1.3, 0.5, rnd(0, 0.25));
    }
  }
}
