'use strict';
// «Reread» the same on two browsers (two Chromium contexts, same session); entries already in localStorage go up to the server.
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

test('«Reread» on one browser shows on the other; old entries end up on the server', { skip: !CHROME && 'Chromium not installed', timeout: 120000 }, async (t) => {
  const dir = makeFixture();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ui-riletta-'));
  const state = path.join(tmp, 'state');
  const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const names = [1, 3, 8].map((n) => `${ago(n)} Zeta - Tema ${n}.md`);
  fs.mkdirSync(path.join(dir, 'Schede'), { recursive: true });
  for (const n of names) fs.writeFileSync(path.join(dir, 'Schede', n), `# ${n}\nanteprima`);
  const server = createServer({ config: readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0', STATE_DIR: state }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const port = 20000 + Math.floor(Math.random() * 20000);
  const chrome = spawn(CHROME, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1', `--user-data-dir=${path.join(tmp, 'chrome')}`, 'about:blank'], { stdio: 'ignore' });
  const sockets = [];
  t.after(async () => {
    for (const s of sockets) s.close();
    const gone = new Promise((r) => chrome.once('exit', r));
    chrome.kill('SIGKILL'); await gone; server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }); } catch { /* stays in /tmp */ }
  });
  let version;
  for (let i = 0; i < 300 && !version; i++) { try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(200); } }

  async function connect(url) {
    const ws = new WebSocket(url);
    sockets.push(ws);
    await new Promise((r) => { ws.onopen = r; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } };
    return (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  }
  const browser = await connect(version.webSocketDebuggerUrl);
  // A browser of its own (separate storage), with the given session.
  async function open(sid) {
    const { browserContextId } = await browser('Target.createBrowserContext');
    const { targetId } = await browser('Target.createTarget', { url: 'about:blank', browserContextId });
    const send = await connect(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
    const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    const waitFor = async (expr, what) => { for (let i = 0; i < 100; i++) { if (await ev(expr)) return; await sleep(100); } throw new Error(`timeout: ${what}`); };
    await send('Page.enable');
    await send('Network.setCookie', { name: 'sid', value: sid, url: base, httpOnly: true });
    await send('Page.navigate', { url: base });
    await waitFor('!!document.querySelector("section.hero")', 'Today');
    return { ev, waitFor, reload: async () => { await ev('window.__old = 1; location.reload()'); await waitFor('!window.__old && !!document.querySelector("section.hero")', 'reloaded'); } };
  }
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'studio', password: 'segreto' }) });
  const sid = /sid=([0-9a-f]+)/.exec(login.headers.get('set-cookie'))[1];
  const saved = () => (fs.existsSync(path.join(state, 'riletta.json')) ? JSON.parse(fs.readFileSync(path.join(state, 'riletta.json'), 'utf8')) : []);
  const titles = 'document.querySelectorAll("section.cards .doc").length';

  const a = await open(sid);
  const b = await open(sid);
  assert.strictEqual(await a.ev(titles), 3);
  await a.ev('document.querySelector("section.cards [data-act=riletta]").click()');
  for (let i = 0; i < 50 && saved().length < 1; i++) await sleep(100);
  assert.deepStrictEqual(saved(), [`riletta:${names[0]}:1`]);
  await b.reload();
  assert.strictEqual(await b.ev(titles), 2, 'read on the other browser too');

  // an entry marked before, only in this browser: stays marked, goes up to the server and reaches the other
  await b.ev(`localStorage.setItem(${JSON.stringify(`riletta:${names[1]}:3`)}, '1')`);
  await b.reload();
  assert.strictEqual(await b.ev(titles), 1);
  for (let i = 0; i < 50 && saved().length < 2; i++) await sleep(100);
  assert.deepStrictEqual(saved(), [`riletta:${names[0]}:1`, `riletta:${names[1]}:3`]);
  await a.reload();
  assert.strictEqual(await a.ev(titles), 1);
});
