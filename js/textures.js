// Hull surfaces, painted into arrays at load time. Real textures (with mipmaps and anisotropy) stay calm at
// 200 m/s, where a procedural shader would shimmer.
import * as THREE from '../vendor/three.module.min.js';
import { Rng } from './rng.js';

export const LAYER = { panel: 0, greeble: 1, windows: 2, rib: 3, hazard: 4, mono: 5, rock: 6, pipes: 7 };
const LAYERS = 8;

class Sheet {
  constructor(n, seed) {
    this.n = n; this.k = n / 1024; this.rng = new Rng(seed);
    const N = n * n;
    this.h = new Float32Array(N); this.alb = new Float32Array(N).fill(0.8); this.rgh = new Float32Array(N).fill(0.5);
    this.met = new Float32Array(N).fill(0.5); this.glow = new Float32Array(N); this.hue = new Float32Array(N);
  }
  // Paint a rectangle (units of 1/1024 tile, wrapping). Only the given channels change; h is added.
  rect(x, y, w, hgt, { h, alb, rgh, met, glow, hue, mulAlb }) {
    const { n, k } = this, m = n - 1;
    const x0 = Math.round(x * k), y0 = Math.round(y * k), x1 = Math.max(x0 + 1, Math.round((x + w) * k)), y1 = Math.max(y0 + 1, Math.round((y + hgt) * k));
    for (let j = y0; j < y1; j++) {
      const row = (j & m) * n;
      for (let i = x0; i < x1; i++) {
        const p = row + (i & m);
        if (h !== undefined) this.h[p] += h;
        if (alb !== undefined) this.alb[p] = alb;
        if (mulAlb !== undefined) this.alb[p] *= mulAlb;
        if (rgh !== undefined) this.rgh[p] = rgh;
        if (met !== undefined) this.met[p] = met;
        if (glow !== undefined) this.glow[p] = glow;
        if (hue !== undefined) this.hue[p] = hue;
      }
    }
  }
  // Recursive plates with gaps between them.
  plates(x, y, w, h, min, fn, depth = 0) {
    const r = this.rng, big = Math.max(w, h);
    if (big > min * 2 && (big > min * 5 || r.chance(0.86))) {
      const t = r.pick([0.5, 0.5, 0.33, 0.66, 0.25, 0.75]);
      if (w > h * r.range(0.8, 1.25)) { this.plates(x, y, w * t, h, min, fn, depth + 1); this.plates(x + w * t, y, w * (1 - t), h, min, fn, depth + 1); }
      else { this.plates(x, y, w, h * t, min, fn, depth + 1); this.plates(x, y + h * t, w, h * (1 - t), min, fn, depth + 1); }
      return;
    }
    fn(x, y, w, h, depth);
  }
  each(fn) { const { n } = this; for (let j = 0, p = 0; j < n; j++) for (let i = 0; i < n; i++, p++) fn(p, i / n, j / n); }
}

// Tileable value noise.
function noise(sheet, freq, seed) {
  const r = new Rng(seed), g = new Float32Array(freq * freq).map(() => r.next());
  const s = (t) => t * t * (3 - 2 * t);
  return (u, v) => {
    const x = u * freq, y = v * freq, i = Math.floor(x), j = Math.floor(y), a = s(x - i), b = s(y - j);
    const i0 = i % freq, i1 = (i + 1) % freq, j0 = (j % freq) * freq, j1 = ((j + 1) % freq) * freq;
    return (g[j0 + i0] * (1 - a) + g[j0 + i1] * a) * (1 - b) + (g[j1 + i0] * (1 - a) + g[j1 + i1] * a) * b;
  };
}

// Streaks, grime and tone shifts that every painted metal shares.
function weather(S, amount, seed) {
  const a = noise(S, 7, seed), b = noise(S, 31, seed + 1), c = noise(S, 128, seed + 2);
  S.each((p, u, v) => {
    const n = a(u, v) * 0.5 + b(u, v) * 0.3 + c(u, v) * 0.2;
    const streak = b(u, (v * 0.13) % 1);
    S.alb[p] *= 1 - amount * (0.55 * n + 0.35 * streak * streak);
    S.rgh[p] = Math.min(1, Math.max(0.08, S.rgh[p] + (n - 0.5) * 0.34 * amount * 1.6));
  });
}

const bolts = (S, x, y, w, h, d) => { for (const [i, j] of [[x + d, y + d], [x + w - d - 4, y + d], [x + d, y + h - d - 4], [x + w - d - 4, y + h - d - 4]]) S.rect(i, j, 4, 4, { h: 0.5, mulAlb: 0.7 }); };

const paint = {
  panel(S) {
    const r = S.rng;
    S.plates(0, 0, 1024, 1024, 120, (x, y, w, h) => {
      const tone = r.range(0.62, 0.95), g = 3;
      S.rect(x, y, w, h, { h: -1.6, alb: 0.18, rgh: 0.8, met: 0.3 });
      S.rect(x + g, y + g, w - 2 * g, h - 2 * g, { h: 1.6 + r.range(-0.25, 0.5), alb: tone, rgh: r.range(0.32, 0.6), met: 0.55 });
      bolts(S, x + g, y + g, w - 2 * g, h - 2 * g, 8);
      const kind = r.next();
      if (kind < 0.22 && w > 90 && h > 60) {            // louvre
        const lx = x + w * 0.2, lw = w * 0.6, n = Math.min(9, Math.floor((h * 0.6) / 12));
        for (let i = 0; i < n; i++) S.rect(lx, y + h * 0.2 + i * 12, lw, 6, { h: -1.4, alb: 0.12, rgh: 0.8 });
      } else if (kind < 0.42) {                          // raised hatch
        const m = Math.min(w, h) * 0.22;
        S.rect(x + m, y + m, w - 2 * m, h - 2 * m, { h: 0.9, alb: tone * 0.86 });
        S.rect(x + m + 5, y + m + 5, w - 2 * m - 10, h - 2 * m - 10, { h: -0.5, alb: tone * 0.95 });
      } else if (kind < 0.5) S.rect(x + 14, y + h - 26, Math.min(70, w * 0.4), 10, { alb: 0.95, hue: 1, met: 0.1 }); // painted mark
      else if (kind < 0.54) S.rect(x + 16, y + 16, 26, 5, { glow: 0.9, hue: 0.2, h: 0.3 });
    });
    weather(S, 0.5, 11);
  },
  greeble(S) {
    const r = S.rng;
    S.each((p) => { S.alb[p] = 0.3; S.rgh[p] = 0.7; S.met[p] = 0.6; });
    for (const [min, lift] of [[150, 2.4], [60, 1.7], [24, 1.1]]) {
      S.plates(0, 0, 1024, 1024, min, (x, y, w, h) => {
        if (!r.chance(min > 100 ? 0.72 : 0.46)) return;
        const g = min > 100 ? 6 : r.range(2, 7), t = r.range(0.3, 0.8);
        S.rect(x + g, y + g, w - 2 * g, h - 2 * g, { h: lift * r.range(0.5, 1.4), alb: t, rgh: r.range(0.3, 0.7), met: r.range(0.4, 0.9) });
        if (min <= 60 && r.chance(0.3)) { const n = Math.floor(w / 9); for (let i = 1; i < n; i++) S.rect(x + g + i * 9, y + g, 4, h - 2 * g, { h: -0.7, mulAlb: 0.5 }); }
      });
    }
    for (let i = 0; i < 10; i++) {                       // conduits crossing everything
      const v = r.chance(0.5), a = r.range(0, 1024), w = r.range(6, 16);
      for (let q = 0; q < w; q++) { const c = Math.sin(((q + 0.5) / w) * Math.PI) * w * 0.3; v ? S.rect(a + q, 0, 1, 1024, { h: c, alb: 0.5 }) : S.rect(0, a + q, 1024, 1, { h: c, alb: 0.5 }); }
    }
    for (let i = 0; i < 46; i++) S.rect(r.range(0, 1024), r.range(0, 1024), r.pick([5, 5, 14, 22]), 5, { glow: r.range(0.5, 1), hue: r.chance(0.3) ? 1 : 0 });
    weather(S, 0.45, 23);
  },
  windows(S) {
    const r = S.rng;
    S.plates(0, 0, 1024, 1024, 170, (x, y, w, h) => {
      const tone = r.range(0.45, 0.8);
      S.rect(x, y, w, h, { h: -1.2, alb: 0.15, rgh: 0.8 });
      S.rect(x + 3, y + 3, w - 6, h - 6, { h: 1.2 + r.range(0, 1), alb: tone, rgh: r.range(0.35, 0.6) });
      if (r.chance(0.16)) return;
      const ph = r.pick([12, 16, 16, 22]), pw = r.pick([6, 8, 8, 18]), dens = r.pick([0.12, 0.35, 0.6, 0.85]);
      for (let j = y + 14; j < y + h - 16; j += ph) {
        const row = r.chance(0.85) ? dens : 0.04;
        for (let i = x + 14; i < x + w - 14 - pw * 0.5; i += pw + 5) {
          const on = r.chance(row);
          S.rect(i, j, pw * 0.7, ph * 0.42, { h: -0.5, alb: 0.06, rgh: 0.12, met: 0.1, glow: on ? r.range(0.35, 1) : 0, hue: r.chance(0.14) ? 1 : 0 });
        }
      }
    });
    weather(S, 0.4, 37);
  },
  rib(S) {
    const r = S.rng;
    for (let y = 0; y < 1024; y += 64) {
      const t = r.range(0.45, 0.75);
      S.rect(0, y, 1024, 64, { alb: t, rgh: 0.45, met: 0.75 });
      for (let q = 0; q < 40; q++) S.rect(0, y + q, 1024, 1, { h: Math.min(1, Math.min(q, 40 - q) / 7) * 5 });
      S.rect(0, y + 44, 1024, 16, { alb: 0.1, rgh: 0.9, h: -1 });
      for (let x = r.range(0, 128); x < 1024; x += r.range(90, 300)) S.rect(x, y, r.range(12, 40), 42, { h: 1.6, mulAlb: 0.8 });
      if (r.chance(0.3)) S.rect(r.range(0, 1024), y + 49, r.range(60, 260), 5, { glow: 1, hue: 0 });
    }
    weather(S, 0.55, 41);
  },
  hazard(S) {
    const r = S.rng;
    S.plates(0, 0, 1024, 1024, 180, (x, y, w, h) => {
      S.rect(x, y, w, h, { h: -1.4, alb: 0.12, rgh: 0.8 });
      S.rect(x + 3, y + 3, w - 6, h - 6, { h: 1.4 + r.range(0, 0.5), alb: r.range(0.55, 0.8), rgh: 0.45, met: 0.4 });
      bolts(S, x + 3, y + 3, w - 6, h - 6, 10);
    });
    const { n } = S;
    S.each((p, u, v) => {                                // painted chevron bands
      const band = (v * 4) % 1; if (band > 0.24) return;
      const c = ((u * 16 + Math.abs(band - 0.12) * 9) % 1 + 1) % 1;
      if (S.h[p] < -0.5) return;
      if (c < 0.5) { S.alb[p] = 1; S.hue[p] = 1; } else S.alb[p] = 0.07;
      S.met[p] = 0.05; S.rgh[p] = 0.5;
    });
    weather(S, 0.6, 53);
  },
  mono(S) {
    const r = S.rng;
    S.each((p) => { S.alb[p] = 0.55; S.rgh[p] = 0.16; S.met[p] = 0.2; });
    for (let i = 0; i < 70; i++) {                       // etched lines of script, some lit
      const x = r.int(0, 31) * 32 + 6, y = r.range(0, 1024), len = r.range(60, 420), lit = r.chance(0.3) ? r.range(0.4, 1) : 0;
      let q = y; while (q < y + len) { const d = r.range(3, 26); S.rect(x + r.pick([0, 6, 12]), q, r.pick([3, 3, 9]), d, { h: -0.8, rgh: 0.6, alb: 0.3, glow: lit, hue: 1 }); q += d + r.range(3, 9); }
    }
    for (let y = 0; y < 1024; y += 256) S.rect(0, y, 1024, 3, { h: -1.5, alb: 0.1, rgh: 0.7 });
    const a = noise(S, 5, 61), b = noise(S, 60, 62);
    S.each((p, u, v) => { S.rgh[p] += a(u, v) * 0.16 + b(u, v) * 0.07; });
  },
  rock(S) {
    const f = [4, 9, 19, 41, 90, 180].map((q, i) => noise(S, q, 70 + i));
    S.each((p, u, v) => {
      let h = 0, a = 1; for (const n of f) { h += Math.abs(n(u, v) - 0.5) * 2 * a; a *= 0.55; }
      S.h[p] = -h * 7; S.alb[p] = 0.5 + 0.35 * (1 - h / 2) * f[3](u, v); S.rgh[p] = 0.88; S.met[p] = 0.05;
    });
  },
  pipes(S) {
    const r = S.rng; let x = 0;
    while (x < 1024) {
      const w = Math.min(1024 - x, r.pick([18, 26, 26, 44, 70, 110])), t = r.range(0.35, 0.85), rg = r.range(0.25, 0.55), g = r.chance(0.25);
      for (let q = 0; q < w; q++) { const c = ((q + 0.5) / w) * 2 - 1; S.rect(x + q, 0, 1, 1024, { h: Math.sqrt(Math.max(0, 1 - c * c)) * w * 0.34 - 4, alb: Math.abs(c) > 0.93 ? 0.08 : t, rgh: rg, met: 0.8, hue: g ? 0.6 : 0 }); }
      for (let y = r.range(0, 200); y < 1024; y += r.range(120, 420)) S.rect(x, y, w, r.range(8, 22), { h: 3, mulAlb: 0.72 });
      x += w;
    }
    for (let i = 0; i < 7; i++) S.rect(0, r.range(0, 1024), 1024, r.range(10, 26), { h: 6, alb: 0.3, rgh: 0.6 });
    weather(S, 0.5, 83);
  },
};

const next = () => new Promise((r) => setTimeout(r));

// Returns the two texture arrays. size: 512 or 1024.
export async function buildHullTextures(size, anisotropy, onProgress = () => {}) {
  const N = size * size, a = new Uint8Array(N * 4 * LAYERS), b = new Uint8Array(N * 4 * LAYERS);
  const names = Object.keys(LAYER).sort((p, q) => LAYER[p] - LAYER[q]);
  const m = size - 1, tmp = new Float32Array(N), blur = new Float32Array(N), rad = Math.max(2, Math.round(size / 128));
  const relief = { panel: 1, greeble: 0.95, windows: 1, rib: 0.55, hazard: 1, mono: 0.8, rock: 0.8, pipes: 0.5 };
  for (let l = 0; l < LAYERS; l++) {
    const S = new Sheet(size, 900 + l * 7); paint[names[l]](S);
    const H = S.h, k = relief[names[l]];
    // Box blur of the height: whatever sits below its surroundings is a cavity.
    for (let j = 0; j < size; j++) { const r = j * size; let s = 0; for (let i = -rad; i <= rad; i++) s += H[r + (i & m)]; for (let i = 0; i < size; i++) { tmp[r + i] = s; s += H[r + ((i + rad + 1) & m)] - H[r + ((i - rad) & m)]; } }
    const inv = 1 / ((2 * rad + 1) ** 2);
    for (let i = 0; i < size; i++) { let s = 0; for (let j = -rad; j <= rad; j++) s += tmp[(j & m) * size + i]; for (let j = 0; j < size; j++) { blur[j * size + i] = s * inv; s += tmp[((j + rad + 1) & m) * size + i] - tmp[((j - rad) & m) * size + i]; } }
    let o = l * N * 4;
    for (let j = 0, p = 0; j < size; j++) {
      const up = ((j + 1) & m) * size, dn = ((j - 1) & m) * size, r = j * size;
      for (let i = 0; i < size; i++, p++, o += 4) {
        const dx = (H[r + ((i - 1) & m)] - H[r + ((i + 1) & m)]) * 0.5 * k, dy = (H[dn + i] - H[up + i]) * 0.5 * k;
        const q = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        a[o] = (dx * q * 0.5 + 0.5) * 255; a[o + 1] = (dy * q * 0.5 + 0.5) * 255;
        a[o + 2] = 255 * Math.min(1, Math.max(0.12, 1 - Math.max(0, blur[p] - H[p]) * 0.34)); a[o + 3] = S.glow[p] * 255;
        b[o] = S.alb[p] * 255; b[o + 1] = Math.min(1, S.rgh[p]) * 255; b[o + 2] = S.met[p] * 255; b[o + 3] = S.hue[p] * 255;
      }
    }
    onProgress((l + 1) / LAYERS); await next();
  }
  return [a, b].map((data) => {
    const t = new THREE.DataArrayTexture(data, size, size, LAYERS);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = anisotropy; t.needsUpdate = true;
    return t;
  });
}
