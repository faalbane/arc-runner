// How far would a person get? The pilots in pilots.mjs are as slow and as clumsy as people. The suite only checks that
// the start is kind, that skill pays, and that the fire takes nobody who uses the boost.
// For the whole picture (about half a second per kilometre flown): node test/pilots.mjs 24
import test from 'node:test';
import assert from 'node:assert/strict';
import { flight } from './pilots.mjs';

const fly = (n, name, o) => Array.from({ length: n }, (_, i) => flight(i + 1, name, o));
const median = (runs) => runs.map((r) => r.dist).sort((a, b) => a - b)[runs.length >> 1];
const show = (runs) => runs.map((r) => (r.dist / 1000).toFixed(1)).sort((a, b) => a - b).join(' ');

test('a first flight lasts, a practised one goes far, and the fire takes neither', () => {
  const careless = fly(12, 'careless', { to: 6000 }), normal = fly(10, 'normal', { to: 14000 });
  console.log(`# careless: ${show(careless)} km (stopped at 6)`); console.log(`# normal: ${show(normal)} km (stopped at 14)`);
  assert.ok(careless.filter((r) => r.dist > 1000).length >= 8, 'most get past the first lesson');
  assert.ok(median(careless) > 1200 && median(normal) > 5000 && median(normal) > 1.5 * median(careless));
  assert.ok([...careless, ...normal].every((r) => !r.fire));
});

test('a pilot who waits until it burns still gets away', () => {
  const runs = fly(4, 'good', { to: 16000, boost: 'fear' });
  console.log(`# boosting only in danger: ${show(runs)} km (stopped at 16), in danger ${runs.map((r) => (100 * r.near).toFixed(0)).join(' ')}% of the time`);
  assert.ok(runs.every((r) => !r.fire));
});
