// Shared uniforms and GLSL used by every material, so the ship, the hull and the sky agree on
// light, haze and the way the world curves away. World space: +x right, +y up, forward is -z.
import * as THREE from '../vendor/three.module.min.js';
import { SECTORS } from './sectors.js';
import { LANES } from './config.js';

const v3 = () => new THREE.Vector3();

export const U = {
  uTime:   { value: 0 },
  uBase:   { value: 0 },                 // course distance at world z = 0
  uShip:   { value: v3() },              // ship position, world
  uShipS:  { value: 0 },                 // ship distance along the course
  uSpeed:  { value: 0 },                 // 0..1
  uBend:   { value: new THREE.Vector2() }, // curvature of the Arc, applied by distance squared
  uFogA:   { value: v3() }, uFogB: { value: v3() }, uFogC: { value: v3() },
  uFogD:   { value: 0.0015 }, uCore: { value: 14 }, uSpace: { value: 0 },
  uKeyDir: { value: new THREE.Vector3(0, 1, 0) }, uKey: { value: v3() },
  uAmbT:   { value: v3() }, uAmbB: { value: v3() },
  uLamp:   { value: v3() }, uAccent: { value: v3() }, uHull: { value: v3() },
  uHead:   { value: 1 },                 // headlight strength
  uFire:   { value: 0 },                 // light of the fire behind the ship, 0..1 (sim.danger, eased)
  uAlarm:  { value: 0 },                 // the emergency lighting's pulse, 0..1
  uBoost:  { value: 0 },                 // sim.ship.boost
  uFar:    { value: 1500 },              // how far ahead the hall is built; it fades into the haze before that
  uBurst:  { value: new THREE.Vector4(0, 0, 0, 0) },  // the brightest distant explosion: xyz, w = size x strength
  uPlanet: { value: new THREE.Vector4(0, 0, -1, 0.4) },  // direction, sine of its angular radius
  uBoom:   { value: new THREE.Vector4(0, 0, 0, 0) },  // explosion light: xyz, w = strength
  uMapN:   { value: null },              // array: normal.xy, cavity, glow mask
  uMapC:   { value: null },              // array: albedo, roughness, metal, hue
};

const lin = (hex, gain = 1) => { const c = new THREE.Color(hex); return new THREE.Vector3(c.r * gain, c.g * gain, c.b * gain); };
const PAL = SECTORS.map((d) => ({
  uFogA: lin(d.fogA, d.fogAGain), uFogB: lin(d.fogB, d.fogBGain), uFogC: lin(d.fogC, d.fogCGain), uFogD: d.fogD * 0.86,      // the halls are wide: a little thinner than the palettes say
  uCore: d.core, uSpace: d.space,
  uKeyDir: new THREE.Vector3(...d.keyDir).normalize(), uKey: lin(d.key, d.keyGain),
  uAmbT: lin(d.ambT), uAmbB: lin(d.ambB), uLamp: lin(d.lamp, d.lampGain), uAccent: lin(d.accent), uHull: lin(d.hull),
  uPlanet: new THREE.Vector4(-0.62, -0.34, -1, 0.4),
}));
// The Way Out: the Breach at sunrise. The sun stands over the edge of the world, straight ahead, and shines in.
export const WAY_OUT = PAL.length;
PAL.push({ ...PAL[WAY_OUT - 1], uKey: lin('#ffd49a', 7), uKeyDir: new THREE.Vector3(0.06, 0.052, -1).normalize(), uPlanet: new THREE.Vector4(-0.30, -0.70, -1, 0.57) });
PAL[3].uFogB.multiplyScalar(0.86);     // the Archive: a wide white hall adds up to more glare than a narrow one


// Blend the palette of sector a into sector b (indices 0..5, or WAY_OUT), t in 0..1.
export function setPalette(a, b, t) {
  const p = PAL[a], q = PAL[b];
  for (const k in p) {
    if (typeof p[k] === 'number') U[k].value = p[k] + (q[k] - p[k]) * t;
    else U[k].value.lerpVectors(p[k], q[k], t);
  }
  U.uKeyDir.value.normalize();
}
setPalette(0, 0, 0);

export const GLSL_COMMON = /* glsl */`
  precision highp float;
  precision highp int;
  precision highp sampler2DArray;
  uniform float uTime, uBase, uShipS, uSpeed, uFogD, uCore, uSpace, uHead, uFire, uAlarm, uBoost, uFar;
  uniform vec2 uBend;
  uniform vec3 uShip, uFogA, uFogB, uFogC, uKeyDir, uKey, uAmbT, uAmbB, uLamp, uAccent, uHull;
  uniform vec4 uBoom, uBurst, uPlanet;
  #define PI 3.14159265
  float hash11(float p){ p = fract(p*.1031); p *= p+33.33; p *= p+p; return fract(p); }
  float hash21(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  vec3  hash33(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p,p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
  // The whole vessel is an arc: things far ahead drift off the axis.
  vec3 arcBend(vec3 w){ float d = max(0., cameraPosition.z - w.z); w.xy += uBend*d*d; return w; }
`;

// Fragment helpers: sky/haze, reflections and the one lighting model.
export const GLSL_SHADE = /* glsl */`
  vec3 arcHaze(vec3 d){
    d = normalize(d - vec3(uBend*900., 0.));                    // the vanishing point follows the curve
    float c = max(0., -d.z);
    vec3 col = mix(uFogC, uFogB, smoothstep(.35, 1., c));
    col *= 1. + .25*d.y;
    float broad = pow(c, uCore), tight = pow(c, uCore*10.);
    col += uFogA*(broad*.38 + tight*.85);
    float k = max(dot(d, uKeyDir), 0.);
    col += uKey*(pow(k, 6.)*.05*(1.-uSpace) + pow(k, 90.)*.10);
    float back = max(d.z, 0.);
    col += vec3(1.,.30,.07)*uFire*(back*.5 + pow(back, 8.)*2.5);      // the fire coming up from behind
    return col;
  }
  // Background, including open space for the Breach.
  vec3 arcSky(vec3 d){
    vec3 col = arcHaze(d);
    if (uSpace > .01) {
      vec3 g = d*210.; vec3 id = floor(g); vec3 h = hash33(id);
      float st = smoothstep(.985, 1., h.x) * smoothstep(.42, .0, length(fract(g)-.5-(h-.5)*.4));
      vec3 g2 = d*95.; vec3 h2 = hash33(floor(g2)+7.);
      st += 2.2*smoothstep(.992, 1., h2.y)*smoothstep(.30, .0, length(fract(g2)-.5));
      col += st*uSpace*mix(vec3(1.,.82,.62), vec3(.7,.85,1.), h.z)*1.6;
      float k = max(dot(d, uKeyDir), 0.);
      col += uSpace*uKey*(smoothstep(.99930, .99965, k)*14. + pow(k, 900.)*1.6 + pow(k, 60.)*.07);
    }
    return col;
  }
  float arcFogAmt(vec3 w){
    float d = length(w - cameraPosition)*uFogD;
    return 1. - exp(-pow(d, 1.35));
  }
  vec3 arcFog(vec3 col, vec3 w){
    vec3 v = w - cameraPosition;
    return mix(col, arcHaze(normalize(v)), arcFogAmt(w));
  }
  // What a polished surface sees: haze, a soft key, and lamps streaking by overhead and at the sides.
  vec3 arcEnv(vec3 r, float rough, vec3 w){
    vec3 col = mix(arcHaze(r), mix(uAmbB, uAmbT, r.y*.5+.5), clamp(rough*1.2, 0., .85));
    float side = max(abs(r.x), abs(r.y));
    float s = (uBase - w.z) - r.z/max(side, .08)*26.;
    float f = abs(fract(s/32.) - .5)*2.;
    float w0 = mix(.10, .55, rough);
    float bar = smoothstep(w0, 0., f)*smoothstep(.15, .55, side)*(1.-rough*.75);
    col += uLamp*bar*.55*(1.-uSpace*.7);
    float k = max(dot(r, uKeyDir), 0.);
    float e = mix(420., 6., sqrt(rough));
    col += uKey*pow(k, e)*mix(6., .35, sqrt(rough));
    return col;
  }
  float arcGGX(float nh, float a){ float a2 = a*a; float d = nh*nh*(a2-1.)+1.; return a2/(PI*d*d); }
  vec3 arcLobe(vec3 L, vec3 N, vec3 V, vec3 dif, vec3 F0, float rough){
    float nl = dot(N,L); if (nl <= 0.) return vec3(0.);
    vec3 H = normalize(L+V); float nh = max(dot(N,H),0.), vh = max(dot(V,H),0.);
    float a = max(rough*rough, .02);
    float q = max(1.-vh, 0.); vec3 F = F0 + (1.-F0)*(q*q*q*q*q);
    float k = .5*a+.0001; float nv = max(dot(N,V), .05);
    float G = 1./((nv*(1.-k)+k)*(nl*(1.-k)+k)*4.);
    return (dif/PI*(1.-F) + F*min(arcGGX(nh,a)*G, 24.))*nl;
  }
  // w: world position before bending. N, V: normalised, V points to the camera.
  vec3 arcShade(vec3 w, vec3 N, vec3 V, vec3 alb, float rough, float metal, float ao){
    vec3 F0 = mix(vec3(.04), alb, metal), dif = alb*(1.-metal*.9);
    vec3 o = dif*ao*mix(uAmbB, uAmbT, N.y*.5+.5);
    o += dif*ao*uFogA*.22*max(0., -N.z*.6+.4);                  // spill from the vanishing point
    o += dif*ao*(uFogB*.5/(1. + 3.*uFogB.g*uFogB.g) + uKey*.05)*max(N.z, 0.);              // soft fill on whatever faces the pilot
    o += uKey*arcLobe(uKeyDir, N, V, dif, F0, rough)*mix(ao,1.,.5);
    // A grid of lamps along the lane borders, every 72 m across and 64 m along. The nearest one stands in for all.
    // One in seven is an alarm lamp: world.js hangs them by the same rule.
    float sW = uBase - w.z, li = clamp(floor(w.x/72.), -${LANES + 1}., ${LANES}.), lj = floor(sW/64. + .5), ds = sW - lj*64.;
    vec3 toL = vec3(li*72. + 36. - w.x, w.y < 0. ? -20.8 - w.y : 20.8 - w.y, ds);
    float dl = length(toL), red = step(mod(li*3. + lj*5. + 700., 7.), .5);
    float fall = 260./(dl*dl + 90.) * smoothstep(32., 14., abs(ds)) * smoothstep(120., 40., dl);
    o += mix(uLamp*(1. - .3*uAlarm), vec3(5.,.22,.10)*(.12 + uAlarm), red)*fall*arcLobe(toL/dl, N, V, dif, F0, max(rough, .25))*mix(ao,1.,.3);
    // The fire behind: a wall of light the width of the hall. It licks and flickers, and dies away down the hall.
    if (uFire > .002) {
      float ahead = max(uShip.z - w.z, 0.), lick = .55 + .3*sin(uTime*7. + w.x*.045 + 2.*sin(w.y*.06 - uTime*5.)) + .15*sin(uTime*17. - w.x*.09 + w.y*.13);
      o += vec3(1.,.25,.04)*uFire*lick*(3.4*exp(-ahead/110.) + .55*exp(-ahead/450.))*(dif*ao*max(N.z*.75 + .25, 0.) + F0*.35*pow(max(dot(reflect(-V, N), vec3(0.,0.,1.)), 0.), 3.));
    }
    // A distant explosion
    if (uBurst.w > .01) { vec3 tb = uBurst.xyz - w; float db = dot(tb, tb); o += vec3(1.,.45,.16)*uBurst.w*(5200./(db + 900.))*dif*ao*max(dot(N, tb)/sqrt(db)*.8 + .2, 0.); }
    // Headlight
    vec3 th = uShip + vec3(0.,0.,-2.) - w; float dh = length(th); vec3 Lh = th/dh;
    float cone = smoothstep(.80, .985, Lh.z);
    o += vec3(.82,.93,1.)*uHead*cone*(5600./(dh*dh + 2400.))*smoothstep(460., 80., dh)*arcLobe(Lh, N, V, dif, F0, max(rough,.3));
    // Explosion
    if (uBoom.w > .001) { vec3 tb = uBoom.xyz - w; float db = length(tb);
      o += vec3(1.,.62,.34)*uBoom.w*(900./(db*db+40.))*arcLobe(tb/db, N, V, dif, F0, max(rough,.3)); }
    // Reflection (split-sum fit by Karis)
    float nv = max(dot(N,V), 0.);
    vec4 r = rough*vec4(-1.,-.0275,-.572,.022) + vec4(1.,.0425,1.04,-.04);
    float a004 = min(r.x*r.x, exp2(-9.28*nv))*r.x + r.y;
    vec2 ab = vec2(-1.04,1.04)*a004 + r.zw;
    o += arcEnv(reflect(-V,N), rough, w)*(F0*ab.x + ab.y)*ao;
    return o;
  }
`;

// A GLSL3 material wired to the shared uniforms. `vertex`/`fragment` are bodies that may use everything
// above. Fragment shaders write linear HDR to `outColor`.
export function arcMaterial({ vertex, fragment, uniforms = {}, ...opts }) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...U, ...uniforms },
    vertexShader: GLSL_COMMON.replace('precision highp float;', 'precision highp float;\n  uniform vec3 cameraPosition; uniform mat4 viewMatrix, projectionMatrix, modelMatrix, modelViewMatrix; uniform mat3 normalMatrix;') + vertex,
    fragmentShader: GLSL_COMMON.replace('precision highp float;', 'precision highp float;\n  uniform vec3 cameraPosition; uniform mat4 viewMatrix;') + GLSL_SHADE + '\n  out vec4 outColor;\n' + fragment,
    ...opts,
  });
}
