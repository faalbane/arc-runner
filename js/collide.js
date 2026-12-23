// Exact 2D geometry between the ship and one obstacle, in the x/y plane. Pure: Node and browser.
//
// Obstacle motion is a function of the distance left to fly (dz), never of time. At dz = 0 every
// obstacle is at its nominal place, so a course is the same puzzle at any speed or frame rate.
import { SHIP } from './config.js';

export function posePrim(prim, shipS, out = {}) {
  const m = prim.motion;
  let x = prim.x, y = prim.y, rot = prim.rot;
  if (m !== null) {
    const dz = prim.s - shipS;
    if (m.type === 'spin') {
      const a = m.rate * dz, c = Math.cos(a), n = Math.sin(a);
      const rx = x - m.cx, ry = y - m.cy;
      x = m.cx + rx * c - ry * n; y = m.cy + rx * n + ry * c; rot += a;
    } else if (m.type === 'slide') {
      const k = Math.min(1, Math.max(0, dz / m.range));
      x += m.dx * k; y += m.dy * k;
    } else {                                        // sway
      const k = Math.sin(dz * m.freq);
      x += m.dx * k; y += m.dy * k;
    }
  }
  out.x = x; out.y = y; out.rot = rot;
  return out;
}

// Smallest signed turn from b to a. The ship looks the same after a half turn, so rolls compare modulo PI.
export function rollDiff(a, b) {
  const d = (a - b) % Math.PI;
  return d > Math.PI / 2 ? d - Math.PI : d <= -Math.PI / 2 ? d + Math.PI : d;
}

// Signed clearance between the ship box and an oriented box: the exact gap when apart, minus the
// penetration depth when touching. `out` (optional) gets the contact point on the obstacle (px, py)
// and the unit normal from the obstacle to the ship (nx, ny).
// If the gap is at least `far` the cheap lower bound is returned, which is all a caller needs then.
export function boxClearance(sx, sy, roll, hw, hh, bx, by, rot, hx, hy, out = null, far = Infinity) {
  // Work in the obstacle's frame.
  const cb = Math.cos(rot), sb = Math.sin(rot);
  const dx = sx - bx, dy = sy - by;
  const cx = dx * cb + dy * sb, cy = dy * cb - dx * sb;
  const c = Math.cos(roll - rot), s = Math.sin(roll - rot), ac = Math.abs(c), as = Math.abs(s);
  const lx = cx * c + cy * s, ly = cy * c - cx * s;     // obstacle to ship, in the ship's axes

  // Separating axes: two per box.
  const e0 = Math.abs(cx) - hx - hw * ac - hh * as;
  const e1 = Math.abs(cy) - hy - hw * as - hh * ac;
  const e2 = Math.abs(lx) - hw - hx * ac - hy * as;
  const e3 = Math.abs(ly) - hh - hx * as - hy * ac;
  const sep = Math.max(e0, e1, e2, e3);
  if (sep >= far) return sep;

  let best = Infinity, nx = 0, ny = 0, px = 0, py = 0;  // in the obstacle's frame
  if (sep <= 0) {
    best = sep;
    if (sep === e0) { nx = cx < 0 ? -1 : 1; } else if (sep === e1) { ny = cy < 0 ? -1 : 1; }
    else if (sep === e2) { const k = lx < 0 ? -1 : 1; nx = c * k; ny = s * k; }
    else { const k = ly < 0 ? -1 : 1; nx = -s * k; ny = c * k; }
    px = Math.min(hx, Math.max(-hx, cx)); py = Math.min(hy, Math.max(-hy, cy));
  } else {
    // Apart: the shortest line always ends in a corner of one of the two boxes.
    let bd = Infinity;
    for (let i = 0; i < 4; i++) {
      const u = i & 1 ? hw : -hw, v = i & 2 ? hh : -hh;
      const x = cx + u * c - v * s, y = cy + u * s + v * c;
      const qx = Math.min(hx, Math.max(-hx, x)), qy = Math.min(hy, Math.max(-hy, y));
      const d = (x - qx) * (x - qx) + (y - qy) * (y - qy);
      if (d < bd) { bd = d; px = qx; py = qy; nx = x - qx; ny = y - qy; }
    }
    for (let i = 0; i < 4; i++) {
      const x = (i & 1 ? hx : -hx), y = (i & 2 ? hy : -hy);
      const u = (x - cx) * c + (y - cy) * s, v = (y - cy) * c - (x - cx) * s;
      const du = u - Math.min(hw, Math.max(-hw, u)), dv = v - Math.min(hh, Math.max(-hh, v));
      const d = du * du + dv * dv;
      if (d < bd) { bd = d; px = x; py = y; nx = -(du * c - dv * s); ny = -(du * s + dv * c); }
    }
    best = Math.sqrt(bd);
    if (best > 1e-9) { nx /= best; ny /= best; }
  }
  if (out !== null) {
    out.nx = nx * cb - ny * sb; out.ny = nx * sb + ny * cb;
    out.px = bx + px * cb - py * sb; out.py = by + px * sb + py * cb;
  }
  return best;
}

// The same for a disc of radius r.
export function discClearance(sx, sy, roll, hw, hh, bx, by, r, out = null) {
  const c = Math.cos(roll), s = Math.sin(roll);
  const dx = bx - sx, dy = by - sy;
  const u = dx * c + dy * s, v = dy * c - dx * s;       // disc centre in the ship's axes
  const du = u - Math.min(hw, Math.max(-hw, u)), dv = v - Math.min(hh, Math.max(-hh, v));
  let d = Math.hypot(du, dv), nu, nv;
  if (d > 1e-9) { nu = -du / d; nv = -dv / d; }
  else {                                                 // centre inside the ship: out by the nearest side
    const eu = hw - Math.abs(u), ev = hh - Math.abs(v);
    if (eu < ev) { d = -eu; nu = u < 0 ? 1 : -1; nv = 0; } else { d = -ev; nu = 0; nv = v < 0 ? 1 : -1; }
  }
  if (out !== null) {
    out.nx = nu * c - nv * s; out.ny = nu * s + nv * c;
    out.px = bx + out.nx * r; out.py = by + out.ny * r;
  }
  return d - r;
}

// Pillars, girders and rocks are drawn round, so off their middle they are thinner than their half sizes.
// A hit is judged on the widest part that is level with the ship's length, not on the box around the shape.
const ROCK = 0.80;                      // a rock's lumpy outline lies at 0.6 to 1.0 of its nominal radius: better a brush than a hit on nothing
function bulge(prim, shipS) {
  if (prim.hs < 0.5) return 1;          // a thread of light has no round to speak of
  const e = Math.max(0, Math.abs(prim.s - shipS) - SHIP.hl) / prim.hs;
  return e < 1 ? Math.sqrt(1 - e * e) : 0;
}

const pose = { x: 0, y: 0, rot: 0 };

// Clearance between a ship at (x, y, roll) and a prim as it stands when the ship is at shipS.
// `boxy`: treat round shapes as the full block around them. The generator does, to leave room to spare.
export function primClearance(prim, shipS, x, y, roll, out = null, far = Infinity, hw = SHIP.hw, hh = SHIP.hh, boxy = false) {
  posePrim(prim, shipS, pose);
  const { shape } = prim;
  let { hx, hy } = prim;
  if (!boxy) {
    if (shape === 'cylY') hx *= bulge(prim, shipS);
    else if (shape === 'cylX') hy *= bulge(prim, shipS);
    else if (shape === 'rock') hx *= ROCK * bulge(prim, shipS);
  }
  return prim.kind === 'disc'
    ? discClearance(x, y, roll, hw, hh, pose.x, pose.y, hx, out)
    : boxClearance(x, y, roll, hw, hh, pose.x, pose.y, pose.rot, hx, hy, out, far);
}

// The prim can touch the ship while the ship's centre is within this distance of prim.s.
export const reachS = (prim) => prim.hs + SHIP.hl;
