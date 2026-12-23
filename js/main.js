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
import { Cinema } from './cinema.js';
import { parseChallenge, makeCard } from './share.js';
import { countPlayer } from './counter.js';
import { dailySeed, DAILY_EPOCH } from './rng.js';
import { sectorInfo } from './sectors.js';
import { rollDiff } from './collide.js';

const params = new URLSearchParams(location.search);
const dev = params.has('dev') ? { sector: +(params.get('sector') || 0), scale: +(params.get('scale') || 0), bot: params.has('bot'), hold: params.has('hold') } : null;

const store = {                                 // storage may be blocked inside a frame
  mem: {},                                      // then this visit still has a best
  get(k, d) { try { const v = localStorage.getItem('arc.' + k); if (v !== null) return JSON.parse(v); } catch { /* blocked */ } return this.mem[k] ?? d; },
  set(k, v) { this.mem[k] = v; try { localStorage.setItem('arc.' + k, JSON.stringify(v)); } catch { /* fine */ } },
};

const canvas = document.getElementById('view');
const small = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

let renderer, post, world, ship, fx, scene, camera, ui, input, audio, cinema, sim;
let state = 'loading', mode = 'endless', seed = 1, timeScale = 1, slowFor = 0, overAt = 0, shake = 0, clock = 0;
let botIn = {}, frameShot = null, heroAt = 0, heroGate = -1, lastResult = null, titleCut = 0;
const challenge = parseChallenge(location.search);
let today, dayNo;
const newDay = () => { today = dailySeed(); dayNo = today.day - DAILY_EPOCH + 1; }; newDay();

// ---- frame size and adaptive resolution ----------------------------------------------------------------
// The last good scale is remembered, and each visit starts a step above it in case the slowdown was a one-off.
const quality = { scale: Math.min(1, Math.max(0.45, store.get('detail', 1) * 1.22)), slow: 0, limit: 1 / 48, cap: 2 };
store.set('detail', quality.scale);                    // so it climbs a step per visit until something is slow again
function resize() {
  const w = innerWidth, h = innerHeight, dpr = Math.min(devicePixelRatio || 1, quality.cap);
  // Full-screen HDR with 4x MSAA is fill-rate bound: hold the pixel budget, not the pixel ratio.
  const budget = small ? 1.5e6 : 3.4e6, fit = Math.min(1, Math.sqrt(budget / (w * h * dpr * dpr)));
  const k = dev?.scale || dpr * fit * quality.scale, W = Math.max(320, Math.round(w * k)), H = Math.max(200, Math.round(h * k));
  renderer.setSize(W, H, false); post.setSize(W, H);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  if (state === 'pause') post.render(scene, camera);      // resizing clears the canvas, and nothing else draws now
}
function watchSpeed(dt) {
  const q = quality, hitch = dt > 0.25 && !(q.last > 0.25); q.last = dt;       // one long frame is a hitch, two in a row a slow machine
  if (dev?.scale || hitch || document.hidden || state === 'pause') return;
  q.avg = q.avg ? q.avg + (dt - q.avg) * 0.1 : dt;
  q.slow = Math.max(0, q.slow + (dt > q.limit ? Math.min(dt, 0.25) : -dt * 0.6));
  if (q.slow < 1.1 || q.scale < 0.4) return;
  q.scale = Math.max(0.37, q.scale * (q.avg > 0.07 ? 0.64 : 0.82)); q.slow = 0; store.set('detail', q.scale);
  if (q.scale < 0.7) { post.samples = 2; post.raysOff = true; }
  resize();
}
// Battery savers hold the display to 30 Hz. Time a few empty frames, so that is not mistaken for a slow GPU.
async function timeDisplay() {
  let gap = 1, was = 0;
  for (let i = 0; i < 10; i++) { const t = await new Promise(requestAnimationFrame); if (was) gap = Math.min(gap, (t - was) / 1000); was = t; }
  quality.limit = Math.min(1 / 22, Math.max(1 / 48, gap * 1.3));
}

// ---- runs ----------------------------------------------------------------------------------------------
function begin(newSeed, startSector = 0, opts = {}) {
  seed = newSeed >>> 0; sim = new Sim({ seed, startSector, ...opts });
  world.setMarks([]); world.reset(sim.ship.s, seed); ship.reset(); fx.reset(); input.reset();
  cam.snap = true; timeScale = 1; slowFor = 0; shake = 0; heroAt = 0; heroGate = -1; overAt = 0; U.uBoom.value.w = 0; U.uFire.value = U.uBoost.value = 0; cinema.end(); hinted.reset();
  const marks = [];
  if (opts.immortal !== true) {
    const best = bestNow = mode === 'daily' ? dailyBest() : store.get('best', 0);
    if (mode === 'challenge' && challenge) marks.push({ s: challenge.dist, label: 'Their run ended here', arc: true });
    if (best > 500 && mode !== 'challenge') marks.push({ s: best, label: mode === 'daily' ? 'Your best today' : 'Your best' });
  }
  world.setMarks(marks); marksLeft = marks;
}
let marksLeft = [], bestNow = 0;
const dailyBest = () => { const d = store.get('daily', null); return d && d.day === dayNo ? d.dist : 0; };

function toTitle() {
  newDay(); state = 'title'; mode = 'endless';
  // The very first visit opens on the best view there is: the Breach, with the planet outside.
  const n = dev?.sector ?? (store.get('runs', 0) ? [5, 4, 1, 0, 2][(Math.random() * 5) | 0] : 5);
  begin((Math.random() * 2 ** 32) >>> 0, n, { immortal: true, lane: n === 5 ? -7 : 0 });      // its open side is on the left, so the demo flies there
  ui.title({ best: store.get('best', 0), day: dayNo, dailyBest: dailyBest(), challenge, fastest: store.get('escape', 0) }); ui.show('title'); audio.title(); titleCut = 0; input.enabled = false;
}
// From the title the run opens with the bomb. Trying again goes straight back to flying.
function start(m = mode, { intro = state === 'title' && !dev?.bot && !dev?.sector } = {}) {
  newDay(); mode = m; const s = m === 'daily' ? today.seed : m === 'challenge' && challenge ? challenge.seed : (Math.random() * 2 ** 32) >>> 0;
  begin(dev && params.get('seed') ? +params.get('seed') : s, dev?.sector ?? 0);
  if (intro) { state = 'intro'; ui.show('intro'); input.enabled = false; audio.scene?.('intro'); cinema.play('intro', sim); setSectorUi(0); canvas.focus?.({ preventScroll: true }); return; }
  launch();
}
function launch() {
  state = 'play'; ui.show('play'); input.enabled = true; audio.startRun(sim.course.sectorAt(sim.ship.s)); if (!dev) countPlayer(store, small);
  const n = sim.course.sectorAt(sim.ship.s), info = sectorInfo(n); setSectorUi(n); ui.sector(info.title, info.def.line);
  canvas.focus?.({ preventScroll: true });
}
function setSectorUi(n) { document.documentElement.dataset.sector = sectorInfo(n).def.id; document.documentElement.style.setProperty('--accent', sectorInfo(n).def.accent); }

// Keep a better distance at once: the run may be left from the pause screen, or the tab closed.
function bank() {
  const dist = Math.floor(sim.stats.dist);
  if (mode === 'daily' && dist > dailyBest()) store.set('daily', { day: dayNo, dist });
  if (dist > store.get('best', 0)) store.set('best', dist);
}
// Out! The scene plays, then the result.
function escape() { bank(); state = 'outro'; input.enabled = false; ui.show('outro'); ui.hint(null); audio.scene?.('outro'); cinema.play('outro', sim); }
// The outro stays on as the living background of the result; begin() ends it.
function sceneOver() { if (cinema.active === 'intro') { cinema.end(); cam.snap = true; launch(); } else if (state === 'outro') finish(); }
function finish() {
  state = 'over'; input.enabled = false;
  const st = sim.stats, dist = Math.floor(st.dist), prev = bestNow, isBest = dist > prev;
  store.set('runs', store.get('runs', 0) + 1);
  const fastest = store.get('escape', 0), quicker = sim.escaped && !(fastest > 0 && fastest <= sim.time); if (quicker) store.set('escape', sim.time);
  lastResult = { mode, dist, escaped: sim.escaped, fire: sim.caught === true, look: sim.look, fastest: quicker ? sim.time : fastest, firstOut: sim.escaped && !fastest, quicker, best: Math.max(prev, dist), isBest: isBest && prev > 0, sectorTitle: sectorInfo(sim.course.sectorAt(st.dist)).title, threads: st.threads, perfects: st.perfects, grazes: st.grazes, topSpeed: st.topSpeed, time: sim.time, seed, day: dayNo, challenge: mode === 'challenge' ? challenge : null };
  ui.show('over'); ui.over(lastResult); audio.endRun();
}
function pause() { if (state !== 'play' || !sim.alive) return; state = 'pause'; bank(); input.enabled = false; ui.show('pause'); audio.suspend(); }
function resume() { if (state !== 'pause') return; state = 'play'; input.enabled = true; input.reset(); ui.show('play'); audio.resume(); last = performance.now(); }

// ---- first flights: say what the controls do, only when it matters, only until it has been done ----------
const hinted = {
  done: store.get('learnt', {}), runs: 0, arcAt: 0,         // done: how often each turn has carried the ship through a gap, in any run
  reset() { this.runs = store.get('runs', 0); this.on = this.at = null; this.arcAt = 0; },
  did(k) { this.done[k] = (this.done[k] || 0) + 1; store.set('learnt', this.done); },
  threaded(g) {
    const c = Math.abs(Math.sin(g.rot)), turned = Math.abs(rollDiff(sim.ship.roll, g.rot)) < 0.5;      // a wide gap can be passed without turning
    if (turned && c > 0.9) this.did('flip'); else if (turned && c > 0.1) this.did('roll');
    if (sim.stats.threads === 2 && !(this.done.arc > 1)) { this.arcAt = clock + 0.9; this.did('arc'); }
  },
  update() {
    if (state !== 'play' || !sim.alive) return this.set(null);
    const g = sim.nextGate, miss = g?.worth && (g.s - sim.ship.s) / sim.ship.speed < 3.4 ? Math.abs(rollDiff(sim.ship.rollTo, g.rot)) : 0, c = g ? Math.abs(Math.sin(g.rot)) : 0;
    const need = miss < 0.4 ? null : c > 0.9 ? 'flip' : c < 0.1 && miss > 1.2 ? 'level' : 'roll';
    if (sim.time < 4.5 && this.runs < 3) this.set('steer');
    else if (!(this.done.boost > 1) && (sim.danger > 0.15 || (sim.time > 5 && sim.time < 10)) && sim.fuel > 0.3 && !sim.boosting) this.set('boost');      // by the clock it comes before the first walls: there the line has to say how to turn
    else if (need && !(this.done[need === 'roll' ? 'roll' : 'flip'] > 2)) this.set(need);
    else if (this.arcAt && clock > this.arcAt && clock < this.arcAt + 5) this.set('arc');
    else this.set(null);
  },
  boosted() { if (!(this.done.boost > 1)) this.did('boost'); },
  set(k) {
    // The slots of one wall want different turns. One word for each wall, until the ship has turned: two in a row cannot be read.
    if (/flip|roll|level/.test(k)) { const at = sim.nextGate.s + sim.ship.rollTo; if (at !== this.at) { this.at = at; this.word = k; } k = this.word; }
    if (k === this.on) return; this.on = k; ui.hint(k);
  },
};

// ---- events ----------------------------------------------------------------------------------------------
function handle(ev) {
  if (state !== 'title') audio.handle(ev);
  if (state === 'play') react(ev);
  world.handle(ev); fx.handle(ev, sim);
}
function react(ev) {
  switch (ev.type) {
    case 'thread': hinted.threaded(ev.gate); { const needle = ev.gate.worth > 1; ui.toast(ev.perfect ? 'perfect' : needle ? 'needle' : 'thread', needle ? (ev.perfect ? 'Perfect needle' : 'Needle') : ev.perfect ? 'Perfect' : 'Threaded'); if (ev.perfect) flash(0.03, COOL); break; }
    case 'flare': shake = Math.max(shake, 0.9); buzz([30, 60, 90]); break;
    case 'graze': ui.toast('graze', 'Close'); shake = Math.max(shake, 0.22); buzz(12); break;
    case 'shieldUp': ui.toast('shield', 'Shield armed'); break;
    case 'shieldBreak': ui.toast('break', 'Shield lost'); slowFor = 0.5; shake = 1.3; flash(0.5, COOL); buzz([40, 30, 60]); break;
    case 'sector': { const i = sectorInfo(ev.n); setSectorUi(ev.n); ui.sector(i.title, i.def.line); audio.setSector(ev.n); break; }
    case 'boost': if (ev.on) { hinted.boosted(); shake = Math.max(shake, 0.3); buzz(18); } break;
    case 'escape': escape(); break;
    case 'milestone': ui.milestone?.(ev.dist); break;
    case 'crash': sim.look = ev.look; if (ev.look === 'blast') sim.caught = true; bank(); if (!heroAt) snap(); ship.explode(ev.nx, ev.ny); shake = 2.4; flash(0.9, HOT); overAt = clock + 1.35; ui.hint(null); buzz([90, 40, 160]); break;
  }
}
const HOT = [1, 0.72, 0.42], COOL = [0.8, 0.92, 1];
function flash(v, tint) { const f = post.final.uniforms; f.flash.value = v; f.tint.value.set(...tint); }
const buzz = (p) => { if (!reduced) try { navigator.vibrate?.(p); } catch { /* not allowed */ } };

// ---- camera ----------------------------------------------------------------------------------------------
const pace = (v) => Math.min(1, Math.max(0, (v - 60) / 200));      // how fast it should feel, 0..1
const cam = { x: 0, y: 0, vx: 0, roll: 0, fov: 66, snap: true, p: new THREE.Vector3(), t: new THREE.Vector3() };
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
function placeCamera(dt) {
  const s = sim.ship, z = -(s.s - U.uBase.value), q = pace(s.cruise);
  const portrait = Math.max(0, 1 - camera.aspect / 1.2);
  if (cam.snap) { cam.x = s.x; cam.y = s.y; cam.roll = 0; cam.fov = 66; cam.snap = false; }
  if (state === 'title') return titleCamera(dt, s, z);
  cam.x = damp(cam.x, s.x, 11, dt); cam.y = damp(cam.y, s.y, 11, dt);
  // Lean with the ship, but never by more than a few degrees: half turns look the same to the camera.
  cam.roll = damp(cam.roll, Math.sin(2 * s.roll) * 0.085 - s.vx * 0.0021 + s.rollVel * 0.006, 7, dt);
  const fov = 64 + 17 * q + 11 * s.boost; cam.fov = damp(cam.fov, fov, 3 + 3 * s.boost, dt);
  const need = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(56) / 2) / camera.aspect);        // keep the width in view on phones
  camera.fov = Math.min(104, Math.max(cam.fov, THREE.MathUtils.radToDeg(need)));
  shake = Math.max(0, shake - dt * 2.6); const amp = (reduced ? 0.15 : 1) * (shake * shake * 0.16 + q * 0.012 + s.boost * 0.016 + sim.danger * sim.danger * 0.07), t = clock * 34;
  const back = 9.8 - 0.9 * q + 1.3 * s.boost + portrait * 1.6, up = 1.8 + portrait * 0.8;
  // Straight along the course, wherever across the hall the ship is.
  cam.p.set(cam.x + Math.sin(t * 1.3) * amp, cam.y * 0.985 + up + Math.sin(t * 1.7 + 2) * amp, z + back);
  cam.t.set(cam.x + s.vx * 0.05, cam.y * 0.94 + 0.35 + s.vy * 0.04, z - 60);
  camera.position.copy(cam.p); if (sim.alive) threadCamera(s.s - back); camera.up.set(Math.sin(-cam.roll), Math.cos(cam.roll), 0); camera.lookAt(cam.t);
}
// Title: slow shots around the demo flight, always looking up the course so the scale shows.
// Each shot: bearing from astern, elevation (degrees), distance, field of view.
const SHOTS = [[-40, 9, 8.6, 46], [30, -9, 8.2, 50], [-14, 17, 14, 58], [58, 6, 8, 42]];
const OPEN_SIDE = [[24, 8, 9.4, 54], [38, 13, 8.6, 50], [10, 16, 13, 58], [58, 6, 8, 42]];   // the Breach: look out through the missing side
function titleCamera(dt, s, z) {
  titleCut += dt; const T = 11, k = (titleCut % T) / T - 0.5, open = U.uSpace.value > 0.5, a = (open ? OPEN_SIDE : SHOTS)[Math.floor(titleCut / T) % SHOTS.length], wide = Math.min(1, Math.max(0, (camera.aspect - 0.6) / 0.9));
  const az = THREE.MathUtils.degToRad(a[0] * (open ? 1 : 0.35 + 0.65 * wide) + k * 14), el = THREE.MathUtils.degToRad(a[1] + k * 4), d = a[2] * (1.55 - 0.55 * wide) * (1 - k * 0.12);
  cam.x = damp(cam.x, s.x, 9, dt); cam.y = damp(cam.y, s.y, 9, dt);
  camera.fov = a[3] + (1 - wide) * 20;
  camera.position.set(cam.x + Math.sin(az) * Math.cos(el) * d, cam.y + Math.sin(el) * d, z + Math.cos(az) * Math.cos(el) * d);
  threadCamera(s.s - Math.cos(az) * d, 0.5);
  camera.up.set(Math.sin(k * 0.12), 1, 0); camera.lookAt(cam.x, cam.y, z);
  // hold the ship to the right of the title, or above it on a phone
  const th = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2); camera.rotateY(Math.atan(0.42 * wide * th * camera.aspect)); camera.rotateX(-Math.atan((0.10 + (challenge ? 0.40 : 0.22) * (1 - wide)) * th));
}
// The chase camera is wider than most slots. As it reaches a wall it ducks into the opening the ship just took.
function threadCamera(camS, inset = 0.25) {
  const p = camera.position;
  for (const g of [sim.through, sim.nextGate]) {                           // a wall has several ways: only the one taken counts, and the one ahead
    if (!g || Math.abs(g.x - p.x) > 40) continue;
    const row = g.kind === 'gap'; if (row && inset > 0.3) continue;        // the title looks in from the side: only walls matter there
    const crack = g.from < g.s - 1; let k = 1 - smooth01((Math.max(g.from - camS, camS - g.s) - 3) / 24); if (k <= 0) continue;
    const c = Math.cos(g.rot), n = Math.sin(g.rot);
    if (row && !crack) { k *= 1 - smooth01((Math.abs((cam.y - g.y) * c - (cam.x - g.x) * n) - g.halfGap) / 3); if (k <= 0) continue; }
    const dx = p.x - g.x, dy = p.y - g.y, L = Math.max(0, Math.min(g.halfLen, 60) - 1), H = Math.max(0, g.halfGap - inset - (crack ? 0.55 : 0.35));
    const u = Math.max(-L, Math.min(L, dx * c + dy * n)), v = Math.max(-H, Math.min(H, -dx * n + dy * c));
    let mx = (g.x + u * c - v * n - p.x) * k, my = (g.y + u * n + v * c - p.y) * k; const m = Math.hypot(mx, my), lim = inset > 0.3 ? 9 : 2.6;
    if (m > lim) { mx *= lim / m; my *= lim / m; }
    p.x += mx; p.y += my;
  }
}
const smooth01 = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };

// Explosions far off in the hull: heard late and low, and felt when they are near.
function far() {
  for (const e of world.events) {
    const d = Math.hypot(e.x - sim.ship.x, e.y, e.s - sim.ship.s);
    if (state === 'play') { audio.handle({ ...e, x: e.x - sim.ship.x, size: e.size * Math.min(1, 300 / (d + 60)) }); if (d < 260) shake = Math.max(shake, 0.5 * (1 - d / 260)); }
  }
  world.events.length = 0;
}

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
  const cmd = state === 'title' || dev?.bot ? botInput(sim, botIn) : state === 'play' && sim.alive ? input.sample(dt, sim, camera) : idle;
  if (!cinema.active) { sim.step(gdt, cmd); for (const ev of sim.events) handle(ev); }
  if (cinema.active && !cinema.update(dt, camera)) sceneOver();
  const seen = cinema.active ? cinema.actor : sim;                // what is drawn: the run, or the scene
  for (const m of marksLeft) if (state === 'play' && !m.done && sim.alive && sim.ship.s >= m.s + 1) { m.done = true; ui.toast('record', m.arc ? 'You passed them' : 'New best'); audio.handle({ type: 'record' }); }
  const s = seen.ship, q = pace(s.speed);

  U.uTime.value += gdt; U.uShipS.value = s.s; U.uSpeed.value = q;
  U.uBend.value.set(2.6e-5 * Math.sin(s.s / 1500) + 1.4e-5 * Math.sin(s.s / 610 + 1), 2.2e-5 + 2.2e-5 * Math.sin(s.s / 1900 + 0.6));
  U.uBoom.value.w = Math.max(0, U.uBoom.value.w); U.uBoost.value = s.boost;
  if (!cinema.active) { U.uFire.value = damp(U.uFire.value, sim.alive ? sim.danger : sim.caught ? 1 : 0, 5, dt); cinema.tidy(sim); }
  world.update(gdt, seen); far(); U.uShip.value.set(s.x, s.y, -(s.s - U.uBase.value));
  U.uHead.value = damp(U.uHead.value, sim.alive ? 1 : 0, 8, dt);
  ship.update(gdt, seen, U); fx.update(gdt, seen, U); if (!cinema.active) placeCamera(dt); camera.updateProjectionMatrix(); camera.updateMatrixWorld();

  const f = post.final.uniforms, D = 900;
  vp.set(camera.position.x + U.uBend.value.x * D * D, camera.position.y + U.uBend.value.y * D * D, camera.position.z - D).project(camera); f.c.value.set(Math.min(1.1, Math.max(-0.1, vp.x * 0.5 + 0.5)), Math.min(1.1, Math.max(-0.1, vp.y * 0.5 + 0.5)));
  vp.copy(U.uShip.value).project(camera); f.ship.value.set(vp.x * 0.5 + 0.5, vp.y * 0.5 + 0.5);
  f.time.value = clock % 100; f.speed.value = (reduced ? 0.25 : 1) * (state === 'title' ? 0.25 : 0.25 + 0.75 * q) * timeScale;
  f.flash.value = f.flash.value < 0.002 ? 0 : damp(f.flash.value, 0, 15, dt); if (reduced) f.flash.value = Math.min(f.flash.value, 0.03);
  f.dead.value = damp(f.dead.value, sim.alive ? 0 : 1, sim.alive ? 20 : 0.9, dt); f.fade.value = damp(f.fade.value, 1, 3, dt);
  post.render(scene, camera);

  if (state === 'play') {
    const g = sim.nextGate; hud.dist = sim.stats.dist; hud.speed = s.speed; hud.arc = sim.arc; hud.fuel = sim.fuel; hud.boosting = sim.boosting; hud.dry = sim.dry; hud.lead = sim.lead; hud.danger = sim.danger; hud.shield = sim.shield; hud.align = sim.align; hud.tilt = g?.worth ? rollDiff(s.roll, g.rot) : 0; hud.gateIn = g ? (g.s - s.s) / s.speed : null; hud.best = bestNow;
    ui.hud(hud); hinted.update(); if (sim.alive) hero();
    if (!sim.alive && overAt && clock > overAt) { overAt = 0; finish(); }
  }
  au.speed01 = q; au.arc = sim.arc; au.shield = sim.shield; au.alive = sim.alive; au.align = sim.nextGate?.worth ? sim.align : 0; au.height = s.y; au.boost = s.boost; au.danger = sim.danger; au.turn = s.vx; au.roll = s.rollVel; audio.update(dt, au);
}
const hud = {}, au = {};
// Pictures for the share card. The best one is the ship lined up on a gate; without one, the instant before the crash.
function hero() {
  const g = sim.nextGate; if (!g?.worth || small || g.id === heroGate || clock - heroAt < 5) return;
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
    // Whoever turns the sound on during the opening scene wants to hear it: from the start.
    onMute: (b) => { if (!b) audio.loud(); audio.unlock(); audio.setMuted(b); store.set('muted', b); if (!b && state === 'intro') { cinema.play('intro', sim); audio.scene('intro'); } },
    onSkip: () => { if (state === 'intro' || state === 'outro') cinema.skip(); },
    onShareImage: () => makeCard(frameShot || canvas, lastResult),
  });
  ui.show('loading'); ui.setMuted(audio.muted); if (audio.maySilence) ui.askForSound();
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' }); }
  catch (e) { ui.fail?.(); throw e; }
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping;
  // Metal is quicker with first-vertex flat values; all of ours are the same across a triangle.
  try { const pv = renderer.getContext().getExtension('WEBGL_provoking_vertex'); pv?.provokingVertexWEBGL(pv.FIRST_VERTEX_CONVENTION_WEBGL); } catch { /* optional */ }
  scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(66, 1, 0.4, 5000);
  post = new Post(renderer, { samples: quality.scale < 0.7 ? 2 : 4 }); post.raysOff = quality.scale < 0.7;
  const maps = await buildHullTextures(small ? 512 : 1024, Math.min(8, renderer.capabilities.getMaxAnisotropy()), (p) => ui.progress(p * 0.8));
  U.uMapN.value = maps[0]; U.uMapC.value = maps[1];
  world = new World({ high: !small }); ship = new ShipView(); fx = new Fx(); scene.add(world.object, ship.object, fx.object);
  cinema = new Cinema({ world, ship, fx, post, audio, ui, reduced }); scene.add(cinema.object);
  audio.onCaption = (text, sec) => ui.caption?.(text, sec);
  input = new Input(canvas, { touchRoot: document.getElementById('ui') });
  resize(); addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 200));
  sim = new Sim({ seed: 1 }); world.reset(0, 1); world.update(0, sim); ui.progress(0.86);
  // Compile everything now, not in the first turn of the first run.
  try { await renderer.compileAsync(scene, camera); } catch { /* compiles on first use instead */ }
  await timeDisplay();
  ui.progress(1);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); audio.suspend(); } else if (state !== 'pause') audio.resume(); });
  addEventListener('blur', () => { if (state === 'play') input.reset(); });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); pause(); }); canvas.addEventListener('webglcontextrestored', () => location.reload());
  addEventListener('pointerdown', () => audio.unlock(), { passive: true }); addEventListener('keydown', () => audio.unlock());
  post.final.uniforms.fade.value = 0; toTitle(); if (dev?.bot || params.has('go')) start('endless');
  last = performance.now(); requestAnimationFrame(tick);
  if (dev) window.arc = { frame, start, launch, escape, cinema, input, cam, toTitle, get sim() { return sim; }, get state() { return state; }, world, post, renderer, camera, U, ship, fx, audio, ui, quality, grab, get shot() { return frameShot; }, run(sec, dt = 1 / 60) { for (let t = 0; t < sec; t += dt) frame(dt); }, warp(sec, dt = 1 / 60) { const r = post.render; post.render = () => {}; for (let t = 0; t < sec; t += dt) frame(dt); post.render = r; } };
  window.READY = true;
}
boot();
