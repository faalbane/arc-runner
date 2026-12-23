// The count of the players: once a day per browser, nothing sent along, and sums that stay right from night to night.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, countPlayer, readCounter, addDay, counterText } from '../js/counter.js';
import { LINKS } from '../js/config.js';

const memory = (o = {}) => ({ o, get: (k, d) => o[k] ?? d, set: (k, v) => { o[k] = v; } });
async function play(store, { phone = false, site = LINKS.site, fail = false } = {}) {
  const asked = []; globalThis.location = new URL(site);
  globalThis.fetch = (url, opts) => { asked.push({ url, opts }); return fail ? Promise.reject(new Error('offline')) : Promise.resolve({ type: 'opaque' }); };
  countPlayer(store, phone); await new Promise((r) => setTimeout(r));
  return asked;
}

test('one request on the first run of a day, and the right one', async () => {
  const s = memory(), [a, ...more] = await play(s, { phone: true });
  assert.equal(a.url, `${LINKS.counter}/new-phone.txt`); assert.equal(more.length, 0);
  assert.deepEqual(await play(s, { phone: true }), [], 'not again on the same day');
  s.o.counted = '2020-1-1'; assert.equal((await play(s, { phone: true }))[0].url, `${LINKS.counter}/back-phone.txt`, 'the next day somebody comes back');
  assert.equal((await play(memory({ runs: 12 })))[0].url, `${LINKS.counter}/back-computer.txt`, 'played before there was a counter');
});

test('nothing goes along, copies of the game do not count, and a lost request is sent with the next run', async () => {
  const [{ url, opts }] = await play(memory());
  assert.ok(!url.includes('?') && !opts.body && opts.credentials === 'omit' && opts.referrerPolicy === 'no-referrer');
  for (const site of ['http://localhost:8000/', 'https://example.org/arc-runner/']) assert.deepEqual(await play(memory(), { site }), []);
  const s = memory(); await play(s, { fail: true }); assert.equal((await play(s)).length, 1);
});

test('every night adds what the day has brought, and nothing is lost or counted twice', () => {
  const release = { body: counterText([]), assets: KINDS.map((k) => ({ name: `${k}.txt`, download_count: 0 })) }, add = (n) => release.assets.forEach((a, i) => { a.download_count += n[i]; });
  const night = (day) => { release.body = addDay(release, day); };
  add([3, 2, 0, 1]); night('2026-12-23'); night('2026-12-24'); add([10, 0, 4, 0]);
  assert.deepEqual(readCounter(release), { days: [{ day: '2026-12-23', n: [3, 2, 0, 1] }, { day: '2026-12-24', n: [0, 0, 0, 0] }], total: [13, 2, 4, 1], since: [10, 0, 4, 0] });
  night('2026-12-24'); assert.deepEqual(readCounter(release).days[1], { day: '2026-12-24', n: [10, 0, 4, 0] }, 'a second job in one night');
  release.body = release.body.replace(/\n/g, '\r\n'); add([1, 1, 1, 1]); night('2026-12-26');
  assert.deepEqual(readCounter(release).days.map((d) => d.day), ['2026-12-23', '2026-12-24', '2026-12-26']);
  assert.deepEqual(readCounter(release).since, [0, 0, 0, 0]);
});
