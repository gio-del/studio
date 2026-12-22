'use strict';
// Verifiche nell'app in Chromium a 390 px, chiaro e scuro: ingresso, verifica superata e no, ripasso, tocchi ripetuti.
const test = require('node:test');
const assert = require('node:assert');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, readConfig } = require('../server');
const { makeChecks } = require('./fixture');

const has = (b) => { try { execFileSync(b, ['--version'], { stdio: 'ignore', timeout: 20000 }); return true; } catch { return false; } };
const CHROME = ['chromium', 'chromium-browser', 'google-chrome'].find(has);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const theme of ['light', 'dark']) {
  test(`verifiche nell'app, tema ${theme}`, { skip: !CHROME && 'Chromium non installato', timeout: 120000 }, async (t) => {
    const dir = makeChecks();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ui-check-'));
    const server = createServer({ config: readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0' }) });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const port = 20000 + Math.floor(Math.random() * 20000);
    const chrome = spawn(CHROME, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1', `--user-data-dir=${tmp}`, 'about:blank'], { stdio: 'ignore' });
    t.after(async () => {
      const gone = new Promise((r) => chrome.once('exit', r));
      chrome.kill('SIGKILL'); await gone; server.close();
      fs.rmSync(dir, { recursive: true, force: true });
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }); } catch { /* resta in /tmp */ }
    });
    let list;
    for (let i = 0; i < 300 && !list; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(200); } }
    const ws = new WebSocket(list.find((x) => x.type === 'page').webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } };
    const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    t.after(() => ws.close());
    const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    const waitFor = async (expr, what) => { for (let i = 0; i < 100; i++) { if (await ev(expr)) return; await sleep(100); } throw new Error(`timeout: ${what}`); };
    const layout = async (what) => {
      assert.strictEqual(await ev('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, `scroll orizzontale: ${what}`);
      assert.strictEqual(await ev('[...document.querySelectorAll("main button, main a.btn, main input, main a.back")].filter((b) => b.offsetParent !== null && b.getBoundingClientRect().height < 43.5).length'), 0, `bersagli >= 44px: ${what}`);
    };
    const go = async (hash, sel) => { await ev(`location.hash = ${JSON.stringify(hash)}`); await waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, hash); };
    const text = () => ev('document.querySelector("main").innerText');
    const choose = (label) => ev(`[...document.querySelectorAll("button.choice")].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
    const type = (v) => ev(`(() => { document.querySelector(".question input").value = ${JSON.stringify(v)}; return true; })()`);
    const twice = (sel) => ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); b.click(); b.click(); b.click(); return true; })()`);
    const lines = () => (fs.existsSync(path.join(dir, 'segnalazioni.md')) ? fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean) : []);

    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await send('Page.navigate', { url: base });
    await waitFor('!!document.querySelector("#password")', 'login');
    await ev('(() => { document.querySelector("#user").value = "studio"; document.querySelector("#password").value = "segreto"; document.querySelector("form button").click(); return true; })()');
    await waitFor('!!document.querySelector("section.hero [data-act=ingresso]")', 'Oggi con le domande');
    assert.strictEqual(await ev('!!document.querySelector("section.hero [data-act=verifica]") && !!document.querySelector("section.hero [data-act=fatto]")'), true);
    await layout('Oggi');

    // Ingresso: tutte giuste, propone la verifica; non scrive
    await ev('document.querySelector("section.hero [data-act=ingresso]").click()');
    await waitFor('!!document.querySelector("form.check")', 'ingresso');
    await layout('ingresso');
    await twice('form.check [type=submit]');
    assert.match(await text(), /Rispondi a tutte le domande \(ne manca 1\)/);
    await type('Sì');
    await twice('form.check [type=submit]');
    await waitFor('!!document.querySelector(".check-end")', 'esito ingresso');
    assert.match(await text(), /Le sai tutte/);
    assert.strictEqual(lines().length, 0);
    await layout('esito ingresso');

    // Verifica non superata: esito domanda per domanda, HTML come testo, una riga sola
    await ev('document.querySelector("[data-act=alla-verifica]").click()');
    await waitFor('document.querySelectorAll("fieldset.question").length === 2', 'verifica');
    assert.match(await text(), /Quale <b>x<\/b>\?/);
    assert.strictEqual(await ev('document.querySelectorAll(".question b, .question script").length'), 0);
    await choose('<script>'); await type('boh');
    await twice('form.check [type=submit]');
    await waitFor('!!document.querySelector(".check-end")', 'esito');
    assert.match(await text(), /Non superata: 0 su 2/);
    assert.match(await text(), /Soluzione: giusta/);
    assert.match(await text(), /Soluzione: term/);
    assert.strictEqual(lines().length, 1);
    await layout('non superata');

    // Riprova superata
    await ev('document.querySelector("[data-act=riprova]").click()');
    await waitFor('!document.querySelector(".check-end") && !!document.querySelector("form.check")', 'riprova');
    await choose('giusta'); await type('TERM');
    await layout('risposte scelte');
    await twice('form.check [type=submit]');
    await waitFor('!!document.querySelector(".check-end")', 'esito');
    assert.match(await text(), /Superata: 2 su 2/);
    assert.strictEqual(lines().length, 2);
    assert.match(lines()[1], /\| verifica \| .* 2\/2 superata$/);
    await layout('superata');
    await go('#/oggi', 'section.hero');
    assert.strictEqual(await ev('document.querySelector("section.hero .step").textContent'), 'Passo senza domande');
    assert.strictEqual(await ev('document.querySelectorAll("section.hero [data-act=verifica], section.hero [data-act=ingresso]").length'), 0);
    await go('#/area/telefono', 'details.part');
    assert.match(await ev('document.querySelector("main").textContent'), /Verifica superata 2\/2 · da confermare/);
    await go('#/feedback', '.entry');
    assert.match(await text(), /Verifica nell’app/);

    // Ripasso: le sbagliate tornano il giorno dopo, non subito
    await go('#/ripasso', 'h1');
    await sleep(300);
    assert.strictEqual(await ev('document.querySelectorAll(".wrong").length'), 0);
    await ev(`(() => { const v = JSON.parse(localStorage.getItem('sbagliate')); for (const x of v) x.date = '2020-01-01'; localStorage.setItem('sbagliate', JSON.stringify(v)); return route().then(() => true); })()`);
    await waitFor('document.querySelectorAll(".wrong .question").length === 2', 'domande da rifare');
    await layout('ripasso');
    await ev('(() => { const q = [...document.querySelectorAll(".wrong .question")].find((x) => x.querySelector("input")); q.querySelector("input").value = "mandato"; const b = q.querySelector("[data-act=controlla]"); b.click(); b.click(); return true; })()');
    await waitFor('!!document.querySelector(".wrong .chip.ok")', 'risposta nel ripasso');
    assert.strictEqual(lines().length, 2);
    await ev('route().then(() => true)');
    await waitFor('document.querySelectorAll(".wrong .question").length === 1', 'la risposta giusta non torna');
  });
}
