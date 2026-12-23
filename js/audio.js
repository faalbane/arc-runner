// All sound for Arc Runner, synthesised with Web Audio: a generative score, the engine and the effects.
// Signal flow: instruments -> buses -> music low-pass -> glue compressor -> limiter -> ceiling -> speakers.
// The score runs on a look-ahead scheduler: tick() books every note that falls in the next LOOKAHEAD seconds.
import { sectorInfo } from './sectors.js';
import { Rng } from './rng.js';

const LOOKAHEAD = 0.2;      // seconds; long enough to ride out a slow frame
const STREAK_GAP = 7;       // seconds without a thread before the chime climbs from the bottom again
const MASTER = 0.57;        // trim into the compressors: sets how loud the whole game is
const OPEN = 18000;         // music low-pass when nothing is muffling it

// ---------------------------------------------------------------- score data

const SCALES = {
  minor: { steps: [0, 2, 3, 5, 7, 8, 10], penta: [0, 2, 3, 4, 6] },
  dorian: { steps: [0, 2, 3, 5, 7, 9, 10], penta: [0, 2, 3, 4, 6] },
  phrygian: { steps: [0, 1, 3, 5, 7, 8, 10], penta: [0, 2, 3, 4, 6] },
  lydian: { steps: [0, 2, 4, 6, 7, 9, 11], penta: [0, 1, 2, 4, 5] },
};

// How each sector plays. A pattern is one bar of 16 steps. Digits are how hard to hit, except in `arp`
// (which chord tone) and `oct` (scale steps above the chord root). '.' is a rest.
// prog: two 8-bar chord progressions, as scale degrees, one chord per bar.
const STYLES = {
  intake: {
    prog: [[0, 0, 5, 5, 2, 2, 6, 4], [0, 0, 3, 3, 5, 5, 6, 6]],
    kick: '9...9...9...9...', snare: '....6.......7...', hat: '..7.3.7...7.3.72', metal: '................',
    bass: '9.59.59.9.59.59.', oct: '0.00.00.0.00.70.', hold: 0.55,
    arp: ['0..3..1.4..2..5.', '0.3.5..3.1.4..2.'], voice: 'pluck', choir: 0.25, drive: 1,
  },
  spine: {
    prog: [[0, 0, 3, 3, 0, 0, 6, 3], [2, 2, 3, 3, 0, 0, 6, 6]],
    kick: '9.....6...8.....', snare: '........8......2', hat: '6.3.6.3.6.3.6.33', metal: '..............4.',
    bass: '9.669.669.669.76', oct: '0.000.700.000.47', hold: 0.5,
    arp: ['0..2..4..2..3.1.', '4..2..0..3..5.3.'], voice: 'pluck', choir: 0.4, drive: 1.1,
  },
  foundry: {
    prog: [[0, 0, 1, 1, 0, 0, 6, 1], [3, 3, 1, 1, 0, 0, 1, 1]],
    kick: '9..8..9...8.9...', snare: '....8.......8..4', hat: '..5...5...5...5.', metal: '..5..3....6..3..',
    bass: '99.89.98.99.8.98', oct: '00.00.70.00.0.40', hold: 0.45,
    arp: ['0.0...3...0.4...', '0...3.0...2...4.'], voice: 'pluck', choir: 0.15, drive: 1.7,
  },
  archive: {
    prog: [[0, 0, 1, 1, 5, 5, 1, 4], [5, 5, 1, 1, 0, 0, 4, 1]],
    kick: '8.......8..5....', snare: '....4.......5...', hat: '..4.4...4.4...42', metal: '................',
    bass: '9.....6.8.....5.', oct: '0.....0.0.....4.', hold: 0.85,
    arp: ['02.4.53.46.5.32.', '4.25.36.24.5.31.'], voice: 'glass', choir: 0.7, drive: 0.6,
  },
  breach: {
    prog: [[0, 0, 5, 5, 3, 3, 6, 6], [5, 5, 6, 6, 0, 0, 2, 4]],
    kick: '9.....8...9.....', snare: '....8.......8.3.', hat: '6.4.6.4.6.4.6.44', metal: '................',
    bass: '9.7.9.7.9.7.9.7.', oct: '0.0.0.0.0.0.7.4.', hold: 0.7,
    arp: ['4...2...5...3...', '5..3..4..2..6.4.'], voice: 'glass', choir: 0.55, drive: 1,
  },
  heart: {
    prog: [[5, 6, 0, 0, 5, 6, 2, 4], [0, 0, 5, 5, 3, 3, 6, 6]],
    kick: '9...9...9...9.6.', snare: '....8..3....8.3.', hat: '6.8.6.8.6.8.6.85', metal: '...........4....',
    bass: '9.899.899.899.89', oct: '0.070.000.070.47', hold: 0.5,
    arp: ['0254325402543245', '4.5243.54.52432.'], voice: 'pluck', choir: 0.5, drive: 1.3,
  },
};

// The Arc theme, one melody for the whole game: [step, length in steps, scale degree] over 8 bars.
// Notes that start a bar bend to the nearest chord tone, so it fits every sector's harmony.
const THEME = [
  [0, 6, 4], [6, 6, 7], [12, 4, 6], [16, 14, 4], [32, 6, 2], [38, 6, 3], [44, 4, 4], [48, 14, 1],
  [64, 6, 4], [70, 6, 7], [76, 4, 8], [80, 14, 9], [96, 6, 8], [102, 6, 7], [108, 4, 6], [112, 14, 7],
];
const TITLE = { bpm: 72, prog: [0, 0, 5, 5, 2, 2, 6, 4] };

// The music level at which each layer joins. The level rises by one every four bars, and with speed.
const JOINS = { kick: 0.5, arp: 1, snare: 1.5, metal: 1.5, hatFull: 2 };

// Bus: [level, reverb send, delay send, part of the music?]
const BUSES = {
  pad: [0.4, 0.4, 0, true], bass: [0.12, 0, 0, true], arp: [0.85, 0.3, 0.5, true], lead: [0.5, 0.55, 0.4, true],
  drums: [0.32, 0.08, 0, true], drone: [0.13, 0.15, 0, true],
  engine: [0.56, 0.05, 0, false], fx: [0.5, 0.14, 0, false], fxWide: [0.5, 0.5, 0.3, false],
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const mod = (a, n) => ((a % n) + n) % n;
const hit = (pattern, step) => { const c = pattern.charCodeAt(step) - 48; return c >= 0 && c <= 9 ? c / 9 : 0; };
// Puts a note into the octave that starts at `low`, keeping its pitch class.
const intoOctave = (midi, low) => low + mod(midi - low, 12);

// ---------------------------------------------------------------- rendered one-shots
// Drums and debris are computed once into buffers: richer than live oscillators, and nearly free to play.

const rnd = () => Math.random() * 2 - 1;
const decay = (t, tau) => Math.exp(-t / tau);
const HAT = [3353, 4019, 5113, 6247, 7411, 8941];
const ANVIL = [317, 511, 823, 1217, 1783, 2531, 3709];

const RENDER = {
  noise: { len: 4, ch: 2, fn(out) { for (let i = 0; i < out.length; i++) out[i] = rnd() * 0.5; } },
  kick: { len: 0.5, ch: 1, fn(out, sr) {
    let ph = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / sr;
      ph += 2 * Math.PI * (53 + 130 * decay(t, 0.03) + 900 * decay(t, 0.004)) / sr;
      out[i] = Math.tanh(2.1 * Math.sin(ph) * decay(t, 0.15)) * 0.85 + rnd() * decay(t, 0.003) * 0.25;
    }
  } },
  snare: { len: 0.45, ch: 2, fn(out, sr) {
    let lp = 0, hp = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / sr, n = rnd();
      lp += 0.55 * (n - lp); hp += 0.09 * (lp - hp);
      const body = Math.sin(2 * Math.PI * (186 * t - 0.6 * decay(t, 0.02))) * decay(t, 0.055);
      out[i] = (lp - hp) * (0.75 * decay(t, 0.07) + 0.2 * decay(t, 0.16)) + body * 0.5;
    }
  } },
  hat: { len: 0.09, ch: 1, fn: (out, sr) => metallic(out, sr, 0.016) },
  openHat: { len: 0.4, ch: 2, fn: (out, sr) => metallic(out, sr, 0.09) },
  cymbal: { len: 2.4, ch: 2, fn: (out, sr) => metallic(out, sr, 0.55) },
  anvil: { len: 0.9, ch: 1, fn(out, sr) {
    for (let k = 0; k < ANVIL.length; k++) ring(out, 0, ANVIL[k], 0.24 / (1 + k * 0.6), 0.2, sr);
    for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] + (i < 1500 ? rnd() * decay(i / sr, 0.004) * 0.6 : 0));
  } },
  // A hull-sized impact: cracking noise that darkens as it dies, over a falling sub.
  boom: { len: 3.2, ch: 2, fn(out, sr) {
    const fall = (tau) => Math.exp(-1 / (tau * sr)), dc = fall(0.13), df = fall(0.15), da = fall(0.12), db = fall(0.7), ds = fall(0.55);
    let lp = 0, lp2 = 0, ph = 0, c = 0.6, f = 60, a = 1.6, b = 2.6, sub = 0.6;
    for (let i = 0; i < out.length; i++) {
      lp += (0.02 + c) * (rnd() - lp); lp2 += (0.02 + c) * (lp - lp2);
      ph += 2 * Math.PI * (38 + f) / sr;
      out[i] = Math.tanh(1.5 * (lp2 * (a + b) + Math.sin(ph) * sub)) * 0.8;
      c *= dc; f *= df; a *= da; b *= db; sub *= ds;
    }
  } },
  // Torn metal and plates landing at random for three seconds, thinning out.
  debris: { len: 3.4, ch: 2, fn(out, sr) {
    for (let k = 0; k < 46; k++) {
      const at = 2.9 * Math.random() ** 1.9, size = Math.random(), f = 260 + 3600 * (1 - size) ** 2;
      const tau = 0.03 + 0.09 * size, amp = (0.12 + 0.3 * size) * (1 - at / 4) * Math.random();
      const from = Math.floor(at * sr), n = Math.min(out.length - from, Math.floor(0.05 * sr));
      ring(out, from, f, tau, amp * 0.5, sr); ring(out, from, f * 1.73, tau * 0.8, amp * 0.3, sr);
      for (let i = 0; i < n; i++) out[from + i] += rnd() * decay(i / sr, 0.011) * amp;
    }
  } },
  // Electric crackle: random sparks, each a very short ringing click.
  crackle: { len: 1.1, ch: 2, fn(out, sr) {
    let pos = 0, vel = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / sr;
      if (Math.random() < (90 * decay(t, 0.4) + 6) / sr) vel += rnd() * 1.6;
      vel += -0.16 * pos - 0.12 * vel; pos += vel;        // damped spring near 3 kHz
      out[i] = Math.tanh(pos * 1.4) * decay(t, 0.5);
    }
  } },
  // The Arc's own echo: a few hard early reflections, then a long tail whose top end dies first.
  space: { len: 3.6, ch: 2, fn(out, sr, ch) {
    const pre = Math.floor(0.028 * sr); let lp = 0, hp = 0;
    for (let i = pre; i < out.length; i++) {
      const t = (i - pre) / sr;
      lp += (0.06 + 0.5 * decay(t, 0.55)) * (rnd() - lp); hp += 0.02 * (lp - hp);
      out[i] = (lp - hp) * (1 - decay(t, 0.05)) * decay(t, 0.62) * (1 + 0.6 * t) * Math.min(1, 3.6 - t);
    }
    for (let k = 1; k < 7; k++) out[Math.floor((0.017 * k * k ** 0.45 + ch * 0.0043 * k) * sr)] += (k % 2 ? 0.5 : -0.5) / k;
  } },
};

// Adds a struck tone, a decaying sine, without calling sin() for every sample.
function ring(out, from, f, tau, amp, sr) {
  const r = Math.exp(-1 / (tau * sr)), w = 2 * Math.PI * f / sr, c = 2 * r * Math.cos(w), rr = r * r;
  const end = Math.min(out.length, from + Math.floor(tau * 7 * sr));
  for (let i = from, y1 = -amp * Math.sin(w) / r, y2 = -amp * Math.sin(2 * w) / rr; i < end; i++) { const y = c * y1 - rr * y2; out[i] += y; y2 = y1; y1 = y; }
}

// Noise and six clashing square waves with the lows removed: only the sizzle is left.
function metallic(out, sr, tau) {
  const ph = new Float64Array(HAT.length), inc = HAT.map((f) => f / sr), fall = Math.exp(-1 / (tau * sr));
  for (let i = 0, a = 0, b = 0, e = 0.4; i < out.length; i++, e *= fall) {
    let v = rnd() * 1.6;
    for (let k = 0; k < 6; k++) { ph[k] += inc[k]; if (ph[k] > 1) ph[k] -= 1; v += ph[k] < 0.5 ? 0.22 : -0.22; }
    a += 0.6 * (v - a); b += 0.6 * (a - b);
    out[i] = (v - b) * e;
  }
}

function render(name, sr) {
  const { len, ch, fn } = RENDER[name], n = Math.ceil(len * sr);
  const b = new AudioBuffer({ length: n, numberOfChannels: ch, sampleRate: sr });
  for (let c = 0; c < ch; c++) {
    const d = b.getChannelData(c); fn(d, sr, c);
    if (name !== 'noise') for (let i = 0; i < 400; i++) d[n - 1 - i] *= i / 400;    // never end on a step
  }
  return b;
}

// ---------------------------------------------------------------- engine

export class AudioEngine {
  // Tests pass an OfflineAudioContext and call tick() themselves; the game passes nothing.
  constructor({ context = null, destination = null } = {}) {
    this.ctx = null;
    this.muted = false;
    this.mode = null;           // null | 'title' | 'run' | 'ending'
    this.dead = false;
    this.onNote = null;         // test hook: (layer, midi, time)
    this._offline = !!context;
    this._paused = false; this._hidden = false;
    this._timer = 0;
    this._live = new Set();     // sounding music voices, so a scene change can fade them
    this._last = {};            // time of the last effect of each kind
    this._load = 0; this._loadT = 0;
    this._speed = 0; this._arc = 0; this._turn = 0; this._height = null; this._align = 1; this._acc = 0;
    this._takes = 0;            // runs so far: retries open with a different progression
    this._streak = 0; this._threadT = -99; this._cellRun = 0; this._cellT = -99;
    this._buffers = {};
    if (context) this._build(context, destination ?? context.destination);
    else this._prepare(Object.keys(RENDER));
  }

  // ---- lifecycle

  // Renders the drums and impacts one at a time while the page loads, so the first click does not stall.
  _prepare(names) {
    if (!names.length || this.ctx || typeof AudioBuffer !== 'function') return;
    this._buffers[names[0]] ??= render(names[0], 48000);
    setTimeout(() => this._prepare(names.slice(1)), 30);
  }

  // Call inside a user gesture. Safe to call again at any time; resolves true once sound is running.
  async unlock() {
    if (this._offline) return true;
    if (!this.ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return false;
      const ctx = new AC({ latencyHint: 'interactive' });
      // Older iOS only opens the output once something has been played inside the gesture.
      const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0);
      ctx.resume?.()?.catch?.(() => {});
      this._build(ctx, ctx.destination);
      this._watchPage();
      if (this.mode === 'title') this.title();
      else if (this.mode === 'run') this.startRun(this._sector);
    }
    if (this.ctx.state === 'running' && this._timer) return true;
    this._applyState();
    // resume() never settles in some browsers when the gesture did not count, so do not wait for it for ever.
    for (let i = 0; i < 20 && this.ctx.state !== 'running'; i++) await new Promise((r) => setTimeout(r, 25));
    return this.ctx.state === 'running';
  }

  suspend() { this._paused = true; this._applyState(); }
  resume() { this._paused = false; this._applyState(); }

  setMuted(b) {
    this.muted = !!b;
    if (this.ctx) this._to(this._mute.gain, this.muted ? 0 : 1, 0.02);
  }

  _watchPage() {
    document.addEventListener('visibilitychange', () => { this._hidden = document.hidden; this._applyState(); });
    // A phone call or a tab switch can leave the context "interrupted" until the next touch. Any gesture revives it.
    const revive = () => { if (!this._paused && !this._hidden && this.ctx.state !== 'running') this._applyState(); };
    for (const ev of ['pointerup', 'touchend', 'keydown', 'click']) addEventListener(ev, revive, { passive: true, capture: true });
  }

  _applyState() {
    const ctx = this.ctx;
    if (!ctx || this._offline) return;
    if (!this._paused && !this._hidden) {
      ctx.resume?.()?.catch?.(() => {});
      this._to(this._gate.gain, 1, 0.03);
      if (!this._timer) this._timer = setInterval(() => this.tick(), 25);
      return;
    }
    clearInterval(this._timer); this._timer = 0;
    this._to(this._gate.gain, 0, 0.015);                  // a short fade, so the cut does not click
    setTimeout(() => { if (this._paused || this._hidden) ctx.suspend?.()?.catch?.(() => {}); }, 80);
  }

  // ---- graph

  _to(param, value, tau, t = this.ctx.currentTime) { param.setTargetAtTime(value, t, tau); }
  _gain(v, ...to) { const g = this.ctx.createGain(); g.gain.value = v; for (const n of to) g.connect(n); return g; }
  _filter(type, f, q, ...to) {
    const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q;
    // Sweeps update every 128 samples, not every sample: inaudible, and far cheaper on a phone.
    for (const param of [b.frequency, b.detune]) if (param.automationRate) param.automationRate = 'k-rate';
    for (const n of to) b.connect(n); return b;
  }
  _pan(v, ...to) { const p = this.ctx.createStereoPanner(); p.pan.value = v; for (const n of to) p.connect(n); return p; }
  _osc(type, f, detune, ...to) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune;
    for (const n of to) o.connect(n); return o;
  }
  _source(name, rate, ...to) {
    const s = this.ctx.createBufferSource(); s.buffer = this._buffers[name]; s.playbackRate.value = rate;
    for (const n of to) s.connect(n); return s;
  }
  _shaper(fn, ...to) {
    const w = this.ctx.createWaveShaper(), c = new Float32Array(2049);
    for (let i = 0; i < c.length; i++) c[i] = fn(i / 1024 - 1);
    w.curve = c; for (const n of to) w.connect(n); return w;
  }
  _comp(threshold, knee, ratio, attack, release, to) {
    const c = this.ctx.createDynamicsCompressor();
    c.threshold.value = threshold; c.knee.value = knee; c.ratio.value = ratio; c.attack.value = attack; c.release.value = release;
    c.connect(to); return c;
  }

  _build(ctx, destination) {
    this.ctx = ctx;
    for (const name of Object.keys(RENDER)) this._buffers[name] ??= render(name, ctx.sampleRate);
    // An echo has to match the output rate exactly; every other sound may differ.
    if (this._buffers.space.sampleRate !== ctx.sampleRate) this._buffers.space = render('space', ctx.sampleRate);

    // Master. The last shaper is a hard promise: nothing leaves above -1.7 dBFS, whatever the mix does.
    this._mute = this._gain(this.muted ? 0 : 1, destination);
    this._gate = this._gain(1, this._mute);
    const ceiling = this._shaper((x) => { const a = Math.abs(x * 2); return Math.sign(x) * (a < 0.64 ? a : 0.64 + 0.18 * Math.tanh((a - 0.64) / 0.18)); }, this._gate);
    ceiling.oversample = '2x';
    const limiter = this._comp(-7, 3, 20, 0.002, 0.12, this._gain(0.5, ceiling));
    const glue = this._comp(-20, 14, 2.5, 0.012, 0.22, limiter);
    // Small speakers cannot use the deepest octave and it eats headroom, so trade some of it for air.
    const air = this._filter('highshelf', 5200, 0, this._gain(MASTER, glue)), deep = this._filter('lowshelf', 60, 0, air);
    air.gain.value = 3; deep.gain.value = -3.5;
    this._master = this._filter('highpass', 27, 0.7, deep);

    // Shared space: one large reverb and a ping-pong delay in time with the music.
    const reverb = ctx.createConvolver(); reverb.buffer = this._buffers.space; reverb.connect(this._gain(0.9, this._master));
    this._reverbIn = this._filter('highpass', 190, 0.5, reverb);
    this._duckAll = this._gain(1, this._master);          // big effects push the whole score down for a moment
    this._music = this._gain(0, this._duckAll);
    this._musicLP = this._filter('lowpass', OPEN, 0.5, this._music);
    this._sendLP = this._filter('lowpass', OPEN, 0.5, this._reverbIn);   // the music's reverb is muffled with it
    this._delayWet = this._gain(0.55, this._musicLP, this._sendLP);
    const l = ctx.createDelay(1), r = ctx.createDelay(1);
    const again = [this._gain(0.46), this._gain(0.46)];
    const tone = this._filter('bandpass', 1500, 0.35, l);                // each repeat gets thinner and darker
    l.connect(this._pan(-0.75, this._delayWet)); l.connect(again[0]); again[0].connect(r);
    r.connect(this._pan(0.75, this._delayWet)); r.connect(again[1]); again[1].connect(tone);
    this._delays = [l, r]; this._delayIn = tone;

    this.buses = {};
    for (const [name, [level, rev, del, music]] of Object.entries(BUSES)) {
      const b = this._gain(level, music ? this._musicLP : this._master);
      b.connect(this._gain(rev, music ? this._sendLP : this._reverbIn));
      if (del) b.connect(this._gain(del, this._delayIn));
      this.buses[name] = b;
    }
    this._ducks = { pad: this._gain(1, this.buses.pad), bass: this._gain(1, this.buses.bass), arp: this._gain(1, this.buses.arp) };

    this._buildInstruments();
    this._buildEngine();
    this._setKey(0, ctx.currentTime);
  }

  // Parts that never stop: pad filter, the one-voice bass, the drone. They cost no allocation per note.
  _buildInstruments() {
    const lfo = (f, depth, param) => { const g = this._gain(depth); this._osc('sine', f, 0, g).start(); g.connect(param); };
    const pad2 = this._filter('lowpass', 900, 0.4, this._ducks.pad);
    this._padLP = [this._filter('lowpass', 900, 0.9, pad2), pad2];
    for (const f of this._padLP) lfo(0.07, 420, f.detune);
    // A throat-like pair of resonances: enough to make the pad sound sung.
    this._choir = this._gain(0, this._ducks.pad);
    this._padIn = this._gain(1, this._padLP[0], this._filter('bandpass', 640, 5, this._choir), this._filter('bandpass', 1120, 7, this._choir));

    const drive = this._shaper((x) => Math.tanh(2.4 * x) / 1.6, this._ducks.bass);
    const amp = this._gain(0, drive), sub = this._gain(0, this._ducks.bass);
    const lp2 = this._filter('lowpass', 300, 0.6, amp), lp = this._filter('lowpass', 300, 3.5, lp2);
    const oscs = [this._osc('sawtooth', 55, -6, lp), this._osc('sawtooth', 55, 7, lp), this._osc('sine', 55, 0, sub)];
    this._bass = { oscs, amp: amp.gain, sub: sub.gain, cut: [lp.frequency, lp2.frequency] };
    for (const o of this._bass.oscs) o.start();

    this._droneAmp = this._gain(0, this.buses.drone);
    const dlp = this._filter('lowpass', 260, 0.8, this._droneAmp); lfo(0.045, 900, dlp.detune);
    this._drone = [
      this._osc('sawtooth', 55, -4, this._gain(0.5, this._pan(-0.5, dlp))),
      this._osc('sawtooth', 55, 5, this._gain(0.5, this._pan(0.5, dlp))),
      this._osc('sine', 110, 0, this._gain(0.4, this._droneAmp)),
    ];
    for (const o of this._drone) o.start();
  }

  _buildEngine() {
    const out = this._pan(0, this.buses.engine), amp = this._gain(0, out);
    const drive = this._shaper((x) => Math.tanh(2 * x) / 1.5, this._filter('highpass', 85, 0.7, amp));
    const lp = this._filter('lowpass', 260, 3, drive);
    const oscs = [
      this._osc('sawtooth', 110, -9, this._gain(0.3, lp)),
      this._osc('sawtooth', 110, 11, this._gain(0.19, lp)),
      this._osc('square', 55, 0, this._gain(0.16, lp)),
    ];
    // Three cuts of the same noise: the rush of air, its hiss, and a turbine whine.
    const wash = this._gain(0, out), hiss = this._gain(0, out), whine = this._gain(0, out);
    const washBP = this._filter('bandpass', 400, 0.6, wash), hissHP = this._filter('highpass', 4200, 0.5, hiss);
    const whineBP = this._filter('bandpass', 1800, 22, whine);
    const noise = this._source('noise', 1, washBP, hissHP, whineBP); noise.loop = true; noise.start();
    // Turbine flutter: a fast shallow tremolo that quickens with speed.
    const flutterAmt = this._gain(0, amp.gain), flutter = this._osc('sine', 17, 0, flutterAmt); flutter.start();
    // The shield is heard for as long as it is up: a soft fifth above the engine.
    const shield = this._gain(0, this.buses.fx), shieldTrem = this._gain(0.5, shield);
    this._osc('sine', 6.5, 0, this._gain(0.25, shieldTrem.gain)).start();
    const hum = [this._osc('triangle', 220, -5, shieldTrem), this._osc('triangle', 330, 5, shieldTrem)];
    for (const o of [...oscs, ...hum]) o.start();
    this._engine = { oscs, lp, amp, out, wash, washBP, hiss, whine, whineBP, flutter, flutterAmt, shield, hum };
  }

  // ---- one-shot voices

  // Starts sources together and unplugs the whole voice when they end.
  // `amp` marks a music voice that _fadeVoices() may cut short.
  _start(srcs, nodes, t, end, amp = null) {
    const voice = { srcs, amp };
    for (const s of srcs) { if (s.buffer === this._buffers.noise) s.start(t, Math.random() * 2); else s.start(t); s.stop(end); }
    srcs[0].onended = () => { for (const n of srcs) n.disconnect(); for (const n of nodes) n.disconnect(); this._live.delete(voice); };
    if (amp) this._live.add(voice);
  }

  _fadeVoices(t, tau) {
    for (const v of this._live) {
      this._instead(v.amp, 0, tau, t);
      for (const s of v.srcs) s.stop(t + tau * 8);
    }
  }

  // A rendered sound from RENDER.
  _hit(name, t, gain, { rate = 1, pan = 0, out = this.buses.drums, tau = 0 } = {}) {
    const p = this._pan(pan, out), g = this._gain(gain, p), s = this._source(name, rate, g);
    const len = s.buffer.duration / rate;
    if (tau) this._to(g.gain, 0, tau, t);
    this._start([s], [g, p], t, t + (tau ? Math.min(len, tau * 8) : len));
  }

  // Filtered noise that swells and dies while the filter sweeps f[0] -> f[1] -> f[2]: air, wings, passing walls.
  _air(t, { f, q = 1, type = 'bandpass', gain, attack = 0.02, tau = 0.1, pan = [0, 0], out = this.buses.fx }) {
    const end = t + attack + tau * 7;
    const p = this._pan(pan[0], out), g = this._gain(0, p), b = this._filter(type, f[0], q, g), s = this._source('noise', 1, b);
    b.frequency.setValueAtTime(f[0], t); b.frequency.exponentialRampToValueAtTime(f[1], t + attack);
    b.frequency.exponentialRampToValueAtTime(f[2], t + attack + tau * 3);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + attack); this._to(g.gain, 0, tau, t + attack);
    if (pan[0] !== pan[1]) { p.pan.setValueAtTime(pan[0], t); p.pan.linearRampToValueAtTime(pan[1], t + attack + tau * 2); }
    this._start([s], [b, g, p], t, end);
  }

  // An oscillator that glides f0 -> f1: thumps, servos, swells.
  _tone(t, { wave = 'sine', f0, f1, glide, gain, attack = 0.005, tau, pan = 0, cut = 0, out = this.buses.fx, detune = 0 }) {
    const p = this._pan(pan, out), g = this._gain(0, p), nodes = [p, g];
    const into = cut ? this._filter('lowpass', cut, 0.8, g) : g; if (cut) nodes.push(into);
    const o = this._osc(wave, f0, detune, into);
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + glide);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + attack); this._to(g.gain, 0, tau, t + attack);
    this._start([o], nodes, t, t + attack + tau * 7);
  }

  // A two-operator FM bell. A low `ratio` and `index` give a soft electric piano, high ones give glass.
  _bell(t, midi, { gain, tau = 0.3, pan = 0, ratio = 3, index = 1.6, out, layer, music = false }) {
    const f = hz(midi), p = this._pan(pan, out), g = this._gain(0, p), depth = this._gain(0);
    const car = this._osc('sine', f, 0, g), op = this._osc('sine', f * ratio, 3, depth); depth.connect(car.frequency);
    depth.gain.setValueAtTime(f * index, t); this._to(depth.gain, f * index * 0.08, tau * 0.35, t);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.003); this._to(g.gain, 0, tau, t + 0.003);
    this._start([car, op], [depth, g, p], t, t + tau * 7, music ? g.gain : null);
    this.onNote?.(layer, midi, t);
  }

  // ---- score

  _setKey(n, t) {
    const { def, lap } = sectorInfo(n), m = def.mood;
    this._sector = n;
    this._style = STYLES[def.id] ?? STYLES.intake;
    this._key = { ...SCALES[m.scale] ?? SCALES.minor, root: m.root, bright: m.bright };
    this._tempo(Math.min(150, m.bpm + lap * 4), t);
    this._seq = new Rng('arc-music-' + n);
    // Everything that hums follows the key, so the engine and the shield are always in tune with the score.
    const low = intoOctave(m.root, 33);
    this._drone.forEach((o, i) => this._to(o.frequency, hz(low + (i === 2 ? 12 : 0)), 0.06, t));
    this._engine.hum.forEach((o, i) => this._to(o.frequency, hz(low + 24 + i * 7), 0.06, t));
    this._to(this._choir.gain, this._style.choir, 0.5, t);
  }

  _tempo(bpm, t) {
    this._stepDur = 15 / bpm;
    // Moving a delay line bends its pitch, so close it, move it, and open it again.
    const wet = this._delayWet.gain, shut = Math.max(0, t - 0.12);
    wet.cancelScheduledValues(shut); this._to(wet, 0, 0.02, shut); this._to(wet, 0.55, 0.1, t + this._stepDur * 3);
    for (const d of this._delays) d.delayTime.setValueAtTime(this._stepDur * 3, t);
  }

  // Scale degree to MIDI; degree 7 is the octave.
  _deg(d, base = this._key.root) { return base + this._key.steps[mod(d, 7)] + 12 * Math.floor(d / 7); }

  _penta(i, low) {
    const p = this._key.penta; return this._deg(p[mod(i, 5)] + 7 * Math.floor(i / 5), intoOctave(this._key.root, low));
  }

  startRun(n = 0) {
    this.dead = false; this._streak = 0; this._cellRun = 0;
    this._speed = 0; this._arc = 0; this._height = null;
    this._takes++;
    this._scene('run', n);
    if (!this.ctx) return;
    const t = this._next;
    // Ignition: a rush of air and a soft hit on the first beat.
    this._air(t - 0.05, { f: [180, 2600, 300], q: 0.7, gain: 0.32, attack: 0.5, tau: 0.35, out: this.buses.fxWide });
    this._hit('boom', t, 0.34, { out: this.buses.fxWide, tau: 0.5 });
  }

  title() { this.dead = false; this._scene('title', 0); if (this.ctx) this._tempo(TITLE.bpm, this._next); }

  _scene(mode, n) {
    this.mode = mode; this._sector = n; this._pending = null;
    this._paused = false; this._applyState();             // leaving the pause screen for home or a new run means sound again
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this._fadeVoices(now, 0.12);
    this._quietBass(now);
    this._next = now + 0.1; this._step = 0; this._bar = 0; this._sectorBar = 0; this._hops = 0;
    this._setKey(n, this._next);
    this._muffle(OPEN, 0.06, now);
    this._musicTo(mode === 'title' ? 1 : 0.76, 0.08, now);
    this._to(this._droneAmp.gain, mode === 'title' ? 0.3 : 0.16, 0.6, now);
  }

  // These drop whatever was already booked, so an old plan cannot undo them.
  _instead(param, v, tau, t) { param.cancelScheduledValues(t); this._to(param, v, tau, t); }
  _musicTo(v, tau, t) { this._instead(this._music.gain, v, tau, t); }
  _muffle(f, tau, t) { for (const p of [this._musicLP, this._sendLP]) this._instead(p.frequency, f, tau, t); }
  _quietBass(t) { for (const p of [this._bass.amp, this._bass.sub]) this._instead(p, 0, 0.03, t); }

  // The music fades with the wreck; effects already in the air are left to ring out.
  endRun() {
    if (this.mode !== 'run') return;
    this.mode = this.ctx ? 'ending' : null;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this._endAt = now + 5; this._pending = null;
    this._musicTo(0, 0.9, now); this._to(this._droneAmp.gain, 0, 0.8, now);
    this._engineOff(0.15);
  }

  // The new key lands on a bar line; until then a riser carries the tension.
  setSector(n) {
    if (this.mode !== 'run' || n === (this._pending?.n ?? this._sector)) return;
    if (!this.ctx) { this._sector = n; return; }
    if (this._pending) { this._pending.n = n; return; }
    const now = this.ctx.currentTime, bar = this._stepDur * 16;
    let at = this._next + mod(16 - this._step, 16) * this._stepDur;
    while (at < now + 0.95) at += bar;
    this._pending = { n, at };
    this._riser(now + 0.02, at, sectorInfo(n).def.mood);
  }

  _riser(t0, t1, mood) {
    const p = this._pan(0, this.buses.lead), g = this._gain(0, p);
    const f = this._filter('bandpass', 300, 0.9, g), s = this._source('noise', 1, f);
    f.frequency.setValueAtTime(300, t0); f.frequency.exponentialRampToValueAtTime(6500, t1);
    g.gain.setValueAtTime(0.004, t0); g.gain.exponentialRampToValueAtTime(0.7, t1 - 0.03); g.gain.linearRampToValueAtTime(0, t1 - 0.012);
    this._start([s], [f, g, p], t0, t1 + 0.01, g.gain);
    // Two saws climb two octaves and arrive on the new root.
    const top = hz(intoOctave(mood.root, 62)), a = this._gain(0, p), lp = this._filter('lowpass', 300, 2, a);
    const saws = [-12, 12].map((d) => this._osc('sawtooth', top / 4, d, lp));
    for (const o of saws) { o.frequency.setValueAtTime(top / 4, t0); o.frequency.exponentialRampToValueAtTime(top, t1); }
    lp.frequency.setValueAtTime(300, t0); lp.frequency.exponentialRampToValueAtTime(4200, t1);
    a.gain.setValueAtTime(0, t0); a.gain.linearRampToValueAtTime(0.15, t1 - 0.03); a.gain.linearRampToValueAtTime(0, t1 - 0.012);
    this._start(saws, [lp, a], t0, t1 + 0.02, a.gain);
  }

  // Books everything due soon. The game calls it from a timer; tests call it by hand.
  tick() {
    if (!this.ctx || !this.mode) return;
    const now = this.ctx.currentTime;
    if (this.mode === 'ending' && now > this._endAt) { this.mode = null; this._fadeVoices(now, 0.05); this._quietBass(now); return; }
    while (this._next < now + LOOKAHEAD) {
      // After a stall, keep the grid and the harmony but stay silent for the steps that were missed.
      if (this._step === 0) this._planBar(this._next);
      if (this._next >= now - 0.03) this._playStep(this._next);
      this._next += this._stepDur;
      if (++this._step === 16) { this._step = 0; this._bar++; }
    }
  }

  // Decides what the coming bar holds: a new sector's key, the chord, which layers play and how brightly.
  _planBar(t) {
    if (this._pending && t > this._pending.at - 0.01) {
      this._setKey(this._pending.n, t); this._pending = null; this._hops++;
      this._bar = this._sectorBar = this._bar + mod(-this._bar, 8);
      this._fadeVoices(t, 0.09);
      this._hit('boom', t, 0.5, { out: this.buses.fxWide, tau: 0.6 });
      this._hit('cymbal', t, 0.2);
    }
    if (this.dead || this.mode === 'ending') return;
    const title = this.mode === 'title', bar8 = this._bar % 8, phrase = Math.floor(this._bar / 8), b = this._key.bright;
    const prog = title ? TITLE.prog : this._style.prog[(phrase + this._takes) % 2];
    if (bar8 === 0 || prog[bar8] !== this._chord) {       // one long pad chord for as many bars as it lasts
      let bars = 1; while (bar8 + bars < 8 && prog[bar8 + bars] === prog[bar8]) bars++;
      this._chord = prog[bar8]; this._padEnd = t + bars * 16 * this._stepDur; this._padDue = true;
    }
    if (title) {
      for (const f of this._padLP) this._to(f.frequency, 1500, 1.5, t);
      // Slow gusts from somewhere deep in the hull.
      const pan = [this._seq.range(-0.8, 0.8), this._seq.range(-0.8, 0.8)];
      if (bar8 % 2 === 0) this._air(t, { f: [260, 1300, 380], q: 0.8, gain: 0.5, attack: 3.2, tau: 0.9, pan, out: this.buses.drone });
      return;
    }
    this._level = this._bar / 4 + this._speed * 3;
    this._energy = clamp(0.2 + this._bar / 48 + this._speed * 0.55, 0, 1);
    // The theme holds back for eight bars, except in every other sector, where it arrives with the new key.
    const early = this._hops > 0 && this._hops % 2 === 0 ? 1 : 0;
    this._leadOn = (Math.floor((this._bar - this._sectorBar) / 8) + early) % 2 === 1;
    this._arpLine = this._style.arp[(Math.floor(this._bar / 4) + this._takes) % 2];
    this._to(this._music.gain, 0.68 + 0.4 * this._energy, 1, t);     // the score itself swells as the run goes on
    for (const f of this._padLP) this._to(f.frequency, 560 + 2000 * b + 1700 * this._energy, 0.8, t);
  }

  _playStep(t) {
    if (this.dead || this.mode === 'ending') { this._deadStep(t); return; }
    if (this._padDue) { this._padDue = false; this._pad(t, this._chord, this._padEnd - t, this.mode === 'title' ? 0.055 : 0.05 + 0.012 * this._energy); }
    if (this.mode === 'title') this._titleStep(t); else this._runStep(t);
  }

  _runStep(t) {
    const st = this._style, step = this._step, bar8 = this._bar % 8, r = this._seq;
    const rising = !!this._pending;                       // waiting for the new sector: the drums step back
    const lv = this._level, fill = bar8 === 7 && step >= 8, d = this._stepDur;

    // Drums. The last half bar of every eight leaves a hole and a short roll, so the next one lands.
    if (lv >= JOINS.kick && !rising && !fill) { const v = hit(st.kick, step); if (v) this._kick(t, v); }
    if (lv >= JOINS.snare && !rising) {
      const v = fill ? (step >= 12 ? 0.4 + 0.12 * (step - 12) : 0) : hit(st.snare, step);
      if (v) this._hit('snare', t, v * 0.3, { rate: r.range(0.97, 1.03), pan: 0.05 });
    }
    if (rising) {                                         // a roll into the change, twice as fast for the last beat
      const left = Math.round((this._pending.at - t) / d);
      if (left <= 12 && (left <= 4 || left % 2 === 0)) this._hit('snare', t, 0.1 + 0.022 * (12 - left), { rate: 1.1 + 0.03 * (12 - left), tau: 0.05 });
    }
    if (lv >= JOINS.metal && !rising) {
      const v = hit(st.metal, step);
      if (v) this._hit('anvil', t, v * 0.16, { rate: r.pick([0.75, 1, 1.25]), pan: r.range(-0.6, 0.6), out: this.buses.drums });
    }
    const hat = hit(st.hat, step);
    if (hat && (lv >= JOINS.hatFull || step % 4 === 2)) {
      const open = step === 14 && this._bar % 2 === 1;
      this._hit(open ? 'openHat' : 'hat', t + r.range(0, 0.004), hat * (open ? 0.24 : 0.3) * r.range(0.75, 1), { rate: r.range(0.94, 1.06), pan: r.range(-0.35, 0.35) });
    }

    const bass = hit(st.bass, step);
    if (bass) {
      let len = 1; while (step + len < 16 && !hit(st.bass, step + len)) len++;
      const low = intoOctave(this._deg(this._chord), 31);
      const up = hit(st.oct, step) * 9;
      // Fifth and octave are measured from the chord, inside the scale.
      this._bassNote(t, low + (up ? this._deg(this._chord + up) - this._deg(this._chord) : 0), len * d * st.hold, bass);
    }

    if (lv >= JOINS.arp) {
      const c = this._arpLine.charCodeAt(step) - 48;
      if (c >= 0 && r.next() > 0.06) this._arpNote(t, c + (r.chance(0.07) ? 1 : 0), (step % 4 === 0 ? 1 : 0.72) * (step % 2 ? 0.75 : 1));
    }
    if (this._leadOn && !rising) this._theme(t, (midi, len) => this._lead(t, midi, len));
  }

  // After the crash: only a muffled heartbeat and the last chord.
  _deadStep(t) {
    if (this._step === 0 || this._step === 3) this._hit('kick', t, this._step ? 0.35 : 0.6, { rate: 0.8 });
    if (this._step === 0 && this._bar % 2 === 0) this._pad(t, 0, 32 * this._stepDur, 0.05);
  }

  _titleStep(t) {
    const r = this._seq;
    // The theme on a distant electric piano, then eight bars of quiet broken chords.
    const alone = Math.floor(this._bar / 8) % 2 === 1;
    const key = (at, midi, opts) => this._bell(at, midi, { ratio: 2, layer: 'piano', music: true, ...opts });
    if (!alone) this._theme(t, (midi, len) => key(t, midi, { gain: 0.15, tau: clamp(len * 0.6, 0.5, 1.2), index: 1.5, pan: r.range(-0.2, 0.2), out: this.buses.lead }));
    const note = hit('1...3...5...4...', this._step) * 9;
    if (note) key(t + r.range(0, 0.015), this._arpTone(note - 1), { gain: alone ? 0.1 : 0.05, tau: 0.6, index: 1.1, pan: r.range(-0.5, 0.5), out: this.buses.arp });
  }

  _theme(t, play) {
    const at = (this._bar % 8) * 16 + this._step;
    for (const [s, len, deg] of THEME) {
      if (s !== at) continue;
      let d = deg;
      if (this._step === 0) for (const o of [0, -1, 1, -2, 2]) if ([0, 2, 4].includes(mod(deg + o - this._chord, 7))) { d = deg + o; break; }
      play(this._deg(d, intoOctave(this._key.root, 57)), len * this._stepDur);
    }
  }

  _kick(t, v) {
    this._hit('kick', t, 0.62 * v, { rate: 1 });
    // Everything tonal leans away from the kick: the pump that makes the bar feel pushed.
    for (const [name, floor] of [['pad', 0.42], ['bass', 0.3], ['arp', 0.6]]) {
      const g = this._ducks[name].gain; this._to(g, 1 - (1 - floor) * v, 0.006, t); this._to(g, 1, 0.09, t + 0.07);
    }
  }

  // Four notes in open position. Folding every chord into the same octave keeps the voices moving by small steps.
  _pad(t, chord, len, level) {
    const low = 55 + Math.round(this._key.bright * 4);
    const whole = this._deg(chord + 1) - this._deg(chord) === 2;            // a ninth only where it is not a clash
    const notes = [0, 2, 4, whole ? 1 : 6].map((d) => intoOctave(this._deg(chord + d), low)).sort((a, b) => a - b);
    notes[2] -= 12; notes.sort((a, b) => a - b);
    for (let i = 0; i < 3; i++) if (notes[i + 1] - notes[i] === 1) notes[i] += 12;   // semitones an octave apart glow, side by side they growl
    notes.push(intoOctave(this._deg(chord), 43));
    const amp = this._gain(0, this._padIn), sides = [this._pan(-0.8, amp), this._pan(0.8, amp)], oscs = [];
    notes.forEach((m, i) => {
      const f = hz(m), d = 6 + i;
      oscs.push(this._osc('sawtooth', f, -d, sides[i % 2]), this._osc('sawtooth', f, d, sides[1 - i % 2]));
      this.onNote?.('pad', m, t);
    });
    amp.gain.setValueAtTime(0, t); this._to(amp.gain, level, 0.28, t); this._to(amp.gain, 0, 0.4, t + len - 0.1);
    this._start(oscs, [...sides, amp], t, t + len + 2.8, amp.gain);
  }

  _bassNote(t, midi, len, v) {
    const b = this._bass, f = hz(midi), e = this._energy, open = 160 + (420 + 1000 * this._key.bright) * e * Math.sqrt(this._style.drive);
    for (const o of b.oscs) this._to(o.frequency, f, 0.004, t);
    this._to(b.amp, 0.42 * v * (0.8 + 0.3 * this._style.drive), 0.003, t); this._to(b.amp, 0, 0.03, t + len);
    this._to(b.sub, 0.34 * v, 0.004, t); this._to(b.sub, 0, 0.035, t + len);
    for (const c of b.cut) { this._to(c, open * (1.6 + 1.7 * v), 0.005, t); this._to(c, open, 0.07, t + 0.03); }
    this.onNote?.('bass', midi, t);
  }

  // Chord tone i, counted up from the chord root in the octave from A below middle C.
  _arpTone(i) {
    const root = this._deg(this._chord);
    return this._deg(this._chord + [0, 2, 4, 7, 9, 11, 14][clamp(i, 0, 6)]) - root + intoOctave(root, 57);
  }

  _arpNote(t, i, v) {
    const midi = this._arpTone(i), pan = this._step % 4 < 2 ? -0.4 : 0.4, b = this._key.bright;
    if (this._style.voice === 'glass') {
      this._bell(t, midi + 12, { gain: 0.085 * v, tau: 0.16, ratio: 3, index: 0.7 + b, pan, out: this._ducks.arp, layer: 'arp', music: true });
      return;
    }
    const f = hz(midi), p = this._pan(pan, this._ducks.arp), g = this._gain(0, p), lp = this._filter('lowpass', 500, 4, g);
    const oscs = [this._osc('sawtooth', f, -5, lp), this._osc('square', f, 6, lp)];
    // A nearly full arc opens the filter: the music brightens as the shield comes within reach.
    lp.frequency.setValueAtTime(f * 2 + (900 + 3200 * b) * v * (0.5 + 0.6 * this._energy + 0.5 * this._arc), t); this._to(lp.frequency, f * 1.2, 0.06, t);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.085 * v, t + 0.003); this._to(g.gain, 0, 0.075, t + 0.02);
    this._start(oscs, [lp, g, p], t, t + 0.6, g.gain);
    this.onNote?.('arp', midi, t);
  }

  _lead(t, midi, len) {
    const f = hz(midi), g = this._gain(0, this.buses.lead), lp = this._filter('lowpass', 700, 1.2, g);
    const oscs = [this._osc('sawtooth', f, -5, lp), this._osc('sawtooth', f, 6, lp), this._osc('square', f / 2, 0, this._gain(0.35, lp))];
    const vib = this._gain(0), lfo = this._osc('sine', 5.3, 0, vib);
    for (const o of oscs) vib.connect(o.detune);
    this._to(vib.gain, 11, 0.25, t + 0.28);                // vibrato only once the note has settled
    this._to(lp.frequency, 1500 + 1900 * this._key.bright, 0.12, t);
    g.gain.setValueAtTime(0, t); this._to(g.gain, 0.062, 0.035, t); this._to(g.gain, 0, 0.12, t + len * 0.92);
    this._start([...oscs, lfo], [vib, lp, g], t, t + len + 1, g.gain);
    this.onNote?.('lead', midi, t);
  }

  // ---- engine and per-frame state

  // Optional extras: `turn` is sideways speed in m/s, `roll` is roll rate in rad/s. Both make the engine strain.
  update(dt, { speed01 = 0, arc = 0, shield = false, alive = true, align = 0, height = 0, turn = 0, roll = 0 } = {}) {
    if (!this.ctx) return;
    this._speed = clamp(speed01 || 0, 0, 1); this._arc = clamp(arc || 0, 0, 1);
    this._acc += dt;
    if (this._acc < 0.03) return;                         // 30 changes a second are plenty for a glide
    const step = this._acc; this._acc = 0;
    const climb = this._height === null ? 0 : clamp((height - this._height) / step / 40, -1, 1) || 0;
    this._height = height;
    const strain = Math.min(1, Math.max(Math.abs(turn) / 38, Math.abs(climb)) + Math.abs(roll) / 14) || 0;
    this._turn += (strain - this._turn) * Math.min(1, step * 9);

    const en = this._engine;
    if (this.mode !== 'run' || !alive || this.dead) { if (this._running) this._engineOff(0.12); return; }
    this._running = true;
    const s = this._speed, w = this._turn, now = this.ctx.currentTime, set = (p, v, tau = 0.08) => p.setTargetAtTime(v, now, tau);
    // Pitch climbs in gears (root, fifth, octave) so it never argues with the music; the air rises smoothly.
    const gear = s < 0.3 ? 0 : s < 0.65 ? 7 : 12, base = hz(intoOctave(this._key.root, 40) + gear);
    en.oscs.forEach((o, i) => { set(o.frequency, i === 2 ? base / 2 : base, 0.5); set(o.detune, [-9, 11, 0][i] + 70 * w); });
    set(en.lp.frequency, 420 + 1500 * s + 900 * w);
    set(en.amp.gain, 0.08 + 0.05 * s + 0.03 * w);
    set(en.washBP.frequency, 480 + 1300 * s + 600 * w); set(en.wash.gain, 0.12 + 0.24 * s + 0.12 * w);
    set(en.hiss.gain, 0.014 + 0.06 * s + 0.03 * w);
    set(en.whineBP.frequency, 1300 + 2300 * s + 260 * climb); set(en.whine.gain, 0.1 + 0.22 * s);
    set(en.flutter.frequency, 15 + 14 * s); set(en.flutterAmt.gain, 0.016 + 0.02 * s);
    set(en.out.pan, (clamp(turn / 38, -1, 1) || 0) * 0.35);
    set(en.shield.gain, shield ? 0.035 : 0, 0.25);
    // A tiny latch click when the wing comes into line with the gap ahead.
    if (align > 0.96 && this._align < 0.96 && this._align > 0.5 && this._every('latch', 0.4)) {
      this._tone(now, { wave: 'triangle', f0: 2300, f1: 1500, glide: 0.02, gain: 0.05, attack: 0.001, tau: 0.012 });
    }
    this._align = align;
  }

  _engineOff(tau) {
    const e = this._engine; this._running = false;
    for (const g of [e.amp, e.wash, e.hiss, e.whine, e.flutterAmt, e.shield]) this._to(g.gain, 0, tau);
  }

  // ---- effects

  // True if this kind of effect has been quiet for `gap` seconds.
  _every(name, gap) {
    const now = this.ctx.currentTime;
    if (now - (this._last[name] ?? -99) < gap) return false;
    this._last[name] = now; return true;
  }

  // Each effect turns the next ones down for a moment, so a dense field stays a texture instead of a roar.
  _room(weight) {
    const now = this.ctx.currentTime;
    this._load *= Math.exp(-(now - this._loadT) / 0.35); this._loadT = now;
    const g = 1 / (1 + 0.55 * this._load); this._load += weight; return g;
  }

  _dip(depth, t, hold = 0.1) { const g = this._duckAll.gain; this._to(g, 1 - depth, 0.012, t); this._to(g, 1, 0.16, t + hold); }

  handle(e) {
    if (!this.ctx || !e || this.mode !== 'run') return;
    const fx = this[`_on_${e.type}`];
    if (fx) fx.call(this, e, this.ctx.currentTime + 0.002);
  }

  // Step k of the key's five-note scale, as glass.
  _chime(t, k, gain, tau, pan, index = 1.5) {
    this._bell(t, this._penta(k, 62), { gain, tau, pan, ratio: 3, index, out: this.buses.fxWide, layer: 'chime' });
  }

  _on_thread({ perfect }, t) {
    this._streak = t - this._threadT > STREAK_GAP ? 1 : this._streak + 1; this._threadT = t;
    const v = 1.55 * this._room(0.5), wide = perfect ? 0.95 : 0.55, w = this.buses.fxWide;
    this._dip(perfect ? 0.38 : 0.28, t);
    // The slot rings like a pipe as the ship goes through: one resonance per wall, falling as it drops behind.
    for (const side of [-1, 1]) {
      const f = [900, 2300 + side * 260, 420], pan = [side * 0.3, side * wide];
      this._air(t, { f, q: 5, gain: (perfect ? 0.75 : 0.58) * v, attack: 0.035, tau: perfect ? 0.13 : 0.1, pan });
    }
    this._tone(t, { f0: 170, f1: 58, glide: 0.12, gain: 0.34 * v, tau: 0.07 });
    // The chime climbs the scale with the streak; past the top it alternates between the last two notes.
    const top = 9, i = this._streak - 1, n = i <= top ? i : top - ((i - top) % 2);
    if (perfect) {
      this._chime(t + 0.012, n, 0.17 * v, 0.42, 0); this._chime(t + 0.055, n + 2, 0.13 * v, 0.4, -0.7); this._chime(t + 0.1, n + 4, 0.11 * v, 0.45, 0.7);
      this._air(t, { type: 'highpass', f: [5200, 7000, 9500], q: 0.6, gain: 0.07 * v, attack: 0.05, tau: 0.2, out: w });
    } else { this._chime(t + 0.012, n, 0.15 * v, 0.3, 0, 1); this._chime(t + 0.07, n + 2, 0.07 * v, 0.25, 0.3, 1); }
  }

  _on_graze({ side }, t) {
    if (!this._every('graze', 0.07)) return;
    const v = this._room(0.7), s = clamp(side || 0, -1, 1);
    this._air(t, { f: [5200, 7200, 1100], q: 2.2, gain: 0.85 * v, attack: 0.012, tau: 0.06, pan: [s * 0.35, s * 0.95] });
    this._air(t, { f: [2600, 3400, 900], q: 14, gain: 0.95 * v, attack: 0.02, tau: 0.1, pan: [s * 0.3, s] });
    this._tone(t, { wave: 'sawtooth', f0: 420, f1: 150, glide: 0.16, gain: 0.1 * v, tau: 0.05, pan: s * 0.8, cut: 1400 });
  }

  _on_whoosh({ side, size }, t) {
    const s = clamp(side || 0, -1, 1);
    if (!this._every(s < 0 ? 'whooshL' : 'whooshR', 0.075)) return;
    const big = clamp(size || 0.3, 0.05, 1), v = this._room(0.45) * (1.05 + 0.35 * big);
    this._air(t, { f: [220, 620 - 330 * big, 90], q: 0.9, gain: 1.5 * v, attack: 0.05 + 0.05 * big, tau: 0.06 + 0.1 * big, pan: [s * 0.35, s * 0.9] });
    const f0 = 118 - 40 * big;                            // bigger things drone lower, and fall as they pass
    this._tone(t, { wave: 'sawtooth', f0, f1: f0 / 1.9, glide: 0.25, gain: 0.16 * v * big, attack: 0.05, tau: 0.08 + 0.06 * big, pan: s * 0.6, cut: 420 });
  }

  _on_cell(e, t) {
    this._cellRun = t - this._cellT > 1.1 ? 0 : this._cellRun + 1; this._cellT = t;
    const v = this._room(0.12);
    const midi = this._penta(Math.min(this._cellRun, 9), 74), pan = this._cellRun % 2 ? 0.25 : -0.25;
    this._bell(t, midi, { gain: 0.2 * v, tau: 0.1, ratio: 2, index: 1.1, pan, out: this.buses.fxWide, layer: 'cell' });
  }

  _on_shieldUp(e, t) {
    const root = intoOctave(this._key.root, 45), w = this.buses.fxWide;
    [0, 7, 12, 19].forEach((n, i) => {                     // root, fifth and octave slide up into place
      const f1 = hz(root + n), pan = i % 2 ? 0.7 : -0.7;
      this._tone(t, { wave: 'sawtooth', f0: f1 / 2, f1, glide: 0.5, gain: 0.085, attack: 0.55, tau: 0.16, pan, cut: 900 + 900 * i, out: w, detune: i * 4 - 6 });
    });
    this._air(t, { f: [500, 5200, 7000], q: 1.2, gain: 0.3, attack: 0.55, tau: 0.1, pan: [-0.5, 0.5], out: w });
    this._hit('crackle', t + 0.05, 0.16, { out: this.buses.fx, rate: 1.3 });
    [7, 9, 11].forEach((k, i) => this._chime(t + 0.56 + i * 0.03, k, 0.11, 0.6, i - 1));
  }

  _on_shieldBreak(e, t) {
    this._hit('crackle', t, 0.75, { out: this.buses.fx });
    this._hit('crackle', t + 0.03, 0.35, { out: this.buses.fxWide, rate: 0.6 });
    this._tone(t, { f0: 150, f1: 38, glide: 0.22, gain: 0.8, tau: 0.17 });
    this._hit('boom', t, 0.42, { out: this.buses.fxWide, tau: 0.35, rate: 1.2 });
    this._tone(t, { wave: 'sawtooth', f0: 1900, f1: 140, glide: 0.5, gain: 0.12, tau: 0.16, cut: 3200, out: this.buses.fxWide });
    const now = this.ctx.currentTime;                     // the score loses its breath, then recovers
    this._dip(0.5, t, 0.3); this._muffle(650, 0.03, now); this._muffleBack(now + 0.35);
  }

  _muffleBack(t) { for (const p of [this._musicLP, this._sendLP]) this._to(p.frequency, OPEN, 0.45, t); }

  _on_crash(e, t) {
    this.dead = true; this._streak = 0; this._pending = null;
    this._engineOff(0.05);
    this._fadeVoices(t, 0.25); this._quietBass(t);
    this._muffle(300, 0.09, t);
    this._musicTo(0.8, 0.1, t); this._dip(0.7, t, 0.5);
    const fx = this.buses.fx, w = this.buses.fxWide;
    this._hit('boom', t, 1.3, { out: w });
    this._hit('boom', t + 0.015, 1, { out: fx, rate: 1.9 });
    this._hit('anvil', t, 0.7, { out: w, rate: 0.42 });
    this._hit('crackle', t + 0.02, 0.9, { out: fx, rate: 0.36 });      // slowed right down, sparks sound like tearing plate
    this._hit('debris', t + 0.1, 1.1, { out: w });
    this._air(t, { f: [5000, 2600, 300], q: 0.4, gain: 1.2, attack: 0.004, tau: 0.22, out: w });
    // The engine dies: a long fall through three octaves.
    this._tone(t + 0.05, { wave: 'sawtooth', f0: 300, f1: 34, glide: 1.7, gain: 0.3, attack: 0.03, tau: 0.6, cut: 1100, out: w });
    this._tone(t, { f0: 95, f1: 30, glide: 1.3, gain: 0.55, tau: 0.6 });
  }

  _on_flip({ dir, angle = 90 }, t) {
    if (!this._every('flip', 0.09)) return;
    const s = Math.sign(dir || 1), v = this._room(0.25) * (angle < 90 ? 0.75 : 1);
    this._air(t, { f: [500, 1700, 700], q: 1.8, gain: 1 * v, attack: 0.07, tau: 0.055, pan: [s * 0.6, -s * 0.6] });
    this._tone(t, { wave: 'triangle', f0: 190, f1: 430, glide: 0.13, gain: 0.13 * v, attack: 0.02, tau: 0.05, pan: s * 0.3, cut: 1600 });
  }

  // Not in the rules: the game sends it when the pilot passes an old best.
  _on_record(e, t) {
    this._dip(0.35, t, 0.3);
    [2, 4, 5, 7, 9].forEach((k, i) => this._chime(t + i * 0.075, k, 0.2, 0.35 + 0.08 * i, (i - 2) * 0.35));
  }

  _on_sector({ n }, t) {
    if (this._every('sector', 1)) {
      this._dip(0.45, t, 0.25);
      // Crossing the gateway: a hull-sized hit and the air of a much larger room.
      this._hit('boom', t, 0.5, { out: this.buses.fxWide, rate: 0.9 });
      this._hit('anvil', t, 0.14, { out: this.buses.fxWide, rate: 0.33 });
      for (const side of [-1, 1]) this._air(t, { f: [160, 900, 120], q: 0.8, gain: 0.55, attack: 0.09, tau: 0.22, pan: [side * 0.3, side] });
    }
    if (Number.isFinite(n)) this.setSector(n);
  }
}
