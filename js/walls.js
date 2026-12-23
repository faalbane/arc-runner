// Walls with a choice. Pure: Node and browser.
//
// A wall across a lane is a row of columns, and in each column there are one or two openings: windows, slots at
// different angles, needles, fences, doors that close, or no wall at all. First comes the list of what a wall offers,
// the one the golden path takes in front. Then the openings are spread over the lane, and what is left is filled.
import { SHIP } from './config.js';
import { rollDiff } from './collide.js';

const PI = Math.PI, Q = PI / 4, UP = PI / 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const wing = Math.SQRT1_2;

export const TALL = 90;                    // walls and pillars run this far up and down: past floor and ceiling
export const PATH = { x: 21, y: 8.8 };     // the golden path stays this close to the middle of its lane
const REACH = 15.6;                        // the ship's hull never gets higher or lower than this
const LEAST = 5.8;                         // half the width of the narrowest column worth having

// ------------------------------------------------------------------------------------ what a wall offers

// How large each kind of opening is. `u`, `v`: half sizes along the slot and across it. The easy ways, which pay nothing:
// a window, a wall with a ragged hole, a low one to fly over, one that hangs from above, or no wall at all.
export function opening(b, kind, rot = 0) {
  const { rng, d } = b, r = (lo, hi) => lerp(lo, hi, rng.next()), about = r(0.94, 1.1), slant = Math.abs(Math.sin(2 * rot)) > 0.1;
  switch (kind) {
    case 'window': return { kind, rot: 0, u: lerp(6.2, 3.5, d) * about, v: lerp(3.3, 2.1, d) * r(0.92, 1.12), worth: 0 };
    case 'broken': return { kind, rot: 0, u: lerp(8.5, 6.4, d) * about, v: lerp(6.6, 5, d) * r(0.92, 1.1), worth: 0 };
    case 'low': case 'hang': return { kind, rot: 0, u: lerp(8, 5, d) * about, v: 0, worth: 0, foot: r(2.4, 4.6) };
    case 'open': return { kind, rot: 0, u: lerp(7, 4.6, d) * about, v: REACH, worth: 0 };
    case 'needle': return { kind, rot, u: lerp(2.9, 2.2, d), v: lerp(0.62, 0.54, d), worth: 2 };
    // A level wing never fits a turned slot, not even at an eighth.
    default: return { kind: 'slit', rot, u: lerp(7.4, 3.9, d) * about, v: slant ? lerp(1, 0.8, d) : lerp(1.2, 0.8, d), worth: 1 };
  }
}

// A list of openings for one wall, the golden one in front. `turn`: nothing here fits a level ship.
export function offer(b, { turn = false, ways = 0 } = {}) {
  const { rng, d, lane } = b, n = ways || rng.weighted([[2, 2 + 3 * d], [3, 5], [4, 3 - 1.5 * d]]), list = [];
  // Every angle once before any comes again, and not the last one first, so the player keeps turning.
  const rots = (turn ? [UP, Q, -Q] : [...new Set(b.rots)]).map((r) => ({ r, k: rng.next() + (Math.abs(rollDiff(r, lane.slotRot)) < 0.1 ? 0.6 : 0) })).sort((p, q) => p.k - q.k).map((e) => e.r);
  let i = 0;
  const slot = () => opening(b, rng.chance(lerp(0.08, 0.26, d)) && !list.some((o) => o.worth > 1) ? 'needle' : 'slit', rots[i++ % rots.length]);
  const soft = () => opening(b, rng.weighted(b.soft));
  const calm = !turn && rng.chance(lerp(0.95, 0.6, d));
  if (calm) list.push(soft());
  // Never more than half of them, or there would be nothing to choose.
  while (list.length < n) list.push(!turn && 2 * list.filter((o) => !o.worth).length < n && rng.chance(lerp(0.4, 0.15, d)) ? soft() : slot());
  // The golden path is not always the easy way.
  const roomy = (o) => o.kind !== 'needle' || o.v > SHIP.hh + b.margin + 0.03;
  const mine = list.filter(roomy).map((o) => [o, o.worth ? 1 : 0.35]);
  if (mine.length === 0) { mine.push([opening(b, 'slit', rots[0]), 1]); list[0] = mine[0][0]; }
  const gold = rng.weighted(mine);
  if (gold.worth) lane.slotRot = gold.rot;
  // Of the others the one that differs most comes first: whatever gets no room, there is a real choice.
  const other = (o) => (o.kind === gold.kind) + (Math.abs(rollDiff(o.rot, gold.rot)) < 0.1);
  return [gold, ...list.filter((o) => o !== gold).sort((p, q) => other(p) - other(q))];
}

// ------------------------------------------------------------------------------------- how they are built

const plated = (o) => o.dial || Math.abs(Math.sin(2 * o.rot)) > 0.1;
// Half the width and the height an opening needs around it, solid rim included.
export function needs(o) {
  const c = Math.abs(Math.cos(o.rot)), n = Math.abs(Math.sin(o.rot));
  if (o.need) return o.need;
  if (o.kind === 'low' || o.kind === 'hang' || o.kind === 'open') return [o.u + 0.8, 0];
  if (o.kind === 'broken') return [o.u + 2.6, o.v + 1];
  if (o.worth && plated(o)) { const e = (o.u + 0.9) * Math.SQRT2 + 0.3; return [e, e]; }
  const v = o.iris ? o.v + o.iris.travel : o.v;
  return [o.u * c + v * n + 1.1, o.u * n + v * c + 0.6];
}
// Make it small enough for a column of half width `w` and half height `h`.
function fit(o, w, h = 99) {
  const [a, e] = needs(o), k = Math.min(1, w / a, e ? h / e : 1);
  if (k < 1 && !o.need) { o.u = Math.max(SHIP.hw + 0.75, o.u * k - 1.1 * (1 - k)); if (!o.worth) o.v = Math.max(1.5, o.v * k); if (o.iris) o.iris.travel = Math.max(1, o.iris.travel * k - (1 - k)); }
  return o;
}

// One opening at (x, y): the rectangle it takes out of the wall, the pieces inside that, and the ways through.
function cut(b, s, hs, o, x, y, middle = false) {
  const { rng, looks: L } = b, c = Math.cos(o.rot), n = Math.sin(o.rot), parts = [], add = (u, v, hu, hv, look, e = {}, depth = hs) => parts.push(b.prim(s, x + c * u - n * v, y + n * u + c * v, depth, hu, hv, look, { rot: o.rot, gate: true, ...e }));
  const way = (e) => ({ x, y, rot: o.rot, u: o.u, v: o.v, worth: o.worth, kind: o.worth ? 'slit' : 'window', bare: null, ...e });
  if (o.build) return o.build(b, s, hs, x, y, middle);
  if (o.kind === 'open') return { xa: x - o.u, xb: x + o.u, ya: -TALL, yb: TALL, parts, ways: [way({ y: 0, v: REACH, bare: 'both' })] };
  if (o.kind === 'low') return { xa: x - o.u, xb: x + o.u, ya: y - o.foot, yb: TALL, parts, ways: [way({ y: (REACH + y - o.foot) / 2, v: (REACH - y + o.foot) / 2, bare: 'up' })] };
  if (o.kind === 'hang') return { xa: x - o.u, xb: x + o.u, ya: -TALL, yb: y + o.foot, parts, ways: [way({ y: (y + o.foot - REACH) / 2, v: (REACH + y + o.foot) / 2, bare: 'down' })] };
  if (o.kind === 'broken') {
    // Corners torn off at all angles, and splinters that stick out into the hole. The middle stays open.
    for (const [kx, ky] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const e = Math.min(rng.range(1.2, 2.6), 0.4 * o.v), a = Math.atan2(ky, kx) + rng.range(-0.2, 0.2), m = (0.4 - e) / 2;
      parts.push(b.prim(s, x + kx * o.u + Math.cos(a) * m, y + ky * o.v + Math.sin(a) * m, hs - rng.range(0, 0.3), (0.4 + e) / 2, 1.3 * e + 0.2, rng.pick([L.wall, L.cap]), { rot: a, gate: true }));
    }
    for (let k = 0; k < 2; k++) {
      const side = rng.sign(), up = rng.chance(0.5), w = up ? rng.range(-0.6, 0.6) * o.u : side * o.u, z = up ? side * o.v : rng.range(-0.6, 0.6) * o.v, len = rng.range(0.2, 0.36) * Math.min(o.u, o.v);
      parts.push(b.prim(s, x + w, y + z, 0.3, len, 0.22, 'beam', { rot: (up ? UP : 0) + rng.range(-0.5, 0.5), gate: true }));
    }
    return { xa: x - o.u, xb: x + o.u, ya: y - o.v, yb: y + o.v, parts, ways: [way()], loose: true };
  }
  if (o.worth && plated(o)) {
    // The slot is cut into a square plate that turns with it, over a square hole in the wall. Two leaves beside the
    // slot and two caps in line with it, in another look, so that its angle can be read from far away.
    const D = o.u + 0.9, h = D * wing - 0.05, go = o.iris ? (D - o.v) * 0.55 : 0, deep = o.iris ? hs - 0.9 : hs;
    const move = (k) => (o.iris ? { type: 'slide', dx: -n * k * go, dy: c * k * go, range: o.iris.range } : o.dial ? { type: 'spin', rate: o.dial, cx: x, cy: y } : null);
    for (const k of [-1, 1]) {
      add(0, k * (D + o.v) / 2, D, (D - o.v) / 2, L.wall, { motion: move(k) }, deep);
      add(k * (D + o.u) / 2, 0, (D - o.u) / 2, o.v, L.cap, { motion: o.dial ? move(k) : null }, deep);
    }
    return { xa: x - h, xb: x + h, ya: y - h, yb: y + h, parts, ways: [way()], cap: L.wall };
  }
  if (o.iris) {
    // Two leaves that come out of the wall and stop at the slot's edge.
    const { travel, range } = o.iris, H = o.v + travel, hu = Math.abs(c * o.u) + Math.abs(n * H), hv = Math.abs(n * o.u) + Math.abs(c * H);
    for (const k of [-1, 1]) add(0, k * (o.v + travel / 2 + 0.3), o.u + 0.3, travel / 2 + 0.3, L.cap, { motion: { type: 'slide', dx: -n * k * travel, dy: c * k * travel, range } }, hs - 0.9);
    return { xa: x - hu, xb: x + hu, ya: y - hv, yb: y + hv, parts, ways: [way()] };
  }
  const hu = Math.abs(c * o.u) + Math.abs(n * o.v), hv = Math.abs(n * o.u) + Math.abs(c * o.v);
  return { xa: x - hu, xb: x + hu, ya: y - hv, yb: y + hv, parts, ways: [way()], cap: o.worth ? L.cap : L.wall };
}

// A stretch of wall that is nothing but parallel bars. `rot` UP: pickets, 0: rungs. All its gaps want the same roll.
// `gap`: from bar to bar, `w`: half a bar, `l` and `r`: how many more gaps to each side, or metres of rungs.
export function fence(rot, gap, w, l, r, bar) {
  const pitch = 2 * w + gap, v = gap / 2, upright = Math.abs(rot) > 1;
  return { kind: 'fence', rot, worth: 1, need: [upright ? Math.max(l, r) * pitch + v + 1 : Math.max(l, r) + 1, 0], build(b, s, hs, x, y) {
    const parts = [], ways = [], add = (...e) => { const p = bar(...e); p.gate = true; parts.push(p); };
    const way = (gx, gy, u) => ways.push({ x: gx, y: gy, rot, u, v, worth: 1, kind: 'gap', bare: upright ? 'both' : null });
    if (upright) {
      for (let k = -l; k <= r; k++) { way(x + k * pitch, 0, REACH); if (k < r) add(s, hs, x + (k + 0.5) * pitch, 0, w, TALL, true); }
      return { xa: x - l * pitch - v, xb: x + r * pitch + v, ya: -TALL, yb: TALL, parts, ways };
    }
    const xa = x - l, xb = x + r, mid = (xa + xb) / 2, half = (xb - xa) / 2;
    let lo = 0, hi = 0;
    while (y + (hi + 1) * pitch + v < REACH - 1) hi++;
    while (y - (lo + 1) * pitch - v > 1 - REACH) lo++;
    for (let k = -lo; k <= hi; k++) { way(mid, y + k * pitch, half); if (k < hi) add(s, hs, mid, y + (k + 0.5) * pitch, half + 0.4, w, false); }
    return { xa, xb, ya: y - lo * pitch - v, yb: y + hi * pitch + v, parts, ways };
  } };
}

// A barred window: threads of light across a square hole, `n` more gaps to each side of the middle one.
export function comb(rot, pitch, bars) {
  // The rim is the next bar; in the corners behind the last one of a slanted comb there is no room for a ship.
  const slant = Math.abs(Math.sin(2 * rot)) > 0.1, h = slant ? ((bars + 1.5) * pitch + 1.7) * wing : (bars + 0.5) * pitch;
  return { kind: 'comb', rot, u: h, v: pitch / 2, worth: 1, need: [h + 1, h + 1], build(b, s, hs, x, y) {
    const vx = -Math.sin(rot), vy = Math.cos(rot), parts = [], ways = [], n = Math.ceil(h * (slant ? Math.SQRT2 : 1) / pitch);
    const reach = (v) => (slant ? h * Math.SQRT2 - Math.abs(v) : Math.abs(v) < h ? h : 0);       // from the middle of a bar to the rim
    for (let k = -n; k < n; k++) {
      const v = (k + 0.5) * pitch, half = reach(v); if (half < 1 || !slant && h - Math.abs(v) < 0.4) continue;
      parts.push(b.prim(s, x + vx * v, y + vy * v, 0.06, half, 0.06, 'laser', { rot, shape: 'cylX', gate: true }));
    }
    for (let k = -n; k <= n; k++) {
      const v = Math.abs(k * pitch), half = slant ? reach(v + pitch / 2) : v + pitch / 2 < h + 0.01 ? h : 0;
      if (half > SHIP.hw + 0.4 && Math.abs(y + vy * k * pitch) < REACH - 1.5) ways.push({ x: x + vx * k * pitch, y: y + vy * k * pitch, rot, u: half, v: pitch / 2 - 0.06, worth: 1, kind: 'gap', bare: null });
    }
    return { xa: x - h, xb: x + h, ya: y - h, yb: y + h, parts, ways };
  } };
}

// Where along the height an opening may stand.
export const lift = (o) => Math.max(0, Math.min(9, REACH - 0.4 - needs(o)[1]));

// Builds the wall. list[0] goes where the golden path is, at `to`; the others share the lane with it.
export function raise(b, s, hs, to, list, { turn = false, more = null } = {}) {
  const { rng, looks, lane } = b, [gold, ...rest] = list, columns = [];
  const L = b.L + b.edge[0], R = b.R - b.edge[1];
  const wide = needs(gold)[0];
  let gx = to.x, gy = to.y;
  if ((gold.kind === 'low' || gold.kind === 'hang') && Math.abs(gy) > 1) gold.kind = gy > 0 ? 'low' : 'hang';
  if (!gold.worth && !gold.need) {                        // roomy ones need not have the path in their middle
    const m = SHIP.hw + b.margin + 0.6;
    gx = clamp(to.x + rng.range(-1, 1) * Math.max(0, gold.u - m), L + wide, R - wide);
    if (gold.kind === 'window' || gold.kind === 'broken') gy = clamp(to.y + rng.range(-0.8, 0.8) * Math.max(0, gold.v - m), -lift(gold), lift(gold));
    if (gold.kind === 'broken') { gx = lerp(to.x, gx, 0.4); gy = lerp(to.y, gy, 0.4); }
  }
  const own = [cut(b, s, hs, gold, gx, gy)];
  // If the list is too short for the lane, this comes in addition: a slot, at another angle than the golden one.
  const unlike = () => opening(b, 'slit', rng.pick((turn ? [UP, Q, -Q] : [...b.rots, 0, UP]).filter((r) => Math.abs(rollDiff(r, gold.rot)) > 0.1)));
  // Now and then a second opening stands over or under the golden one.
  const small = (o) => o.need === undefined && !['low', 'hang', 'open', 'broken'].includes(o.kind) && !o.dial;
  const other = rest.findIndex(small);
  if (small(gold) && other >= 0 && rest.length > 1 && Math.abs(gy) > 3.6 && rng.chance(0.4)) {
    const o = rest[other], y = -Math.sign(gy) * 7.4, room = Math.abs(gy) + 7.4 - Math.max(needs(gold)[1], own[0].yb - gy);
    if (room > 4) { rest.splice(other, 1); fit(o, wide + 2, Math.min(room, 7.6)); own.push(cut(b, s, hs, o, gx + rng.range(-1, 1), y)); }
  }
  columns.push(own);
  // Some patterns know the place of the others too.
  const fixed = rest.some((o) => o.at);
  for (const o of rest) if (o.at) columns.push([cut(b, s, hs, o, o.at.x, o.at.y)]);

  // Else what is left on each side goes to the others, one by one to where there is most room.
  const rim = gold.need ? 0 : wide, xa = Math.min(...own.map((e) => e.xa - 0.8), gx - rim), xb = Math.max(...own.map((e) => e.xb + 0.8), gx + rim);
  const sides = [{ a: L, b: xa, n: [] }, { a: xb, b: R, n: [] }], least = (col) => Math.max(...col.map((o) => (o.need ? o.need[0] + 0.4 : LEAST)));
  const all = () => own.length + sides[0].n.flat().length + sides[1].n.flat().length;
  const spare = (e) => e.n.reduce((w, col) => w - 2 * least(col), e.b - e.a);
  if (!fixed) for (const o of rest) {
    const side = spare(sides[1]) > spare(sides[0]) ? sides[1] : sides[0], fits = spare(side) >= 2 * least([o]);
    const over = small(o) && all() < 3 && (!fits || rng.chance(0.25)) ? sides.flatMap((e) => e.n).find((c) => c.length === 1 && small(c[0])) : undefined;
    if (over) over.push(o); else if (fits) side.n.push([o]);
  }
  // No wide stretch stays shut.
  if (!fixed) for (const e of sides) while ((e.b - e.a) / (e.n.length || 0.4) > 37 && spare(e) >= 2 * LEAST) e.n.push([more ? more() : unlike()]);
  // Four are plenty.
  for (const col of sides.flatMap((e) => e.n)) if (all() > 4 && col.length > 1) col.pop();
  for (const e of sides) {
    const slack = spare(e) / e.n.length / 2;
    let at = e.a;
    for (const col of e.n) {
      const w = least(col) + slack, two = col.length > 1, up = rng.sign();
      for (const o of col) fit(o, w - 0.4, two ? 7.2 : 99);
      const half = Math.max(...col.map((o) => needs(o)[0])), play = clamp(w - 0.4 - half, 0, 6);
      // Where the lines straight through have been closed not long ago, so that nobody gets through wall after wall
      // by doing nothing.
      let x, ys, best = Infinity;
      for (let k = 0; k < 5; k++) {
        const u = at + w + rng.range(-1, 1) * play, v = col.map((o, j) => (two ? (j ? -up : up) * 7.6 : o.kind === 'low' ? rng.range(0, 8) : o.kind === 'hang' ? rng.range(-8, 0) : rng.range(-1, 1) * lift(o)));
        const age = Math.max(...col.map((o, j) => lane.age(s, u, v[j], o.u, o.v || 9)));
        if (age < best) { best = age; x = u; ys = v; }
      }
      columns.push(col.map((o, j) => cut(b, s, hs, o, x, ys[j], true)));
      at += 2 * w;
    }
  }

  // Lintels in the columns, pillars between them.
  columns.sort((p, q) => p[0].xa - q[0].xa);
  const solid = (x0, x1, y0, y1, look, depth = hs - 0.4) => { if (x1 - x0 > 0.02 && y1 - y0 > 0.02) b.put(b.slab(s, x0, x1, y0, y1, depth, look, { gate: true }), true); };
  let x = b.L;
  for (const col of columns) {
    const x0 = Math.min(...col.map((e) => e.xa)), x1 = Math.max(...col.map((e) => e.xb));
    solid(x, x0, -TALL, TALL, looks.wall); x = x1;
    let y = -TALL;
    for (const e of col.sort((p, q) => p.ya - q.ya)) {
      solid(x0, x1, y, e.ya, e.cap ?? looks.wall); y = e.yb;
      solid(x0, e.xa, e.ya, e.yb, looks.wall); solid(e.xb, x1, e.ya, e.yb, looks.wall);
      for (const p of e.parts) b.put(p, !e.loose);
      for (const w of e.ways) b.gate(s, w);
    }
    solid(x0, x1, y, TALL, col.at(-1).cap ?? looks.wall);
  }
  solid(x, b.R, -TALL, TALL, looks.wall);
}
