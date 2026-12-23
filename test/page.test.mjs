// The page loads the files as they are now, not as they were at the last update.
import test from 'node:test';
import assert from 'node:assert/strict';
import { page, stamp } from '../tools/stamp.mjs';

test('every script and style carries the stamp of its content', () => {
  const html = page();
  assert.equal(html, stamp(html), 'index.html is out of date: npm run stamp');
  for (const f of ['js/main.js', 'js/walls.js', 'vendor/three.module.min.js']) assert.match(html, new RegExp(`"\\./${f}": "\\./${f}\\?[0-9a-f]{8}"`), f);
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('modulepreload'), 'an import map after the first module is ignored');
});
