// Controls: mouse, keyboard, touch and gamepad folded into one small input struct for the simulation.
// The hall is far wider than the view, so every device is a stick in the end: it says how fast to move, never where to be.
// The device used last wins, and the hand-over is eased so the ship never jumps.
//
// Two window events let the interface follow along without knowing this class:
//   'arcdevice'  detail: 'mouse' | 'keys' | 'touch' | 'pad'   the device in use changed
//   'arccommand' detail: 'pause' | 'mute' | 'confirm' | 'back' keys and pad buttons that are not flying
import { BOUNDS, ROLL, lateralMax } from './config.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const announce = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }));

// Mouse: you fly where you point. These numbers come from flying a simulated hand (0.25 s late, a few pixels unsteady)
// through thousands of slots of 2.2 m. Any other gain than the true angle missed more of them, and so did a wide dead zone.
const POINT = {
  sharp: 4,            // how squarely the stick meets its limit: 1 is soft all the way, more is true to the pointer for longer
  rest: 1.2,           // px around straight ahead that count as straight ahead
  lead: 0.1,           // seconds: the pointer's own speed counts this much, which makes up for the weight of the ship
  depth: 0.8,          // seconds ahead at which the pointer's line meets the ship's, when there is no gate to meet at
  least: 0.4,          // and never nearer than this, or the last metres before a gate would be all nerves
  pull: 0.4, reach: 4, // a gap draws the pointer in by up to this share, from this many metres away: 0.45 m at most
};
// Touch: a stick that starts wherever the thumb lands, and also answers to the thumb's own motion.
const THUMB = { full: 64, rest: 4, curve: 1.2, share: 0.09 };       // px, px, power, metres of flight per px of thumb
const FILTER = 0.02;           // seconds: takes the steps out of the speed of a pointer
const SOFT_WALL = 6;           // as in sim.js: how the speed towards a bound fades
const MOUSE_WAKE = 8;          // px of travel before a bumped mouse takes over from the keys
const DEADZONE = 0.17;
const CAM_BACK = 10;           // metres from the camera to the ship

const MOVE = {
  ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r',
  ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd',
};
const TURN = { KeyQ: 1, Comma: 1, KeyE: -1, Period: -1 };   // +1 is counter-clockwise
const BOOST = { ShiftLeft: 1, ShiftRight: 1, KeyF: 1 };     // F for anyone whose Shift means Sticky Keys

// A speed towards a wall or the floor that the ship cannot have does not count. So the way back is never blocked by it.
function hold(out, ship, max) {
  out.ax = clamp(out.ax, -SOFT_WALL * (BOUNDS.x + ship.x) / max, SOFT_WALL * (BOUNDS.x - ship.x) / max);
  out.ay = clamp(out.ay, -SOFT_WALL * (BOUNDS.y + ship.y) / max, SOFT_WALL * (BOUNDS.y - ship.y) / max);
}

// Pointer to stick. (cx, cy) in a window of w x h px; `st` keeps { x, y, dx, dy, depth } between calls.
// The line through the pointer is met by the ship's course at the next gate: put the pointer on a gap and you go through it.
export function pointStick(camera, cx, cy, w, h, sim, st, dt, out) {
  const { ship } = sim, v = ship.speed, max = lateralMax(v), e = camera.matrixWorld.elements, p = camera.position;
  const t = Math.tan(camera.fov * Math.PI / 360), nx = (cx / w * 2 - 1) * t * camera.aspect, ny = (1 - cy / h * 2) * t;
  const f = e[10] - e[2] * nx - e[6] * ny, sx = (e[0] * nx + e[4] * ny - e[8]) / f, sy = (e[1] * nx + e[5] * ny - e[9]) / f;

  const g = sim.nextGate, far = g ? (g.s - ship.s) / v : 9;
  const want = far < 2.5 ? Math.max(far, POINT.least) : POINT.depth;
  st.depth = st.depth ? st.depth + (want - st.depth) * (1 - Math.exp(-dt * 12)) : want;
  const D = st.depth * v;
  let kx = (p.x + sx * (D + CAM_BACK) - ship.x) / D, ky = (p.y + sy * (D + CAM_BACK) - ship.y) / D;
  if (far < 1.2 && g.worth) {                               // a window is wide enough as it is
    const d = far * v + CAM_BACK, c = Math.cos(g.rot), s = Math.sin(g.rot), X = p.x + sx * d - g.x, Y = p.y + sy * d - g.y;
    const off = Y * c - X * s, q = off / POINT.reach;
    if (Math.abs(q) < 1 && Math.abs(X * c + Y * s) < g.halfLen + 1) { const k = POINT.pull * (1 - q * q) ** 2 * off / D; kx += k * s; ky -= k * c; }
  }

  // From an angle to a share of the top sideways speed.
  const px = v / max / (h / 2 / t);                         // what one pixel is worth
  let ax = kx * v / max, ay = ky * v / max;
  const len = Math.hypot(ax, ay), live = Math.max(0, len - POINT.rest * px);
  const k = len > 1e-6 ? live / Math.pow(1 + Math.pow(live, POINT.sharp), 1 / POINT.sharp) / len : 0;
  out.ax = ax * k; out.ay = ay * k;
  hold(out, ship, max);
  const m = 1 - Math.exp(-dt / FILTER);
  if (st.x === undefined) { st.x = cx; st.y = cy; st.dx = st.dy = 0; }
  st.dx += ((cx - st.x) / dt - st.dx) * m; st.dy += ((st.y - cy) / dt - st.dy) * m; st.x = cx; st.y = cy;
  out.ax = clamp(out.ax + st.dx * px * POINT.lead, -1, 1); out.ay = clamp(out.ay + st.dy * px * POINT.lead, -1, 1);
}

// Thumb to stick. st: { x, y } the thumb, { ox, oy } where its stick stands, { mx, my } px moved since the last call, { dx, dy }.
export function thumbStick(sim, st, dt, out) {
  const { ship } = sim, max = lateralMax(ship.speed);
  let x = st.x - st.ox, y = st.y - st.oy, len = Math.hypot(x, y);
  // Past full deflection the stick comes along, so turning back answers at once.
  if (len > THUMB.full) { const k = 1 - THUMB.full / len; st.ox += x * k; st.oy += y * k; x -= x * k; y -= y * k; len = THUMB.full; }
  const k = len > THUMB.rest ? Math.pow((len - THUMB.rest) / (THUMB.full - THUMB.rest), THUMB.curve) / len : 0;
  out.ax = x * k; out.ay = -y * k;
  hold(out, ship, max);
  const m = 1 - Math.exp(-dt / FILTER);
  st.dx += (st.mx / dt - st.dx) * m; st.dy += (-st.my / dt - st.dy) * m; st.mx = st.my = 0;
  out.ax = clamp(out.ax + st.dx * THUMB.share / max, -1, 1); out.ay = clamp(out.ay + st.dy * THUMB.share / max, -1, 1);
}

export class Input {
  constructor(canvas, { touchRoot } = {}) {
    this.canvas = canvas;
    this.touchRoot = touchRoot || document.getElementById('touch');
    this.device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
    this.out = { mode: 'stick', px: 0, py: 0, ax: 0, ay: 0, rollHold: 0, tapL: false, tapR: false, flip: false, boost: false };
    this._enabled = false;
    this._any = [];
    this._down = new Set();                       // codes of the steering and boost keys that are down
    this._boost = new Set();                      // what else holds the boost: 'mouse', 'pad' or the id of a finger
    this._mouse = { x: NaN, y: NaN, need: 0, grip: 0, st: {} };   // px; need: travel before it takes over, grip: how far it has
    this._buttons = 0;                            // mouse buttons that are down, as in PointerEvent.buttons
    this._thumb = null;                           // steering finger, see thumbStick()
    this._fingers = new Map();                    // fingers on buttons: id -> the button they are on
    this._turn = new Map();                       // what is holding a turn: key or pointer -> { dir, t }
    this._queue = { l: 0, r: 0, flip: 0 };        // one-shots waiting for the next sample
    this._wake = 0; this._wakeAt = 0; this._wheel = 0; this._wheelAt = this._wheelLast = 0;
    this._key = { x: { dir: 0, t: 0 }, y: { dir: 0, t: 0 } };
    this._pad = { x: 0, y: 0, rx: 0, ry: 0, prev: [], raf: 0 };
    this._stale = true;                           // the mouse has yet to show that it means it
    this._aim = document.getElementById('aim');
    this._bind();
    queueMicrotask(() => announce('arcdevice', this.device));
  }

  get touch() { return this.device === 'touch'; }
  get enabled() { return this._enabled; }
  set enabled(on) {
    if (on === this._enabled) return;
    this._enabled = !!on; this._since = performance.now();
    document.documentElement.classList.toggle('flying', this._enabled);
    this.reset();
    // A direction held down since before the start counts from the first metre.
    if (on && [...this._down].some((c) => MOVE[c])) this._use('keys');
  }

  // cb({device}) runs inside every press, which is where a browser lets sound start.
  onAny(cb) { this._any.push(cb); }

  // Let go of everything.
  release() { this._down.clear(); this._letGo(); }

  _letGo() {
    this._turn.clear(); this._boost.clear(); this._fingers.clear();
    this._queue.l = this._queue.r = this._queue.flip = 0;
    this._thumb = null; this._pad.x = this._pad.y = 0;
    this.touchRoot?.querySelectorAll('.down').forEach((b) => b.classList.remove('down'));
  }

  // For a new run or after a pause. Keys that are still down stay down: nobody thinks of pressing them again.
  reset() { this._letGo(); this._stale = true; }

  // A mouse that was just used on a menu button only takes over once it moves again, and then gently.
  _anchor(need = 10) { const m = this._mouse; m.need = need; m.grip = 0; m.st = {}; this._stale = false; }

  sample(dt, sim, camera) {
    const o = this.out, q = this._queue;
    if (this._stale) this._anchor();
    this._pollPad();
    dt = Math.max(dt, 1e-3);
    o.ax = o.ay = 0;

    const kx = this._soft('x', this._dir('r') - this._dir('l'), dt), ky = this._soft('y', this._dir('u') - this._dir('d'), dt);
    if (this.device === 'keys') { o.ax = kx; o.ay = ky; }
    else if (this.device === 'pad') { o.ax = this._pad.x; o.ay = this._pad.y; }
    else if (this.device === 'touch') { if (this._thumb && sim) thumbStick(sim, this._thumb, dt, o); }
    else if (camera && sim && this._mouse.need <= 0 && this._mouse.x === this._mouse.x) {
      const m = this._mouse;
      m.grip += (1 - m.grip) * (1 - Math.exp(-dt / 0.16));
      pointStick(camera, m.x, m.y, innerWidth, innerHeight, sim, m.st, dt, o);
      o.ax *= m.grip; o.ay *= m.grip;
    }
    if (camera && sim) this._mark(camera, sim.ship);

    // A press turns one detent at once; only a longer hold becomes a spin.
    o.rollHold = 0;
    for (const h of this._turn.values()) { h.t += dt; if (h.t > ROLL.holdDelay) o.rollHold = h.dir; }
    o.boost = this._boost.size > 0;
    for (const c of this._down) if (BOOST[c]) o.boost = true;

    // One of each per sample, so two quick taps between frames are both flown.
    o.tapL = q.l > 0; o.tapR = q.r > 0; o.flip = q.flip > 0;
    if (o.tapL) q.l--; if (o.tapR) q.r--; if (o.flip) q.flip--;
    return o;
  }

  _dir(d) { for (const c of this._down) if (MOVE[c] === d) return 1; return 0; }

  // A key is all or nothing. Starting at 40% and filling up over a fifth of a second makes a tap a small correction.
  _soft(axis, dir, dt) {
    const k = this._key[axis];
    if (dir !== k.dir) { k.dir = dir; k.t = 0; } else k.t += dt;
    return dir * Math.min(1, 0.4 + 0.6 * k.t / 0.22);
  }

  // The sight: a ring where the mouse points, and a dot where the ship is going. On course the dot sits in the ring.
  // Without a mouse only the dot is left, small and faint.
  _mark(camera, ship) {
    const el = this._aim;
    if (!el) return;
    const w = innerWidth, h = innerHeight, e = camera.matrixWorld.elements, p = camera.position, T = (this.device === 'mouse' && this._mouse.st.depth) || 0.7;
    const x = ship.x + ship.vx * T - p.x, y = ship.y + ship.vy * T - p.y, z = -(ship.speed * T + CAM_BACK);
    const t = Math.tan(camera.fov * Math.PI / 360), d = -(x * e[8] + y * e[9] + z * e[10]);
    const gx = (x * e[0] + y * e[1] + z * e[2]) / (d * t * camera.aspect), gy = (x * e[4] + y * e[5] + z * e[6]) / (d * t);
    el.lastElementChild.style.transform = `translate(${((gx + 1) / 2 * w).toFixed(1)}px,${((1 - gy) / 2 * h).toFixed(1)}px)`;
    if (this.device === 'mouse' && this._mouse.x === this._mouse.x) el.firstElementChild.style.transform = `translate(${this._mouse.x}px,${this._mouse.y}px)`;
    if (!this._markOn) { this._markOn = true; el.classList.add('on'); }
    // No samples, no flight: a wreck has no course.
    clearTimeout(this._markOff);
    this._markOff = setTimeout(() => { this._markOn = false; el.classList.remove('on'); }, 250);
  }

  // ---- devices ----

  _use(device) {
    if (device === this.device) return;
    this.device = device;
    this._wake = 0;
    announce('arcdevice', device);
  }

  _press(device) {
    for (const cb of this._any) cb({ device });
  }

  _flip() { if (this._enabled) this._queue.flip = Math.min(this._queue.flip + 1, 2); }

  _turnStart(key, dir) {
    if (!this._enabled) return;
    const k = dir > 0 ? 'l' : 'r';
    this._queue[k] = Math.min(this._queue[k] + 1, 3);
    this._turn.set(key, { dir, t: 0 });
  }

  _mouseMove(e) {
    const m = this._mouse, moved = Math.hypot(e.clientX - m.x || 0, e.clientY - m.y || 0);
    m.x = e.clientX; m.y = e.clientY;
    if (this.device !== 'mouse') {
      if (this._enabled) {
        // Someone flying on the keys who clicks to flip, or knocks the desk, is still flying on the keys.
        const now = performance.now();
        this._wake = now - this._wakeAt > 400 ? moved : this._wake + moved;
        this._wakeAt = now;
        if ([...this._down].some((c) => MOVE[c])) this._wake = 0;
        if (this._wake < MOUSE_WAKE) return;
      }
      this._use('mouse');
      this._anchor(0);
    } else if (m.need > 0) m.need -= moved;
  }

  // While one button is down, a second one sends no pointerdown, only a move. `buttons` always tells the truth,
  // also about a button that was let go of outside the window.
  _mouseButtons(e, control) {
    const pressed = e.buttons & ~this._buttons;
    this._buttons = e.buttons;
    if (!(e.buttons & 2)) this._boost.delete('mouse');
    if (!this._enabled || control || !pressed) return;
    if (pressed & 2) { this._boost.add('mouse'); this._noMenu = true; }
    if (pressed & 1 && performance.now() - this._since > 300) this._flip();   // not the second half of a double click on Launch
  }

  _bind() {
    const on = (t, type, fn, opt) => t.addEventListener(type, fn, opt);
    const control = (e) => e.target.closest?.('button, a, dialog, input, [data-turn], [data-flip], [data-boost]');
    const thumb = (e) => ({ id: e.pointerId, x: e.clientX, y: e.clientY, ox: e.clientX, oy: e.clientY, mx: 0, my: 0, dx: 0, dy: 0 });

    on(window, 'pointerdown', (e) => {
      const touch = e.pointerType === 'touch', c = control(e);
      this._press(touch ? 'touch' : 'mouse');
      if (!this._enabled) this._noMenu = false;
      if (touch) this._use('touch');
      else { if (!c) this._mouseMove(e); this._mouseButtons(e, c); this._shifts(e); }
      if (!this._enabled || c) return;
      window.focus();                                   // inside a frame the keys need this
      if (touch && !this._thumb) this._thumb = thumb(e);
    });
    on(window, 'pointermove', (e) => {
      if (e.pointerType !== 'touch') { this._mouseMove(e); this._mouseButtons(e, control(e)); this._shifts(e); return; }
      if (this._fingers.has(e.pointerId)) { this._slide(e); return; }
      // Lift the steering thumb and any other finger already down carries on from here.
      if (!this._thumb && this._enabled && !control(e)) this._thumb = thumb(e);
      const t = this._thumb;
      if (t?.id === e.pointerId) { t.mx += e.clientX - t.x; t.my += e.clientY - t.y; t.x = e.clientX; t.y = e.clientY; }
    });
    const end = (e) => {
      if (this._thumb?.id === e.pointerId) this._thumb = null;
      this._lift(e.pointerId);
    };
    on(window, 'pointerup', (e) => {
      if (e.pointerType !== 'touch') this._mouseButtons(e, true);
      this._press(e.pointerType === 'touch' ? 'touch' : 'mouse'); end(e);
    });
    on(window, 'pointercancel', end);
    on(window, 'lostpointercapture', end);

    this._padButtons = [...(this.touchRoot?.querySelectorAll('[data-flip], [data-turn], [data-boost]') || [])];
    for (const b of this._padButtons) {
      on(b, 'pointerdown', (e) => {
        if (!this._enabled || (e.pointerType !== 'touch' && e.button)) return;
        e.preventDefault();
        try { b.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer has nothing to capture */ }
        for (const o of this._padButtons) { const r = o.getBoundingClientRect(); o._at = { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 }; }
        this._enter(e.pointerId, b);
      });
    }

    on(window, 'wheel', (e) => {
      if (!this._enabled) return;
      e.preventDefault();
      // A mouse wheel sends one big step, a trackpad a stream of small ones: both should give single turns.
      const now = performance.now();
      if (now - this._wheelLast > 260) this._wheel = 0;
      this._wheelLast = now;
      const d = e.deltaY || (e.shiftKey ? e.deltaX : 0);  // with Shift down the wheel reports sideways
      const px = e.deltaMode === 1 ? d * 32 : d;
      if (Math.sign(px) !== Math.sign(this._wheel)) this._wheel = 0;
      this._wheel += px;
      if (Math.abs(this._wheel) >= 60 && now - this._wheelAt > 110) {
        this._queue[this._wheel < 0 ? 'l' : 'r']++;
        this._wheel = 0; this._wheelAt = now;
      }
    }, { passive: false });

    on(window, 'keydown', (e) => this._keyDown(e));
    on(window, 'keyup', (e) => {
      this._turn.delete(e.code);
      this._down.delete(e.code);
      this._shifts(e);
      // macOS sends no keyup for keys released while Cmd is down.
      if (e.key === 'Meta') this.release();
    });

    on(window, 'blur', () => this.release());
    on(document, 'visibilitychange', () => { if (document.hidden) this.release(); });

    // Touch browsers: no scrolling, pinch, text selection or long-press menu while flying.
    const still = (e) => { if (this._enabled && !control(e) && e.cancelable) e.preventDefault(); };
    on(document, 'touchstart', still, { passive: false });
    on(document, 'touchmove', still, { passive: false });
    // The right button boosts. If the run ends while it is down, its menu must not land on the result.
    on(document, 'contextmenu', (e) => { if (this._enabled || this._noMenu) e.preventDefault(); });
    for (const t of ['gesturestart', 'gesturechange', 'dblclick']) on(document, t, (e) => e.preventDefault(), { passive: false });

    // A pad has no events, so watch it only while one is plugged in.
    on(window, 'gamepadconnected', () => this._watchPad());
    if (this._pads().length) this._watchPad();
  }

  // ---- fingers on buttons ----

  // The thumb that boosts can roll over to Flip or a turn without letting go of the boost.
  _enter(id, b) {
    const was = this._fingers.get(id);
    if (was) { this._turn.delete(id); if (!('boost' in was.dataset)) was.classList.remove('down'); }
    this._fingers.set(id, b); b.classList.add('down'); b._pid = id;
    if ('boost' in b.dataset) this._boost.add(id);
    else if ('flip' in b.dataset) this._flip();
    else this._turnStart(id, +b.dataset.turn);
  }

  _slide(e) {
    const on = this._fingers.get(e.pointerId);
    for (const b of this._padButtons) {
      if (b !== on && b._at && Math.hypot(e.clientX - b._at.x, e.clientY - b._at.y) < b._at.r * 0.85) { this._enter(e.pointerId, b); return; }
    }
  }

  _lift(id) {
    this._turn.delete(id); this._boost.delete(id);
    if (this._fingers.delete(id)) for (const b of this._padButtons) if (b._pid === id) b.classList.remove('down');
  }

  // ---- keys ----

  // Windows does not report one Shift key let go of while the other is down.
  _shifts(e) { if (!e.shiftKey) { this._down.delete('ShiftLeft'); this._down.delete('ShiftRight'); } }

  _keyDown(e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.target.matches?.('input')) return;
    // Letters go by what is printed on the key, except on keyboards without Latin letters.
    const key = e.key > '\x7f' ? e.code.replace('Key', '').toLowerCase() : (e.key || '').toLowerCase();
    if (!e.repeat) this._press('keys');
    this._shifts(e);
    if (MOVE[e.code] || BOOST[e.code]) this._down.add(e.code);

    if (!e.repeat && (key === 'escape' || key === 'p')) { announce('arccommand', 'pause'); return; }
    if (!e.repeat && key === 'm') { announce('arccommand', 'mute'); return; }
    if (!this._enabled) return;

    // Everything here goes by the place of the key, so Shift can be held with any of them.
    const move = MOVE[e.code], turn = TURN[e.code], flip = e.code === 'Space';
    if (!move && !turn && !flip && !BOOST[e.code]) return;
    e.preventDefault();                                 // no page scroll, no button press from Space
    if (e.repeat) return;
    if (move) this._use('keys');
    else if (flip) this._flip();                        // Q, E, Space and Shift also go with the mouse: no switch
    else if (turn) this._turnStart(e.code, turn);
  }

  // ---- gamepad ----

  _pads() {
    try { return [...(navigator.getGamepads?.() || [])].filter((p) => p && p.connected); } catch { return []; }
  }

  _watchPad() {
    if (this._pad.raf) return;
    const tick = () => {
      this._pad.raf = this._pads().length ? requestAnimationFrame(tick) : 0;
      if (!this._enabled) this._pollPad();              // while flying, sample() reads it with less delay
    };
    this._pad.raf = requestAnimationFrame(tick);
  }

  _pollPad() {
    const s = this._pad;
    if (!s.raf) return;
    const pad = this._pads()[0];
    if (!pad) { s.x = s.y = 0; this._boost.delete('pad'); return; }
    const down = (i) => !!pad.buttons[i]?.pressed;

    // Radial dead zone, rescaled so motion starts from zero, then a soft curve for small corrections.
    const rx = pad.axes[0] || 0, ry = pad.axes[1] || 0, len = Math.hypot(rx, ry);
    const g = len > DEADZONE ? Math.pow(Math.min(1, (len - DEADZONE) / (0.95 - DEADZONE)), 1.35) / len : 0;
    let x = rx * g, y = -ry * g;
    if (down(14) || down(15)) x = down(15) - down(14);
    if (down(12) || down(13)) y = down(12) - down(13);
    s.x = clamp(x, -1, 1); s.y = clamp(y, -1, 1);

    const edge = (i) => down(i) && !s.prev[i];
    const pressed = pad.buttons.some((b, i) => b.pressed && !s.prev[i]);
    if (pressed) this._press('pad');
    // A worn stick rests off centre: only one that moves takes over from the mouse.
    if (len < DEADZONE / 2) s.rx = s.ry = 0;
    if (pressed || (g > 0 && Math.hypot(rx - s.rx, ry - s.ry) > 0.12)) { s.rx = rx; s.ry = ry; this._use('pad'); }

    if (edge(9)) announce('arccommand', 'pause');
    if (this._enabled) {
      if (edge(0)) this._flip();
      for (const [i, dir] of [[4, 1], [5, -1]]) {
        if (edge(i)) this._turnStart('pad' + i, dir);
        else if (!down(i)) this._turn.delete('pad' + i);
      }
      if (down(7) || pad.buttons[7]?.value > 0.3) this._boost.add('pad'); else this._boost.delete('pad');
    } else if (edge(0)) announce('arccommand', 'confirm');
    else if (edge(1)) announce('arccommand', 'back');
    s.prev = pad.buttons.map((b) => b.pressed);
  }
}
