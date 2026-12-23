// Tuning constants and links. Pure data: safe to import from Node and from the browser.

export const LINKS = {
  site: 'https://faalbane.github.io/arc-runner/',
  counter: 'https://github.com/faalbane/arc-runner/releases/download/counter',      // see counter.js
  coffee: 'https://buymeacoffee.com/faalbane',
  x: 'https://x.com/faalbane',
  xHandle: 'faalbane',
};

// Ship collision box (half sizes, metres). The visual hull is a little larger than this, on purpose:
// near misses should look nearer than they are.
export const SHIP = { hw: 1.25, hh: 0.22, hl: 1.45 };

// The Arc is a hall far wider than it is high. It is filled lane by lane: LANES to each side of the middle one,
// every lane with its own obstacles and its own way through. Lanes are not walls: fly from one to the next at will.
export const LANE = 72, LANES = 7;
// The hall is three bays wide, five lanes each, centred on x = -BAY, 0, BAY. Arcades of giant columns part them.
export const BAY = 5 * LANE;
// How far the ship may travel from the centre line. Beyond it stand the side walls, their inner face at WALL_X.
export const BOUNDS = { x: 541, y: 14 };
export const WALL_X = 544;

// The way out. Reach it and you have escaped.
export const ESCAPE = 100000;

// Cruising speed depends only on distance flown, so the course generator knows it in advance. Boost comes on top.
export const SPEED = { start: 130, gain: 130, scale: 13000 };
export const speedAt = (s) => SPEED.start + SPEED.gain * (1 - Math.exp(-Math.max(0, s) / SPEED.scale));

// Sideways handling.
export const STEER = { vmax: 34, vmaxGain: 0.06, tau: 0.085, pointGain: 8.5 };
export const lateralMax = (speed) => STEER.vmax + STEER.vmaxGain * speed;

// Rolling. A tap turns an eighth, a flip turns a quarter, holding spins freely.
export const ROLL = { rate: 5.6, snapTime: 0.17, detent: Math.PI / 4, holdDelay: 0.16 };

// The arc: threading slits, near misses and cells charge it. Full charge arms a one-hit shield.
export const ARC = { thread: 0.2, perfect: 0.34, graze: 0.07, invuln: 1.4, grazeDist: 0.95 };

// Boost burns fuel. Fuel comes back slowly by itself, and at once from cells and threaded gaps.
// gain: share of cruising speed added; up/down: seconds to build and fade; burn/regen: share of the tank per second.
export const BOOST = { gain: 0.5, up: 0.16, down: 0.4, burn: 1 / 3, regen: 1 / 16, cell: 0.05, thread: 0.08, least: 0.08 };

// The fire behind. It starts `lead` metres back and gains on a cruising ship, by close[0] m/s at first and nearly
// close[1] in the end. A lead over `most` is not banked. Under `near` metres it can be seen, felt and heard.
// Now and then it flares up towards the end of a sector: for `last` seconds it comes on until it is only to[0] metres
// back, to[1] late in the run, and for as long again it falls back by `ebb` m/s. The open gateway that follows is the
// place to boost away from it.
export const BLAST = { lead: 600, most: 600, close: [4, 34], near: 460, flare: { chance: 0.36, before: [3.2, 6.5], last: 3, pull: 1.1, ebb: 55, to: [215, 150] } };

export const SECTOR_LEN = 4000;                  // twenty-five of them to the way out
export const REBASE = 4096;   // render-space origin shift; every repeating length must divide this
export const VIEW_AHEAD = 1500;
export const VIEW_BEHIND = 60;
