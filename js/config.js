// Tuning constants and links. Pure data: safe to import from Node and from the browser.

export const LINKS = {
  site: 'https://faalbane.github.io/arc-runner/',
  coffee: 'https://buymeacoffee.com/faalbane',
  x: 'https://x.com/faalbane',
  xHandle: 'faalbane',
};

// Ship collision box (half sizes, metres). The visual hull is a little larger than this, on purpose:
// near misses should look nearer than they are.
export const SHIP = { hw: 1.5, hh: 0.26, hl: 1.7 };

// How far the ship may travel from the centre line.
export const BOUNDS = { x: 24, y: 13 };

// Forward speed depends only on distance flown, so the course generator knows it in advance.
export const SPEED = { start: 130, gain: 130, scale: 13000 };
export const speedAt = (s) => SPEED.start + SPEED.gain * (1 - Math.exp(-Math.max(0, s) / SPEED.scale));

// Sideways handling.
export const STEER = { vmax: 34, vmaxGain: 0.06, tau: 0.085, pointGain: 8.5 };
export const lateralMax = (speed) => STEER.vmax + STEER.vmaxGain * speed;

// Rolling. A tap turns an eighth, a flip turns a quarter, holding spins freely.
export const ROLL = { rate: 5.6, snapTime: 0.17, detent: Math.PI / 4, holdDelay: 0.16 };

// The arc: threading slits, near misses and cells charge it. Full charge arms a one-hit shield.
export const ARC = { thread: 0.2, perfect: 0.34, graze: 0.07, cell: 0.025, invuln: 1.4, grazeDist: 0.95 };

export const SECTOR_LEN = 4000;
export const REBASE = 4096;   // render-space origin shift; every repeating length must divide this
export const VIEW_AHEAD = 1500;
export const VIEW_BEHIND = 60;
