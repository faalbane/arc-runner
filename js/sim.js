// One run: flight, collisions, scoring. Pure: Node and browser. Everything advances in short sub-steps,
// so the result hardly depends on the frame rate.
import { SHIP, LANE, BOUNDS, STEER, ROLL, ARC, BOOST, BLAST, ESCAPE, SECTOR_LEN, VIEW_AHEAD, VIEW_BEHIND, speedAt, lateralMax } from './config.js';
import { Course, difficultyAt } from './course.js';
import { LAST } from './sectors.js';
import { primClearance, rollDiff, reachS } from './collide.js';
import { Rng, hashSeed } from './rng.js';

const Q = ROLL.detent, UP = Math.PI / 2;
const SUB = 1 / 240;
const OMEGA = 4.5 / ROLL.snapTime;      // critically damped: a turn is 93% done after snapTime, and never overshoots
export const POINT_LEAD = 0.03;         // seconds: steering looks this far along its own motion, which stops the swim
const EDGE = 10;                        // how softly the ship is held inside BOUNDS
const SCRAPE = 0.12;                    // seconds between two events of scraping along a side wall
const CELL_REACH = 1.6;                 // pickup distance from the hull
const WHOOSH = { near: 9, wait: 0.05 };
const PERFECT = { roll: 6 * Math.PI / 180, offset: 0.22 };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d) => (Number.isFinite(v) ? v : d);
const NO_INPUT = { mode: 'stick', px: 0, py: 0, ax: 0, ay: 0, rollHold: 0, tapL: false, tapR: false, flip: false, boost: false };
const MILES = [10000, 25000, 50000, 75000, 90000, 98800];
const CATCH = { early: 0.95, late: 0.5, reach: 2.2, pull: 16, roll: 0.42 };       // aim assist, see guide()
const NEAR = LANE / 2 + WHOOSH.near + 2;   // a lane keeps to itself: whoever is further from its middle meets nothing of it
const ASIDE = 34;                       // metres to either side in which an opening of a bulkhead has to do with the ship
const LINE = 0.6;                       // seconds: how far its present course is followed to tell where the ship is going
const DEARER = 0.35;                    // each shield takes this much more charge than the one before
const GRACE = { out: 0.3, look: 0.6, most: 2.6 };   // seconds, see immunity()

export class Sim {
  // lane: where the run begins, and the lane a bot flies.
  constructor({ seed = 1, startSector = 0, immortal = false, assist = true, lane = 0 } = {}) {
    this.course = new Course(seed, { startSector });
    this.immortal = immortal; this.assist = assist; this.lane = lane;
    this.alive = true; this.time = 0; this.hits = 0;
    const s = this.course.start;
    // rollTo: the roll the ship is turning to. Collisions use roll; bank is only for show.
    this.ship = { s, x: lane * LANE, y: 0, vx: 0, vy: 0, roll: 0, rollVel: 0, rollTo: 0, bank: 0, speed: speedAt(s), cruise: speedAt(s), boost: 0, invuln: 0 };
    this.fuel = 1; this.boosting = false; this.dry = false;      // dry: ran out while the button was down
    this.flare = { sector: -1, from: 0, to: 0, end: 0 }; this.flaring = false;       // see closing()
    this.lead = BLAST.lead; this.danger = 0; this.hot = false; this.escaped = false;
    this.arc = 0; this.shield = false; this.shields = 0;
    this.cmd = { ...NO_INPUT };
    this.stats = { dist: s, windows: 0, needles: 0, threads: 0, perfects: 0, grazes: 0, cells: 0, topSpeed: speedAt(s), streak: 0, bestStreak: 0 };
    this.nextGate = null; this.align = 0;
    this.through = null;                // the opening the ship went through last: the camera follows it there
    this.events = [];
    this.wantX = 0; this.spinning = false; this.flipDir = 1; this.sector = startSector; this.quiet = 0; this.wreck = 0; this.pressed = false; this.scraped = 0;
    this.past = 0;                      // a broken shield protects at least up to here
    this.near = [];                     // prims the ship can meet during this step
    this.contact = { nx: 0, ny: 0, px: 0, py: 0 };
    this.course.extend(s + VIEW_AHEAD + 300);
  }

  step(dt, input = NO_INPUT) {
    const { ship, stats, course, events } = this;
    events.length = 0;
    dt = clamp(dt || 0, 0, 1 / 20);
    if (dt === 0) return;
    this.time += dt;
    if (!this.alive) { this.drift(dt); return; }

    course.extend(ship.s + VIEW_AHEAD + 300, 1);       // one pattern of one lane per step, far ahead: no hitch
    course.prune(ship.s - VIEW_BEHIND - 40);
    input = this.tidy(input);
    this.taps(input);
    this.gather(ship.s, ship.s + speedAt(ship.s) * (1 + BOOST.gain) * dt * 1.05 + 1);

    this.quiet -= dt;
    this.rush = null;
    const n = Math.max(1, Math.ceil(dt / SUB - 1e-6)), h = dt / n;
    for (let i = 0; i < n && this.alive; i++) this.advance(h, input);
    if (this.rush) { events.push(this.rush); this.quiet = WHOOSH.wait; }

    if (!this.alive) return;
    this.chase();
    if (!this.alive) return;
    this.findGate();
    stats.dist = ship.s;
    stats.topSpeed = Math.max(stats.topSpeed, ship.speed);
    const sector = course.sectorAt(ship.s);
    if (sector !== this.sector) { this.sector = sector; events.push({ type: 'sector', n: sector }); }
  }

  // The fire comes on at a little more than cruising speed; only boost wins ground back. The race itself is run in
  // advance(), here is what comes of it.
  chase() {
    const { ship, stats, events } = this;
    if (!this.escaped) {
      this.lead = this.immortal ? BLAST.most : Math.min(BLAST.most, this.lead);
      this.danger = clamp(1 - this.lead / BLAST.near, 0, 1);
      // A little slack, so that a ship right at the edge of the glow does not ring the alarm over and over.
      const hot = this.lead < BLAST.near * (this.hot ? 1.15 : 1);
      if (hot !== this.hot) events.push({ type: 'danger', on: this.hot = hot });
      if (ship.s >= ESCAPE) { this.escaped = true; this.danger = 0; events.push({ type: 'escape' }); }
      else if (this.lead <= 0) { this.die({ type: 'crash', x: ship.x, y: ship.y, nx: 0, ny: 0, look: 'blast' }); return; }
    }
    for (const m of MILES) if (stats.dist < m && ship.s >= m) events.push({ type: 'milestone', dist: m });
  }

  // ---------------------------------------------------------------------------------------- control

  // A pointer over a window of no size, or a broken pad, can send NaN. It would stick to the ship for good.
  tidy(input) {
    const { cmd, ship } = this;
    cmd.mode = input.mode;
    cmd.px = num(input.px, ship.x); cmd.py = num(input.py, ship.y);
    cmd.ax = clamp(num(input.ax, 0), -1, 1); cmd.ay = clamp(num(input.ay, 0), -1, 1);
    cmd.rollHold = clamp(num(input.rollHold, 0), -1, 1);
    cmd.tapL = !!input.tapL; cmd.tapR = !!input.tapR; cmd.flip = !!input.flip; cmd.boost = !!input.boost;
    return cmd;
  }

  taps(input) {
    const { ship } = this;
    // Direction of the wanted move, for flips: moving right rolls clockwise.
    this.wantX = input.mode === 'point' ? input.px - ship.x : input.ax * 5;
    if (input.rollHold) return;                         // a spin in progress would undo it at once
    if (input.flip) this.flip();
    else if (input.tapL !== input.tapR) this.tap(input.tapL ? 1 : -1);
  }

  // To the next detent that way. Quick taps queue up: each one adds an eighth to where the ship is going.
  tap(dir) {
    const { ship } = this;
    const from = this.spinning ? ship.roll : ship.rollTo;
    const to = (dir > 0 ? Math.floor(from / Q + 1e-6) + 1 : Math.ceil(from / Q - 1e-6) - 1) * Q;
    this.spinning = false;
    if (Math.abs(to - ship.roll) < Math.PI + 0.1) ship.rollTo = to;
    this.events.push({ type: 'flip', dir, angle: 45 });
  }

  // Level to upright and back.
  flip() {
    const { ship } = this;
    const t = this.spinning ? ship.roll : ship.rollTo, half = t / UP;
    const level = Math.round(t / Math.PI) * Math.PI, isLevel = Math.abs(t - level) < Q + 0.01;
    const base = isLevel ? level : (Math.floor(t / Math.PI) + 0.5) * Math.PI;
    const off = t - base;
    let dir = this.wantX > 0.6 ? -1 : this.wantX < -0.6 ? 1 : -this.flipDir;
    if (Math.abs(off) > 0.1) dir = Math.sign(off);      // off the detent already: the nearer one wins
    ship.rollTo = base + dir * UP;
    this.spinning = false; this.flipDir = dir;
    this.events.push({ type: 'flip', dir, angle: 90 });
  }

  // Holding the button burns; an empty tank must be let go of, and refill a little, before it lights again.
  burn(h, on) {
    const { ship, events } = this, was = this.boosting;
    if (!on) this.dry = false;
    else if (!this.pressed && this.fuel <= BOOST.least) events.push({ type: 'empty' });      // pressed, and nothing there
    this.pressed = on;
    this.boosting = on && !this.dry && this.fuel > (was ? 0 : BOOST.least);
    if (this.boosting) {
      this.fuel -= BOOST.burn * h;
      if (this.fuel <= 0) { this.fuel = 0; this.boosting = false; this.dry = true; events.push({ type: 'empty' }); }
    } else this.fuel = Math.min(1, this.fuel + BOOST.regen * h);
    if (this.boosting !== was) events.push({ type: 'boost', on: this.boosting });
    ship.boost += ((this.boosting ? 1 : 0) - ship.boost) * (1 - Math.exp(-h / (this.boosting ? BOOST.up : BOOST.down)));
  }
  refuel(v) { this.fuel = Math.min(1, this.fuel + v); }

  turn(h, hold) {
    const { ship } = this;
    if (hold) {
      this.spinning = true;
      ship.rollVel += (hold * ROLL.rate - ship.rollVel) * (1 - Math.exp(-h / 0.045));
      ship.roll += ship.rollVel * h;
      ship.rollTo = ship.roll;
      return;
    }
    // Let go: settle on the detent the ship is coasting towards.
    if (this.spinning) { this.spinning = false; ship.rollTo = Math.round((ship.roll + ship.rollVel * 0.06) / Q) * Q; }
    const x = ship.roll - ship.rollTo, k = ship.rollVel + OMEGA * x, e = Math.exp(-OMEGA * h);
    ship.roll = ship.rollTo + (x + k * h) * e;
    ship.rollVel = (ship.rollVel - OMEGA * k * h) * e;
  }

  steer(h, input) {
    const { ship } = this, max = lateralMax(ship.speed);
    let wx, wy;
    if (input.mode === 'point') {
      wx = STEER.pointGain * (clamp(input.px, -BOUNDS.x, BOUNDS.x) - ship.x - ship.vx * POINT_LEAD);
      wy = STEER.pointGain * (clamp(input.py, -BOUNDS.y, BOUNDS.y) - ship.y - ship.vy * POINT_LEAD);
    } else { wx = input.ax * max; wy = input.ay * max; }
    const len = Math.hypot(wx, wy);
    if (len > max) { wx *= max / len; wy *= max / len; }
    if (this.assist && this.nextGate !== null) {
      const g = this.nextGate, c = Math.cos(g.rot), s = Math.sin(g.rot), w = wy * c - wx * s, add = this.guide(g, w, input.mode === 'point') - w;
      wx -= s * add; wy += c * add;
    }
    // Soft walls: the outward speed fades to nothing at the bounds.
    wx = clamp(wx, -EDGE * (BOUNDS.x + ship.x), EDGE * (BOUNDS.x - ship.x));
    wy = clamp(wy, -EDGE * (BOUNDS.y + ship.y), EDGE * (BOUNDS.y - ship.y));
    const k = 1 - Math.exp(-h / STEER.tau);
    ship.vx += (wx - ship.vx) * k; ship.vy += (wy - ship.vy) * k;
    ship.x += ship.vx * h; ship.y += ship.vy * h;
    // Up against a side wall the ship slides along it, and leaves it at the first touch the other way.
    this.scraped -= h;
    if (Math.abs(ship.x) > BOUNDS.x - 0.05) {
      const side = Math.sign(ship.x);
      if (input.mode === 'point' ? input.px * side > BOUNDS.x : input.ax * side > 0.05) {
        if (this.scraped <= 0) { this.scraped = SCRAPE; this.events.push({ type: 'scrape', side, x: ship.x, y: ship.y }); }
      }
      if (Math.abs(ship.x) > BOUNDS.x) { ship.x = side * BOUNDS.x; if (ship.vx * side > 0) ship.vx = 0; }
    }
    if (Math.abs(ship.y) > BOUNDS.y) { ship.y = Math.sign(ship.y) * BOUNDS.y; if (ship.vy * ship.y > 0) ship.vy = 0; }
  }

  // Aim assist. `w` is the speed the pilot wants across the slot's thin axis; returns the speed to fly instead.
  // It looks at where that speed would take the ship. If the roll is right, or on its way there, and the ship would
  // come out near the slot, it is led to the middle, more firmly the closer it gets. It cannot save a wrong angle,
  // and it lets go bit by bit as the run gets long.
  guide(g, w, point) {
    const { ship } = this, d = difficultyAt(ship.s), look = CATCH.early + (CATCH.late - CATCH.early) * d;
    const time = Math.max(0, g.from - SHIP.hl - ship.s) / ship.speed;
    if (time > look || Math.abs(rollDiff(ship.rollTo, g.rot)) > CATCH.roll) return w;
    const dx = ship.x - g.x, dy = ship.y - g.y, c = Math.cos(g.rot), s = Math.sin(g.rot);
    // In a window any place will do, so there is only its rim to be kept off.
    const slack = g.worth ? 0 : Math.max(0, g.halfGap - SHIP.hh - 0.6), side = dy * c - dx * s, off = Math.sign(side) * Math.max(0, Math.abs(side) - slack);
    if (off === 0 && !g.worth) return w;
    const along = Math.abs(dx * c + dy * s) - g.halfLen;
    if (along > 1.5) return w;
    const miss = Math.abs(off + w * Math.min(time, point ? 1 / STEER.pointGain : 1)) / (g.halfGap - slack + CATCH.reach * (1 - 0.7 * d));
    if (miss >= 1) return w;
    const to = clamp(-off / Math.max(time * 0.7, 0.12), -CATCH.pull, CATCH.pull);
    const hold = (1 - miss * miss) * (1 - time / look) * (1 - 0.75 * d);
    return w + (to - w) * hold;
  }

  // ------------------------------------------------------------------------------------ one sub-step

  gather(s0, s1) {
    const near = this.near; near.length = 0;
    for (const p of this.course.patterns) {
      if (p.s0 - SHIP.hl > s1) break;
      if (p.s1 + SHIP.hl < s0 || Math.abs(p.lane * LANE - this.ship.x) > NEAR) continue;
      for (const q of p.prims) { const r = reachS(q); if (q.s + r >= s0 && q.s - r <= s1) near.push(q); }
    }
  }

  advance(h, input) {
    const { ship, contact } = this;
    const s0 = ship.s, x0 = ship.x, y0 = ship.y, r0 = ship.roll;
    this.turn(h, input.rollHold);
    this.steer(h, input);
    this.burn(h, input.boost);
    ship.cruise = speedAt(s0);
    ship.speed = ship.cruise * (1 + BOOST.gain * ship.boost);
    ship.s += ship.speed * h;
    this.lead += (ship.speed - ship.cruise - this.closing(s0)) * h;
    const ds = ship.s - s0;

    // A light lean into the turn, gone by the time the wing has to fit through something.
    const g = this.nextGate, calm = g ? clamp((g.s - ship.s) / ship.speed / 0.5, 0.15, 1) : 1;
    const lean = -0.24 * clamp(ship.vx / lateralMax(ship.speed), -1, 1) * Math.abs(Math.cos(ship.roll)) * calm;
    ship.bank += (lean - ship.bank) * (1 - Math.exp(-h / 0.09));

    const ghost = ship.invuln > 0;
    let inside = false;
    for (const p of this.near) {
      const r = reachS(p), a = Math.max(s0, p.s - r), b = Math.min(ship.s, p.s + r);
      if (a > b) continue;
      // Meet the obstacle at the first metre of contact as well as at the end of the sub-step.
      let d = Infinity;
      for (const s of a > s0 && a < b ? [a, b] : [b]) {
        const t = (s - s0) / ds;
        d = primClearance(p, s, x0 + (ship.x - x0) * t, y0 + (ship.y - y0) * t, r0 + (ship.roll - r0) * t, contact, WHOOSH.near);
        if (d <= 0) break;
      }
      if (d <= 0) {
        inside = true;
        if (!ghost) { this.hit(p); if (!this.alive) return; break; }
      } else if (d < ARC.grazeDist && !p.grazed && !p.gate && !ghost) {
        p.grazed = true;
        this.stats.grazes++;
        this.charge(ARC.graze);
        this.events.push({ type: 'graze', x: contact.px, y: contact.py, side: contact.nx > 0 ? -1 : 1 });
      }
      // The front edge of something close just went by.
      if (this.quiet <= 0 && d > 0 && d < WHOOSH.near && p.s - p.hs > s0 && p.s - p.hs <= ship.s) {
        const size = (1 - d / WHOOSH.near) * clamp(0.35 + Math.max(p.hs, Math.min(p.hx, p.hy)) / 8, 0, 1);
        if (this.rush === null || size > this.rush.size) this.rush = { type: 'whoosh', side: clamp(-contact.nx, -1, 1), size };
      }
    }

    if (ship.invuln > 0) {
      // Never hand the ship back while it is still inside something, or short of a wall that is let through.
      ship.invuln = Math.max(inside || ship.s < this.past ? GRACE.out : 0, ship.invuln - h);
    }
    this.pass(s0, ship.s);
  }

  // Gates and cells crossed between two distances.
  pass(s0, s1) {
    const { ship, stats } = this;
    for (const p of this.course.patterns) {
      if (p.s0 > s1) break;
      if (p.s1 < s0 || Math.abs(p.lane * LANE - ship.x) > NEAR) continue;
      for (const g of p.gates) {
        if (g.s <= s0 || g.s > s1) continue;
        const fit = this.fit(g);
        if (fit === null) continue;
        this.through = g;
        // A window is a way like any other, but it takes no skill and pays nothing. A needle pays double.
        if (g.worth === 0) { stats.windows++; this.events.push({ type: 'pass', gate: g }); continue; }
        const perfect = Math.abs(fit.roll) < PERFECT.roll && Math.abs(fit.off) < PERFECT.offset * g.halfGap;
        if (g.worth > 1) stats.needles++;
        stats.threads++; stats.streak++;
        stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
        if (perfect) stats.perfects++;
        this.charge((perfect ? ARC.perfect : ARC.thread) * g.worth);
        this.refuel(BOOST.thread * g.worth);
        this.events.push({ type: 'thread', perfect, gate: g });
      }
      for (const c of p.cells) {
        if (c.taken || c.s <= s0 || c.s > s1) continue;
        const dx = c.x - ship.x, dy = c.y - ship.y, cr = Math.cos(ship.roll), sr = Math.sin(ship.roll);
        const u = Math.max(0, Math.abs(dx * cr + dy * sr) - SHIP.hw), v = Math.max(0, Math.abs(dy * cr - dx * sr) - SHIP.hh);
        if (u * u + v * v > CELL_REACH * CELL_REACH) continue;
        c.taken = true;
        stats.cells++;
        this.refuel(BOOST.cell);
        this.events.push({ type: 'cell', id: c.id, x: c.x, y: c.y, s: c.s });
      }
    }
  }

  // How the ship sits in a gate's hole, or null when any corner is outside.
  fit(g) {
    const { ship } = this, dx = ship.x - g.x, dy = ship.y - g.y, c = Math.cos(g.rot), s = Math.sin(g.rot);
    const roll = rollDiff(ship.roll, g.rot), cr = Math.abs(Math.cos(roll)), sr = Math.abs(Math.sin(roll));
    const along = dx * c + dy * s, off = dy * c - dx * s;
    if (Math.abs(along) + SHIP.hw * cr + SHIP.hh * sr > g.halfLen) return null;
    if (Math.abs(off) + SHIP.hw * sr + SHIP.hh * cr > g.halfGap) return null;
    return { roll, off };
  }

  // One shield at a time: nothing is stored up while it is on, so a hit always means starting over. Each one
  // costs more than the last, or a steady pilot would never run out of them.
  charge(v) {
    if (this.shield) return;
    this.arc += v / (1 + DEARER * this.shields);
    if (this.arc >= 1 - 1e-9) {
      this.shield = true; this.arc = 0; this.shields++;
      this.events.push({ type: 'shieldUp' });
    }
  }

  hit(p) {
    const { ship, contact } = this;
    this.hits++;
    if (this.immortal) { ship.invuln = 0.4; return; }
    if (this.shield) {
      this.shield = false;
      ship.invuln = this.immunity();
      this.stats.streak = 0;
      this.events.push({ type: 'shieldBreak', x: contact.px, y: contact.py });
      return;
    }
    this.die({ type: 'crash', x: contact.px, y: contact.py, nx: contact.nx, ny: contact.ny, look: p.look });
    // The wall takes nearly all of the speed; what is left tumbles off its surface.
    const vn = Math.min(0, ship.vx * contact.nx + ship.vy * contact.ny);
    ship.vx = (ship.vx - 1.5 * vn * contact.nx) * 0.5 + contact.nx * 3;
    ship.vy = (ship.vy - 1.5 * vn * contact.ny) * 0.5 + contact.ny * 3;
    ship.speed = Math.min(16, ship.speed * 0.15);
    ship.rollVel += (contact.nx > 0 ? -1 : 1) * 4;
  }

  die(ev) {
    this.alive = false; this.boosting = false;
    this.wreck = 0;
    this.stats.dist = this.ship.s;
    this.events.push(ev);
  }

  // How much faster than a cruising ship the fire is. When and where it flares up follows from the seed, so that a
  // course is the same chase for everyone.
  closing(s) {
    const d = difficultyAt(s), n = this.course.sectorAt(s), { flare } = this, F = BLAST.flare;
    if (flare.sector !== n && s >= flare.end) {
      const r = new Rng(hashSeed(`${this.course.seed}/fire/${n}`)), v = speedAt((n + 1) * SECTOR_LEN), on = n === 0 || r.chance(F.chance);
      flare.sector = n; flare.from = on && n < LAST ? (n + 1) * SECTOR_LEN - v * r.range(...F.before) : Infinity; flare.to = flare.from + v * F.last; flare.end = on ? flare.to + v * F.last : 0;
    }
    const on = s >= flare.from && s < flare.to, pace = BLAST.close[0] + (BLAST.close[1] - BLAST.close[0]) * d ** 7;
    if (on && !this.flaring) this.events.push({ type: 'flare' });
    this.flaring = on;
    if (on) return pace + F.pull * Math.max(0, this.lead - F.to[0] - (F.to[1] - F.to[0]) * d);
    return s >= flare.to && s < flare.end ? pace - F.ebb : pace;
  }

  // How long a broken shield protects. In a row of walls each hides the next, so one that comes right after
  // the usual time is let through as well: the first wall that counts has always been in plain view first.
  // Which walls those are is settled at the hit, for the ship may be slower by the time it gets there: the boost ends.
  immunity() {
    const { ship, course } = this;
    let t = ARC.invuln; this.past = 0;
    for (const p of course.patterns) for (const g of p.gates) {
      const at = (g.s - ship.s) / ship.speed;
      if (g.kind === 'gap' || Math.abs(g.x - ship.x) > ASIDE + 6 || at > Math.min(t + GRACE.look, GRACE.most)) continue;
      t = Math.max(t, at + 0.05); this.past = Math.max(this.past, g.s);
    }
    return t;
  }

  drift(dt) {
    const { ship } = this;
    this.wreck += dt;
    if (this.wreck > 3) { ship.speed = ship.vx = ship.vy = ship.rollVel = 0; return; }
    const k = Math.exp(-dt / 0.7);
    ship.s += ship.speed * dt; ship.x += ship.vx * dt; ship.y += ship.vy * dt; ship.roll += ship.rollVel * dt;
    ship.speed *= k; ship.vx *= k; ship.vy *= k; ship.rollVel *= k; ship.bank *= k;
  }

  // The next wall is the one in the lane the ship will be in when it gets there. Of its openings the next gate is the
  // one most in line with where the ship is flying. A turned wing speaks for the slots at that angle, and the present
  // choice is not dropped for a hair's breadth.
  findGate() {
    const { ship } = this;
    let best = null, off = 0;
    for (const p of this.course.patterns) {
      if (best !== null && p.s0 > best.s) break;
      const side = Math.abs(p.lane * LANE - ship.x);
      if (side > LANE + ASIDE) continue;
      for (const g of p.gates) {
        if (g.s <= ship.s || (best !== null && g.s > best.s + 0.01)) continue;
        const t = Math.min(LINE, (g.s - ship.s) / ship.speed), x = ship.x + ship.vx * t, dx = x - g.x, dy = ship.y + ship.vy * t - g.y;
        // A bulkhead stands in all lanes at once, so there the slot across the border counts as well.
        if (p.type === 'bulkhead' ? Math.abs(dx) > ASIDE : Math.abs(clamp(x, -BOUNDS.x, BOUNDS.x) - p.lane * LANE) > LANE / 2 + 1) continue;
        const c = Math.cos(g.rot), n = Math.sin(g.rot), out = (d, half) => Math.max(0, Math.abs(d) - half);
        const o = Math.hypot(out(dx * c + dy * n, g.halfLen - SHIP.hw), g.worth ? dy * c - dx * n : out(dy * c - dx * n, g.halfGap - SHIP.hw))
          + (g.worth ? 2.5 * Math.abs(rollDiff(ship.rollTo, g.rot)) : 1.5) - (g === this.nextGate ? 1 : 0);
        if (best === null || g.s < best.s - 0.01 || o < off) { best = g; off = o; }
      }
    }
    // Sliding sideways past a fence is not news, only the next row is.
    if (best !== null && (this.nextGate === null || best.s !== this.nextGate.s)) this.events.push({ type: 'gate', gate: best });
    this.nextGate = best;
    this.align = best === null ? 0 : best.worth === 0 ? 1 : 1 - Math.min(1, Math.abs(rollDiff(ship.roll, best.rot)) / UP);      // any roll fits a window
  }
}
