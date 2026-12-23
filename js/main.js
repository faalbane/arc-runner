// Boot, game states, camera and the frame loop.
import * as THREE from '../vendor/three.module.min.js';
import { U } from './glsl.js';
import { buildHullTextures } from './textures.js';
import { World } from './world.js';
import { Post } from './post.js';
import { ShipView } from './ship.js';
import { Fx } from './fx.js';
import { Sim } from './sim.js';
import { botInput } from './bot.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { AudioEngine } from './audio.js';
import { parseChallenge, makeCard } from './share.js';
import { dailySeed, DAILY_EPOCH } from './rng.js';
import { sectorInfo } from './sectors.js';

const params = new URLSearchParams(location.search);
const dev = params.has('dev') ? { sector: +(params.get('sector') || 0), scale: +(params.get('scale') || 0), bot: params.has('bot'), hold: params.has('hold') } : null;

const store = {                                 // storage may be blocked inside a frame
  get(k, d) { try { const v = localStorage.getItem('arc.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('arc.' + k, JSON.stringify(v)); } catch { /* fine */ } },
};

const canvas = document.getElementById('view');
const small = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

let renderer, post, world, ship, fx, scene, camera, ui, input, audio, sim;
let state = 'loading', mode = 'endless', seed = 1, timeScale = 1, slowFor = 0, overAt = 0, shake = 0, clock = 0, pausedFrom = null;
let botIn = {}, frameShot = null, heroAt = 0, heroGate = -1, lastResult = null, titleCut = 0;
const challenge = parseChallenge(location.search);
const today = dailySeed(); const dayNo = today.day - DAILY_EPOCH + 1;

// ---- frame size and adaptive resolution ----------------------------------------------------------------
// The last good scale is remembered, and each visit starts a step above it in case the slowdown was a one-off.
const quality = { scale: Math.min(1, Math.max(0.45, store.get('quality', 1) * 1.22)), slow: 0, cap: small ? 1.6 : 2 };
function resize() {
  const w = innerWidth, h = innerHeight, dpr = Math.min(devicePixelRatio || 1, quality.cap);
  // Full-screen HDR with 4x MSAA is fill-rate bound: hold the pixel budget, not the pixel ratio.
  const budget = small ? 1.5e6 : 3.4e6, fit = Math.min(1, Math.sqrt(budget / (w * h * dpr * dpr)));
  const k = dev?.scale || dpr * fit * quality.scale, W = Math.max(320, Math.round(w * k)), H = Math.max(200, Math.round(h * k));
  renderer.setSize(W, H, false); post.setSize(W, H);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
function watchSpeed(dt) {
  if (dev?.scale || dt > 0.25 || state === 'pause') return;
  quality.slow = Math.max(0, quality.slow + (dt > 1 / 48 ? dt : -dt * 0.6));
  if (quality.slow > 1.1 && quality.scale > 0.45) {
    quality.scale *= 0.82; quality.slow = 0; store.set('quality', quality.scale);
    if (quality.scale < 0.7) { post.samples = 2; post.raysOff = true; }
    resize();
  }
}

// ---- runs ----------------------------------------------------------------------------------------------
function begin(newSeed, startSector = 0, opts = {}) {
  seed = newSeed >>> 0; sim = new Sim({ seed, startSector, ...opts });
  world.reset(sim.ship.s, seed); ship.reset(); fx.reset(); input.reset();
  cam.snap = true; timeScale = 1; slowFor = 0; shake = 0; heroAt = 0; heroGate = -1; overAt = 0; U.uBoom.value.w = 0; hinted.reset();
  const marks = [];
  if (opts.immortal !== true) {
    const best = bestNow = mode === 'daily' ? dailyBest() : store.get('best', 0);
    if (mode === 'challenge' && challenge) marks.push({ s: challenge.dist, label: 'Their run ended here', arc: true });
    if (best > 500 && mode !== 'challenge') marks.push({ s: best, label: 'Your best' });
  }
  world.setMarks(marks); marksLeft = marks;
}
let marksLeft = [], bestNow = 0;
const dailyBest = () => { const d = store.get('daily', null); return d && d.day === dayNo ? d.dist : 0; };

function toTitle() {
  state = 'title'; mode = 'endless';
  begin((Math.random() * 2 ** 32) >>> 0, dev?.sector ?? [0, 4, 1, 5, 2][(Math.random() * 5) | 0], { immortal: true });
  ui.title({ best: store.get('best', 0), day: dayNo, dailyBest: dailyBest(), challenge }); ui.show('title'); audio.title(); titleCut = 0; input.enabled = false;
}
function start(m = mode) {
  mode = m; const s = m === 'daily' ? today.seed : m === 'challenge' && challenge ? challenge.seed : (Math.random() * 2 ** 32) >>> 0;
  begin(dev && params.get('seed') ? +params.get('seed') : s, dev?.sector ?? 0);
  state = 'play'; ui.show('play'); input.enabled = true; audio.startRun(sim.course.sectorAt(sim.ship.s));
  const n = sim.course.sectorAt(sim.ship.s), info = sectorInfo(n); setSectorUi(n); ui.sector(info.title, info.def.line);
  canvas.focus?.({ preventScroll: true });
}
function setSectorUi(n) { document.documentElement.dataset.sector = sectorInfo(n).def.id; document.documentElement.style.setProperty('--accent', sectorInfo(n).def.accent); }

function finish() {
  state = 'over'; input.enabled = false;
  const st = sim.stats, dist = Math.floor(st.dist), prev = mode === 'daily' ? dailyBest() : store.get('best', 0);
  const isBest = dist > prev;
  if (isBest && mode === 'daily') store.set('daily', { day: dayNo, dist });
  if (dist > store.get('best', 0) && mode !== 'challenge') store.set('best', dist);
  store.set('runs', store.get('runs', 0) + 1);
  lastResult = { mode, dist, best: Math.max(prev, dist), isBest: isBest && prev > 0, sectorTitle: sectorInfo(sim.course.sectorAt(st.dist)).title, threads: st.threads, perfects: st.perfects, grazes: st.grazes, topSpeed: st.topSpeed, time: sim.time, seed, day: dayNo, challenge: mode === 'challenge' ? challenge : null };
  ui.show('over'); ui.over(lastResult); audio.endRun();
}
function pause() { if (state !== 'play' || !sim.alive) return; state = 'pause'; input.enabled = false; ui.show('pause'); audio.suspend(); }
function resume() { if (state !== 'pause') return; state = 'play'; input.enabled = true; input.reset(); ui.show('play'); audio.resume(); last = performance.now(); }

// ---- first flights: say what the controls do, only when it matters, only until it has been done ----------
const hinted = {
  flips: 0, reset() { this.flips = 0; this.on = null; },
  update() {
    if (state !== 'play' || !sim.alive || store.get('runs', 0) > 2) return this.set(null);
    const t = sim.time, g = sim.nextGate, up = g && Math.abs(Math.sin(g.rot)) > 0.9, tilt = g && Math.abs(Math.sin(2 * g.rot)) > 0.9, eta = g ? (g.s - sim.ship.s) / sim.ship.speed : 9;
    if (t < 4.5) this.set('steer');
    else if (up && eta < 3.4 && sim.align < 0.7 && this.flips < 3) this.set('flip');
    else if (tilt && eta < 3.4 && sim.align < 0.7) this.set('roll');
    else this.set(null);
  },
  set(k) { if (k === this.on) return; this.on = k; ui.hint(k); },
};

// ---- events ----------------------------------------------------------------------------------------------
function handle(ev) {
  if (state !== 'title') audio.handle(ev);
  if (state === 'play') react(ev);
  world.handle(ev); fx.handle(ev, sim);
}
function react(ev) {
  switch (ev.type) {
    case 'thread': ui.toast(ev.perfect ? 'perfect' : 'thread', ev.perfect ? 'Perfect' : 'Threaded'); if (ev.perfect) flash(0.03, COOL); break;
    case 'graze': ui.toast('graze', 'Close'); shake = Math.max(shake, 0.22); buzz(12); break;
    case 'flip': hinted.flips++; break;
    case 'shieldUp': ui.toast('shield', 'Shield armed'); break;
    case 'shieldBreak': ui.toast('break', 'Shield lost'); slowFor = 0.5; shake = 1.3; flash(0.5, COOL); buzz([40, 30, 60]); break;
    case 'sector': { const i = sectorInfo(ev.n); setSectorUi(ev.n); ui.sector(i.title, i.def.line); audio.setSector(ev.n); break; }
    case 'crash': if (!heroAt) snap(); ship.explode(ev.nx, ev.ny); shake = 2.4; flash(0.9, HOT); overAt = clock + 1.35; ui.hint(null); buzz([90, 40, 160]); break;
  }
}
const HOT = [1, 0.72, 0.42], COOL = [0.8, 0.92, 1];
function flash(v, tint) { const f = post.final.uniforms; f.flash.value = v; f.tint.value.set(...tint); }
const buzz = (p) => { if (!reduced) try { navigator.vibrate?.(p); } catch { /* not allowed */ } };

// ---- camera ----------------------------------------------------------------------------------------------
const cam = { x: 0, y: 0, vx: 0, roll: 0, fov: 66, snap: true, p: new THREE.Vector3(), t: new THREE.Vector3() };
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
function placeCamera(dt) {
  const s = sim.ship, z = -(s.s - U.uBase.value), q = Math.min(1, (s.speed - 60) / 140);
  const portrait = Math.max(0, 1 - camera.aspect / 1.2);
  if (cam.snap) { cam.x = s.x; cam.y = s.y; cam.roll = 0; cam.fov = 66; cam.snap = false; }
  if (state === 'title') return titleCamera(dt, s, z);
  cam.x = damp(cam.x, s.x, 11, dt); cam.y = damp(cam.y, s.y, 11, dt);
  // Lean with the ship, but never by more than a few degrees: half turns look the same to the camera.
  cam.roll = damp(cam.roll, Math.sin(2 * s.roll) * 0.085 - s.vx * 0.0021 + s.rollVel * 0.006, 7, dt);
  const fov = 64 + 17 * q; cam.fov = damp(cam.fov, fov, 3, dt);
  const need = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(56) / 2) / camera.aspect);        // keep the width in view on phones
  camera.fov = Math.min(104, Math.max(cam.fov, THREE.MathUtils.radToDeg(need)));
  shake = Math.max(0, shake - dt * 2.6); const amp = (reduced ? 0.15 : 1) * (shake * shake * 0.16 + q * 0.012), t = clock * 34;
  const back = 9.4 - 0.9 * q + portrait * 1.6, up = 1.8 + portrait * 0.8;
  cam.p.set(cam.x * 0.985 + Math.sin(t * 1.3) * amp, cam.y * 0.985 + up + Math.sin(t * 1.7 + 2) * amp, z + back);
  cam.t.set(cam.x * 0.94 + s.vx * 0.05, cam.y * 0.94 + 0.35 + s.vy * 0.04, z - 60);
  camera.position.copy(cam.p); if (sim.alive) threadCamera(s.s - back); camera.up.set(Math.sin(-cam.roll), Math.cos(cam.roll), 0); camera.lookAt(cam.t);
}
// Title: slow shots around the demo flight, always looking up the course so the scale shows.
// Each shot: bearing from astern, elevation (degrees), distance, field of view.
const SHOTS = [[-40, 9, 8.6, 46], [30, -9, 8.2, 50], [-14, 17, 14, 58], [58, 6, 8, 42]];
function titleCamera(dt, s, z) {
  titleCut += dt; const T = 11, k = (titleCut % T) / T - 0.5, a = SHOTS[Math.floor(titleCut / T) % SHOTS.length], wide = Math.min(1, Math.max(0, (camera.aspect - 0.6) / 0.9));
  const az = THREE.MathUtils.degToRad(a[0] * (0.35 + 0.65 * wide) + k * 14), el = THREE.MathUtils.degToRad(a[1] + k * 4), d = a[2] * (1.55 - 0.55 * wide) * (1 - k * 0.12);
  cam.x = damp(cam.x, s.x, 9, dt); cam.y = damp(cam.y, s.y, 9, dt);
  camera.fov = a[3] + (1 - wide) * 20;
  camera.position.set(cam.x + Math.sin(az) * Math.cos(el) * d, cam.y + Math.sin(el) * d, z + Math.cos(az) * Math.cos(el) * d);
  threadCamera(s.s - Math.cos(az) * d, 0.5);
  camera.up.set(Math.sin(k * 0.12), 1, 0); camera.lookAt(cam.x, cam.y, z);
  // hold the ship to the right of the title, or above it on a phone
  const th = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2); camera.rotateY(Math.atan(0.42 * wide * th * camera.aspect)); camera.rotateX(-Math.atan((0.10 + 0.22 * (1 - wide)) * th));
}
// The chase camera is wider than most slots. As it reaches a wall it ducks into the opening the ship just took.
function threadCamera(camS, inset = 0.25) {
  const p = camera.position;
  for (const { g } of world.gates) {
    if (g.kind !== 'slit') continue;
    const k = 1 - smooth01((Math.abs(g.s - camS) - 3) / 24); if (k <= 0) continue;
    const c = Math.cos(g.rot), n = Math.sin(g.rot), dx = p.x - g.x, dy = p.y - g.y, L = Math.max(0, Math.min(g.halfLen, 60) - 1), H = Math.max(0, g.halfGap - inset - 0.35);
    const u = Math.max(-L, Math.min(L, dx * c + dy * n)), v = Math.max(-H, Math.min(H, -dx * n + dy * c));
    let mx = (g.x + u * c - v * n - p.x) * k, my = (g.y + u * n + v * c - p.y) * k; const m = Math.hypot(mx, my), lim = inset > 0.3 ? 9 : 2.6;
    if (m > lim) { mx *= lim / m; my *= lim / m; }
    p.x += mx; p.y += my;
  }
}
const smooth01 = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };

// ---- the frame -------------------------------------------------------------------------------------------
let last = 0; const vp = new THREE.Vector3(), idle = { mode: 'stick', ax: 0, ay: 0, rollHold: 0 };
function tick(now) {
  requestAnimationFrame(tick); if (dev?.hold) return;
  const raw = (now - last) / 1000; last = now; watchSpeed(raw); frame(Math.min(0.05, Math.max(0.0005, raw)));
}
function frame(dt) {
  if (state === 'pause') return;
  clock += dt;
  // a beat of slow motion when it goes wrong
  slowFor = Math.max(0, slowFor - dt);
  const want = !sim.alive ? 0.32 : slowFor > 0 ? 0.35 : 1; timeScale = damp(timeScale, want, want < timeScale ? 30 : 5, dt);
  const gdt = dt * timeScale;
  const cmd = state === 'title' || dev?.bot ? botInput(sim, botIn) : state === 'play' && sim.alive ? input.sample(dt, sim) : idle;
  sim.step(gdt, cmd); for (const ev of sim.events) handle(ev);
  for (const m of marksLeft) if (state === 'play' && !m.done && sim.alive && sim.ship.s > m.s) { m.done = true; ui.toast('record', m.arc ? 'You passed them' : 'New best'); audio.handle({ type: 'record' }); }
  const s = sim.ship, q = Math.min(1, (s.speed - 60) / 140);

  U.uTime.value += gdt; U.uShipS.value = s.s; U.uSpeed.value = q;
  U.uBend.value.set(2.6e-5 * Math.sin(s.s / 1500) + 1.4e-5 * Math.sin(s.s / 610 + 1), 2.2e-5 + 2.2e-5 * Math.sin(s.s / 1900 + 0.6));
  U.uBoom.value.w = Math.max(0, U.uBoom.value.w);
  world.update(gdt, sim); U.uShip.value.set(s.x, s.y, -(s.s - U.uBase.value));
  U.uHead.value = damp(U.uHead.value, sim.alive ? 1 : 0, 8, dt);
  ship.update(gdt, sim, U); fx.update(gdt, sim, U); placeCamera(dt); camera.updateProjectionMatrix(); camera.updateMatrixWorld();

  const f = post.final.uniforms, D = 900;
  vp.set(camera.position.x + U.uBend.value.x * D * D, camera.position.y + U.uBend.value.y * D * D, camera.position.z - D).project(camera); f.c.value.set(Math.min(1.1, Math.max(-0.1, vp.x * 0.5 + 0.5)), Math.min(1.1, Math.max(-0.1, vp.y * 0.5 + 0.5)));
  vp.copy(U.uShip.value).project(camera); f.ship.value.set(vp.x * 0.5 + 0.5, vp.y * 0.5 + 0.5);
  f.time.value = clock % 100; f.speed.value = (reduced ? 0.25 : 1) * (state === 'title' ? 0.25 : 0.25 + 0.75 * q) * timeScale;
  f.flash.value = f.flash.value < 0.002 ? 0 : damp(f.flash.value, 0, 15, dt); if (reduced) f.flash.value = Math.min(f.flash.value, 0.03);
  f.dead.value = damp(f.dead.value, sim.alive ? 0 : 1, sim.alive ? 20 : 0.9, dt); f.fade.value = damp(f.fade.value, 1, 3, dt);
  post.render(scene, camera);

  if (state === 'play') {
    const g = sim.nextGate; hud.dist = sim.stats.dist; hud.speed = s.speed; hud.arc = sim.arc; hud.shield = sim.shield; hud.align = sim.align; hud.gateIn = g ? (g.s - s.s) / s.speed : null; hud.best = bestNow;
    ui.hud(hud); hinted.update(); if (sim.alive) hero();
    if (!sim.alive && overAt && clock > overAt) { overAt = 0; finish(); }
  }
  au.speed01 = q; au.arc = sim.arc; au.shield = sim.shield; au.alive = sim.alive; au.align = sim.align; au.height = s.y; au.turn = s.vx; au.roll = s.rollVel; audio.update(dt, au);
}
const hud = {}, au = {};
// Pictures for the share card. The best one is the ship lined up on a gate; without one, the instant before the crash.
function hero() {
  const g = sim.nextGate; if (!g || small || g.id === heroGate || clock - heroAt < 5) return;
  const eta = (g.s - sim.ship.s) / sim.ship.speed; if (eta > 0.42 || eta < 0.2 || sim.align < 0.8) return;
  heroGate = g.id; heroAt = clock; grab();
}
function snap() { const f = post.final.uniforms, v = f.flash.value; f.flash.value = 0; post.render(scene, camera); grab(); f.flash.value = v; }
// Must run in the same task as the render, before the browser clears the canvas.
function grab() { frameShot ??= document.createElement('canvas'); const k = Math.min(1, 1600 / canvas.width); frameShot.width = canvas.width * k; frameShot.height = canvas.height * k; frameShot.getContext('2d').drawImage(canvas, 0, 0, frameShot.width, frameShot.height); }

// ---- boot ------------------------------------------------------------------------------------------------
async function boot() {
  audio = new AudioEngine(); audio.setMuted(store.get('muted', false));
  ui = new UI({
    onStart: (m) => { audio.unlock(); start(m); }, onRetry: () => start(mode), onHome: toTitle, onPause: pause, onResume: resume,
    onMute: (b) => { audio.unlock(); audio.setMuted(b); store.set('muted', b); },
    onShareImage: () => makeCard(frameShot || canvas, lastResult),
  });
  ui.show('loading'); ui.setMuted?.(audio.muted);
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' }); }
  catch (e) { ui.fail?.(); throw e; }
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping;
  scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(66, 1, 0.4, 5000);
  post = new Post(renderer, { samples: quality.scale < 0.7 ? 2 : 4 }); post.raysOff = quality.scale < 0.7;
  const maps = await buildHullTextures(small ? 512 : 1024, Math.min(8, renderer.capabilities.getMaxAnisotropy()), (p) => ui.progress(p * 0.8));
  U.uMapN.value = maps[0]; U.uMapC.value = maps[1];
  world = new World({ high: !small }); ship = new ShipView(); fx = new Fx(); scene.add(world.object, ship.object, fx.object);
  input = new Input(canvas, { touchRoot: document.getElementById('ui') });
  resize(); addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 200));
  sim = new Sim({ seed: 1 }); world.reset(0, 1); world.update(0, sim); ui.progress(0.86);
  // Compile everything now, not in the first turn of the first run.
  try { await renderer.compileAsync(scene, camera); } catch { /* compiles on first use instead */ }
  ui.progress(1);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); audio.suspend(); } else if (state !== 'pause') audio.resume(); });
  addEventListener('blur', () => { if (state === 'play') input.reset(); });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); pause(); }); canvas.addEventListener('webglcontextrestored', () => location.reload());
  addEventListener('pointerdown', () => audio.unlock(), { passive: true }); addEventListener('keydown', () => audio.unlock());
  post.final.uniforms.fade.value = 0; toTitle(); if (dev?.bot || params.has('go')) start('endless');
  last = performance.now(); requestAnimationFrame(tick);
  if (dev) window.arc = { frame, start, toTitle, get sim() { return sim; }, get state() { return state; }, world, post, renderer, camera, U, ship, fx, audio, ui, quality, grab, get shot() { return frameShot; }, run(sec, dt = 1 / 60) { for (let t = 0; t < sec; t += dt) frame(dt); }, warp(sec, dt = 1 / 60) { const r = post.render; post.render = () => {}; for (let t = 0; t < sec; t += dt) frame(dt); post.render = r; } };
  window.READY = true;
}
boot();
