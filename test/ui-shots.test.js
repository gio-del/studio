'use strict';
// ./ui-shots: the header the server reads, the plan of the screenshots and the invented data (read by the app's own
// parser). The screenshots themselves are not taken here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createData } = require('../lib/data');
const { writeData, plan, LONG, MAIN } = require('../scripts/ui-shots');

test('ui-shots: executable with a ui-page header for an existing folder', () => {
  const file = path.join(__dirname, '..', 'ui-shots');
  assert.ok(fs.statSync(file).mode & 0o111);
  const pages = [...fs.readFileSync(file, 'utf8').matchAll(/^# ui-page: ([a-z0-9-]+) (\S+\/)$/gm)];
  assert.ok(pages.length);
  for (const [, , folder] of pages) assert.ok(fs.statSync(path.join(__dirname, '..', folder)).isDirectory());
});

test('ui-shots: at most 60 flat names, phone first, then 1280, light and dark', () => {
  const shots = plan();
  assert.ok(shots.length <= 60, String(shots.length));
  assert.strictEqual(new Set(shots.map((s) => s.file)).size, shots.length);
  for (const s of shots) assert.match(s.file, /^[A-Za-z0-9._-]+\.png$/);
  assert.strictEqual(shots[0].size.width, 405);
  for (const width of [405, 390, 1280]) for (const theme of ['light', 'dark']) assert.ok(shots.some((s) => s.size.width === width && s.theme === theme));
});

test('ui-shots: the invented data fills the lists', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ui-data-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeData(dir);
  const data = createData(dir);
  const atLeast = (n, list, what) => assert.ok(list.length >= n, `${what}: ${list.length}`);
  const o = await data.overview();
  atLeast(20, o.areas, 'areas');
  assert.ok(o.gapsTotal >= 20, `gaps: ${o.gapsTotal}`);
  atLeast(20, await data.schede(), 'cards');
  atLeast(20, (await data.feedback()).open, 'reports');
  assert.ok(JSON.stringify(await data.area(MAIN)).includes(LONG));
});
