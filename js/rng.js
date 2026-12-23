// Small seeded random generator (mulberry32) so a run can be replayed from its seed.
export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

export class Rng {
  constructor(seed) { this.a = (typeof seed === 'string' ? hashSeed(seed) : seed) >>> 0; }
  next() {
    let t = (this.a = (this.a + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return Math.floor(this.range(a, b + 1)); }
  chance(p) { return this.next() < p; }
  sign() { return this.next() < 0.5 ? -1 : 1; }
  pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }
  weighted(pairs) {               // [[value, weight], ...]
    let sum = 0; for (const p of pairs) sum += p[1];
    let r = this.next() * sum;
    for (const p of pairs) { r -= p[1]; if (r <= 0) return p[0]; }
    return pairs[pairs.length - 1][0];
  }
}

// Everyone who plays on the same UTC day gets the same daily seed.
export function dailySeed(now = new Date()) {
  const day = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 86400000);
  return { seed: hashSeed('arc-daily-' + day), day };
}
export const DAILY_EPOCH = Math.floor(Date.UTC(2026, 11, 23) / 86400000); // Daily #1
