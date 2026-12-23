// How far would a person get? The pilots in pilots.mjs are as slow and as clumsy as people. The suite only checks that
// the start is kind, that skill pays, that the fire is felt but takes nobody who uses the boost, and that there is no
// quiet place to hide in. For the whole picture (about a tenth of a second per kilometre flown): node test/pilots.mjs 40
import test from 'node:test';
import assert from 'node:assert/strict';
import { flight, blind, STRIPS } from './pilots.mjs';

const fly = (n, name, o) => Array.from({ length: n }, (_, i) => flight(i + 1, name, o));
const median = (l) => [...l].sort((a, b) => a - b)[l.length >> 1], dists = (runs) => runs.map((r) => r.dist);
const show = (runs) => runs.map((r) => (r.dist / 1000).toFixed(1)).sort((a, b) => a - b).join(' ');

test('a first flight lasts, a practised one goes far, and the fire is felt but takes neither', () => {
  const careless = fly(14, 'careless', { to: 6000 }), normal = fly(12, 'normal', { to: 16000 }), time = normal.reduce((n, r) => n + r.time, 0), hot = normal.reduce((n, r) => n + r.near * r.time, 0) / time;
  console.log(`# careless: ${show(careless)} km (stopped at 6)`); console.log(`# normal: ${show(normal)} km (stopped at 16), in danger ${(100 * hot).toFixed(0)}% of the time`);
  assert.ok(careless.filter((r) => r.dist > 1000).length >= 11, 'most get past the first lesson');
  assert.ok(median(dists(careless)) > 1500 && median(dists(normal)) > 7000 && median(dists(normal)) > 1.8 * median(dists(careless)));
  assert.ok(hot > 0.05 && hot < 0.35, `${hot}`);
  assert.ok([...careless, ...normal].every((r) => !r.fire));
});

test('a pilot who waits until it burns still gets away', () => {
  const runs = fly(4, 'good', { to: 16000, boost: 'fear' });
  console.log(`# boosting only in danger: ${show(runs)} km (stopped at 16), in danger ${runs.map((r) => (100 * r.near).toFixed(0)).join(' ')}% of the time`);
  assert.ok(runs.every((r) => !r.fire));
});

test('whoever just holds the stick is stopped within seconds, wherever', () => {
  const ways = { 'level in a lane': {}, 'on edge in a lane': { roll: 2 }, 'on a lane border': { off: 0.5 }, 'on edge on a border': { off: 0.5, roll: 2 }, 'along the side wall': { ax: 1 }, 'on edge along it': { ax: 1, roll: 2 }, 'drifting slowly': { ax: 0.1 }, 'drifting on edge': { ax: 0.1, roll: 2 } };
  for (const [name, { off = 0, ax = 0, roll = 0 }] of Object.entries(ways)) for (const startSector of [0, 7]) {
    const t = Array.from({ length: 60 }, (_, i) => blind(i, { lane: ax === 1 ? 7 : (i % 14) - 7 + off, ax, roll, y: ((i % 5) - 2) * 5, startSector }).time);
    console.log(`# ${name} from sector ${startSector}: half of them ${median(t).toFixed(1)} s, the luckiest ${Math.max(...t).toFixed(1)} s`);
    assert.ok(median(t) < 7 && Math.max(...t) < 25, name);
  }
});

test('no strip of the hall is a hiding place for one who does look', () => {
  const N = 6, to = 4000 * 6, total = (l) => l.reduce((n, r) => n + r.dist - 8000, 0) / Math.max(1, l.filter((r) => r.by !== 'out').length) / 1000;
  const go = (strip) => Array.from({ length: N }, (_, i) => { const lane = [2, -4, 5, -1, 0, -6][i % 6]; return flight(i + 1, 'normal', { to, lane, startSector: 2, strip: strip ? STRIPS[strip](lane) : null }); });
  const free = total(go(null)); console.log(`# free to choose: ${free.toFixed(1)} km per crash`);
  for (const k of ['a lane border', 'the side wall', 'between two bays', 'a slow drift']) { const d = total(go(k)); console.log(`# keeping to ${k}: ${d.toFixed(1)} km per crash`); assert.ok(d < 1.3 * free, k); }
});
