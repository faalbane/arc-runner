import { ESCAPE, SECTOR_LEN } from './config.js';

// The six sectors of the Arc, from the reactor outwards. Pure data (hex colours are sRGB; `*Gain` values push them into HDR).
// fogA: the glow at the vanishing point, fogB: mid haze, fogC: deep surround.
export const SECTORS = [
  {
    id: 'heart', name: 'The Heart', line: 'Do not touch the light',
    fogA: '#ff5f9e', fogAGain: 2.4, fogB: '#561452', fogBGain: 1.4, fogC: '#0c0416', fogCGain: 1.2, fogD: 0.0015, core: 20,
    keyDir: [0.2, 0.7, -0.5], key: '#ff9ac4', keyGain: 1.2, ambT: '#46205c', ambB: '#1a0a28',
    lamp: '#b48cff', lampGain: 3.0, accent: '#7dfff0', hull: '#5d5768', space: 0,
    mood: { root: 38, scale: 'minor', bpm: 138, bright: 0.75 },
  },
  {
    id: 'foundry', name: 'The Foundry', line: 'It is still running',
    fogA: '#ff6a24', fogAGain: 2.8, fogB: '#74200e', fogBGain: 1.4, fogC: '#120504', fogCGain: 1.2, fogD: 0.0017, core: 16,
    keyDir: [0.0, -0.9, -0.2], key: '#ff6a2a', keyGain: 1.3, ambT: '#4d2018', ambB: '#8c3416',
    lamp: '#ff8a3a', lampGain: 5.0, accent: '#ffe2a0', hull: '#5a5350', space: 0,
    mood: { root: 40, scale: 'phrygian', bpm: 140, bright: 0.55 },
  },
  {
    id: 'spine', name: 'The Spine', line: 'Fly on the knife edge',
    fogA: '#ffc070', fogAGain: 1.9, fogB: '#256a66', fogBGain: 1.5, fogC: '#041716', fogCGain: 1.4, fogD: 0.0016, core: 22,
    keyDir: [0.3, 0.9, 0.2], key: '#7fd0c4', keyGain: 0.6, ambT: '#3a7f7a', ambB: '#12302e',
    lamp: '#ffb44a', lampGain: 5.5, accent: '#ffc23d', hull: '#59686a', space: 0,
    mood: { root: 43, scale: 'dorian', bpm: 142, bright: 0.35 },
  },
  {
    id: 'archive', name: 'The White Archive', line: 'Everything it ever knew',
    fogA: '#ffffff', fogAGain: 1.6, fogB: '#e4eaee', fogBGain: 2.9, fogC: '#c2ccd3', fogCGain: 2.2, fogD: 0.00135, core: 5,
    keyDir: [-0.2, 0.95, 0.1], key: '#ffffff', keyGain: 1.2, ambT: '#aeb8be', ambB: '#7d8890',
    lamp: '#ffffff', lampGain: 1.5, accent: '#f01530', hull: '#1b1e22', space: 0,
    mood: { root: 48, scale: 'lydian', bpm: 144, bright: 0.8 },
  },
  {
    id: 'intake', name: 'The Intake', line: 'Mind the freight',
    fogA: '#cfe6ff', fogAGain: 1.9, fogB: '#4d7896', fogBGain: 1.25, fogC: '#0c1c29', fogCGain: 1.2, fogD: 0.00135, core: 14,
    keyDir: [-0.45, 0.8, 0.25], key: '#dcebff', keyGain: 1.5, ambT: '#5f86a3', ambB: '#1a2630',
    lamp: '#ffd7a1', lampGain: 3.2, accent: '#ff5a1f', hull: '#7d8890', space: 0,
    mood: { root: 45, scale: 'minor', bpm: 146, bright: 0.45 },
  },
  {
    id: 'breach', name: 'The Breach', line: 'The hull is open here',
    fogA: '#9fc4ff', fogAGain: 0.3, fogB: '#13233f', fogC: '#02040a', fogD: 0.00055, core: 40,
    keyDir: [-0.74, 0.44, 0.42], key: '#fff0d6', keyGain: 7.0, ambT: '#24395c', ambB: '#0d1320',
    lamp: '#7fd4ff', lampGain: 1.6, accent: '#5cd2ff', hull: '#8d8f92', space: 1,
    mood: { root: 41, scale: 'minor', bpm: 150, bright: 0.6 },
  },
];

const NUMERALS = ['', ' II', ' III', ' IV', ' V', ' VI', ' VII', ' VIII', ' IX', ' X'];
// Sector number n (0, 1, 2 ...) loops over the six with a numeral for each lap. The last one before the way out
// is always open to space: you can see where you are going. On the lap before it the Breach and the White Archive
// change places, so that the last thing before open space is white and shut in.
export const LAST = ESCAPE / SECTOR_LEN - 1;
export function sectorInfo(n) {
  const k = SECTORS.length, lap = Math.floor(n / k), at = ((n % k) + k) % k, late = lap === Math.floor((LAST - 1) / k) && n < LAST;
  const index = n === LAST ? k - 1 : late && at === k - 1 ? 3 : late && at === 3 ? k - 1 : at, def = SECTORS[index];
  return { def, index, lap, title: n === LAST ? 'The Way Out' : def.name + (NUMERALS[lap] ?? ` ${lap + 1}`) };
}
