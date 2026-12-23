// All sound for Arc Runner. The score, the engine, the fire and the effects are synthesised with Web Audio;
// only the voice on the radio is recorded (radio.js, voice/).
// Signal flow: instruments -> buses -> music filters -> glue compressor -> limiter -> ceiling -> speakers.
// The radio joins at the limiter, and everything else steps back while it speaks.
// The score runs on a look-ahead scheduler: tick() books every note that falls in the next LOOKAHEAD seconds.
import { sectorInfo, LAST } from './sectors.js';
import { Rng } from './rng.js';
import { RADIO } from './radio.js';

const LOOKAHEAD = 0.2;      // seconds; long enough to ride out a slow frame
const STREAK_GAP = 7;       // seconds without a thread before the chime climbs from the bottom again
const MASTER = 0.38;        // trim into the compressors: sets how loud the whole game is
const OPEN = 18000;         // music low-pass when nothing is muffling it
const VOICE = 0.66;          // the radio, straight into the limiter
const HOLD = 0.22;          // the beat of silence between the bomb's touch and the blast

// ---------------------------------------------------------------- score data

const SCALES = {
  minor: { steps: [0, 2, 3, 5, 7, 8, 10], penta: [0, 2, 3, 4, 6] },
  dorian: { steps: [0, 2, 3, 5, 7, 9, 10], penta: [0, 2, 3, 4, 6] },
  phrygian: { steps: [0, 1, 3, 5, 7, 8, 10], penta: [0, 2, 3, 4, 6] },
  lydian: { steps: [0, 2, 4, 6, 7, 9, 11], penta: [0, 1, 2, 4, 5] },
  major: { steps: [0, 2, 4, 5, 7, 9, 11], penta: [0, 1, 2, 4, 5] },
};

// How each sector plays. A pattern is one bar of 16 steps. Digits are how hard to hit, except in `arp`
// (which chord tone) and `oct` (scale steps above the chord root). '.' is a rest.
// prog: two 8-bar chord progressions, as scale degrees, one chord per bar. bass/oct: two lines, taken in turn.
// gate: how the pad is chopped into a pulse. hold: length of a bass note, as a share of the time to the next.
const STYLES = {
  heart: {                                                // relentless: straight kick, bass rolling in between
    prog: [[0, 0, 5, 6, 0, 0, 3, 4], [0, 0, 5, 5, 3, 3, 6, 6]],
    kick: '9...9...9...9...', snare: '....9.......9..4', hat: '6386638663866387', metal: '...........4....', tom: '9..6..9.6..69.5.',
    bass: ['.999.999.999.999', '9.99.99.9.99.998'], oct: ['.000.000.000.077', '0.00.00.7.00.704'], hold: 0.6,
    gate: '9.79.79.9.79.79.', arp: ['0.3.5.3.0.4.5.4.', '0254325402543245'], voice: 'pluck', choir: 0.35, drive: 1.4,
  },
  foundry: {                                              // machinery: hammers off the beat, a flat second in the bass
    prog: [[0, 0, 1, 1, 0, 0, 6, 1], [3, 3, 1, 1, 0, 0, 1, 1]],
    kick: '9...9..79...9.7.', snare: '....9.......9..6', hat: '..7...7...7...74', metal: '..6..8.4..6..8.5', tom: '9.9...6.9.9..66.',
    bass: ['99.99.99.99.99.9', '9..99..99..99.99'], oct: ['00.00.10.00.00.1', '0..00..70..00.10'], hold: 0.5,
    gate: '99..99..99..9.9.', arp: ['0.0...3...0.4...', '0...3.0...2...4.'], voice: 'pluck', choir: 0.2, drive: 1.9,
  },
  spine: {                                                // a broken beat over long growling notes
    prog: [[0, 0, 3, 3, 0, 0, 6, 3], [2, 2, 3, 3, 0, 0, 6, 6]],
    kick: '9.....9...9..6..', snare: '....9..3....9..5', hat: '7.547.547.547.55', metal: '..............5.', tom: '9.....6...9..66.',
    bass: ['9.....9...9.....', '9..9..9.9..9..9.'], oct: ['0.....0...4.....', '0..0..7.0..0..4.'], hold: 0.95,
    gate: '9..9..9..9..9.9.', arp: ['0..2..4..2..3.1.', '4..2..0..3..5.3.'], voice: 'pluck', choir: 0.45, drive: 1.6,
  },
  archive: {                                              // cold and exact: glass over an octave bass
    prog: [[0, 0, 1, 1, 5, 5, 1, 4], [5, 5, 1, 1, 0, 0, 4, 1]],
    kick: '9...9...9...9...', snare: '....7.......7..3', hat: '..8...8...8...86', metal: '................', tom: '9.......6...9...',
    bass: ['9.9.9.9.9.9.9.9.', '9..99..99..99.9.'], oct: ['0.7.0.7.0.7.0.4.', '0..70..70..70.4.'], hold: 0.55,
    gate: '9...7...9...7...', arp: ['02.4.53.46.5.32.', '4.25.36.24.5.31.'], voice: 'glass', choir: 0.7, drive: 0.9,
  },
  intake: {                                               // syncopated and hard, all elbows
    prog: [[0, 0, 5, 5, 2, 2, 6, 4], [0, 0, 3, 3, 5, 5, 6, 6]],
    kick: '9..7..9...9..6..', snare: '....9.......9...', hat: '7.7.7577.7.7.757', metal: '......4.......4.', tom: '9..9..6.9..9.66.',
    bass: ['9..99.9.9..99.97', '9.99.9.99.99.9.9'], oct: ['0..00.7.0..00.74', '0.00.7.00.00.7.4'], hold: 0.55,
    gate: '9.9.79.9.9.79.7.', arp: ['0..3..1.4..2..5.', '0.3.5..3.1.4..2.'], voice: 'pluck', choir: 0.3, drive: 1.4,
  },
  breach: {                                               // a gallop towards the light
    prog: [[0, 0, 5, 5, 3, 3, 6, 6], [5, 5, 6, 6, 0, 0, 2, 4]],
    kick: '9...9...9...9.7.', snare: '....9.......9.77', hat: '7466746674667466', metal: '................', tom: '9.669.669.669.96',
    bass: ['9.999.999.999.99', '.999.999.999.999'], oct: ['0.000.000.000.47', '.000.000.000.747'], hold: 0.6,
    gate: '9.669.669.669.66', arp: ['4.2.5.3.4.2.6.4.', '5.3.4.2.6.4.5.3.'], voice: 'glass', choir: 0.6, drive: 1.5,
  },
};

// The Arc theme, one melody for the whole game: [step, length in steps, scale degree] over 8 bars.
// Accented notes bend to the nearest chord tone, so it fits every sector's harmony.
const THEME = [
  [0, 3, 4], [3, 3, 4], [6, 2, 6], [8, 8, 7], [16, 3, 9], [19, 3, 8], [22, 2, 7], [24, 4, 6], [28, 4, 4],
  [32, 3, 5], [35, 3, 5], [38, 2, 7], [40, 8, 9], [48, 6, 8], [54, 6, 7], [60, 4, 6],
  [64, 3, 4], [67, 3, 4], [70, 2, 6], [72, 8, 7], [80, 3, 9], [83, 3, 10], [86, 10, 11],
  [96, 3, 10], [99, 3, 9], [102, 2, 8], [104, 8, 7], [112, 12, 8], [124, 4, 6],
];
const TITLE = { bpm: 92, prog: [0, 0, 5, 5, 3, 3, 1, 4], tick: '5.2.3.2.5.2.3.24', pulse: '9.6.7.6.9.6.7.67' };
const FREE = { bpm: 76, prog: [0, 0, 4, 4, 5, 5, 3, 3] };         // after a true escape

// The run is arranged in sections of eight bars, so that it can hit hard for ten minutes and never drone.
// 'air' is four bars with the drums gone and four that climb back; a new sector always lands on a full section.
const parts = (s) => new Set(s.split(' '));
const PARTS = {
  drive: parts('kick snare hat bass gate arp'),
  hook: parts('kick snare hat ride bass gate lead'),
  grind: parts('kick snare hat metal tom bass wail'),
  drop: parts('kick snare hat ride tom bass gate arp lead'),
  air: parts('bass pad wail'),
};
const FORM = ['drive', 'hook', 'grind', 'air', 'drop', 'drive', 'hook', 'air', 'drop', 'grind'];
const CHASED = '9.6.9.669.6.9.66';                       // war drums while the fire is close

// Bus: [level, reverb send, delay send, part of the music?]
const BUSES = {
  pad: [0.7, 0.28, 0, true], bass: [0.22, 0, 0, true], arp: [1.35, 0.18, 0.33, true], lead: [0.85, 0.36, 0.3, true],
  drums: [0.39, 0.07, 0, true], drone: [0.13, 0.15, 0, true],
  engine: [0.5, 0.05, 0, false], fx: [0.5, 0.14, 0, false], fxWide: [0.5, 0.5, 0.3, false], far: [0.3, 1, 0.25, false],
};

// Lines that may cut another one off. The rest wait their turn for a moment, or are not said at all.
const URGENT = new Set(['drop', 'hit', 'out', 'exit', 'clear', 'lost1', 'lost2', 'lost3']);
const MILES = { 10000: 'km10', 25000: 'km25', 50000: 'km50', 75000: 'km75', 90000: 'km90', 98800: 'exit' };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const mod = (a, n) => ((a % n) + n) % n;
const hit = (pattern, step) => { const c = pattern.charCodeAt(step) - 48; return c >= 0 && c <= 9 ? c / 9 : 0; };
// Puts a note into the octave that starts at `low`, keeping its pitch class.
const intoOctave = (midi, low) => low + mod(midi - low, 12);

// ---------------------------------------------------------------- rendered one-shots
// Drums, debris and fire are computed once into buffers: richer than live oscillators, and nearly free to play.

const rnd = () => Math.random() * 2 - 1;
const decay = (t, tau) => Math.exp(-t / tau);
const HAT = [3353, 4019, 5113, 6247, 7411, 8941];
const ANVIL = [317, 511, 823, 1217, 1783, 2531, 3709];

const RENDER = {
  noise: { len: 4, ch: 2, fn(out) { for (let i = 0; i < out.length; i++) out[i] = rnd() * 0.5; } },
  kick: { len: 0.55, ch: 1, fn(out, sr) {
    let ph = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / sr;
      ph += 2 * Math.PI * (53 + 160 * decay(t, 0.03) + 1300 * decay(t, 0.005)) / sr;
      out[i] = Math.tanh(2.9 * Math.sin(ph) * decay(t, 0.14)) * 0.85 + rnd() * decay(t, 0.004) * 0.4;
    }
  } },
  // Three quick claps in front of a snare body.
  snare: { len: 0.5, ch: 2, fn(out, sr) {
    let lp = 0, hp = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / sr, n = rnd(), k = t < 0.024 ? decay(t % 0.011, 0.004) * 0.8 : 0;
      lp += 0.6 * (n - lp); hp += 0.08 * (lp - hp);
      const body = Math.sin(2 * Math.PI * (178 * t - 0.9 * decay(t, 0.022))) * decay(t, 0.07);
      out[i] = Math.tanh(1.5 * ((lp - hp) * (k + 0.75 * decay(t, 0.075) + 0.28 * decay(t, 0.19)) + body * 0.6)) * 0.72;
    }
  } },
  // A drum the size of a tank: a skin that sags in pitch, and the slap of the stick in a big room.
  tom: { len: 0.95, ch: 2, fn(out, sr, ch) {
    let ph = ch * 0.4, lp = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / sr;
      ph += 2 * Math.PI * (68 + 64 * decay(t, 0.045)) / sr; lp += (0.05 + 0.5 * decay(t, 0.02)) * (rnd() - lp);
      out[i] = Math.tanh(1.9 * Math.sin(ph) * decay(t, 0.2) + lp * (1.1 * decay(t, 0.03) + 0.5 * decay(t, 0.16))) * 0.8;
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
  // A wall of fire, as a loop: a roar that heaves, with pops and spits on top. The end is folded over the start.
  fire: { len: 4, ch: 2, fn(out, sr) {
    const n = out.length, over = Math.floor(0.4 * sr), a = new Float32Array(n + over);
    let b = 0, b2 = 0, m = 0, h = 0.6, pos = 0, vel = 0;
    for (let i = 0; i < a.length; i++) {
      if (i % 256 === 0) h += 0.12 * (Math.random() - h) + 0.03 * rnd();
      const w = rnd(); b += 0.018 * (w - b); b2 += 0.09 * (w - b2); m += 0.0004 * (h - m);
      if (Math.random() < 26 / sr) vel += rnd() * Math.random() ** 2 * 3.4;
      vel += -0.09 * pos - 0.16 * vel; pos += vel;
      a[i] = Math.tanh((b * 5.2 + b2 * 1.1) * (0.35 + 1.5 * m) + pos * 0.42) * 0.8;
    }
    for (let i = 0; i < n; i++) { const k = i < over ? i / over : 1; out[i] = a[i] * Math.sqrt(k) + (i < over ? a[n + i] * Math.sqrt(1 - k) : 0); }
  } },
  // The Arc's own echo: a few hard early reflections, then a long tail whose top end dies first.
  space: { len: 3.2, ch: 2, fn(out, sr, ch) {
    const pre = Math.floor(0.028 * sr); let lp = 0, hp = 0;
    for (let i = pre; i < out.length; i++) {
      const t = (i - pre) / sr;
      lp += (0.06 + 0.5 * decay(t, 0.55)) * (rnd() - lp); hp += 0.02 * (lp - hp);
      out[i] = (lp - hp) * (1 - decay(t, 0.05)) * decay(t, 0.62) * (1 + 0.6 * t) * Math.min(1, 3.2 - t);
    }
    for (let k = 1; k < 7; k++) out[Math.floor((0.017 * k * k ** 0.45 + ch * 0.0043 * k) * sr)] += (k % 2 ? 0.5 : -0.5) / k;
  } },
};
const LOOPS = new Set(['noise', 'fire']);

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
    if (!LOOPS.has(name)) for (let i = 0; i < 400; i++) d[n - 1 - i] *= i / 400;    // never end on a step
  }
  return b;
}

// A second of nothing, as a file.
function silence() {
  const n = 8000, b = new DataView(new ArrayBuffer(44 + n)), text = (at, s) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); b.setUint32(4, 36 + n, true); text(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); text(36, 'data'); b.setUint32(40, n, true);
  new Uint8Array(b.buffer, 44).fill(128);
  return URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
}

// ---------------------------------------------------------------- engine

export class AudioEngine {
  // Tests pass an OfflineAudioContext and call tick() themselves; the game passes nothing.
  constructor({ context = null, destination = null } = {}) {
    this.ctx = null;
    this.muted = false;
    this.mode = null;           // null | 'title' | 'intro' | 'run' | 'ending' | 'outro' | 'free'
    this.dead = false;
    this.onNote = null;         // test hook: (layer, midi, time)
    this.onCaption = null;      // (text, seconds): called as each radio line begins, heard or not
    this._offline = !!context;
    this._paused = false; this._hidden = false;
    this._timer = 0;
    this._live = new Set();     // sounding music voices, so a scene change can fade them
    this._last = {};            // time of the last effect of each kind
    this._load = 0; this._loadT = 0;
    this._speed = 0; this._arc = 0; this._boost = 0; this._danger = 0; this._turn = 0; this._height = null; this._align = 1; this._acc = 0;
    this._takes = 0;            // runs so far: retries open with a different progression
    this._streak = 0; this._threadT = -99; this._cellRun = 0; this._cellT = -99;
    this._line = null; this._waiting = null; this._told = {}; this._lost = -1; this._quietRuns = 0;    // the radio: speaking, waiting, what was said
    this._stopped = null; this._away = 0;
    this._loud = false; this._tape = null; try { this._loud = !!sessionStorage.getItem('arc.loud'); } catch { /* no storage */ }      // see loud()
    this._buffers = {}; this._bytes = {}; this._lines = {};
    if (context) this._build(context, destination ?? context.destination);
    else this._prepare(Object.keys(RENDER));
  }

  // ---- lifecycle

  // Renders the drums and impacts one at a time while the page loads, so the first click does not stall.
  // Then fetches the first three radio lines: they are wanted a second after that click.
  _prepare(names) {
    if (typeof AudioBuffer !== 'function') return;
    if (this.ctx || !names.length) { if (!this.ctx) this._fetchLines(['out', 'drop', 'hit']); return; }
    this._buffers[names[0]] ??= render(names[0], 48000);
    setTimeout(() => this._prepare(names.slice(1)), 30);
  }

  // Call inside a user gesture. Safe to call again at any time; resolves true once sound is running.
  async unlock() {
    if (this._offline) return true;
    if (this._loud && this._tape?.paused !== false && !this._paused && !this._hidden) this.loud();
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
      else if (this.mode === 'intro' || this.mode === 'outro') this.scene(this.mode);
      else if (this.mode === 'run') this.startRun(this._sector);
      this.loadVoice();
    }
    if (this.ctx.state === 'running' && this._timer) return true;
    this._applyState();
    // resume() never settles in some browsers when the gesture did not count, so do not wait for it for ever.
    for (let i = 0; i < 20 && this.ctx.state !== 'running'; i++) await new Promise((r) => setTimeout(r, 25));
    return this.ctx.state === 'running';
  }

  // iPhones and iPads in silent mode mute everything that is made with Web Audio, and do not tell the page.
  get maySilence() { return !this._loud && 'audioSession' in navigator && matchMedia('(pointer: coarse)').matches; }
  // Now the player has asked for sound, so it shall be heard all the same, as a video would be. Call this inside a click. It lasts for
  // the visit. It is never done unasked: the phone is silent for a reason, and it stops the music that somebody is listening to.
  loud() {
    if (!this.maySilence && !this._loud) return;
    this._loud = true; try { sessionStorage.setItem('arc.loud', '1'); } catch { /* no storage */ }
    this._asVideo();
    const { ctx } = this; if (!ctx) return;
    if (ctx.state === 'running') ctx.suspend().catch(() => {});           // it starts anew, or it might stay as muted as it was
    ctx.resume().catch(() => {});
    setTimeout(() => { if (ctx.state !== 'running') this._applyState(); }, 300);
  }
  _asVideo() {
    const s = navigator.audioSession;
    if (s.type === 'playback') s.type = 'ambient';                         // the same value once more would do nothing
    s.type = 'playback';
    // Some versions only follow while an <audio> element really plays. This one plays nothing, over and over; it must not be muted.
    this._tape ??= Object.assign(new Audio(silence()), { loop: true, disableRemotePlayback: true });
    this._tape.play()?.catch?.(() => {});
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
    if (this._offline) return;
    const on = !this._paused && !this._hidden, now = performance.now();
    if (!on) this._stopped ??= now;
    else if (this._stopped !== null) { this._away += now - this._stopped; this._stopped = null; if (this._tape) this._asVideo(); }
    const ctx = this.ctx;
    if (!ctx) return;
    if (on) {
      ctx.resume?.()?.catch?.(() => {});
      this._to(this._gate.gain, 1, 0.03);
      if (!this._timer) this._timer = setInterval(() => this.tick(), 25);
      return;
    }
    clearInterval(this._timer); this._timer = 0; this._tape?.pause();
    this._to(this._gate.gain, 0, 0.015);                  // a short fade, so the cut does not click
    setTimeout(() => { if (this._paused || this._hidden) ctx.suspend?.()?.catch?.(() => {}); }, 80);
  }

  // Seconds that stand still with the pause screen. The radio is timed by this, so captions work without any sound.
  _clock() { return this._offline ? this.ctx.currentTime : ((this._stopped ?? performance.now()) - this._away) / 1000; }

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
    const s = this.ctx.createBufferSource(); s.buffer = this._buffers[name]; s.playbackRate.value = rate; s.loop = LOOPS.has(name);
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
    const air = this._filter('highshelf', 3600, 0, this._gain(MASTER, glue)), deep = this._filter('lowshelf', 75, 0, air);
    air.gain.value = 4; deep.gain.value = -5;
    this._master = this._filter('highpass', 27, 0.7, deep);
    this._radio = this._gain(VOICE, limiter);
    this._under = this._gain(1, this._master);            // everything but the radio

    // Shared space: one large reverb and a ping-pong delay in time with the music.
    this._reverbIn = this._filter('highpass', 190, 0.5);
    this._echo();
    this._duckAll = this._gain(1, this._under);           // big effects push the whole score down for a moment
    this._music = this._gain(0, this._duckAll);
    this._cut = this._filter('peaking', 1300, 0.45, this._music);          // leaves a hole for the voice while it speaks
    this._lift = this._filter('highshelf', 1500, 0, this._cut);            // boost opens this
    this._musicLP = this._filter('lowpass', OPEN, 0.5, this._lift);
    this._sendLP = this._filter('lowpass', OPEN, 0.5, this._reverbIn);     // the music's reverb is muffled with it
    this._delayWet = this._gain(0.55, this._musicLP, this._sendLP);
    const l = ctx.createDelay(1), r = ctx.createDelay(1);
    const again = [this._gain(0.46), this._gain(0.46)];
    const tone = this._filter('bandpass', 1500, 0.35, l);                  // each repeat gets thinner and darker
    l.connect(this._pan(-0.75, this._delayWet)); l.connect(again[0]); again[0].connect(r);
    r.connect(this._pan(0.75, this._delayWet)); r.connect(again[1]); again[1].connect(tone);
    this._delays = [l, r]; this._delayIn = tone;

    this.buses = {};
    for (const [name, [level, rev, del, music]] of Object.entries(BUSES)) {
      const b = this._gain(level, music ? this._musicLP : this._under);
      b.connect(this._gain(rev, music ? this._sendLP : this._reverbIn));
      if (del) b.connect(this._gain(del, this._delayIn));
      this.buses[name] = b;
    }
    this._ducks = { pad: this._gain(1, this.buses.pad), bass: this._gain(1, this.buses.bass), arp: this._gain(1, this.buses.arp) };
    this._kit = this._gain(1, this.buses.drums);

    this._buildInstruments();
    this._buildEngine();
    this._setKey(0, ctx.currentTime);
  }

  // A fresh reverb. The old one takes its ringing tail with it, and the delay is shut until it has run dry:
  // this is how a scene can end at once.
  _echo(t = 0) {
    const c = this.ctx.createConvolver(), old = this._tail; c.buffer = this._buffers.space;
    this._tail = { c, wet: this._gain(0.9, this._under) }; c.connect(this._tail.wet); this._reverbIn.connect(c);
    if (old) { this._reverbIn.disconnect(old.c); this._to(old.wet.gain, 0, 0.02, t); this._instead(this._delayWet.gain, 0, 0.02, t); this._to(this._delayWet.gain, 0.55, 0.1, t + 1); setTimeout(() => old.wet.disconnect(), 600); }
  }

  // Parts that never stop: pad filter, the one-voice bass and arpeggio, the drone. They cost no allocation per note.
  _buildInstruments() {
    const lfo = (f, depth, param) => { const g = this._gain(depth); this._osc('sine', f, 0, g).start(); g.connect(param); };
    this._chop = this._gain(1, this._ducks.pad);          // opens and shuts in time: the pad becomes a pulse
    const pad2 = this._filter('lowpass', 900, 0.4, this._chop);
    this._padLP = [this._filter('lowpass', 900, 0.9, pad2), pad2];
    for (const f of this._padLP) lfo(0.07, 420, f.detune);
    // A throat-like pair of resonances: enough to make the pad sound sung.
    this._choir = this._gain(0, this._ducks.pad);
    this._padIn = this._gain(1, this._padLP[0], this._filter('bandpass', 640, 5, this._choir), this._filter('bandpass', 1120, 7, this._choir));

    // The bass: clean weight below, and a hard-driven copy of its middle that a phone can play too.
    const drive = this._shaper((x) => Math.tanh(2.8 * x) / 1.5, this._ducks.bass);
    const bite = this._gain(0.5, this._ducks.bass), snarl = this._filter('bandpass', 950, 0.55, bite), burn = this._shaper((x) => Math.tanh(7 * x + 0.8) - Math.tanh(0.8), snarl);
    const amp = this._gain(0, drive, this._filter('highpass', 180, 0.7, burn)), sub = this._gain(0, this._ducks.bass);
    const lp2 = this._filter('lowpass', 300, 0.6, amp), lp = this._filter('lowpass', 300, 4.5, lp2);
    const oscs = [this._osc('sawtooth', 55, -8, lp), this._osc('sawtooth', 55, 9, lp), this._osc('sine', 55, 0, sub)];
    this._bass = { oscs, amp: amp.gain, sub: sub.gain, cut: [lp.frequency, lp2.frequency], bite: bite.gain };
    for (const o of oscs) o.start();

    const pan = this._pan(0, this._ducks.arp), pamp = this._gain(0, pan), plp = this._filter('lowpass', 500, 5, pamp);
    const pair = [this._osc('sawtooth', 220, -5, plp), this._osc('square', 220, 6, plp)];
    this._pluck = { oscs: pair, amp: pamp.gain, cut: plp.frequency, pan: pan.pan };
    for (const o of pair) o.start();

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
    // Small and angry: a low chord of saws, overdriven, with a growl you could count and a throat that opens.
    const throat = this._filter('peaking', 520, 1.6, this._filter('highpass', 48, 0.7, amp)); throat.gain.value = 9;
    const drive = this._shaper((x) => Math.tanh(3.2 * x + 0.35) - Math.tanh(0.35), throat);
    const lp = this._filter('lowpass', 260, 3, drive);
    const oscs = [
      this._osc('sawtooth', 55, -12, this._gain(0.3, lp)),
      this._osc('sawtooth', 55, 13, this._gain(0.26, lp)),
      this._osc('square', 27, 0, this._gain(0.2, lp)),
    ];
    // Cuts of the same noise: the rush of air, its hiss, a turbine whine, and the torch of the booster.
    const wash = this._gain(0, out), hiss = this._gain(0, out), whine = this._gain(0, out), jet = this._gain(0, out);
    const washBP = this._filter('bandpass', 400, 0.6, wash), hissHP = this._filter('highpass', 4200, 0.5, hiss);
    const whineBP = this._filter('bandpass', 1800, 22, whine);
    const jetBP = this._filter('bandpass', 420, 0.5, this._shaper((x) => Math.tanh(5 * x), jet));
    const noise = this._source('noise', 1, washBP, hissHP, whineBP, jetBP); noise.start();
    const flutterAmt = this._gain(0, amp.gain), flutter = this._osc('sawtooth', 27, 0, flutterAmt); flutter.start();
    // The shield is heard for as long as it is up: a soft fifth above the engine.
    const shield = this._gain(0, this.buses.fx), shieldTrem = this._gain(0.5, shield);
    this._osc('sine', 6.5, 0, this._gain(0.25, shieldTrem.gain)).start();
    const hum = [this._osc('triangle', 220, -5, shieldTrem), this._osc('triangle', 330, 5, shieldTrem)];
    for (const o of [...oscs, ...hum]) o.start();
    this._engine = { oscs, lp, amp, out, throat, wash, washBP, hiss, whine, whineBP, jet, jetBP, flutter, flutterAmt, shield, hum };
  }

  // ---- one-shot voices

  // Starts sources together and unplugs the whole voice when they end.
  // `amp` marks a music voice that _fadeVoices() may cut short.
  _start(srcs, nodes, t, end, amp = null) {
    const voice = { srcs, amp };
    for (const s of srcs) { if (s.loop) s.start(t, Math.random() * 2); else s.start(t); s.stop(end); }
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
  _hit(name, t, gain, { rate = 1, pan = 0, out = this._kit, tau = 0, cut = 0 } = {}) {
    const p = pan ? this._pan(pan, out) : out, g = this._gain(gain, p), lp = cut ? this._filter('lowpass', cut, 0.5, g) : g, s = this._source(name, rate, lp);
    const len = s.buffer.duration / rate, nodes = [g]; if (pan) nodes.push(p); if (cut) nodes.push(lp);
    if (tau) this._to(g.gain, 0, tau, t);
    this._start([s], nodes, t, t + (tau ? Math.min(len, tau * 8) : len));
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

  // Two blasts of a horn, somewhere down the hall. In key, so it can cry over any chord.
  _klaxon(t, gain, { out = this.buses.far, blasts = 2, len = 0.34, up = 7 } = {}) {
    const f = hz(intoOctave(this._key.root + up, 52)), p = this._pan(Math.random() * 1.2 - 0.6, out), g = this._gain(0, p), bp = this._filter('bandpass', 900, 0.8, g);
    const oscs = [this._osc('sawtooth', f, -9, bp), this._osc('square', f * 1.5, 7, bp)];
    for (let i = 0; i < blasts; i++) {
      const at = t + i * len * 1.7;
      for (const o of oscs) { const k = o === oscs[0] ? 1 : 1.5; o.frequency.setValueAtTime(f * k * 0.86, at); this._to(o.frequency, f * k, 0.03, at); }
      this._to(g.gain, gain, 0.012, at); this._to(g.gain, 0, 0.03, at + len);
    }
    this._start(oscs, [bp, g, p], t, t + blasts * len * 1.7 + 0.2, g.gain);
  }

  // ---- fire and radio noise that lasts as long as it is wanted

  // The roar behind. h: 0 far off, 1 at the tail. It opens up as it comes: first only weight, then flames, then spitting.
  _heat(h, now, tau = 0.12) {
    if (h > 0.004 && !this._fire) {
      const g = this._gain(0, this.buses.fx), lp = this._filter('lowpass', 200, 0.4, g), s = this._source('fire', 0.86, lp);
      s.start(now, Math.random() * 3); this._fire = { g, lp, s };
    }
    const f = this._fire;
    if (!f) return;
    if (h <= 0.004) { this._to(f.g.gain, 0, 0.25, now); f.s.stop(now + 2); f.s.onended = () => { for (const n of [f.s, f.lp, f.g]) n.disconnect(); }; this._fire = null; return; }
    this._to(f.g.gain, 0.72 * h ** 0.8, tau, now); this._to(f.lp.frequency, 240 + 5200 * h ** 1.7, tau, now);
  }

  // ---- the radio

  // Fetches lines that are not here yet, one after the other. A missing file only means that the caption stands alone.
  async _fetchLines(ids) {
    for (const id of ids) {
      if (this._lines[id] || this._bytes[id] || !RADIO[id]) continue;
      try { const r = await fetch(new URL(`../voice/${RADIO[id].file}`, import.meta.url)); if (r.ok) this._bytes[id] = await r.arrayBuffer(); } catch { /* offline, blocked or not there */ }
      await this._decodeLines();
    }
  }
  async _decodeLines() {
    if (!this.ctx) return;
    for (const id of Object.keys(this._bytes)) {
      const bytes = this._bytes[id]; delete this._bytes[id];
      // The callback form is the one that every browser knows.
      try { this._lines[id] = await new Promise((ok, no) => { this.ctx.decodeAudioData(bytes, ok, no)?.catch?.(no); }); } catch { /* the caption still shows */ }
    }
  }
  async loadVoice() { await this._decodeLines(); await this._fetchLines(Object.keys(RADIO)); }

  // Mission control says a line. Returns its length in seconds. Only one line is on the air at a time: an urgent one
  // cuts in, any other waits for the end of the one before it, and is dropped if that takes too long.
  say(id, { after = 0 } = {}) {
    const line = RADIO[id];
    if (!line) return 0;
    const now = this._clock(), item = { id, at: now + after, until: now + after + 4.2 };
    if (this._line && now >= this._line.end) this._line = null;
    if (after <= 0 && (!this._line || URGENT.has(id))) this._speak(id, now);
    else if (!(this._waiting && URGENT.has(this._waiting.id) && !URGENT.has(id))) this._waiting = item;
    return line.sec;
  }

  _radioTick() {
    const w = this._waiting;
    if (!w) return;
    const now = this._clock(), busy = this._line && now < this._line.end + 0.25 && !URGENT.has(w.id);
    if (now > w.until) this._waiting = null;
    else if (now >= w.at && !busy) { this._waiting = null; this._speak(w.id, now); }
  }

  _speak(id, now) {
    const { text, sec, hush = 0 } = RADIO[id];
    this._told[id] = true;
    this._cutLine();
    this._line = { id, end: now + sec, src: null, gain: null };
    if (this.ctx) {
      const t = this.ctx.currentTime + 0.01, buffer = this._lines[id], g = this._gain(1, this._radio);
      if (buffer) {
        const s = this.ctx.createBufferSource(); s.buffer = buffer; s.connect(g); s.start(t); s.onended = () => g.disconnect();
        this._line.src = s; this._line.gain = g;
      } else this._static(t, sec, g);
      // Everything steps back while it lasts, and the score leaves a hole where voices live.
      // `hush`: for that long the words get the air almost to themselves.
      const u = this._under.gain, c = this._cut.gain, end = t + sec - 0.1;
      this._instead(u, hush ? 0.25 : 0.55, 0.03, t); this._instead(c, hush ? -13 : -10, 0.03, t);
      if (hush) { this._to(u, 0.6, 0.05, t + hush); this._to(c, -10, 0.05, t + hush); }
      this._to(u, 1, 0.2, end); this._to(c, 0, 0.2, end);
    }
    this.onCaption?.(text, sec);
  }

  // The recording is not here: an open channel for as long as the words show.
  _static(t, sec, out) {
    const g = this._gain(0, out), bp = this._filter('bandpass', 1700, 0.5, g), s = this._source('noise', 1, bp);
    for (const [at, v, tau] of [[0, 0.5, 0.002], [0.03, 0.05, 0.02], [sec - 0.12, 0.4, 0.004], [sec - 0.06, 0, 0.012]]) this._to(g.gain, v, tau, t + at);
    this._line.src = s; this._line.gain = g; this._start([s], [bp, g, out], t, t + sec + 0.1);
  }

  _cutLine() {
    const l = this._line; this._line = null;
    if (!l?.src || !this.ctx) return;
    const t = this.ctx.currentTime;
    this._instead(l.gain.gain, 0, 0.012, t); try { l.src.stop(t + 0.12); } catch { /* over already */ }
    this._instead(this._under.gain, 1, 0.05, t); this._instead(this._cut.gain, 0, 0.05, t);
  }

  // What mission control has to say about an event of the run.
  _talk(e) {
    const told = this._told, now = this._clock();
    if (e.type === 'shieldBreak' && !told.shield) this.say('shield', { after: 0.55 });
    else if (e.type === 'danger' && e.on && (!told.behind || (now - this._warned > 45 && Math.random() < 0.5))) { this._warned = now; this.say('behind', { after: 0.15 }); }
    else if (e.type === 'milestone' && MILES[e.dist]) this.say(MILES[e.dist], { after: 0.55 });
    else if (e.type === 'crash') {
      this._waiting = null; this._cutLine();
      // Not after every crash: silence says it too.
      if (this._lost < 0 || Math.random() < 0.6) { this._lost = this._lost < 0 ? 0 : (this._lost + 1 + (Math.random() * 2 | 0)) % 3; this.say(['lost1', 'lost2', 'lost3'][this._lost], { after: 1.2 }); }
    }
  }

  // ---- score

  _setKey(n, t) {
    const { def, lap } = sectorInfo(n), m = def.mood;
    this._sector = n; this._way = clamp(n / LAST, 0, 1);
    this._style = STYLES[def.id] ?? STYLES.intake;
    this._key = { ...SCALES[m.scale] ?? SCALES.minor, root: m.root, bright: m.bright };
    this._tempo(Math.min(160, m.bpm + lap * 2), t);       // every lap of the six a little faster
    this._seq = new Rng('arc-music-' + n);
    this._tune(t);
    this._to(this._choir.gain, this._style.choir, 0.5, t);
  }

  // Everything that hums follows the key, so the engine and the shield are always in tune with the score.
  _tune(t) {
    const low = intoOctave(this._key.root, 33);
    this._drone.forEach((o, i) => this._to(o.frequency, hz(low + (i === 2 ? 12 : 0)), 0.06, t));
    this._engine.hum.forEach((o, i) => this._to(o.frequency, hz(low + 24 + i * 7), 0.06, t));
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

  // The run opens at full tilt: the first beat of the first bar is already the chase.
  startRun(n = 0) {
    const was = this.mode, told = this._told;
    this.dead = false; this._streak = 0; this._cellRun = 0;
    this._speed = 0; this._arc = 0; this._boost = 0; this._danger = 0; this._height = null;
    this._takes++; this._told = {}; this._warned = this._clock(); this._waiting = null;
    this._enter('run', n);
    // "Get out" is the one line nobody may miss: it runs on over the start, and is said here if the scene was skipped before it.
    if (was === 'intro') { this._quietRuns = 0; if (!told.out) this.say('out'); else if (this._line && this._line.id !== 'out') this._cutLine(); }
    else { this._cutLine(); if (this._takes > 1 && ++this._quietRuns > 2 && Math.random() < 0.5) { this._quietRuns = 0; this.say('again', { after: 0.4 }); } }
    if (!this.ctx) return;
    const t = this._next;
    this._air(t, { f: [3200, 1400, 200], q: 0.6, gain: 0.5, attack: 0.02, tau: 0.3, out: this.buses.fxWide });
    this._hit('boom', t, 0.5, { out: this.buses.fxWide, tau: 0.5, rate: 0.8 });
  }

  title() { this._told = {}; this._waiting = null; this._cutLine(); this.dead = false; this._enter('title', 0); if (this.ctx) this._tempo(TITLE.bpm, this._next); }

  // The intro is the bomb and the flight from it, the outro the way out. Their moments come through cue().
  scene(name) {
    this._told = {}; this._waiting = null; this._cutLine(); this.dead = false;
    const last = name === 'outro';
    this._enter(name, last ? this._sector ?? LAST : 0);
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this._sc = {
      stage: 0, t0: now, engine: last ? 1 : 0, boost: last ? 0.6 : 0, heat: 0, cueT: 0,
      dry: this._gain(1, this.buses.fx), wide: this._gain(1, this.buses.fxWide), loops: [],
    };
    if (last) { this._hit('cymbal', this._next, 0.3); this._hit('boom', this._next, 0.5, { tau: 0.6 }); }
  }

  _enter(mode, n) {
    this.mode = mode; this._sector = n; this._pending = null;
    this._paused = false; this._applyState();             // leaving the pause screen for home or a new run means sound again
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this._fadeVoices(now, 0.025); this._quiet(now, 0.02);
    // Drums that are booked but not yet heard go down with their own gain.
    const kit = this._kit; this._instead(kit.gain, 0, 0.015, now); setTimeout(() => kit.disconnect(), 1500); this._kit = this._gain(1, this.buses.drums);
    this._next = now + 0.05; this._step = 0; this._bar = 0; this._form = 0; this._part = PARTS.drive; this._airy = false;
    this._setKey(n, this._next);
    this._leaveScene(now);                                // after the key, whose new tempo opens the delay again
    this._muffle(OPEN, 0.02, now); this._instead(this._chop.gain, 1, 0.02, now); this._instead(this._duckAll.gain, 1, 0.02, now);
    this._musicTo({ title: 0.9, free: 0.8, intro: 0.6 }[mode] ?? 1, 0.02, now);
    this._instead(this._droneAmp.gain, mode === 'title' ? 0.5 : mode === 'run' ? 0.2 : 0.35, 0.3, now);
    this._instead(this._lift.gain, 0, 0.05, now);
    if (this._fire) { this._to(this._fire.g.gain, 0, 0.03, now); this._heat(0, now); }
  }

  _leaveScene(now, hush = true) {
    const sc = this._sc; this._sc = null;
    if (!sc) return;
    for (const g of [sc.dry, sc.wide]) { this._instead(g.gain, 0, 0.025, now); setTimeout(() => g.disconnect(), 1500); }
    for (const l of sc.loops) l.stop(now + 0.3);
    if (hush) this._echo(now);
    if (this.mode !== 'run') this._engineOff(0.03);       // into a run the engine simply keeps burning
  }

  // These drop whatever was already booked, so an old plan cannot undo them.
  _instead(param, v, tau, t) { param.cancelScheduledValues(t); this._to(param, v, tau, t); }
  _musicTo(v, tau, t) { this._instead(this._music.gain, v, tau, t); }
  _muffle(f, tau, t) { for (const p of [this._musicLP, this._sendLP]) this._instead(p.frequency, f, tau, t); }
  _quiet(t, tau = 0.03) { for (const p of [this._bass.amp, this._bass.sub, this._pluck.amp]) this._instead(p, 0, tau, t); }

  // The music fades with the wreck; effects already in the air are left to ring out. After an escape it finds peace.
  endRun() {
    if (this.mode === 'outro') {
      const told = this._told.clear, rest = this._sc?.stage === 3; this.dead = false;
      if (rest) { this.mode = 'free'; this._leaveScene(this.ctx.currentTime, false); } else this._enter('free', this._sector); if (!told) this.say('clear'); else if (this._line?.id !== 'clear') this._cutLine();
      if (this.ctx && !rest) this._calm(this._next);
      return;
    }
    if (this.mode === 'intro') { this._waiting = null; this._cutLine(); this._enter(null, 0); if (this.ctx) this._musicTo(0, 0.02, this.ctx.currentTime); return; }
    if (this.mode !== 'run') return;
    this.mode = this.ctx ? 'ending' : null;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this._endAt = now + 5; this._pending = null;
    this._musicTo(0, 0.9, now); this._to(this._droneAmp.gain, 0, 0.8, now);
    this._heat(0, now); this._dreadOff(now);
    this._engineOff(0.15);
  }

  _calm(t) { this._key = { ...SCALES.major, root: 41, bright: 0.6 }; this._tune(t); this._tempo(FREE.bpm, t); this._to(this._choir.gain, 0.6, 0.5, t); }

  // The new key lands on a bar line; until then a riser carries the tension.
  setSector(n) {
    if (this.mode !== 'run' || n === (this._pending?.n ?? this._sector)) return;
    if (!this.ctx) { this._sector = n; return; }
    if (this._pending) { this._pending.n = n; return; }
    const now = this.ctx.currentTime, bar = this._stepDur * 16;
    let at = this._next + mod(16 - this._step, 16) * this._stepDur;
    while (at < now + 0.95) at += bar;
    this._pending = { n, at };
    this._riser(now + 0.02, at, sectorInfo(n).def.mood.root);
  }

  _riser(t0, t1, root, gain = 1) {
    const p = this._pan(0, this.buses.lead), g = this._gain(0, p);
    const f = this._filter('bandpass', 300, 0.9, g), s = this._source('noise', 1, f);
    f.frequency.setValueAtTime(300, t0); f.frequency.exponentialRampToValueAtTime(6500, t1);
    g.gain.setValueAtTime(0.004, t0); g.gain.exponentialRampToValueAtTime(0.7 * gain, t1 - 0.03); g.gain.linearRampToValueAtTime(0, t1 - 0.012);
    this._start([s], [f, g, p], t0, t1 + 0.01, g.gain);
    // Two saws climb two octaves and arrive on the new root.
    const top = hz(intoOctave(root, 62)), a = this._gain(0, p), lp = this._filter('lowpass', 300, 2, a);
    const saws = [-12, 12].map((d) => this._osc('sawtooth', top / 4, d, lp));
    for (const o of saws) { o.frequency.setValueAtTime(top / 4, t0); o.frequency.exponentialRampToValueAtTime(top, t1); }
    lp.frequency.setValueAtTime(300, t0); lp.frequency.exponentialRampToValueAtTime(4200, t1);
    a.gain.setValueAtTime(0, t0); a.gain.linearRampToValueAtTime(0.15 * gain, t1 - 0.03); a.gain.linearRampToValueAtTime(0, t1 - 0.012);
    this._start(saws, [lp, a], t0, t1 + 0.02, a.gain);
  }

  // Books everything due soon. The game calls it from a timer; tests call it by hand.
  tick() {
    this._radioTick();
    if (!this.ctx || !this.mode) return;
    const now = this.ctx.currentTime, sc = this._sc;
    if (sc?.calmAt && now > sc.calmAt - 0.05) {           // the wave has passed: the theme again, at rest
      sc.calmAt = 0; sc.stage = 3; this._kit = this._gain(1, this.buses.drums); this._next = now + 0.05; this._step = this._bar = 0; this._calm(this._next);
    }
    if (this.mode === 'ending' && now > this._endAt) { this.mode = null; this._fadeVoices(now, 0.05); this._quiet(now); return; }
    while (this._next < now + LOOKAHEAD) {
      // After a stall, keep the grid and the harmony but stay silent for the steps that were missed.
      if (this._step === 0) this._planBar(this._next);
      if (this._next >= now - 0.03) this._playStep(this._next);
      this._next += this._stepDur;
      if (++this._step === 16) { this._step = 0; this._bar++; }
    }
  }

  // Decides what the coming bar holds: a new sector's key, the section, the chord and how brightly it all plays.
  _planBar(t) {
    const run = this.mode === 'run', b = this._key.bright;
    let landed = false;
    if (this._pending && t > this._pending.at - 0.01) {
      this._setKey(this._pending.n, t); this._pending = null; landed = true;
      this._bar += mod(-this._bar, 8);
      this._fadeVoices(t, 0.05);
      this._hit('boom', t, 0.55, { out: this.buses.fxWide, tau: 0.6 });
    }
    if (this.dead || this.mode === 'ending') return;
    const bar8 = this._bar % 8, phrase = Math.floor(this._bar / 8);
    if (run) {
      if (bar8 === 0) {
        let s = FORM[this._form++ % FORM.length];
        if (s === 'air' && (landed || this._danger > 0)) s = 'drop';       // a gateway, or the fire at our heels, is no time to breathe
        this._part = PARTS[s]; this._airy = s === 'air'; this._variant = this._form % 2;
        if (s !== 'air') { this._hit('cymbal', t, 0.26); this._hit('tom', t, 0.6, { rate: 0.75 }); }
      }
      if (this._airy && bar8 === 4) this._riser(t, t + 64 * this._stepDur, this._key.root, 0.7);
      this._energy = clamp(0.5 + 0.2 * this._way + 0.3 * this._speed, 0, 1);
      this._arpLine = this._style.arp[(Math.floor(this._bar / 4) + this._takes) % 2];
      if (!this._line) this._to(this._music.gain, 0.86 + 0.14 * this._energy, 0.4, t);
      for (const f of this._padLP) this._to(f.frequency, 800 + 1900 * b + 1500 * this._energy, 0.5, t);
      if (bar8 === 3 && phrase % 2 && !(this._danger > 0)) this._klaxon(t, 0.16);      // the ship's own alarm, far down the hall
    }
    const prog = run ? this._style.prog[(phrase + this._takes) % 2] : this.mode === 'title' ? TITLE.prog : this.mode === 'free' || this._sc?.stage === 3 ? FREE.prog : this.mode === 'intro' ? [0, 0, 1, 1, 0, 0, 1, 1] : [0, 5, 3, 6, 0, 5, 2, 4];
    if (bar8 === 0 || prog[bar8] !== this._chord) {       // one long pad chord for as many bars as it lasts
      let bars = 1; while (bar8 + bars < 8 && prog[bar8 + bars] === prog[bar8]) bars++;
      this._chord = prog[bar8]; this._padEnd = t + bars * 16 * this._stepDur; this._padDue = true;
    }
    if (this.mode === 'title') {
      for (const f of this._padLP) this._to(f.frequency, 620, 1.5, t);
      if (bar8 % 4 === 0) this._hit('boom', t, 0.55, { rate: 0.5, out: this.buses.far });     // something gives way, decks below
      if (bar8 === 6) this._klaxon(t, 0.2, { up: 0 });
    } else if (!run) for (const f of this._padLP) this._to(f.frequency, this.mode === 'intro' ? 700 : 2600, 0.8, t);
  }

  _playStep(t) {
    const m = this.mode;
    if (this.dead || m === 'ending') { this._deadStep(t); return; }
    const quiet = this._sc ? this._sc.stage === (m === 'intro' ? 1 : 2) : false;
    if (this._padDue && !quiet) {
      this._padDue = false; const p = this._part, len = this._padEnd - t;
      if (m !== 'run') this._pad(t, this._chord, len, m === 'title' ? 0.05 : m === 'intro' ? 0.045 : 0.06);
      else if (p.has('gate') || p.has('pad')) this._pad(t, this._chord, len, (p.has('gate') ? 0.085 : 0.06) + 0.012 * this._energy);
    }
    if (quiet) return;
    if (m === 'run') this._runStep(t); else if (m === 'title') this._titleStep(t); else if (m === 'intro') this._introStep(t);
    else if (m === 'free' || this._sc?.stage === 3) this._calmStep(t); else this._outroStep(t);
  }

  _runStep(t) {
    const st = this._style, step = this._step, bar8 = this._bar % 8, r = this._seq, d = this._stepDur, dg = this._danger;
    // With the fire close there is no rest: the drums stay in whatever the arrangement says.
    const air = this._airy && !(dg > 0), part = this._airy && dg > 0 ? PARTS.drop : this._part, climb = air && bar8 >= 4;
    const left = this._pending ? Math.round((this._pending.at - t) / d) : 99, turn = this._pending ? this._pending.n % 3 : 0;
    const fill = left > 16 && !air && bar8 === 7 && step >= 8, small = left > 16 && !air && bar8 === 3 && step >= 12;
    const hush = left <= 8 && turn === 2;                 // every third gateway: half a bar of nothing but the riser

    // Drums.
    if (left > 8 && !fill && (part.has('kick') || climb)) { const v = hit(climb ? '9...9...9...9...' : st.kick, step); if (v) this._kick(t, climb ? 0.5 + 0.1 * (bar8 - 4) : v); }
    if (left > 8 && !fill && !small && part.has('snare')) { const v = hit(st.snare, step); if (v) this._hit('snare', t, v * 0.56, { rate: r.range(0.97, 1.03) }); }
    if (fill || small) this._hit('tom', t, 0.42 + 0.03 * (step - 8), { rate: 1.6 - 0.11 * (step - 8), pan: 0.5 - 0.14 * (step - 8) });
    if (climb && (bar8 === 7 || step % (bar8 === 6 ? 2 : 4) === 0)) this._hit('snare', t, 0.08 + 0.05 * (bar8 - 4) + (bar8 === 7 ? 0.008 * step : 0), { rate: 1 + 0.08 * (bar8 - 4), tau: 0.06 });
    if (left <= 12 && left > 0 && !hush && (left <= 4 || left % 2 === 0)) {         // a roll into the change, twice as fast for the last beat
      if (turn === 0) this._hit('snare', t, 0.14 + 0.024 * (12 - left), { rate: 1.05 + 0.03 * (12 - left), tau: 0.06 });
      else if (turn === 1) this._hit('tom', t, 0.4 + 0.03 * (12 - left), { rate: 0.8 + 0.07 * (12 - left), pan: left % 4 ? 0.4 : -0.4 });
    }
    if (part.has('metal') && left > 8) { const v = hit(st.metal, step) || (step === 10 ? 0.5 : 0); if (v) this._hit('anvil', t, v * 0.2, { rate: r.pick([0.75, 1, 1.25]), pan: r.range(-0.6, 0.6) }); }
    const war = dg > 0 ? hit(CHASED, step) * (0.45 + 0.3 * dg) : part.has('tom') && !fill ? hit(st.tom, step) * 0.62 : air && bar8 < 4 ? hit('9.....6.........', step) * 0.7 : 0;
    if (war && !hush) this._hit('tom', t, war, { rate: [0.8, 1, 0.9, 1.2][(step >> 1) % 4], pan: step % 4 < 2 ? -0.25 : 0.25 });
    if (dg > 0 && step === 0 && (this._bar % 2 === 0 || dg > 0.55)) this._klaxon(t, 0.2 + 0.4 * dg, { blasts: dg > 0.55 ? 3 : 2, len: 0.36 - 0.14 * dg, up: dg > 0.7 ? 8 : 7 });
    const hat = hit(st.hat, step);
    if (hat && (part.has('hat') || climb) && !hush) {
      const open = step === 14 && this._bar % 2 === 1;
      this._hit(open ? 'openHat' : 'hat', t + r.range(0, 0.003), hat * (open ? 0.36 : 0.5) * r.range(0.75, 1), { rate: r.range(0.94, 1.06), pan: r.range(-0.35, 0.35) });
    }
    if ((part.has('ride') || this._boost > 0.4) && step % 4 === 2 && !hush) this._hit('openHat', t, 0.24, { rate: 0.86, tau: 0.07, pan: 0.3 });

    // Bass. Fifth and octave are measured from the chord, inside the scale.
    const line = st.bass[this._variant], v = air ? (bar8 < 4 ? (step === 0 ? 1 : 0) : hit('9.7.9.7.9.7.9.7.', step)) : hit(line, step);
    if (v && !hush) {
      let len = 1; while (step + len < 16 && !(air ? bar8 >= 4 && (step + len) % 2 === 0 : hit(line, step + len))) len++;
      const low = intoOctave(this._deg(this._chord), 31), up = air ? 0 : hit(st.oct[this._variant], step) * 9;
      this._bassNote(t, low + (up ? this._deg(this._chord + up) - this._deg(this._chord) : 0), len * d * (air ? 0.9 : st.hold), v);
    }

    if (part.has('gate')) { const g = hit(st.gate, step); if (g) { this._to(this._chop.gain, g, 0.004, t); this._to(this._chop.gain, 0.07, 0.03, t + d * 0.6); } }
    else if (step === 0) this._to(this._chop.gain, 1, 0.05, t);

    if ((part.has('arp') || climb || this._boost > 0.4) && !hush) {
      const c = this._arpLine.charCodeAt(step) - 48;
      if (c >= 0 && r.next() > 0.05) this._arpNote(t, c, (step % 4 === 0 ? 1 : 0.75) * (step % 2 ? 0.8 : 1));
    }
    if (part.has('lead') && left > 4) this._theme(t, (midi, len) => this._lead(t, midi, len));
    if (part.has('wail') && step === 0 && bar8 % 2 === 0 && left > 16) { const [a, b] = [[4, 5], [4, 7], [4, 5], [6, 8]][bar8 >> 1]; this._wail(t, a, b, 28 * d); }
  }

  // After the crash: only a muffled heartbeat and the last chord.
  _deadStep(t) {
    if (this._step === 0 || this._step === 3) this._hit('kick', t, this._step ? 0.35 : 0.6, { rate: 0.8 });
    if (this._step === 0 && this._bar % 2 === 0) this._pad(t, 0, 32 * this._stepDur, 0.05);
  }

  // The title waits like a fuse: a clock, a pulse in the deep, and the theme down where the hull hums.
  _titleStep(t) {
    const step = this._step, r = this._seq, sing = Math.floor(this._bar / 8) % 2 === 0;
    this._energy = 0.1 + 0.12 * ((this._bar % 8) / 8);
    if (step === 0 || step === 3) this._kick(t, step ? 0.4 : 0.62);
    const k = hit(TITLE.tick, step); if (k) this._hit('hat', t, k * 0.11, { rate: step % 4 ? 0.7 : 0.55, pan: step % 8 < 4 ? -0.4 : 0.4 });
    const v = hit(TITLE.pulse, step); if (v) this._bassNote(t, intoOctave(this._deg(this._chord), 31), this._stepDur * 1.1, v * 0.7);
    if (sing) this._theme(t, (midi, len) => this._lead(t, midi, len, { gain: 0.1, cut: 620, sub: 0.7 }), 45);
    else if (step % 4 === 2) this._bell(t + r.range(0, 0.01), this._arpTone(r.pick([0, 1, 2, 1])), { ratio: 2, index: 1.4, layer: 'piano', music: true, gain: 0.06, tau: 0.5, pan: r.range(-0.6, 0.6), out: this.buses.arp });
  }

  // Free: the same theme, in major and in no hurry.
  _calmStep(t) {
    const r = this._seq, alone = Math.floor(this._bar / 8) % 2 === 1;
    const key = (midi, opts) => this._bell(t, midi, { ratio: 2, layer: 'piano', music: true, ...opts });
    if (!alone) this._theme(t, (midi, len) => key(midi, { gain: 0.15, tau: clamp(len * 0.6, 0.5, 1.4), index: 1.3, pan: r.range(-0.2, 0.2), out: this.buses.lead }));
    const note = hit('1...3...5...4...', this._step) * 9;
    if (note) key(this._arpTone(Math.round(note) - 1), { gain: alone ? 0.1 : 0.05, tau: 0.6, index: 1.1, pan: r.range(-0.5, 0.5), out: this.buses.arp });
  }

  // Intro. Stage 0, the dive: a pulse that tightens. 1: silence. 2: the alarm, every drum there is. 3: a roll into the run.
  _introStep(t) {
    const sc = this._sc, step = this._step, d = this._stepDur, root = intoOctave(this._key.root, 31);
    if (sc.stage === 0) {
      const u = clamp((t - sc.t0) / 3.6, 0, 1); this._energy = 0.12 + 0.5 * u;
      if (step % 4 === 0) this._kick(t, 0.5 + 0.35 * u); else this._bassNote(t, root + (step === 15 ? 1 : 0), d * 0.55, 0.45 + 0.45 * u);
      if (step % 2 === 0) this._hit('hat', t, 0.05 + 0.13 * u, { pan: step % 4 ? 0.3 : -0.3 });
      if (step % 8 === 6) this._hit('tom', t, 0.2 + 0.3 * u, { rate: 0.9 });
      return;
    }
    this._energy = 0.6;
    if (step % 4 === 0) this._kick(t, 0.95);
    if (step % 4 || sc.stage === 3) this._bassNote(t, root + ([14, 15].includes(step) ? 1 : 0), d * 0.55, 0.85);
    const v = hit(CHASED, step); if (v) this._hit('tom', t, v * 0.8, { rate: [0.8, 1, 0.9, 1.2][(step >> 1) % 4], pan: step % 4 < 2 ? -0.3 : 0.3 });
    if (step === 4 || step === 12) this._hit('snare', t, 0.32);
    if (sc.stage === 3) this._hit('snare', t, Math.min(0.42, 0.12 + 0.3 * (t - sc.cueT)), { rate: 1.1, tau: 0.06 });
    else if (step === 0 || step === 8) this._klaxon(t, 0.4, { out: sc.wide, blasts: 1, len: 0.42, up: step ? 6 : 7 });
  }

  // Outro. Stage 0: out through the breach at full cry. 1: open space, no drums left. 2: silence. 3: peace.
  _outroStep(t) {
    const sc = this._sc, step = this._step, d = this._stepDur, bar8 = this._bar % 8;
    this._energy = 0.9;
    this._theme(t, (midi, len) => this._lead(t, midi, len, { gain: sc.stage ? 0.05 : 0.08 }), sc.stage ? 69 : 57);
    if (step % 4 === 2) this._arpNote(t, [0, 2, 4, 5][step >> 2], 0.8);
    if (sc.stage) return;
    if (step === 0 || step === 10) this._kick(t, 1);
    if (step === 8) this._hit('snare', t, 0.45);
    const v = hit(bar8 % 2 ? '9..9..9.9.9.9999' : '9..9..9.....9.9.', step); if (v) this._hit('tom', t, v * 0.75, { rate: [0.75, 1, 0.9, 1.15][step % 4], pan: step % 2 ? 0.3 : -0.3 });
    if (step % 2 === 0) this._bassNote(t, intoOctave(this._deg(this._chord), 31), d * 1.6, step % 4 ? 0.7 : 1);
  }

  _theme(t, play, low = 57) {
    const at = (this._bar % 8) * 16 + this._step, step = this._step;
    for (const [s, len, deg] of THEME) {
      if (s !== at) continue;
      let d = deg;
      if (step === 0 || step === 3 || step === 8) for (const o of [0, -1, 1, -2, 2]) if ([0, 2, 4].includes(mod(deg + o - this._chord, 7))) { d = deg + o; break; }
      play(this._deg(d, intoOctave(this._key.root, low)), len * this._stepDur);
    }
  }

  _kick(t, v) {
    this._hit('kick', t, 0.68 * v);
    // Everything tonal leans away from the kick: the pump that makes the bar feel pushed.
    for (const [name, floor] of [['pad', 0.35], ['bass', 0.22], ['arp', 0.55]]) {
      const g = this._ducks[name].gain; this._to(g, 1 - (1 - floor) * v, 0.005, t); this._to(g, 1, 0.075, t + 0.06);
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
    const run = this.mode === 'run';                      // the chase wants its chords at once, the title lets them swell
    amp.gain.setValueAtTime(0, t); this._to(amp.gain, level, run ? 0.01 : 0.28, t); this._to(amp.gain, 0, run ? 0.08 : 0.4, t + len - 0.03);
    this._start(oscs, [...sides, amp], t, t + len + (run ? 0.6 : 2.8), amp.gain);
  }

  _bassNote(t, midi, len, v) {
    const b = this._bass, f = hz(midi), e = this._energy, push = 1 + 1.2 * this._boost + 0.6 * this._danger;
    const open = (170 + (380 + 800 * this._key.bright) * e * Math.sqrt(this._style.drive)) * push;
    for (const o of b.oscs) this._to(o.frequency, f, 0.004, t);
    this._to(b.amp, 0.4 * v * (0.8 + 0.25 * this._style.drive), 0.003, t); this._to(b.amp, 0, 0.022, t + len);
    this._to(b.sub, 0.25 * v, 0.004, t); this._to(b.sub, 0, 0.03, t + len);
    this._to(b.bite, 0.25 + 1.15 * e * (this._style.drive - 0.3) * (0.6 + 0.4 * push), 0.02, t);
    for (const c of b.cut) { this._to(c, open * (1.7 + 2.2 * v), 0.004, t); this._to(c, open, 0.055, t + 0.02); }
    this.onNote?.('bass', midi, t);
  }

  // Chord tone i, counted up from the chord root in the octave from A below middle C.
  _arpTone(i) {
    const root = this._deg(this._chord);
    return this._deg(this._chord + [0, 2, 4, 7, 9, 11, 14][clamp(i, 0, 6)]) - root + intoOctave(root, 57);
  }

  _arpNote(t, i, v) {
    const midi = this._arpTone(i) + (this._boost > 0.4 ? 12 : 0), pan = this._step % 4 < 2 ? -0.4 : 0.4, b = this._key.bright;
    if (this._style.voice === 'glass') {
      this._bell(t, midi + (midi < 76 ? 12 : 0), { gain: 0.1 * v, tau: 0.14, ratio: 3, index: 0.9 + b, pan, out: this._ducks.arp, layer: 'arp', music: true });
      return;
    }
    const p = this._pluck, f = hz(midi);
    p.oscs.forEach((o) => o.frequency.setValueAtTime(f, t)); p.pan.setValueAtTime(pan, t);
    // A nearly full arc opens the filter: the music brightens as the shield comes within reach.
    this._to(p.cut, f * 2 + (1200 + 3200 * b) * v * (0.6 + 0.6 * this._energy + 0.5 * this._arc + 0.6 * this._boost), 0.001, t); this._to(p.cut, f * 1.3, 0.055, t + 0.012);
    this._to(p.amp, 0.1 * v, 0.002, t); this._to(p.amp, 0, 0.06, t + 0.03);
    this.onNote?.('arp', midi, t);
  }

  _lead(t, midi, len, { gain = 0.085, cut = 1900 + 2200 * this._key.bright, sub = 0.4 } = {}) {
    const f = hz(midi), g = this._gain(0, this.buses.lead), lp = this._filter('lowpass', cut * 0.4, 1.4, g);
    const oscs = [this._osc('sawtooth', f, -7, lp), this._osc('sawtooth', f, 8, lp), this._osc('square', f / 2, 0, this._gain(sub, lp))];
    const vib = this._gain(0), lfo = this._osc('sine', 5.6, 0, vib);
    for (const o of oscs) vib.connect(o.detune);
    this._to(vib.gain, 12, 0.2, t + 0.22);                // vibrato only once the note has settled
    this._to(lp.frequency, cut, 0.05, t); this._to(lp.frequency, cut * 0.6, 0.3, t + 0.12);
    g.gain.setValueAtTime(0, t); this._to(g.gain, gain, 0.01, t); this._to(g.gain, 0, 0.06, t + len * 0.9);
    this._start([...oscs, lfo], [vib, lp, g], t, t + len + 0.6, g.gain);
    this.onNote?.('lead', midi, t);
  }

  // The siren of the score: one long note that leans up into the next and sinks back.
  _wail(t, a, b, len) {
    const low = intoOctave(this._key.root, 57), f0 = hz(this._deg(a, low)), f1 = hz(this._deg(b, low));
    const g = this._gain(0, this.buses.lead), bp = this._filter('bandpass', 1500, 0.6, g), oscs = [-10, 11].map((d) => this._osc('sawtooth', f0, d, bp));
    for (const o of oscs) {
      o.frequency.setValueAtTime(f0, t); o.frequency.setValueAtTime(f0, t + len * 0.18); o.frequency.exponentialRampToValueAtTime(f1, t + len * 0.42);
      o.frequency.setValueAtTime(f1, t + len * 0.62); o.frequency.exponentialRampToValueAtTime(f0 * 0.94, t + len);
    }
    g.gain.setValueAtTime(0, t); this._to(g.gain, 0.16, 0.12, t); this._to(g.gain, 0, 0.12, t + len * 0.86);
    this._start(oscs, [bp, g], t, t + len + 0.3, g.gain);
    this.onNote?.('wail', this._deg(b, low), t);
  }

  // Nerves: two high strings a semitone apart, bowed in eighths, that climb as the fire closes.
  _dreadOn(t) {
    if (this._dread) return;
    const g = this._gain(0, this.buses.pad), bp = this._filter('bandpass', 1500, 0.7, g), trem = this._gain(0.55, bp);
    const lfo = this._osc('triangle', 1 / (2 * this._stepDur), 0, this._gain(0.45, trem.gain));
    const f = hz(intoOctave(this._key.root, 69)), oscs = [0, 1].map((k) => this._osc('sawtooth', f * 2 ** (k / 12), 0, trem));
    for (const o of [lfo, ...oscs]) o.start(t);
    this._dread = { g, bp, trem, lfo, oscs };
  }
  _dreadOff(t) {
    const d = this._dread; this._dread = null;
    if (!d) return;
    this._to(d.g.gain, 0, 0.12, t); for (const o of [d.lfo, ...d.oscs]) o.stop(t + 1);
    d.lfo.onended = () => { for (const n of [d.g, d.bp, d.trem, d.lfo, ...d.oscs]) n.disconnect(); };
  }

  // ---- engine and per-frame state

  // `turn` is sideways speed in m/s, `roll` is roll rate in rad/s: both make the engine strain. boost and danger run 0..1.
  update(dt, { speed01 = 0, arc = 0, shield = false, alive = true, align = 0, height = 0, turn = 0, roll = 0, boost = 0, danger = 0 } = {}) {
    this._radioTick();
    if (!this.ctx) return;
    const sc = this._sc;
    this._speed = clamp(speed01 || 0, 0, 1); this._arc = clamp(arc || 0, 0, 1);
    this._acc += dt;
    if (this._acc < 0.03) return;                         // 30 changes a second are plenty for a glide
    const step = this._acc; this._acc = 0;
    const climb = this._height === null ? 0 : clamp((height - this._height) / step / 40, -1, 1) || 0;
    this._height = height;
    const strain = Math.min(1, Math.max(Math.abs(turn) / 38, Math.abs(climb)) + Math.abs(roll) / 14) || 0;
    this._turn += (strain - this._turn) * Math.min(1, step * 9);

    const en = this._engine, now = this.ctx.currentTime, set = (p, v, tau = 0.08) => p.setTargetAtTime(v, now, tau);
    if (sc) this._heat(sc.heat, now);
    if (sc ? sc.engine <= 0 : this.mode !== 'run' || !alive || this.dead) { if (this._running) this._engineOff(0.05); if (!sc && this.mode !== 'run') this._boost = this._danger = 0; return; }
    this._running = true;
    const s = sc ? 0.4 : this._speed, w = sc ? 0 : this._turn, bo = this._boost = clamp((sc ? sc.boost : boost) || 0, 0, 1), k = sc ? sc.engine : 1;
    // Pitch climbs in gears (root, fifth, octave) so it never argues with the music, and boost pulls it up another fifth.
    const gear = s < 0.35 ? 0 : s < 0.7 ? 7 : 12, base = hz(intoOctave(this._key.root, 33) + gear) * 2 ** (7 * bo / 12);
    en.oscs.forEach((o, i) => { set(o.frequency, i === 2 ? base / 2 : base, bo > 0.05 ? 0.07 : 0.4); set(o.detune, [-12, 13, 0][i] + 90 * w); });
    set(en.lp.frequency, 300 + 1100 * s + 700 * w + 1700 * bo); set(en.throat.frequency, 420 + 420 * s + 500 * bo + 200 * w);
    set(en.amp.gain, k * (0.085 + 0.035 * s + 0.025 * w + 0.03 * bo));
    set(en.washBP.frequency, 480 + 1300 * s + 600 * w); set(en.wash.gain, k * (0.12 + 0.24 * s + 0.12 * w));
    set(en.hiss.gain, k * (0.014 + 0.06 * s + 0.03 * w + 0.05 * bo));
    set(en.whineBP.frequency, 1300 + 2300 * s + 260 * climb + 900 * bo); set(en.whine.gain, k * (0.08 + 0.18 * s));
    set(en.jet.gain, k * 0.24 * bo * bo, 0.05); set(en.jetBP.frequency, 260 + 620 * bo);
    set(en.flutter.frequency, 23 + 16 * s + 14 * bo); set(en.flutterAmt.gain, k * (0.016 + 0.014 * s + 0.018 * bo));
    set(en.out.pan, sc ? 0 : (clamp(turn / 38, -1, 1) || 0) * 0.35);
    if (sc) return;
    set(en.shield.gain, shield ? 0.035 : 0, 0.25);
    set(this._lift.gain, 4.5 * bo, 0.05);

    const dg = this._danger = clamp(danger || 0, 0, 1);
    this._heat(dg, now);
    if (dg > 0) {
      this._dreadOn(now); const d = this._dread, f = hz(intoOctave(this._key.root, 69)) * 2 ** (7 * dg / 12);
      d.oscs.forEach((o, i) => set(o.frequency, f * 2 ** (i / 12), 0.3)); set(d.g.gain, 0.05 + 0.13 * dg, 0.2); set(d.lfo.frequency, 1 / ((dg > 0.6 ? 1 : 2) * this._stepDur), 0.01);
    } else this._dreadOff(now);
    // A tiny latch click when the wing comes into line with the gap ahead.
    if (align > 0.96 && this._align < 0.96 && this._align > 0.5 && this._every('latch', 0.4)) {
      this._tone(now, { wave: 'triangle', f0: 2300, f1: 1500, glide: 0.02, gain: 0.05, attack: 0.001, tau: 0.012 });
    }
    this._align = align;
  }

  _engineOff(tau) {
    const e = this._engine; this._running = false;
    for (const g of [e.amp, e.wash, e.hiss, e.whine, e.flutterAmt, e.shield, e.jet]) this._to(g.gain, 0, tau);
  }

  // ---- scenes

  // A moment in the intro or the outro. Outside of them nothing happens, so a late cue cannot spill into a run.
  cue(name) {
    const sc = this._sc;
    if (!sc) return;
    const t = this.ctx.currentTime + 0.002; sc.cueT = t;
    this[`_cue_${name}`]?.(t, sc);
  }

  // Wind or fire that stays until the scene lets it go.
  _bed(sc, name, type, f, q, out) {
    const g = this._gain(0, out), b = this._filter(type, f, q, g), s = this._source(name, 1, b);
    s.start(this.ctx.currentTime, Math.random() * 3); sc.loops.push(s);
    s.onended = () => { for (const n of [s, b, g]) n.disconnect(); };
    return { gain: g.gain, f: b.frequency, s };
  }

  _cue_dive(t, sc) {
    // Down the shaft: the air builds, the engine screams past and away.
    sc.engine = 0.7; sc.wind = this._bed(sc, 'noise', 'bandpass', 260, 0.7, sc.dry); sc.gale = this._bed(sc, 'noise', 'bandpass', 900, 3, sc.wide);
    this._to(sc.wind.gain, 0.9, 1.4, t); this._to(sc.wind.f, 900, 1.8, t); this._to(sc.gale.gain, 0.4, 1.6, t); this._to(sc.gale.f, 1900, 2, t);
    this._air(t, { f: [240, 1700, 260], q: 0.8, gain: 1.6, attack: 0.3, tau: 0.3, pan: [-0.7, 0.6], out: sc.wide });
    this._tone(t, { wave: 'sawtooth', f0: 330, f1: 88, glide: 1.1, gain: 0.34, attack: 0.18, tau: 0.35, pan: 0.2, cut: 1500, out: sc.wide });
    this._tone(t, { f0: 90, f1: 34, glide: 0.9, gain: 0.7, attack: 0.05, tau: 0.35, out: sc.dry });
  }

  _cue_release(t, sc) {
    // Two clamps, one after the other, a breath of gas, and the craft jumps, lighter.
    for (const [at, r, v] of [[0, 0.55, 0.9], [0.085, 0.42, 1.1]]) { this._hit('anvil', t + at, v * 0.7, { rate: r, tau: 0.09, out: sc.dry }); this._tone(t + at, { f0: 170, f1: 52, glide: 0.09, gain: 0.9 * v, tau: 0.06, out: sc.dry }); }
    this._air(t + 0.05, { type: 'highpass', f: [2600, 4200, 6500], gain: 0.5, attack: 0.02, tau: 0.13, pan: [-0.2, 0.3], out: sc.dry });
    this._tone(t + 0.12, { wave: 'triangle', f0: 300, f1: 780, glide: 0.3, gain: 0.12, attack: 0.05, tau: 0.1, cut: 2200, out: sc.wide });
    sc.boost = 0.5;
  }

  _cue_fall(t, sc) {
    // The old, terrible whistle. It sinks for as long as it takes, and the impact cuts it.
    const g = this._gain(0, sc.wide), vib = this._gain(16), lfo = this._osc('sine', 7.5, 0, vib);
    const oscs = [this._osc('sine', 1980, 0, g), this._osc('triangle', 1990, 0, this._gain(0.35, g))];
    for (const o of oscs) { vib.connect(o.detune); o.frequency.setValueAtTime(o === oscs[0] ? 1980 : 1990, t); o.frequency.exponentialRampToValueAtTime(o === oscs[0] ? 520 : 516, t + 1.5); }
    this._to(g.gain, 0.34, 0.25, t); this._start([...oscs, lfo], [g, vib], t, t + 5); sc.loops.push(...oscs, lfo);
    sc.whistle = g.gain; sc.engine = 0; sc.boost = 0;
    if (sc.gale) { this._to(sc.gale.gain, 1, 0.4, t); this._to(sc.gale.f, 2600, 0.7, t); this._to(sc.wind.gain, 1.3, 0.4, t); this._to(sc.wind.f, 1300, 0.7, t); }
  }

  _cue_impact(t, sc) {
    // It touches. For a heartbeat there is nothing at all. Then the reactor.
    sc.stage = 1; sc.engine = 0; sc.boost = 0;
    for (const p of [sc.whistle, sc.wind?.gain, sc.gale?.gain]) if (p) this._instead(p, 0, 0.008, t);
    this._fadeVoices(t, 0.012); this._quiet(t, 0.01); this._echo(t); this._instead(this._droneAmp.gain, 0, 0.01, t); this._instead(this._kit.gain, 0, 0.008, t);
    this._engineOff(0.008);
    this._hit('anvil', t, 0.25, { rate: 1.6, tau: 0.02, out: sc.dry });
    const at = t + HOLD, { dry, wide } = sc;
    this._hit('boom', at, 1.9, { rate: 0.4, out: dry }); this._hit('boom', at, 1.3, { rate: 0.85, out: wide }); this._hit('boom', at, 0.9, { rate: 2.1, out: dry });
    this._tone(at, { f0: 96, f1: 24, glide: 1.9, gain: 1.7, attack: 0.004, tau: 1.0, out: dry });
    this._hit('anvil', at + 0.04, 0.8, { rate: 0.26, out: wide }); this._hit('debris', at + 0.45, 0.9, { rate: 0.55, out: wide });
    this._air(at, { type: 'lowpass', f: [5200, 3800, 160], q: 0.3, gain: 2.2, attack: 0.012, tau: 0.75, out: dry });
    this._hit('boom', at + 0.62, 0.8, { rate: 0.62, out: wide, pan: -0.5 });
    const burn = this._bed(sc, 'fire', 'lowpass', 300, 0.4, dry);                    // and then it burns, below
    this._to(burn.gain, 1.2, 0.2, at); this._to(burn.f, 1100, 0.4, at); this._to(burn.gain, 0.5, 0.3, at + 0.5);
    sc.burn = burn;
  }

  _cue_alarm(t, sc) {
    // Every horn in the ship, and the drums that will not stop again until open space.
    sc.stage = 2; sc.engine = 0.75; this._musicTo(1, 0.02, t);
    this._kit = this._gain(1, this.buses.drums); this._next = t; this._step = 0; this._bar = 0; this._padDue = false;
    this._to(this._droneAmp.gain, 0.4, 0.1, t);
    this._hit('tom', t, 0.9, { rate: 0.7 }); this._hit('cymbal', t, 0.2);
  }

  _cue_ignite(t, sc) {
    sc.engine = 1; sc.boost = 0.35;
    this._hit('crackle', t, 0.8, { out: sc.dry, rate: 0.8, tau: 0.09 });
    this._tone(t, { wave: 'sawtooth', f0: 60, f1: 340, glide: 0.22, gain: 0.4, attack: 0.02, tau: 0.14, cut: 1500, out: sc.dry });
    this._air(t, { f: [200, 1500, 2600], q: 0.8, gain: 1.1, attack: 0.16, tau: 0.08, out: sc.dry });
  }

  _cue_launch(t, sc) {
    if (sc.stage === 2) sc.stage = 3;
    sc.engine = 1.15; sc.boost = 1;
    this._ignition(t, 1.5, sc.dry, sc.wide);
    if (this.mode === 'intro') this._riser(t + 0.02, t + 1.05, this._key.root, 0.8);
  }

  _cue_burst(t, sc) {
    // Out through the last wall: a clap, then the air is gone and with it nearly every sound.
    sc.stage = this.mode === 'outro' ? 1 : sc.stage; sc.boost = 0.35; sc.engine = 0.3;
    this._hit('boom', t, 1.4, { rate: 0.7, out: sc.wide }); this._hit('debris', t + 0.04, 1, { rate: 0.8, out: sc.wide }); this._hit('boom', t, 0.8, { rate: 1.8, out: sc.dry });
    this._air(t, { type: 'lowpass', f: [6500, 3000, 110], q: 0.4, gain: 1.8, attack: 0.01, tau: 0.3, pan: [0, 0], out: sc.dry });
    this._tone(t, { f0: 120, f1: 30, glide: 0.8, gain: 1, tau: 0.35, out: sc.dry });
    if (this.mode === 'outro') { this._quiet(t); this._instead(this._kit.gain, 0, 0.03, t); }
  }

  _cue_finale(t, sc) {
    // The Arc goes. First the light, and no sound; then the wave.
    sc.stage = 2; sc.engine = 0; sc.boost = 0;
    this._fadeVoices(t, 0.05); this._quiet(t, 0.03); this._engineOff(0.06); this._instead(this._droneAmp.gain, 0, 0.05, t); this._instead(this._kit.gain, 0, 0.03, t); this._echo(t);
    const at = t + 0.9, { dry, wide } = sc;
    this._tone(t, { f0: 2400, f1: 2380, glide: 0.8, gain: 0.03, attack: 0.3, tau: 0.2, out: dry });               // a ringing in the ears
    this._hit('boom', at, 1.9, { rate: 0.3, out: dry }); this._hit('boom', at + 0.05, 1.1, { rate: 0.55, out: wide });
    this._tone(at, { f0: 74, f1: 21, glide: 3, gain: 1.7, attack: 0.12, tau: 1.5, out: dry });
    this._air(at, { type: 'lowpass', f: [260, 2400, 90], q: 0.4, gain: 1.9, attack: 0.35, tau: 1, pan: [-0.3, 0.3], out: wide });
    this._hit('debris', at + 1.1, 0.35, { rate: 0.4, out: wide });
    // Then the theme again, at rest.
    sc.calmAt = at + 1.3;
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
    if (!e || this.mode !== 'run') return;
    this._talk(e);
    if (e.type === 'crash') this.dead = true;
    const fx = this.ctx && this[`_on_${e.type}`];
    if (fx) fx.call(this, e, this.ctx.currentTime + 0.002);
  }

  // Step k of the key's five-note scale, as glass.
  _chime(t, k, gain, tau, pan, index = 1.5) {
    this._bell(t, this._penta(k, 62), { gain, tau, pan, ratio: 3, index, out: this.buses.fxWide, layer: 'chime' });
  }

  _on_thread({ perfect, gate }, t) {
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
    // A needle: the edges sing, and one more note far above the others.
    if (gate?.worth > 1) { this._chime(t + 0.15, n + 7, 0.1 * v, 0.5, 0, 2.2); this._air(t, { f: [3800, 6400, 2600], q: 9, gain: 0.5 * v, attack: 0.02, tau: 0.16, out: w }); }
  }

  // Through a window: the rush of air against its frame, on both sides at once. No chime, for nothing was won.
  _on_pass(e, t) {
    const v = this._room(0.35);
    for (const side of [-1, 1]) this._air(t, { f: [340, 1000, 160], q: 0.8, gain: 0.7 * v, attack: 0.045, tau: 0.1, pan: [side * 0.3, side * 0.9] });
    this._tone(t, { f0: 120, f1: 52, glide: 0.14, gain: 0.22 * v, tau: 0.07 });
  }

  // The fire surges after us: a roar that comes up from behind and rolls on.
  _on_flare(e, t) {
    const w = this.buses.fxWide;
    this._dip(0.3, t + 0.3, 0.7);
    this._hit('boom', t, 1, { rate: 0.42, out: w, tau: 1.1 });
    this._tone(t, { f0: 38, f1: 66, glide: 1.4, gain: 0.8, attack: 0.9, tau: 0.7 });
    this._air(t, { type: 'lowpass', f: [180, 2600, 160], q: 0.5, gain: 1.3, attack: 1, tau: 0.6, out: w });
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

  // The kick in the back. `v` scales it: the launch out of the reactor is the same thing, larger.
  _ignition(t, v, dry, wide) {
    this._tone(t, { f0: 150, f1: 36, glide: 0.2, gain: 1.1 * v, attack: 0.002, tau: 0.16, out: dry });
    this._hit('boom', t, 0.6 * v, { rate: 1.45, tau: 0.22, out: wide }); this._hit('crackle', t, 0.4 * v, { rate: 0.55, tau: 0.08, out: dry });
    this._air(t, { type: 'lowpass', f: [700, 6000, 1300], q: 0.7, gain: 0.9 * v, attack: 0.05, tau: 0.2, out: dry });
    this._tone(t, { wave: 'sawtooth', f0: 62, f1: 250, glide: 0.3, gain: 0.24 * v, attack: 0.03, tau: 0.16, cut: 1300, out: wide });
  }

  _on_boost({ on }, t) {
    if (on) {
      if (!this._every('ignite', 0.25)) return;
      this._ignition(t, 1, this.buses.fx, this.buses.fxWide); this._dip(0.25, t, 0.06); this._hit('cymbal', t, 0.16, { tau: 0.4 });
      return;
    }
    this._air(t, { f: [1500, 900, 130], q: 0.6, gain: 0.9, attack: 0.02, tau: 0.17 });
    this._tone(t, { wave: 'sawtooth', f0: 210, f1: 58, glide: 0.35, gain: 0.14, attack: 0.01, tau: 0.12, cut: 900 });
  }

  // The tank is dry: three coughs, each with less in it, and a click.
  _on_empty(e, t) {
    // Dry coughs, pitched where the chase leaves room for them.
    this._dip(0.4, t, 0.3);
    [[0, 1], [0.12, 0.7], [0.29, 0.42]].forEach(([at, v]) => {
      this._air(t + at, { f: [1300, 2600, 420], q: 0.9, gain: 2.6 * v, attack: 0.004, tau: 0.045 });
      this._tone(t + at, { wave: 'square', f0: 210, f1: 62, glide: 0.08, gain: 0.6 * v, attack: 0.003, tau: 0.04, cut: 1800 });
    });
    this._tone(t + 0.42, { wave: 'triangle', f0: 1500, f1: 700, glide: 0.03, gain: 0.25, attack: 0.001, tau: 0.018 });
  }

  // The fire has come into reach, or has been shaken off.
  _on_danger({ on }, t) {
    if (!on) { if (this._every('safe', 6)) this._air(t, { f: [900, 500, 90], q: 0.6, gain: 0.6, attack: 0.1, tau: 0.4, out: this.buses.fxWide }); return; }
    if (!this._every('danger', 4)) return;
    this._dip(0.3, t, 0.2);
    this._hit('boom', t, 0.6, { rate: 0.6, out: this.buses.fxWide, tau: 0.8 });
    this._klaxon(t + 0.05, 0.7, { blasts: 2, len: 0.24, up: 8 });
  }

  // Something blows up along the way. x is where across the hall, size 0..1 how big.
  _on_burst({ size = 0.5, x = 0 }, t) {
    if (!this._every('burst', 0.09)) return;
    const v = clamp(size || 0.3, 0.05, 1), pan = clamp((x || 0) / 184, -0.9, 0.9), g = this._room(0.6);
    this._hit('boom', t, (0.5 + 1.5 * v) * g, { rate: 1.25 - 0.7 * v, pan, cut: 700 + 1500 * v, out: this.buses.fxWide });
    if (v > 0.35) this._hit('debris', t + 0.12, 0.6 * v * g, { rate: 0.7, pan, cut: 3400, out: this.buses.fxWide });
  }

  // A distance mark: a hit, and the root, fifth and octave thrown up like a flare.
  _on_milestone({ dist }, t) {
    const last = dist > 95000, root = intoOctave(this._key.root, 57), w = this.buses.fxWide;
    this._dip(0.4, t, 0.35);
    this._hit('boom', t, 0.7, { rate: 0.75, tau: 0.7, out: w }); this._hit('cymbal', t, 0.3);
    [0, 7, 12, ...(last ? [19, 24] : [])].forEach((n, i) => {
      const f = hz(root + n), at = t + i * 0.09;
      for (const side of [-1, 1]) this._tone(at, { wave: 'sawtooth', f0: f * 0.97, f1: f, glide: 0.04, gain: 0.17, attack: 0.008, tau: 0.2 + 0.07 * i, pan: side * 0.6, cut: 3400, out: w, detune: side * 8 });
      this._chime(at, [0, 3, 5, 8, 10][i], 0.2, 0.5, 0);
    });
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

  _on_crash({ look }, t) {
    const now = this.ctx.currentTime, fx = this.buses.fx, w = this.buses.fxWide;
    this._streak = 0; this._pending = null;
    this._engineOff(look === 'blast' ? 0.25 : 0.05); this._dreadOff(now);
    this._fadeVoices(t, 0.2); this._quiet(t);
    this._to(this._lift.gain, 0, 0.1, now); this._instead(this._chop.gain, 1, 0.05, now);
    if (look === 'blast') { this._swallowed(t, fx, w); return; }
    this._muffle(300, 0.09, t);
    this._musicTo(0.8, 0.1, t); this._dip(0.7, t, 0.5);
    this._hit('boom', t, 1.3, { out: w });
    this._hit('boom', t + 0.015, 1, { out: fx, rate: 1.9 });
    this._hit('anvil', t, 0.7, { out: w, rate: 0.42 });
    this._hit('crackle', t + 0.02, 0.9, { out: fx, rate: 0.36 });      // slowed right down, sparks sound like tearing plate
    this._hit('debris', t + 0.1, 1.1, { out: w });
    this._air(t, { f: [5000, 2600, 300], q: 0.4, gain: 1.2, attack: 0.004, tau: 0.22, out: w });
    // The engine dies: a long fall through three octaves.
    this._tone(t + 0.05, { wave: 'sawtooth', f0: 300, f1: 34, glide: 1.7, gain: 0.3, attack: 0.03, tau: 0.6, cut: 1100, out: w });
    this._tone(t, { f0: 95, f1: 30, glide: 1.3, gain: 0.55, tau: 0.6 });
    // The fire that was chasing passes over what is left.
    if (this._fire) { this._to(this._fire.lp.frequency, 380, 0.6, now); this._to(this._fire.g.gain, 0.25, 0.5, now); }
  }

  // Taken by the fire: no blow, no metal. It closes over the ship from behind and the world goes dull inside it.
  _swallowed(t, fx, w) {
    this._heat(1, t, 0.04);
    const f = this._fire, b = this._source('fire', 0.55, this._gain(1.4, f.lp)); b.start(t, 1); b.stop(t + 6);
    this._to(f.g.gain, 2.4, 0.1, t); this._to(f.lp.frequency, 7500, 0.08, t);
    this._to(f.lp.frequency, 190, 0.45, t + 0.75); this._to(f.g.gain, 1, 0.7, t + 1.1);
    this._muffle(180, 0.3, t); this._musicTo(0.75, 0.3, t); this._dip(0.8, t, 0.9);
    this._air(t, { type: 'lowpass', f: [300, 5200, 160], q: 0.4, gain: 1.9, attack: 0.28, tau: 0.6, out: w });
    this._hit('boom', t + 0.24, 1.2, { rate: 0.5, out: fx }); this._hit('boom', t + 0.24, 0.6, { rate: 0.9, out: w });
    this._tone(t + 0.1, { f0: 44, f1: 27, glide: 2.4, gain: 0.9, attack: 0.35, tau: 0.8 });
    this._tone(t, { wave: 'sawtooth', f0: 180, f1: 42, glide: 1.1, gain: 0.22, attack: 0.02, tau: 0.35, cut: 700, out: w });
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
