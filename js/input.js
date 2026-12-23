// Controls: mouse, keyboard, touch and gamepad folded into one small input struct for the simulation.
// The device used last wins, and the hand-over is eased so the ship never jumps.
//
// Two window events let the interface follow along without knowing this class:
//   'arcdevice'  detail: 'mouse' | 'keys' | 'touch' | 'pad'   the device in use changed
//   'arccommand' detail: 'pause' | 'mute' | 'confirm' | 'back' keys and pad buttons that are not flying
import { BOUNDS, ROLL } from './config.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const announce = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }));

// The pointer reaches the edge of the course a little before the edge of the window.
const REACH = { x: 0.86, y: 0.8 };
const TOUCH_RATIO = 1.35;      // the ship moves this much further than the thumb
const MOUSE_WAKE = 8;          // px of travel before a bumped mouse takes over from the keys
const HANDOVER = 0.6;          // seconds over which a new pointer's offset melts away
const DEADZONE = 0.17;

const MOVE = {
  ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r',
  ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd',
};
const TURN = { KeyQ: 1, Comma: 1, KeyE: -1, Period: -1 };   // +1 is counter-clockwise

export class Input {
  constructor(canvas, { touchRoot } = {}) {
    this.canvas = canvas;
    this.touchRoot = touchRoot || document.getElementById('touch');
    this.device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
    this.out = { mode: 'point', px: 0, py: 0, ax: 0, ay: 0, rollHold: 0, tapL: false, tapR: false, flip: false };
    this._enabled = false;
    this._any = [];
    this._held = new Set();                       // direction keys that are down: 'l', 'r', 'u', 'd'
    this._ship = { x: 0, y: 0 };                  // last known ship position, for hand-overs
    this._pt = { x: 0, y: 0, ox: 0, oy: 0, still: 0 };   // wanted position, the offset still to melt,
                                                  // and px the mouse must travel before it melts
    this._drag = null;                            // steering finger: { id, x, y }
    this._turn = new Map();                       // what is holding a turn: key or pointer -> { dir, t }
    this._queue = { l: 0, r: 0, flip: 0 };        // one-shots waiting for the next sample
    this._wake = 0; this._wakeAt = 0; this._wheel = 0; this._wheelAt = this._wheelLast = 0;
    this._key = { x: { dir: 0, t: 0 }, y: { dir: 0, t: 0 } };
    this._pad = { x: 0, y: 0, rx: 0, ry: 0, prev: [], raf: 0 };
    this._mx = this._my = NaN;                    // last mouse position, in px
    this._stale = true;                           // the wanted position means nothing until the next sample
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
  }

  // cb({device}) runs inside every press, which is where a browser lets sound start.
  onAny(cb) { this._any.push(cb); }

  // Let go of everything, but stay where we are.
  release() {
    this._held.clear(); this._turn.clear();
    this._queue.l = this._queue.r = this._queue.flip = 0;
    this._drag = null; this._pad.x = this._pad.y = 0;
    this.touchRoot?.querySelectorAll('.down').forEach((b) => b.classList.remove('down'));
  }

  // For a new run or after a pause: also stop asking for the old position. The next sample
  // knows where the ship really is.
  reset() { this.release(); this._stale = true; }

  // Hold the ship where it is. A mouse that was just used on a menu button only takes over
  // once it moves again, and then gently.
  _anchor() {
    const p = this._pt, s = this._ship;
    this._stale = false;
    if (this.device === 'mouse') { p.ox = s.x - p.x; p.oy = s.y - p.y; p.still = 10; }
    else { p.x = s.x; p.y = s.y; p.ox = p.oy = 0; }
  }

  sample(dt, sim) {
    const o = this.out, p = this._pt, q = this._queue;
    if (sim?.ship) { this._ship.x = sim.ship.x; this._ship.y = sim.ship.y; }
    if (this._stale) this._anchor();
    this._pollPad();

    if (p.still <= 0) { const melt = Math.exp(-dt / (HANDOVER / 3)); p.ox *= melt; p.oy *= melt; }

    const has = (k) => (this._held.has(k) ? 1 : 0);
    const kx = this._soft('x', has('r') - has('l'), dt), ky = this._soft('y', has('u') - has('d'), dt);
    if (this.device === 'keys') { o.mode = 'stick'; o.ax = kx; o.ay = ky; }
    else if (this.device === 'pad') { o.mode = 'stick'; o.ax = this._pad.x; o.ay = this._pad.y; }
    else { o.mode = 'point'; o.ax = o.ay = 0; }
    o.px = clamp(p.x + p.ox, -BOUNDS.x, BOUNDS.x);
    o.py = clamp(p.y + p.oy, -BOUNDS.y, BOUNDS.y);

    // A press turns one detent at once; only a longer hold becomes a spin.
    o.rollHold = 0;
    for (const h of this._turn.values()) { h.t += dt; if (h.t > ROLL.holdDelay) o.rollHold = h.dir; }

    // One of each per sample, so two quick taps between frames are both flown.
    o.tapL = q.l > 0; o.tapR = q.r > 0; o.flip = q.flip > 0;
    if (o.tapL) q.l--; if (o.tapR) q.r--; if (o.flip) q.flip--;
    return o;
  }

  // A key is all or nothing. Starting at 40% and filling up over a fifth of a second makes a tap a small correction.
  _soft(axis, dir, dt) {
    const k = this._key[axis];
    if (dir !== k.dir) { k.dir = dir; k.t = 0; } else k.t += dt;
    return dir * Math.min(1, 0.4 + 0.6 * k.t / 0.22);
  }

  // ---- devices ----

  _use(device) {
    if (device === this.device) return;
    this.device = device;
    if (device === 'touch') this._anchor();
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

  // Window position to course position. Very wide windows use a centred 16:9 area, so the
  // mouse never has to cross half a metre of desk.
  _aim(cx, cy) {
    const w = innerWidth, h = innerHeight, rw = Math.min(w, h * 16 / 9);
    return {
      x: clamp((cx - w / 2) / (rw / 2) / REACH.x, -1, 1) * BOUNDS.x,
      y: clamp((h / 2 - cy) / (h / 2) / REACH.y, -1, 1) * BOUNDS.y,
    };
  }

  _mouse(e) {
    const p = this._pt, a = this._aim(e.clientX, e.clientY);
    const moved = Math.hypot(e.clientX - this._mx || 0, e.clientY - this._my || 0);
    this._mx = e.clientX; this._my = e.clientY;
    let fresh = false;
    if (this.device !== 'mouse') {
      if (this._enabled) {
        // Someone flying on the keys who clicks to flip, or knocks the desk, is still flying on the keys.
        const now = performance.now();
        this._wake = now - this._wakeAt > 400 ? moved : this._wake + moved;
        this._wakeAt = now;
        if (this._held.size) this._wake = 0;
        if (this._wake < MOUSE_WAKE) return;
      }
      this._use('mouse');
      fresh = true;
    }
    p.x = a.x; p.y = a.y;
    if (fresh) { this._anchor(); p.still = 0; }
    else if (p.still > 0) {
      p.still -= moved;
      p.ox = this._ship.x - p.x; p.oy = this._ship.y - p.y;
    }
  }

  _dragMove(e) {
    // Metres per pixel follow the short side of the screen, so a thumb travels the same in both orientations.
    const span = clamp(Math.min(innerWidth, innerHeight) * 1.15, 320, 520);
    const k = TOUCH_RATIO * 2 * BOUNDS.x / span, d = this._drag, p = this._pt;
    // Clamp as we go: turning back at the edge answers at once.
    p.x = clamp(p.x + (e.clientX - d.x) * k, -BOUNDS.x, BOUNDS.x);
    p.y = clamp(p.y - (e.clientY - d.y) * k, -BOUNDS.y, BOUNDS.y);
    d.x = e.clientX; d.y = e.clientY;
  }

  _bind() {
    const on = (t, type, fn, opt) => t.addEventListener(type, fn, opt);
    const control = (e) => e.target.closest?.('button, a, dialog, input, [data-turn], [data-flip]');

    on(window, 'pointerdown', (e) => {
      const touch = e.pointerType === 'touch';
      this._press(touch ? 'touch' : 'mouse');
      if (touch) this._use('touch');
      else if (!control(e)) this._mouse(e);
      if (!this._enabled || control(e)) return;
      window.focus();                                   // inside a frame the keys need this
      if (touch) { if (!this._drag) this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; }
      else if (e.button === 0 && performance.now() - this._since > 300) this._flip();   // not the second half of a double click on Launch
    });
    on(window, 'pointermove', (e) => {
      if (e.pointerType !== 'touch') { this._mouse(e); return; }
      // Lift the steering thumb and any other finger already down carries on from here.
      if (!this._drag && this._enabled && !control(e)) this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      if (this._drag?.id === e.pointerId) this._dragMove(e);
    });
    const end = (e) => {
      if (this._drag?.id === e.pointerId) this._drag = null;
      this._endButton(e.pointerId);
    };
    on(window, 'pointerup', (e) => { this._press(e.pointerType === 'touch' ? 'touch' : 'mouse'); end(e); });
    on(window, 'pointercancel', end);
    on(window, 'lostpointercapture', end);

    this.touchRoot?.querySelectorAll('[data-flip], [data-turn]').forEach((b) => {
      on(b, 'pointerdown', (e) => {
        if (!this._enabled) return;
        e.preventDefault();
        b.classList.add('down'); b._pid = e.pointerId;
        try { b.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer has nothing to capture */ }
        if ('flip' in b.dataset) this._flip(); else this._turnStart(e.pointerId, +b.dataset.turn);
      });
    });

    on(window, 'wheel', (e) => {
      if (!this._enabled) return;
      e.preventDefault();
      // A mouse wheel sends one big step, a trackpad a stream of small ones: both should give single turns.
      const now = performance.now();
      if (now - this._wheelLast > 260) this._wheel = 0;
      this._wheelLast = now;
      const px = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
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
      if (MOVE[e.code]) this._held.delete(MOVE[e.code]);
      // macOS sends no keyup for keys released while Cmd is down.
      if (e.key === 'Meta') this.release();
    });

    on(window, 'blur', () => this.release());
    on(document, 'visibilitychange', () => { if (document.hidden) this.release(); });

    // Touch browsers: no scrolling, pinch, text selection or long-press menu while flying.
    const still = (e) => { if (this._enabled && !control(e) && e.cancelable) e.preventDefault(); };
    on(document, 'touchstart', still, { passive: false });
    on(document, 'touchmove', still, { passive: false });
    on(document, 'contextmenu', (e) => { if (this._enabled) e.preventDefault(); });
    for (const t of ['gesturestart', 'gesturechange', 'dblclick']) on(document, t, (e) => e.preventDefault(), { passive: false });

    // A pad has no events, so watch it only while one is plugged in.
    on(window, 'gamepadconnected', () => this._watchPad());
    if (this._pads().length) this._watchPad();
  }

  _endButton(id) {
    this._turn.delete(id);
    this.touchRoot?.querySelectorAll('.down').forEach((b) => { if (b._pid === id) b.classList.remove('down'); });
  }

  _keyDown(e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.target.matches?.('input')) return;
    // Letters go by what is printed on the key, except on keyboards without Latin letters.
    const key = e.key > '\x7f' ? e.code.replace('Key', '').toLowerCase() : (e.key || '').toLowerCase();
    if (!e.repeat) this._press('keys');

    if (!e.repeat && (key === 'escape' || key === 'p')) { announce('arccommand', 'pause'); return; }
    if (!e.repeat && key === 'm') { announce('arccommand', 'mute'); return; }
    if (!this._enabled) return;

    const move = MOVE[e.code], turn = TURN[e.code], flip = e.code === 'Space';
    if (!move && !turn && !flip) return;
    e.preventDefault();                                 // no page scroll, no button press from Space
    if (e.repeat) return;
    if (move) { this._use('keys'); this._held.add(move); }
    else if (flip) this._flip();                        // Q, E and Space also go with the mouse: no switch
    else this._turnStart(e.code, turn);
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
    if (!pad) { s.x = s.y = 0; return; }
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
      for (const [i, dir] of [[4, 1], [6, 1], [5, -1], [7, -1]]) {
        if (edge(i)) this._turnStart('pad' + i, dir);
        else if (!down(i)) this._turn.delete('pad' + i);
      }
    } else if (edge(0)) announce('arccommand', 'confirm');
    else if (edge(1)) announce('arccommand', 'back');
    s.prev = pad.buttons.map((b) => b.pressed);
  }
}
