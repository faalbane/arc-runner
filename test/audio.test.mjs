// The radio and the rules around it, without any sound: Node has no Web Audio, which is just what a blocked browser looks like.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { RADIO } from '../js/radio.js';
import { AudioEngine } from '../js/audio.js';

const voice = new URL('../voice/', import.meta.url);
const IDS = ['drop', 'hit', 'out', 'behind', 'shield', 'km10', 'km25', 'km50', 'km75', 'km90', 'exit', 'clear', 'lost1', 'lost2', 'lost3', 'again'];
const make = () => {
  const a = new AudioEngine(), said = []; let now = 0;
  a._clock = () => now; a.onCaption = (text, sec) => said.push({ text, sec, at: now });
  return { a, said, go(sec) { for (let t = 0; t < sec - 1e-9; t += 0.05) { now += 0.05; a.update(0.05, { alive: true }); } } };
};

test('every line has a file, its true length and a caption', () => {
  assert.deepEqual(Object.keys(RADIO).sort(), [...IDS].sort());
  for (const [id, { file, text, sec }] of Object.entries(RADIO)) {
    const bytes = readFileSync(new URL(file, voice));
    assert.ok(text.length > 5 && !/["*_]/.test(text), id);
    assert.ok(Math.abs(bytes.length * 8 / 48000 - sec) < 0.2, `${id}: ${sec} s, but the file holds ${(bytes.length * 8 / 48000).toFixed(2)} s`);   // 48 kbit/s
  }
});

test('the voice folder stays small and holds nothing else', () => {
  const files = readdirSync(voice);
  assert.deepEqual(files.sort(), Object.values(RADIO).map((l) => l.file).sort());
  assert.ok(files.reduce((n, f) => n + statSync(new URL(f, voice)).size, 0) < 500_000);
});

test('captions show without sound, and say() returns the length', () => {
  const { a, said } = make();
  a.scene('intro'); assert.equal(a.say('drop'), RADIO.drop.sec); assert.equal(said[0].text, RADIO.drop.text); assert.equal(a.say('nonsense'), 0);
});

test('one line at a time: urgent cuts in, the rest waits or is dropped', () => {
  const { a, said, go } = make();
  a.startRun(0); a.say('km75'); a.say('shield'); assert.equal(said.length, 1);
  go(RADIO.km75.sec + 0.4); assert.equal(said.length, 2); assert.equal(said[1].text, RADIO.shield.text);
  a.say('exit'); assert.equal(said.length, 3);                               // at once
  go(10); a.say('km75'); a.say('shield'); a.startRun(0); go(10); assert.equal(said.length, 4);    // a new run forgets what was waiting
});

test('"You have to get out now" is always heard: in the intro, or as the run starts when the intro was skipped', () => {
  let m = make(); m.a.scene('intro'); m.go(1); m.a.say('drop'); m.go(0.5); m.a.startRun(0);
  assert.equal(m.said.at(-1).text, RADIO.out.text);
  m = make(); m.a.scene('intro'); m.a.say('out'); m.go(1); m.a.startRun(0); m.go(5);
  assert.equal(m.said.filter((l) => l.text === RADIO.out.text).length, 1);
});

test('mission control answers what happens in a run', () => {
  const { a, said, go } = make(), last = () => said.at(-1)?.text;
  a.startRun(0); go(1);
  a.handle({ type: 'danger', on: true }); go(4); assert.equal(last(), RADIO.behind.text);
  a.handle({ type: 'danger', on: false }); a.handle({ type: 'danger', on: true }); go(4); assert.equal(said.length, 1);   // not every time
  a.handle({ type: 'shieldBreak' }); go(4); assert.equal(last(), RADIO.shield.text);
  a.handle({ type: 'shieldBreak' }); go(4); assert.equal(said.length, 2);
  for (const [dist, id] of [[10000, 'km10'], [25000, 'km25'], [50000, 'km50'], [75000, 'km75'], [90000, 'km90'], [98800, 'exit']]) { a.handle({ type: 'milestone', dist }); go(5); assert.equal(last(), RADIO[id].text); }
  const n = said.length, t = 1; a.handle({ type: 'crash', look: 'panel' }); go(t); assert.equal(said.length, n); go(1); assert.equal(last(), RADIO.lost1.text);
  a.endRun(); a.handle({ type: 'danger', on: true }); go(5); assert.equal(said.length, n + 1);
});

test('lost lines vary and sometimes nobody speaks; a retry silences them', () => {
  const { a, said, go } = make(), seen = new Map();
  for (let i = 0; i < 60; i++) { a.startRun(0); go(5); const n = said.length; a.handle({ type: 'crash', look: 'blast' }); go(4); const s = said.length > n ? said.at(-1).text : 'silence'; seen.set(s, (seen.get(s) || 0) + 1); }
  for (const s of [RADIO.lost1.text, RADIO.lost2.text, RADIO.lost3.text, 'silence']) assert.ok(seen.get(s) > 0, s);
  assert.ok(said.some((l) => l.text === RADIO.again.text));
  a.startRun(0); go(5); const n = said.length; a.handle({ type: 'crash' }); go(0.6); a.startRun(0); go(0.3); assert.equal(said.length, n);
});
