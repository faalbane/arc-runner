// The six sectors of the Arc. Pure data (hex colours are sRGB; `*Gain` values push them into HDR).
// fogA: the glow at the vanishing point, fogB: mid haze, fogC: deep surround.
export const SECTORS = [
  {
    id: 'intake', name: 'The Intake', line: 'Mind the freight',
    fogA: '#cfe6ff', fogAGain: 1.25, fogB: '#4d7896', fogC: '#0c1c29', fogD: 0.00135, core: 14,
    keyDir: [-0.45, 0.8, 0.25], key: '#dcebff', keyGain: 1.5, ambT: '#5f86a3', ambB: '#1a2630',
    lamp: '#ffd7a1', lampGain: 3.2, accent: '#ff5a1f', hull: '#7d8890', space: 0,
    mood: { root: 45, scale: 'minor', bpm: 112, bright: 0.45 },
  },
  {
    id: 'spine', name: 'The Spine', line: 'Fly on the knife edge',
    fogA: '#ffc070', fogAGain: 1.3, fogB: '#1f5552', fogC: '#041312', fogD: 0.0016, core: 26,
    keyDir: [0.3, 0.9, 0.2], key: '#7fd0c4', keyGain: 0.6, ambT: '#2c6a66', ambB: '#0b1f1e',
    lamp: '#ffb44a', lampGain: 5.5, accent: '#ffc23d', hull: '#59686a', space: 0,
    mood: { root: 43, scale: 'dorian', bpm: 116, bright: 0.35 },
  },
  {
    id: 'foundry', name: 'The Foundry', line: 'It is still running',
    fogA: '#ff6a24', fogAGain: 2.0, fogB: '#6b1c0c', fogC: '#0e0403', fogD: 0.0018, core: 18,
    keyDir: [0.0, -0.9, -0.2], key: '#ff6a2a', keyGain: 1.3, ambT: '#3a1712', ambB: '#7a2a12',
    lamp: '#ff8a3a', lampGain: 5.0, accent: '#ffe2a0', hull: '#5a5350', space: 0,
    mood: { root: 40, scale: 'phrygian', bpm: 120, bright: 0.55 },
  },
  {
    id: 'archive', name: 'The White Archive', line: 'Everything it ever knew',
    fogA: '#ffffff', fogAGain: 1.05, fogB: '#cfd6da', fogC: '#8f9aa1', fogD: 0.0021, core: 5,
    keyDir: [-0.2, 0.95, 0.1], key: '#ffffff', keyGain: 1.2, ambT: '#c9d2d8', ambB: '#7e8a92',
    lamp: '#ffffff', lampGain: 1.5, accent: '#f01530', hull: '#23272b', space: 0,
    mood: { root: 48, scale: 'lydian', bpm: 124, bright: 0.8 },
  },
  {
    id: 'breach', name: 'The Breach', line: 'The hull is open here',
    fogA: '#ffe9c4', fogAGain: 0.35, fogB: '#13233f', fogC: '#02040a', fogD: 0.00055, core: 40,
    keyDir: [0.72, 0.42, -0.4], key: '#fff0d6', keyGain: 5.0, ambT: '#1a2c4a', ambB: '#0a0e18',
    lamp: '#7fd4ff', lampGain: 1.6, accent: '#5cd2ff', hull: '#8d8f92', space: 1,
    mood: { root: 41, scale: 'minor', bpm: 128, bright: 0.6 },
  },
  {
    id: 'heart', name: 'The Heart', line: 'Do not touch the light',
    fogA: '#ff5f9e', fogAGain: 1.7, fogB: '#4a1147', fogC: '#0a0312', fogD: 0.0015, core: 22,
    keyDir: [0.2, 0.7, -0.5], key: '#ff9ac4', keyGain: 1.2, ambT: '#46205c', ambB: '#1a0a28',
    lamp: '#6ff2e6', lampGain: 5.0, accent: '#7dfff0', hull: '#5d5768', space: 0,
    mood: { root: 38, scale: 'minor', bpm: 132, bright: 0.75 },
  },
];

const NUMERALS = ['', ' II', ' III', ' IV', ' V', ' VI', ' VII', ' VIII', ' IX', ' X'];
// Sector number n (0, 1, 2 ...) loops over the six with a numeral for each lap.
export function sectorInfo(n) {
  const k = SECTORS.length, lap = Math.floor(n / k);
  const def = SECTORS[((n % k) + k) % k];
  return { def, index: n % k, lap, title: def.name + (NUMERALS[lap] ?? ` ${lap + 1}`) };
}
