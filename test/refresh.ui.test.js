'use strict';
// Back to the app: a page drawn on another day or more than ten minutes ago is drawn again, unless something would be lost.
const test = require('node:test');
const assert = require('node:assert');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, readConfig } = require('../server');
const { makeFixture } = require('./fixture');

const has = (b) => { try { execFileSync(b, ['--version'], { stdio: 'ignore', timeout: 20000 }); return true; } catch { return false; } };
const CHROME = ['chromium', 'chromium-browser', 'google-chrome'].find(has);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('the page is refreshed when the app comes back, without losing anything', { skip: !CHROME && 'Chromium not installed', timeout: 120000 }, async (t) => {
  const dir = makeFixture();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ui-refresh-'));
  const server = createServer({ config: readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0' }) });
  let requests = 0;
  server.on('request', (req) => { if (req.url.startsWith('/api/')) requests++; });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const port = 20000 + Math.floor(Math.random() * 20000);
  const chrome = spawn(CHROME, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1', `--user-data-dir=${path.join(tmp, 'chrome')}`, 'about:blank'], { stdio: 'ignore' });
  let ws;
  t.after(async () => {
    if (ws) ws.close();
    const gone = new Promise((r) => chrome.once('exit', r));
    chrome.kill('SIGKILL'); await gone; server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }); } catch { /* stays in /tmp */ }
  });
  let list;
  for (let i = 0; i < 300 && !list; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(200); } }
  ws = new WebSocket(list.find((x) => x.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const waitFor = async (expr, what) => { for (let i = 0; i < 100; i++) { if (await ev(expr)) return; await sleep(100); } throw new Error(`timeout: ${what}`); };

  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'studio', password: 'segreto' }) });
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
  await send('Network.setCookie', { name: 'sid', value: /sid=([0-9a-f]+)/.exec(login.headers.get('set-cookie'))[1], url: base, httpOnly: true });
  // a clock that the test moves forward
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__ahead = 0; { const D = Date; window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + window.__ahead); } static now() { return D.now() + window.__ahead; } }; }' });
  await send('Page.navigate', { url: base });
  await waitFor('!!document.querySelector("section.hero")', 'Today');

  const later = (minutes) => ev(`window.__ahead += ${minutes} * 60000`);
  const comeBack = () => ev('document.dispatchEvent(new Event("visibilitychange"))');
  const mark = () => ev('document.querySelector("#main > div").dataset.old = "1"');
  const redrawn = () => waitFor('!document.querySelector("#main > div[data-old]")', 'page drawn again');
  const untouched = async (what) => {
    const before = requests;
    await mark(); await comeBack(); await sleep(400);
    assert.strictEqual(requests, before, `no requests: ${what}`);
    assert.strictEqual(await ev('!!document.querySelector("#main > div[data-old]")'), true, `not drawn again: ${what}`);
  };
  const open = async (hash, ready) => { await ev(`location.hash = ${JSON.stringify(hash)}`); await waitFor(ready, hash); await sleep(200); };

  await later(5);
  await untouched('drawn a few minutes ago');

  // older than ten minutes: fetched again, same scroll
  await later(6);
  await ev('window.scrollTo(0, 200)');
  const y = await ev('window.scrollY');
  assert.ok(y > 0);
  let before = requests;
  await mark(); await comeBack(); await redrawn();
  assert.ok(requests > before);
  assert.strictEqual(await ev('window.scrollY'), y);

  // a new day, less than ten minutes after the page was drawn
  await ev('(() => { const n = new Date(); window.__ahead += new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1) - n - 60000; route(); })()');
  await waitFor('!!document.querySelector("section.hero")', 'just before midnight');
  await sleep(500);
  await later(2);
  await mark(); await comeBack(); await redrawn();

  // no network: the old page stays
  await later(11);
  await ev('window.__fetch = window.fetch; window.fetch = () => Promise.reject(new TypeError("offline"))');
  await mark(); await comeBack(); await sleep(400);
  assert.strictEqual(await ev('!!document.querySelector("#main > div[data-old] section.hero") && !document.querySelector("#main p.error")'), true);
  await ev('window.fetch = window.__fetch');

  // open forms with typed text
  for (const act of ['fatto', 'segnala']) {
    await ev(`document.querySelector("section.hero [data-act=${act}]").click()`);
    await later(11);
    await untouched(`${act} form`);
    await ev(`document.querySelector("section.hero [data-act=${act}]").click()`);
  }
  // opened while the data is on its way: the answer is dropped
  await mark();
  await ev('(() => { document.dispatchEvent(new Event("visibilitychange")); document.querySelector("section.hero [data-act=segnala]").click(); document.querySelector("form.report textarea").value = "typed"; })()');
  await sleep(500);
  assert.strictEqual(await ev('document.querySelector("#main > div[data-old] form.report textarea").value'), 'typed');

  // what was open stays open
  await open('#/area/algoritmi', '!!document.querySelector(".steps [aria-controls]")');
  await ev('(() => { const b = document.querySelector(".steps [aria-controls]"); b.closest("details").open = true; b.click(); })()');
  await later(11);
  await mark(); await comeBack(); await redrawn();
  assert.strictEqual(await ev('document.querySelector(".steps [aria-controls]").getAttribute("aria-expanded")'), 'true');

  // a typed search
  await open('#/cerca', '!!document.querySelector("#cerca")');
  await ev('(() => { const i = document.querySelector("#cerca"); i.value = "rete"; i.dispatchEvent(new Event("input")); })()');
  await sleep(500);
  await later(11);
  await untouched('typed search');
  assert.strictEqual(await ev('document.querySelector("#cerca").value'), 'rete');

  // a test (the form is enough, with or without answers) and a review in turn
  await open('#/ripasso', '!!document.querySelector("[data-act=turno]")');
  await ev('document.querySelector("[data-act=turno]").click()');
  await later(11);
  await untouched('review in turn');
});
