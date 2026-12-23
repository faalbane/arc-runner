// HDR scene target, bloom, light streaming from the vanishing point, and the final grade.
import * as THREE from '../vendor/three.module.min.js';
import { U } from './glsl.js';

const VS = /* glsl */`precision highp float; in vec3 position; out vec2 vUv; void main(){ vUv = position.xy*.5+.5; gl_Position = vec4(position.xy, 0., 1.); }`;
const FS = (body, u) => /* glsl */`precision highp float; precision highp sampler2D; in vec2 vUv; out vec4 o; ${u}\n${body}`;

const pass = (u, body, uniforms, extra = {}) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS(body, u), uniforms, depthTest: false, depthWrite: false, ...extra });

export class Post {
  constructor(renderer, { samples = 4, levels = 6 } = {}) {
    this.r = renderer; this.levels = levels; this.samples = samples;
    // Without float targets the frame would stay black: fall back to 8 bits. The sample count is a limit per format.
    const gl = renderer.getContext(), hdr = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    this.type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.most = Math.max(0, ...(gl.getInternalformatParameter(gl.RENDERBUFFER, hdr ? gl.RGBA16F : gl.RGBA8, gl.SAMPLES) || []));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(g); this.quad.frustumCulled = false; this.scene = new THREE.Scene(); this.scene.add(this.quad); this.cam = new THREE.Camera();
    const t = () => ({ value: null }), v2 = () => ({ value: new THREE.Vector2() });

    this.down = pass('uniform sampler2D t; uniform vec2 px; uniform float first;', `
      vec3 s(vec2 d){ return min(max(vec3(0.), texture(t, vUv + d*px).rgb), vec3(40.)); }
      float w(vec3 c){ return 1./(1. + max(c.r, max(c.g, c.b))); }
      void main(){
        vec3 a=s(vec2(-2,2)),b=s(vec2(0,2)),c=s(vec2(2,2)),d=s(vec2(-2,0)),e=s(vec2(0)),f=s(vec2(2,0)),g=s(vec2(-2,-2)),h=s(vec2(0,-2)),i=s(vec2(2,-2)),j=s(vec2(-1,1)),k=s(vec2(1,1)),l=s(vec2(-1,-1)),m=s(vec2(1,-1));
        if (first > .5) {                       // weigh by brightness so tiny highlights do not flicker
          vec3 q0=(j+k+l+m)*.25, q1=(a+b+d+e)*.25, q2=(b+c+e+f)*.25, q3=(d+e+g+h)*.25, q4=(e+f+h+i)*.25;
          float w0=w(q0)*.5, w1=w(q1)*.125, w2=w(q2)*.125, w3=w(q3)*.125, w4=w(q4)*.125;
          o = vec4((q0*w0+q1*w1+q2*w2+q3*w3+q4*w4)/(w0+w1+w2+w3+w4), 1.);
        } else o = vec4(e*.125 + (a+c+g+i)*.03125 + (b+d+f+h)*.0625 + (j+k+l+m)*.125, 1.);
      }`, { t: t(), px: v2(), first: { value: 0 } });

    this.up = pass('uniform sampler2D t; uniform vec2 px; uniform float gain;', `
      void main(){ vec3 c = texture(t,vUv).rgb*4.; vec2 d = px;
        c += (texture(t,vUv+vec2(d.x,0)).rgb+texture(t,vUv-vec2(d.x,0)).rgb+texture(t,vUv+vec2(0,d.y)).rgb+texture(t,vUv-vec2(0,d.y)).rgb)*2.;
        c += texture(t,vUv+d).rgb+texture(t,vUv-d).rgb+texture(t,vUv+vec2(d.x,-d.y)).rgb+texture(t,vUv+vec2(-d.x,d.y)).rgb;
        o = vec4(c/16.*gain, 1.); }`, { t: t(), px: v2(), gain: { value: 1 } }, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });

    // Rays: march towards the light, collecting what is bright. Dark hulls in front cut shafts into it.
    this.rays = pass('uniform sampler2D t; uniform vec2 c; uniform float knee;', `
      void main(){ vec2 d = (c - vUv)*.72/22.; vec2 p = vUv + d*fract(52.98*fract(dot(gl_FragCoord.xy, vec2(.0671,.00584)))); vec3 a = vec3(0.); float w = 1.;
        for (int i = 0; i < 22; i++) { vec3 s = texture(t, p).rgb, k = knee > 1. ? knee*s/max(max(s.r, max(s.g, s.b)), .001) : vec3(knee); a += min(max(s - k, 0.), 3.)*w; w *= .93; p += d; }
        o = vec4(a/22., 1.); }`, { t: t(), c: v2(), knee: { value: 0.5 } });

    this.final = pass('uniform sampler2D t, b, r; uniform vec2 c, ship, res; uniform float time, speed, bloom, rays, flash, fade, dead, aspect, expo, boost, fire, still; uniform vec3 tint;', `
      vec3 aces(vec3 v){                         // Hill's fit of the ACES output transform
        const mat3 A = mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777), B = mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
        v = A*v; v = (v*(v+.0245786)-.000090537)/(v*(.983729*v+.4329510)+.238081); return clamp(B*v, 0., 1.); }
      float h(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
      void main(){
        vec2 u = vUv, e = abs(vUv*2. - 1.);
        // Heat: the air trembles near the edges while the fire is close.
        if (fire > .003) { float m = fire*still*smoothstep(.5, 1.1, max(e.x, e.y)), T = time*6.2832; u += m*.0028*vec2(sin(vUv.y*61. + T*3.) + sin(vUv.y*27. - T*2. + vUv.x*19.), sin(vUv.x*47. - T*2.) + sin(vUv.x*23. + T*3. + vUv.y*31.)); }
        vec2 v = u - c; float d = length(v*vec2(aspect,1.));
        float keep = smoothstep(.10, .34, length((vUv - ship)*vec2(aspect,1.)));      // the ship stays sharp
        float amt = (speed*.050*smoothstep(.18, .95, d) + dead*.03*smoothstep(.18, .95, d) + boost*still*.085*smoothstep(.24, 1., d))*keep;   // boost smears the edges, never what is ahead
        float j = h(gl_FragCoord.xy + fract(time)*61.); vec3 col = vec3(0.);
        float ca = .0016 + .0035*speed + dead*.004 + boost*.0045;
        float n = clamp(ceil(amt*d*res.y*.5 + h(gl_FragCoord.yx + 7.) - .5), 1., 7. + 4.*boost);            // a sample per 2 px of blur: the still middle of the picture needs only one. The step to the next number is scattered, or it shows as a ring
        for (float i = 0.; i < n; i++) {
          float q = (i + j)/n; vec2 p = c + v*(1. - amt*q);
          vec2 k = v*ca*min(d, 1.)*keep;
          col += vec3(textureLod(t, p + k, 0.).r, textureLod(t, p, 0.).g, textureLod(t, p - k, 0.).b);
        }
        col /= n;
        vec3 bl = texture(b, u).rgb/6.;
        col = mix(col, bl, bloom); col += texture(r, vUv).rgb*rays;
        vec2 fs = (vUv - ship)*vec2(aspect,1.); col *= expo; col += tint*flash*(.12 + .88*exp(-dot(fs,fs)*5.));
        float vig = smoothstep(1.35, .35, length((vUv-.5)*vec2(min(aspect,1.9),1.)*1.15)); col *= mix(.55, 1., vig);
        col = aces(col*1.35);
        col = mix(col, vec3(dot(col, vec3(.3,.59,.11)))*vec3(.92,.97,1.05), dead*dead*.45);
        col = pow(max(col, 0.), vec3(1./2.2));
        col += (h(gl_FragCoord.xy + fract(time*1.7)*97.) - .5)*.028*(1. - .5*dot(col, vec3(.333)));
        o = vec4(col*fade, 1.);
      }`, { t: t(), b: t(), r: t(), c: v2(), ship: v2(), res: v2(), time: { value: 0 }, speed: { value: 0 }, bloom: { value: 0.16 }, rays: { value: 0.55 }, flash: { value: 0 }, fade: { value: 1 }, dead: { value: 0 }, aspect: { value: 1 }, expo: { value: 1 }, boost: U.uBoost, fire: U.uFire, still: { value: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.25 : 1 }, tint: { value: new THREE.Vector3(1, 1, 1) } });
    this.mips = []; this.aim = null;             // aim: a scene's own vanishing point { at, blur }, in place of the one straight ahead
    this.spot = new THREE.Vector3();
  }

  setSize(w, h) {
    this.w = w; this.h = h;
    for (const t of [this.hdr, this.ray, ...this.mips]) t?.dispose();
    const o = { type: this.type, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false };
    this.hdr = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: true, resolveDepthBuffer: false, samples: Math.min(this.samples, this.most) });
    this.mips = []; let a = w, b = h;
    for (let i = 0; i < this.levels; i++) { a = Math.max(2, a >> 1); b = Math.max(2, b >> 1); this.mips.push(new THREE.WebGLRenderTarget(a, b, o)); }
    const q = this.mips[1]; this.ray = new THREE.WebGLRenderTarget(q.width, q.height, o);
    this.final.uniforms.aspect.value = w / h; this.final.uniforms.res.value.set(w, h);
  }

  draw(mat, target, clear = true) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.autoClear = clear; this.r.render(this.scene, this.cam); }

  render(scene, camera, toScreen = null) {
    const { r, mips } = this, f = this.final.uniforms;
    if (this.aim) {
      const p = this.spot.copy(this.aim.at).project(camera), in_ = (v) => Math.min(1.3, Math.max(-0.3, v * 0.5 + 0.5));
      if (p.z < 1) f.c.value.set(in_(p.x), in_(p.y)); else f.c.value.set(0.5, 0.5);
      f.speed.value = this.aim.blur;
    }
    r.setRenderTarget(this.hdr); r.autoClear = true; r.render(scene, camera);
    let src = this.hdr.texture, w = this.w, h = this.h;
    mips.forEach((m, i) => { const u = this.down.uniforms; u.t.value = src; u.px.value.set(1 / w, 1 / h); u.first.value = i ? 0 : 1; this.draw(this.down, m); src = m.texture; w = m.width; h = m.height; });
    if (!this.raysOff) { const y = this.rays.uniforms; y.t.value = mips[1].texture; y.c.value.copy(f.c.value); this.draw(this.rays, this.ray); }
    for (let i = mips.length - 1; i > 0; i--) { const u = this.up.uniforms; u.t.value = mips[i].texture; u.px.value.set(1 / mips[i].width, 1 / mips[i].height); u.gain.value = 1; this.draw(this.up, mips[i - 1], false); }
    f.t.value = this.hdr.texture; f.b.value = mips[0].texture; f.r.value = this.ray.texture; if (this.raysOff) f.rays.value = 0;
    this.draw(this.final, toScreen); r.autoClear = true;
  }
}
