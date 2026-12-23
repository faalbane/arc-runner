// A pilot that flies the golden path through the same controls a person has. It is the title screen demo,
// and the proof that every course can be flown. Pure: Node and browser.
import { STEER, ROLL, BLAST } from './config.js';
import { rollDiff } from './collide.js';
import { POINT_LEAD } from './sim.js';

// Following a moving target, the ship trails it by this long (steering gain) plus the frame it is held for.
const LAG = 1 / STEER.pointGain + POINT_LEAD;
const ACC = STEER.tau / STEER.pointGain;        // and it takes this much per unit of acceleration to turn
const a = { x: 0, y: 0, roll: 0 }, b = { x: 0, y: 0, roll: 0 }, c = { x: 0, y: 0, roll: 0 };

export function makeInput() {
  return { mode: 'point', px: 0, py: 0, ax: 0, ay: 0, rollHold: 0, tapL: false, tapR: false, flip: false, boost: false };
}

export function botInput(sim, out = makeInput()) {
  const { ship, course, lane } = sim, v = ship.speed;
  // Aim where the path will be, and lead its curves as a practised hand does.
  const e = v * 0.03, s = ship.s + v / 120;
  course.pathAt(s - e, a, lane); course.pathAt(s, b, lane); course.pathAt(s + e, c, lane);
  const lead = (p, q, r) => q + (r - p) / 0.06 * LAG + (r - 2 * q + p) / 0.0009 * ACC;
  out.mode = 'point';
  out.px = lead(a.x, b.x, c.x); out.py = lead(a.y, b.y, c.y);

  // Roll with the path, a touch early, one press per frame.
  course.pathAt(ship.s + v * 0.1, a, lane);
  const diff = Math.round(rollDiff(a.roll, ship.rollTo) / ROLL.detent);
  out.flip = Math.abs(diff) === 2; out.tapL = diff === 1; out.tapR = diff === -1;
  out.rollHold = 0; out.ax = out.ay = 0;
  // Boost to get away from the fire, and also for the joy of it whenever the tank is full.
  const near = sim.lead < 0.8 * BLAST.most;
  // Once lit it burns for a while: half the tank when there is no danger, all of it when there is.
  out.boost = sim.boosting ? sim.fuel > (near || sim.immortal ? 0.04 : 0.5) : sim.fuel > (near ? 0.3 : 0.97);
  return out;
}
