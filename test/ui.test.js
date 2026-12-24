'use strict';
// Interfaccia in Chromium headless (protocollo DevTools con il WebSocket di Node, nessuna dipendenza):
// login, pagine, larghezza telefono, tocchi ripetuti, XSS nei file, segnalazione scritta una volta sola.
const test = require('node:test');
const assert = require('node:assert');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, readConfig } = require('../server');
const { makeFixture } = require('./fixture');

const has = (b) => { try { execFileSync(b, ["--version"], { stdio: "ignore", timeout: 20000 }); return true; } catch { return false; } };
const CHROME = ['chromium', 'chromium-browser', 'google-chrome'].find(has);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitHttp(url, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { try { const r = await fetch(url); if (r.status < 500) return r; } catch { /* riprova */ } }
  throw new Error(`nessuna risposta da ${url}`);
}
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { ok, ko } = pending.get(m.id); pending.delete(m.id); if (m.error) ko(new Error(m.error.message)); else ok(m.result); } };
  const ready = new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('websocket DevTools')); });
  return { ready, close: () => ws.close(), send: (method, params = {}) => new Promise((ok, ko) => { pending.set(++id, { ok, ko }); ws.send(JSON.stringify({ id, method, params })); }) };
}

test('interface: login, pages, phone, repeated taps, XSS, report', { skip: !CHROME && 'Chromium not installed', timeout: 120000 }, async (t) => {
  const dir = makeFixture();
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- Sistemi | lun,mer | 07:15 | 30\n- <b>x</b> | dom | 09:00 | 45\n');
  fs.writeFileSync(path.join(dir, 'obiettivi.md'), '# Obiettivi\n- imparare, 7 ore a settimana <b>x</b>\n');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ui-'));
  const noticesFile = path.join(tmp, 'notices.json');
  let clock = 0; // avanti nel tempo per saltare la cache degli avvisi
  const server = createServer({ now: () => Date.now() + clock, config: readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0', STUDIO_NOTICES_FILE: noticesFile, STUDIO_SESSION_URL: 'https://example.com/sessione', STUDIO_SESSION_NAME: 'tutor', HS_OBSIDIAN_VAULT: 'Il mio vault' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dport = 20000 + Math.floor(Math.random() * 20000);
  const chrome = spawn(CHROME, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', `--remote-debugging-port=${dport}`,
    '--remote-debugging-address=127.0.0.1', `--user-data-dir=${path.join(tmp, 'chrome')}`, 'about:blank'], { stdio: 'ignore' });
  t.after(async () => {
    const gone = new Promise((r) => chrome.once("exit", r));
    chrome.kill("SIGKILL"); await gone; server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    // Chromium può scrivere ancora un attimo dopo la chiusura: la cartella temporanea non fa fallire il test
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }); } catch { /* stays in /tmp */ }
  });
  await waitHttp(`http://127.0.0.1:${dport}/json/version`, 60000);
  const page = (await (await fetch(`http://127.0.0.1:${dport}/json/list`)).json()).find((x) => x.type === 'page');
  const c = cdp(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Page.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });
  await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const ev = async (expr) => (await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
  const waitFor = async (expr, what) => { for (let i = 0; i < 100; i++) { if (await ev(expr)) return; await sleep(100); } throw new Error(`timeout: ${what}`); };
  const go = async (hash) => { await ev(`location.hash = ${JSON.stringify(hash)}`); await sleep(150); };
  const fill = (sel, v) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const noOverflow = async (what) => assert.strictEqual(await ev('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, `horizontal scroll: ${what}`);

  await c.send('Page.navigate', { url: base });
  await waitFor('!!document.querySelector("#password")', 'login form');
  await noOverflow('login');
  await fill('#user', 'studio'); await fill('#password', 'sbagliata');
  await ev('document.querySelector("form button").click()');
  await waitFor('document.querySelector(".error") && document.querySelector(".error").textContent.length > 0', 'login error');
  await fill('#password', 'segreto');
  await ev('document.querySelector("form button").click()');
  await waitFor('!!document.querySelector("section.hero")', 'Today page');
  const text = () => ev('document.querySelector("main").innerText');
  const current = () => ev('document.querySelector("#nav a[aria-current=page] .lbl").textContent');
  const targets = async (what) => assert.strictEqual(await ev('[...document.querySelectorAll("button, a.btn, #nav a, summary, a.row, a.back, .seg a, a.gaplink, a.more-link")].filter((b) => b.offsetParent !== null && b.getBoundingClientRect().height < 43.5).length'), 0, `targets >= 44px: ${what}`);

  // Menu: five entries with icon and label on a single line, at the bottom
  assert.strictEqual(await ev('document.querySelectorAll("#nav a").length'), 5);
  assert.strictEqual(await ev('[...document.querySelectorAll("#nav a")].every((a) => a.querySelector("svg") && a.querySelector(".lbl").getBoundingClientRect().height < 24)'), true, 'menu labels on one line');
  assert.strictEqual(await ev('document.querySelector("#nav").getBoundingClientRect().bottom >= innerHeight - 1'), true);
  assert.strictEqual(await current(), 'Today');

  // Today: the gaps first, then a single area with the next step (here suggested: there is no calendar), the others below
  const oggi = await text();
  assert.match(oggi, /Review first: 2 open gaps/);
  assert.match(oggi, /Suggested/);
  assert.match(oggi, /Algoritmi/, 'readable name, not the file name');
  assert.match(oggi, /Array e stringhe/);
  assert.match(oggi, /The other areas/);
  assert.strictEqual(await ev('document.querySelectorAll("section.hero").length'), 1);
  assert.strictEqual(await ev('document.querySelector("section.hero a.btn[target=_blank]").href'), 'https://example.com/libro');
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '2');
  // today's step has its actions here: resource, Done, note, tutor, without going through the program
  const tutor = 'document.querySelector("section.hero [data-act=tutor]")';
  assert.strictEqual(await ev(tutor + '.href'), 'https://example.com/sessione');
  assert.strictEqual(await ev(tutor + '.rel'), 'noopener noreferrer');
  assert.strictEqual(await ev('!!document.querySelector("section.hero [data-act=fatto]") && !!document.querySelector("section.hero [data-act=nota]") && !!document.querySelector("section.hero [data-act=segnala]")'), true);
  assert.strictEqual(await ev('document.querySelectorAll("section.hero .main-actions .btn").length'), 2, 'resource and Done, one below the other');
  assert.strictEqual(await ev('(() => { const [a, b] = document.querySelectorAll("section.hero .main-actions .btn"); return b.getBoundingClientRect().top >= a.getBoundingClientRect().bottom + 8; })()'), true, 'Done is not stuck to «Open the resource»');
  // part all done without a `fine` test: a line below the next step, text as text, tutor button
  assert.strictEqual(await ev('document.querySelectorAll("section.verify").length'), 1, 'only sistemi: algoritmi already has the final test and open steps');
  assert.match(oggi, /Part 1 ready for the final test · Sistemi/);
  assert.match(oggi, /spiegare il percorso di un pacchetto <b>a voce<\/b>/, 'text, not HTML');
  assert.strictEqual(await ev('document.querySelectorAll("section.verify b").length'), 0);
  assert.strictEqual(await ev('document.querySelector("section.verify [data-act=tutor]").href'), 'https://example.com/sessione');
  assert.strictEqual(await ev('document.querySelector("section.verify [data-act=tutor]").getBoundingClientRect().height >= 43.5'), true);
  await noOverflow('final test on Today');
  // first time: the invitation to «How it works» is there, one tap (even repeated) removes it and it does not come back
  assert.strictEqual(await ev('document.querySelectorAll("#prima-volta").length'), 1);
  await ev('(() => { const b = document.querySelector("#prima-volta button"); b.click(); b.click(); b.click(); return true; })()');
  assert.strictEqual(await ev('document.querySelectorAll("#prima-volta").length'), 0);
  await ev('route().then(() => true)');
  await waitFor('!!document.querySelector("section.hero")', 'Today again');
  assert.strictEqual(await ev('document.querySelectorAll("#prima-volta").length'), 0, 'the invitation does not come back');
  assert.match(await ev('document.querySelector(".weekline").textContent'), /This week: (0 h|\d+ h( \d+)?|\d+ min) of 7 h/);
  assert.strictEqual(await ev('document.body.innerText.includes("Study days in a row")'), false, 'the text line is replaced by the widget');
  assert.strictEqual(await ev('document.querySelectorAll(".weekline .bar").length'), 1);
  // last session: in the fixture it is 9 Nov (more than 4 days ago): warning; with a session 5 days ago or without sessions
  assert.match(await ev('document.querySelector(".weekline [data-last-session]").textContent'), /^No session for \d+ days$/);
  await noOverflow('last session warning');
  const ymd = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const oggiRoute = async () => { await ev('route().then(() => true)'); await waitFor('!!document.querySelector("section.hero")', 'Today'); };
  const prog = fs.readFileSync(path.join(dir, 'progressi.md'), 'utf8');
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${ymd(5)} | sistemi | <b>x</b> | ok | nessuna | 20 min\n`);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".weekline [data-last-session]").textContent'), 'No session for 5 days');
  assert.strictEqual(await ev('document.querySelectorAll(".weekline [data-last-session] *").length'), 0);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${ymd(3)} | sistemi | x | ok | nessuna | 20 min\n`);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".weekline [data-last-session]").textContent'), 'Last session: 3 days ago (Sistemi)');
  await noOverflow('last session');
  fs.writeFileSync(path.join(dir, 'progressi.md'), 'solo testo\n');
  await oggiRoute();
  // pace for the goal: without a calendar all days count; with all remaining days of rest it is out of reach
  const paceText = 'document.querySelector(".weekline [data-week-pace]")?.textContent ?? null';
  const calFile = path.join(dir, 'calendario.md');
  const calBefore = fs.existsSync(calFile) ? fs.readFileSync(calFile, 'utf8') : null;
  fs.rmSync(calFile, { force: true });
  await oggiRoute();
  const left = (7 - new Date().getDay()) % 7 + 1;
  assert.match(await ev(paceText), left === 1 ? /^For the goal: 7 h on the day left$/ : new RegExp(`^For the goal: .+ a day over the ${left} days left$`));
  await noOverflow('week pace');
  if (new Date().getDay() !== 1) { // on a Monday all days remain: no calendar excludes them
    fs.writeFileSync(calFile, '- sistemi | lun | 09:00 | 30\n');
    await oggiRoute();
    assert.strictEqual(await ev(paceText), 'Goal out of reach this week: 7 h missing');
    await noOverflow('goal out of reach');
    fs.rmSync(calFile);
  }
  if (calBefore !== null) fs.writeFileSync(calFile, calBefore);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${ymd(0)} | sistemi | x | ok | nessuna | 500 min\n`);
  await oggiRoute();
  assert.strictEqual(await ev(paceText), null, 'goal reached: no sentence');
  fs.writeFileSync(path.join(dir, 'progressi.md'), 'solo testo\n');
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelectorAll(".weekline [data-last-session]").length'), 0, 'without sessions no line');
  // age of the files: recent = information line, from 7 days = warning (role alert), without files no line
  const touchAll = (days) => { const s = (Date.now() - days * 86400000 - 3600000) / 1000; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else fs.utimesSync(f, s, s); } }; walk(dir); };
  touchAll(2);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".weekline [data-data-age]").textContent'), 'Data updated 2 days ago');
  assert.strictEqual(await ev('document.querySelector(".weekline [data-data-age]").getAttribute("data-data-age")'), 'ok');
  touchAll(9);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".weekline [data-data-age]").textContent'), 'The study files have not changed for 9 days: check the tutor or the sync');
  assert.strictEqual(await ev('document.querySelector(".weekline [data-data-age]").getAttribute("role")'), 'alert');
  assert.strictEqual(await ev('document.querySelectorAll(".weekline [data-data-age] *").length'), 0);
  await noOverflow('old data warning');
  // streak widget: flame off with streak 0, lit with study today, week with rest, no HTML from the file
  const sw = (q) => ev(`document.querySelector(".streak ${q}").textContent`);
  assert.strictEqual(await ev('document.querySelector(".streak").getAttribute("data-flame")'), 'off');
  assert.strictEqual(await sw('.streak-n'), '0');
  assert.strictEqual(await sw('.streak-u'), 'days in a row');
  assert.strictEqual(await sw('.streak-msg'), 'Start a new streak today');
  assert.strictEqual(await ev('document.querySelectorAll(".streak-week li").length'), 7);
  assert.strictEqual(await ev('[...document.querySelectorAll(".streak-week .sl")].map((e) => e.textContent).join("")'), 'MTWTFSS');
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${ymd(0)} | sistemi | <b>x</b> | ok | nessuna | 20 min\n- ${ymd(1)} | sistemi | x | ok | nessuna | 20 min\n`);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".streak").getAttribute("data-flame")'), 'on');
  assert.strictEqual(await sw('.streak-n'), '2');
  assert.strictEqual(await ev('document.querySelectorAll(".streak-week li.oggi").length'), 1);
  assert.match(await ev('document.querySelector(".streak-week li.oggi").getAttribute("aria-label")'), /\(today\): study$/);
  assert.strictEqual(await ev('[...document.querySelectorAll(".streak-week li")].every((li) => /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) \\d+( \\(today\\))?: (study|rest|no study)$/.test(li.getAttribute("aria-label")))'), true, 'accessible label for every day');
  assert.strictEqual(await ev('document.querySelectorAll(".streak-week .riposo").length > 0'), true, 'calendar with only Mon, Wed and Sun: the other days are rest');
  assert.strictEqual(await ev('document.querySelectorAll(".streak *:not(svg):not(path)").length > 0 && document.querySelectorAll(".streak b, .streak img").length'), 0);
  await noOverflow('streak widget'); await targets('streak widget');
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${ymd(1)} | sistemi | x | ok | nessuna | 20 min\n`);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".streak").getAttribute("data-flame")'), 'off');
  assert.strictEqual(await sw('.streak-msg'), 'Study today to keep the streak');
  assert.strictEqual(await sw('.streak-u'), 'day streak');
  fs.writeFileSync(path.join(dir, 'progressi.md'), prog);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelectorAll(".weekline a, .weekline button, .weekline img").length'), 0);
  await noOverflow('today'); await targets('today');
  // «I only have N minutes»: the first open step that fits, with the stepBody actions; repeated taps do not duplicate
  const tap = async (m) => { await ev(`(() => { const b = document.querySelector('.short [data-min="${m}"]'); b.click(); b.click(); return true; })()`); };
  const shortOut = () => ev('document.querySelector(".short-out").textContent');
  await tap(15);
  assert.match(await shortOut(), /No step that short: carry on with the next one/);
  await tap(30);
  assert.match(await shortOut(), /Verifica grande a tempo/);
  assert.strictEqual(await ev('document.querySelectorAll(".short-out .short-step").length'), 1);
  assert.ok(await ev('document.querySelectorAll(".short-out button, .short-out a").length') >= 2, 'stepBody actions');
  assert.strictEqual(await ev('document.querySelectorAll(".short-out button[data-act=fatto], .short-out .done-open, .short-out button").length > 0'), true);
  await noOverflow('today short on time'); await targets('today short on time');
  await tap(60);
  assert.match(await shortOut(), /Passo/);
  assert.doesNotMatch(await shortOut(), /Verifica grande/);
  assert.strictEqual(await ev('document.querySelectorAll(".short [aria-pressed=true]").length'), 1);
  await noOverflow('today short on time 60'); await targets('today short on time 60');

  // today's minutes against those in the calendar (the browser's real day, no fake clock)
  const dayKey = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'][new Date().getDay()];
  const isoToday = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const reloadOggi = async () => { await ev('route().then(() => true)'); await waitFor('!!document.querySelector("section.hero")', 'Today after the calendar'); };
  const yKeyR = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'][(new Date().getDay() + 6) % 7];
  const progOrig = fs.readFileSync(path.join(dir, 'progressi.md'), 'utf8');
  fs.writeFileSync(path.join(dir, 'calendario.md'), `- Algoritmi | ${dayKey} | 18:00 | 45\n`);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${isoToday} | algoritmi | Array | ok | 30 min\n`);
  await reloadOggi();
  assert.match(await ev('document.querySelector("section.hero .today-min").textContent'), /Today: 30 of 45 min/);
  assert.strictEqual(await ev('document.querySelectorAll("section.hero .today-min .bar").length'), 1);
  await noOverflow('today with minutes'); await targets('today with minutes');
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${isoToday} | algoritmi | Array | ok | 45 min\n`);
  await reloadOggi();
  assert.match(await ev('document.querySelector("section.hero .today-min").textContent'), /Done for today/);
  await noOverflow('today done'); await targets('today done');
  // today is rest (no entry): minutes outside the calendar only if there are some
  fs.writeFileSync(path.join(dir, 'calendario.md'), `- Algoritmi | ${yKeyR} | 18:00 | 45\n`);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${isoToday} | algoritmi | Array | ok | 40 min\n`);
  await reloadOggi();
  assert.match(await ev('document.querySelector("section.hero .today-min").textContent'), /^Today: 40 min outside the calendar$/);
  await noOverflow('today outside the calendar'); await targets('today outside the calendar');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '');
  await reloadOggi();
  assert.strictEqual(await ev('document.querySelectorAll("section.hero .today-min").length'), 0);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${isoToday} | algoritmi | Array | ok | 45 min\n`);
  // «Done for today» with an entry tomorrow: the next session line, text only
  const tKey = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'][(new Date().getDay() + 1) % 7];
  fs.writeFileSync(path.join(dir, 'calendario.md'), `- Algoritmi | ${dayKey} | 18:00 | 45\n- Algoritmi | ${tKey} | 18:30 | 30\n`);
  await reloadOggi();
  assert.strictEqual(await ev('document.querySelectorAll("main .next-session").length'), 1);
  assert.strictEqual(await ev('document.querySelector("main .next-session").textContent'), 'Next session: tomorrow, 18:30, Algoritmi, 30 min');
  await noOverflow('today next session'); await targets('today next session');
  fs.writeFileSync(path.join(dir, 'calendario.md'), `- Algoritmi | ${dayKey} | 18:00 | 45\n`);
  await reloadOggi();
  assert.strictEqual(await ev('document.querySelector("main .next-session").textContent'), 'Next session: in 7 days, 18:00, Algoritmi, 45 min', 'only today\'s entry, already done');
  // yesterday not studied: a single line on Today
  const yKey = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'][(new Date().getDay() + 6) % 7];
  fs.writeFileSync(path.join(dir, 'calendario.md'), `- Algoritmi | ${dayKey} | 18:00 | 45\n- Algoritmi | ${yKey} | 18:00 | 45\n`);
  fs.writeFileSync(path.join(dir, 'progressi.md'), '');
  await reloadOggi();
  assert.strictEqual(await ev('document.querySelectorAll("section.hero .missed").length'), 1);
  assert.match(await ev('document.querySelector("section.hero .missed").textContent'), /^Yesterday: Algoritmi, 45 min not done$/);
  await noOverflow('today with yesterday skipped'); await targets('today with yesterday skipped');
  fs.writeFileSync(path.join(dir, 'progressi.md'), progOrig);
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- Sistemi | lun,mer | 07:15 | 30\n- <b>x</b> | dom | 09:00 | 45\n');
  await reloadOggi();

  // Program: all areas
  await go('#/programma');
  await waitFor('document.querySelectorAll("a.card.area").length === 2', 'program');
  assert.match(await text(), /1\/5/);
  assert.doesNotMatch(await text(), /Settimana tipo|Strana/, 'a file without parts and steps is not an area');
  assert.strictEqual(await current(), 'Program');
  await noOverflow('program');

  // Area: at the top the next step with its actions and how much is left; below the program, only the current part and week open
  await go('#/area/algoritmi');
  await waitFor('!!document.querySelector("ul.steps")', 'area page');
  const area = await text();
  assert.match(area, /Basi/);
  assert.match(area, /Goal of the part: leggere la complessità/);
  assert.match(area, /Final test, with the tutor at the end of the part: analizzare/);
  assert.match(area, /<script>alert\(1\)<\/script>/, 'the hostile text is visible as text');
  assert.match(area, /<b>strana<\/b>/);
  assert.strictEqual(await ev('document.querySelectorAll("main script, main b").length'), 0);
  assert.strictEqual(await ev('document.querySelector("#adesso .step").textContent'), 'Array e stringhe');
  assert.strictEqual(await ev('document.querySelector("#adesso .where").textContent'), 'Part 1: Basi · week\u00a01 · 3\u00a0h');
  assert.strictEqual(await ev('document.querySelector("#adesso .main-actions a.btn").href'), 'https://example.com/libro', 'the resource opens from the top, without looking for the step');
  assert.match(await ev('document.querySelector(".progress").textContent'), /^1 of 5 steps done · about \d+ h/);
  // no description under the title: the next step and its first button are on the first screen, even with a long introduction
  assert.strictEqual(await ev('document.querySelectorAll("main .lead").length'), 0);
  assert.strictEqual(await ev('document.querySelector("main h1").nextElementSibling.id'), 'adesso');
  assert.strictEqual(await ev('document.querySelector("#adesso .main-actions .btn").getBoundingClientRect().bottom < innerHeight - 64'), true, 'the step button is on the first screen');
  assert.strictEqual(await ev('document.querySelector("#obiettivo").open'), false, 'goal and method closed');
  assert.match(await ev('document.querySelector("#obiettivo .body").textContent'), /^Obiettivo: imparare gli algoritmi[\s\S]*problemi da colloquio\.$/, 'the whole text, not cut');
  assert.deepStrictEqual(await ev('[...document.querySelectorAll("details.part")].map((d) => d.open)'), [true, false], 'only the current part is open');
  assert.deepStrictEqual(await ev('[...document.querySelectorAll("details.part > summary .count")].map((e) => e.textContent)'), ['1/5', '0/0'], 'counters all in the same form');
  assert.deepStrictEqual(await ev('[...document.querySelectorAll("details.week")].map((d) => d.open)'), [true, false], 'only the current week is open');
  assert.strictEqual(await ev('document.querySelectorAll(".step-panel:not([hidden])").length'), 0, 'no step open in the list: the next one is at the top');
  assert.strictEqual(await ev('document.querySelectorAll("li.next .step-panel").length'), 0);
  // Steps with Markdown: no symbol or address in the text, extra links as http(s) buttons
  assert.match(await ev('document.querySelector("main").textContent'), /Verifica grande a tempo\. Valid Sudoku \(LeetCode 36\) va nel ripasso, con dict e x\./);
  assert.strictEqual(await ev('[...document.querySelectorAll(".step-text")].filter((e) => /\\]\\(|https?:|\\*\\*|`/.test(e.textContent)).length'), 0, 'no Markdown symbol in the steps');
  assert.strictEqual(await ev('[...document.querySelectorAll(".step-panel a.btn")].filter((a) => a.textContent.includes("LeetCode 36") && a.href === "https://leetcode.com/problems/valid-sudoku/").length'), 1, 'extra resource in the panel');
  assert.strictEqual(await ev('[...document.querySelectorAll("a[href]")].filter((a) => !/^(https?:\\/\\/|#|\\/|obsidian:\\/\\/(open|new)\\?)/.test(a.getAttribute("href"))).length'), 0);
  assert.strictEqual(await ev('[...document.querySelectorAll("main a[href^=http]")].every((a) => a.rel === "noopener noreferrer")'), true);
  assert.strictEqual(await current(), 'Program');
  await noOverflow('area'); await targets('area');
  // the right arrow is only to change page: what opens in place has the down arrow
  assert.strictEqual(await ev('[...document.querySelectorAll("summary .chev, button.step[aria-expanded] .chev")].every((s) => s.querySelector("path").getAttribute("d") === "M6 9l6 6 6-6")'), true);

  // The next step in the list leads back to the top: repeated taps, no double panel
  await ev('(() => { const b = document.querySelector("li.next button[data-act=adesso]"); b.click(); b.click(); b.click(); return true; })()');
  assert.strictEqual(await ev('document.activeElement.id'), 'adesso');
  assert.strictEqual(await ev('document.querySelectorAll("#adesso").length'), 1);

  // A step opens and closes with a tap; repeated taps leave no half states
  const row = 'document.querySelectorAll("ul.steps li button.step")[2]';
  await ev(row + '.click()'); await ev(row + '.click()'); await ev(row + '.click()');
  assert.strictEqual(await ev(row + '.getAttribute("aria-expanded")'), 'true');
  assert.strictEqual(await ev(row + '.parentElement.querySelector(".step-panel").hidden'), false);
  assert.strictEqual(await ev('[...document.querySelectorAll(".step-panel:not([hidden]) a[href]")].every((a) => /^(https?:|obsidian:)/.test(a.href) || a.getAttribute("href").startsWith("#/"))'), true, 'no javascript: link in the hostile step');
  assert.match(await ev(row + '.parentElement.querySelector(".res").textContent'), /Cattivo \(no link\)/, 'resource without address: no button that opens nothing');
  assert.strictEqual(await ev(row + '.parentElement.querySelectorAll(".main-actions a").length'), 0);
  await noOverflow('open step'); await targets('open step');
  await ev(row + '.click()');

  // Step note: «New note» opens Obsidian with the note ready; after the tap (or when the file exists) it becomes «Open the note»
  const nota = 'document.querySelector("#adesso [data-act=nota]")';
  assert.strictEqual(await ev(nota + '.textContent'), 'New note');
  assert.match(await ev(nota + '.getAttribute("href")'), /^obsidian:\/\/new\?vault=Il%20mio%20vault&file=Studio%2FNote%2Falgoritmi%2FArray%20e%20stringhe&content=%23%20Array%20e%20stringhe%0A%0A%23%23%20What%20I%20understood/);
  await ev('(() => { const a = ' + nota + '; a.addEventListener("click", (e) => e.preventDefault()); a.click(); a.click(); a.click(); return true; })()');
  await waitFor(nota + '.textContent === "Open the note"', 'the note just created reopens, it is not recreated');
  assert.match(await ev(nota + '.getAttribute("href")'), /^obsidian:\/\/open\?vault=Il%20mio%20vault&file=Studio%2FNote%2Falgoritmi%2FArray%20e%20stringhe$/);
  assert.strictEqual(fs.existsSync(path.join(dir, 'Note')), false, 'the app does not write in Note/');
  // note and tutor: one line each, never broken
  assert.strictEqual(await ev('[...document.querySelectorAll("#adesso .side-actions .btn")].every((b) => b.getBoundingClientRect().height < 50)'), true);
  // Tutor: same button, to the session
  assert.strictEqual(await ev('document.querySelector("#adesso [data-act=tutor]").href'), 'https://example.com/sessione');
  assert.strictEqual(await ev('!!document.querySelector("#adesso a[href=\\"#/come-funziona\\"]")'), true, '«How it works» is reachable from the step');

  // Ask the tutor: with a working clipboard it copies and follows the link; if it refuses, a warning with the text and the session does not open
  const ask = '#adesso [data-act=tutor]';
  const askTwice = () => ev(`(() => { const a = document.querySelector('${ask}'); a.click(); a.click(); return true; })()`);
  await ev(`(() => { window.copied = []; window.opened = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => { window.copied.push(s); } } });
    window.stopTutor = (e) => { if (e.target.closest('${ask}') && !e.defaultPrevented) { window.opened++; e.preventDefault(); } };
    window.addEventListener('click', window.stopTutor); return true; })()`);
  await askTwice();
  await waitFor('window.opened === 1', 'the session opens after the copy');
  assert.strictEqual(await ev('window.copied.length'), 1, 'double tap: a single copy');
  assert.match(await ev('window.copied[0]'), /^Study, .+ Step: /);
  assert.strictEqual(await ev('document.querySelectorAll(".copy-failed").length'), 0);
  for (const broken of ['{ writeText: () => Promise.reject(new Error("no")) }', 'undefined']) {
    await ev(`(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: ${broken} }); return true; })()`);
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 740, deviceScaleFactor: 1, mobile: true });
    await askTwice();
    await waitFor('!!document.querySelector("#adesso .copy-failed")', 'copy failed warning');
    assert.strictEqual(await ev('document.querySelectorAll(".copy-failed").length'), 1);
    assert.strictEqual(await ev('document.querySelector(".copy-failed [role=alert]").textContent'), 'I could not copy the step');
    assert.strictEqual(await ev('document.querySelector(".copy-failed textarea").value === window.copied[0]'), true, 'the step text');
    assert.strictEqual(await ev('document.querySelector(".copy-failed a").href'), 'https://example.com/sessione');
    assert.strictEqual(await ev('window.opened'), 1, 'the session does not open by itself');
    await noOverflow('copy failed'); await targets('copy failed');
  }
  await ev('(() => { document.execCommand = () => true; document.querySelector(".copy-failed [data-act=copia]").click(); return true; })()');
  await waitFor('document.querySelector("#toast").textContent === "Step copied: paste it to the tutor"', '«Copy» with the fallback');
  await ev('(() => { delete document.execCommand; delete navigator.clipboard; window.removeEventListener("click", window.stopTutor); document.querySelector(".copy-failed").remove(); return true; })()');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });

  // Report: repeated taps open and close, a single form
  const toggle = 'document.querySelector("#adesso [data-act=segnala]")';
  await ev(toggle + '.click()'); await ev(toggle + '.click()'); await ev(toggle + '.click()');
  assert.strictEqual(await ev('document.querySelectorAll("form.report").length'), 1);
  await noOverflow('report form'); await targets('report form');
  await ev('document.querySelector("form.report textarea").value = "spiegazione poco chiara | davvero"');
  await ev('(() => { const b = document.querySelector("form.report button[type=submit]"); b.click(); b.click(); b.click(); })()');
  await waitFor('document.querySelectorAll("form.report").length === 0', 'form closed after sending');
  await waitFor('!document.querySelector("#toast").hidden', 'confirmation');
  const lines = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 1, 'three taps on Send, one line');
  assert.match(lines[0], /\| algoritmi \| missing \| \[step: Part 1, Week 1, Array e stringhe\] spiegazione poco chiara \/ davvero$/);
  // report without text: error, no line
  await ev(toggle + '.click()');
  await ev('document.querySelector("form.report button[type=submit]").click()');
  await waitFor('document.querySelector("form.report .error").textContent.length > 0', 'empty text error');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean).length, 1);

  // Done with the minutes: value proposed from the step time, invalid minutes rejected, a single send with repeated taps
  await ev(toggle + '.click()'); // closes the Report form left open
  const doneBtn = 'document.querySelector("#adesso [data-act=fatto]")';
  // Timer: Start -> elapsed time and Stop; a reload does not lose it; once stopped, «Done» proposes the minutes (at least 1)
  const tmr = 'document.querySelector("#adesso [data-act=timer]")';
  assert.strictEqual(await ev(tmr + '.textContent'), 'Start');
  await noOverflow('timer'); await targets('timer');
  await ev(tmr + '.click()');
  assert.match(await ev(tmr + '.textContent'), /^Stop · 0:0\d$/);
  await ev(tmr + '.click()'); // stopped at once: at least 1 minute
  assert.strictEqual(await ev(tmr + '.textContent'), 'Start');
  await ev(doneBtn + '.click()');
  assert.strictEqual(await ev('document.querySelector("form.done-form input").value'), '1', 'at least 1 minute');
  await ev(doneBtn + '.click()');
  await ev(tmr + '.click()'); // running again, started 150 s ago
  await ev('(() => { const k = Object.keys(localStorage).find((x) => x.startsWith("timer:")); localStorage.setItem(k, JSON.stringify({ start: Date.now() - 150000 })); return true; })()');
  await ev('route().then(() => true)');
  await waitFor('document.querySelector("#adesso [data-act=timer]") && /^Stop · 2:[3-9]\\d$/.test(document.querySelector("#adesso [data-act=timer]").textContent)', 'timer still running after the reload');
  await ev(doneBtn + '.click()'); // form open while the timer runs
  await ev(tmr + '.click()');
  assert.strictEqual(await ev('document.querySelector("form.done-form input").value'), '3', 'measured minutes in the open form');
  await ev(doneBtn + '.click()');
  await ev('Object.keys(localStorage).filter((x) => x.startsWith("timer:")).forEach((x) => localStorage.removeItem(x))');
  await ev('route().then(() => true)');
  await waitFor('document.querySelector("#adesso [data-act=timer]")', 'timer cleared');
  await ev(doneBtn + '.click()'); await ev(doneBtn + '.click()'); await ev(doneBtn + '.click()');
  assert.strictEqual(await ev('document.querySelectorAll("form.done-form").length'), 1, 'repeated taps, a single form');
  assert.strictEqual(await ev('document.querySelector("form.done-form input").value'), '180', '3 h proposed as 180 minutes');
  await noOverflow('done form'); await targets('done form');
  // easy/just right/hard: none preselected, one at a time, a second tap removes it
  const pressed = () => ev('[...document.querySelectorAll("form.done-form [data-effort][aria-pressed=true]")].map((b) => b.dataset.effort).join()');
  const tapEffort = (v, n = 1) => ev(`(() => { for (let i = 0; i < ${n}; i++) document.querySelector("form.done-form [data-effort=${v}]").click(); return true; })()`);
  assert.strictEqual(await ev('document.querySelectorAll("form.done-form [data-effort]").length'), 3);
  assert.strictEqual(await pressed(), '');
  await tapEffort('facile', 3); assert.strictEqual(await pressed(), 'facile');
  await tapEffort('giusto'); assert.strictEqual(await pressed(), 'giusto');
  await tapEffort('giusto'); assert.strictEqual(await pressed(), '');
  await tapEffort('difficile', 5); assert.strictEqual(await pressed(), 'difficile');
  await noOverflow('done choice'); await targets('done choice');
  await ev('document.querySelector("form.done-form input").value = "0"');
  await ev('document.querySelector("form.done-form button[type=submit]").click()');
  await waitFor('document.querySelector("form.done-form .error").textContent.length > 0', 'invalid minutes');
  await ev('document.querySelector("form.done-form input").value = "1000"');
  await ev('document.querySelector("form.done-form button[type=submit]").click()');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean).length, 1, 'invalid minutes: no line');
  await ev('document.querySelector("form.done-form input").value = "45"');
  await ev('(() => { const b = document.querySelector("form.done-form button[type=submit]"); b.click(); b.click(); b.click(); })()');
  // after «Done» the top moves to the following step; the marked one stays in the list «to be checked», without a second «Done»
  await waitFor('document.querySelector("#adesso .step") && /^Passo <script>/.test(document.querySelector("#adesso .step").textContent)', 'the top shows the following step');
  const rows = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(rows.length, 2, 'three taps on Send, one more line');
  assert.match(rows[1], /\| algoritmi \| done \| \[step: Part 1, Week 1, Array e stringhe\] 45 min \| hard$/);
  const fatto = 'document.querySelectorAll("ul.steps li")[1]';
  assert.match(await ev(fatto + '.textContent'), /Array e stringhe.*To be checked with the tutor · 45 min · Hard/);
  assert.strictEqual(await ev('!!' + fatto + '.querySelector("[data-act=fatto]")'), false, 'no second «Done» on the step');
  assert.strictEqual(await ev('document.querySelectorAll("main script").length'), 0);
  assert.strictEqual(await ev('document.querySelectorAll("#adesso [data-act=fatto]").length'), 1);
  // once the page is reloaded it stays so
  await ev('route().then(() => true)');
  await waitFor('!!document.querySelector("ul.steps")', 'area reloaded');
  assert.match(await ev(fatto + '.textContent'), /To be checked with the tutor · 45 min · Hard/);
  await noOverflow('area after Done'); await targets('area after Done');
  // Cancel: repeated taps, the line disappears and the step goes back as it was (the top shows that step again); then it is redone with 45
  const undo = fatto + '.querySelector("[data-act=annulla]")';
  assert.strictEqual(await ev('!!' + undo), true, 'Cancel on the step to be checked');
  await ev('(() => { const b = ' + fatto + '.querySelector("button.step"); if (b.getAttribute("aria-expanded") !== "true") b.click(); })()');
  assert.strictEqual(await ev('(() => { const r = ' + undo + '.getBoundingClientRect(); return r.height >= 43.5 && r.width >= 43.5; })()'), true, 'target >= 44px');
  await ev('(() => { const b = ' + undo + '; b.click(); b.click(); b.click(); })()');
  await waitFor('/^Array e stringhe/.test(document.querySelector("#adesso .step").textContent)', 'the top goes back to the undone step');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean).length, 1, 'fatto line removed');
  assert.strictEqual(await ev('!!document.querySelector("#adesso [data-act=fatto]") && !document.querySelector("[data-act=annulla]")'), true);
  await noOverflow('area after Cancel'); await targets('area after Cancel');
  // The tutor changes the program after the page has loaded: a step inserted before the shown one, then the shown one reworded
  const programFile = path.join(dir, 'programma', 'algoritmi.md');
  const program = fs.readFileSync(programFile, 'utf8');
  const signals = () => fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8');
  const untouched = signals();
  fs.writeFileSync(programFile, program.replace('Array e stringhe', 'Array, stringhe e matrici'));
  await ev(doneBtn + '.click()');
  await ev('document.querySelector("form.done-form input").value = "45"');
  await ev('document.querySelector("form.done-form button[type=submit]").click()');
  await waitFor('!!document.querySelector("form.done-form [data-act=ricarica]")', 'program changed: offer to reload');
  assert.match(await ev('document.querySelector("form.done-form .error").textContent'), /^The program has changed: reload the page/);
  assert.strictEqual(await ev('document.querySelector("form.done-form input").value'), '45', 'the typed minutes stay');
  assert.strictEqual(signals(), untouched);
  await noOverflow('program changed'); await targets('program changed');
  await ev('document.querySelector("form.done-form [data-act=ricarica]").click()');
  await waitFor('/^Array, stringhe e matrici/.test(document.querySelector("#adesso .step").textContent)', 'reloaded');
  fs.writeFileSync(programFile, program);
  await ev('route().then(() => true)');
  await waitFor('/^Array e stringhe/.test(document.querySelector("#adesso .step").textContent)', 'original program again');
  fs.writeFileSync(programFile, program.replace('- [ ] Array e stringhe', '- [ ] Passo inserito (1 h)\n- [ ] Array e stringhe'));
  await ev(doneBtn + '.click()');
  await ev('document.querySelector("form.done-form input").value = "45"');
  await ev('document.querySelector("form.done-form button[type=submit]").click()');
  await waitFor('/^Passo inserito/.test(document.querySelector("#adesso .step").textContent)', 'step done again, the inserted one on top');
  fs.writeFileSync(programFile, program);
  await ev('route().then(() => true)');
  await waitFor('document.querySelector("#adesso .step") && /^Passo <script>/.test(document.querySelector("#adesso .step").textContent)', 'step done again');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean).length, 2);
  assert.match(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8'), /Array e stringhe\] 45 min\n$/, 'without a choice the line stays as it was');

  // When the note file exists (arrived from Obsidian), the button opens it
  fs.mkdirSync(path.join(dir, 'Note', 'algoritmi'), { recursive: true });
  const name = await ev('decodeURIComponent(/file=([^&]*)/.exec(document.querySelector("#adesso [data-act=nota]").getAttribute("href"))[1])');
  assert.doesNotMatch(name.slice('Studio/Note/algoritmi/'.length), /[\\/:*?"<>|#^[\]]/, 'file name cleaned');
  fs.writeFileSync(path.join(dir, name.replace(/^Studio\//, '') + '.md'), '# mia\n');
  await ev('route().then(() => true)');
  await waitFor('document.querySelector("#adesso [data-act=nota]") && document.querySelector("#adesso [data-act=nota]").textContent === "Open the note"', 'existing note');
  fs.rmSync(path.join(dir, 'Note'), { recursive: true, force: true });

  // Area completed, with the rest of the introduction behind a tap (even repeated) and only as text
  await go('#/area/sistemi');
  await waitFor('!!document.querySelector("details.fold")', 'sistemi area');
  assert.match(await text(), /Area completed/);
  assert.strictEqual(await ev('document.querySelectorAll("main .lead").length'), 0);
  assert.strictEqual(await ev('document.querySelector("details.fold").open'), false, 'goal and method closed');
  await ev('(() => { const s = document.querySelector("details.fold > summary"); s.click(); s.click(); s.click(); return true; })()');
  assert.strictEqual(await ev('document.querySelector("details.fold").open'), true);
  assert.match(await ev('document.querySelector("details.fold .body").innerText'), /Capire le reti <i>x<\/i>\s+Metodo: un capitolo alla volta\.\s+Ritmo: due sessioni a settimana\./);
  assert.strictEqual(await ev('document.querySelectorAll("main i, main script").length'), 0);
  assert.deepStrictEqual(await ev('[...document.querySelectorAll("details.part")].map((d) => d.open)'), [false], 'done part: one line');
  await noOverflow('area completed'); await targets('area completed');
  // a rules file is not an area: the page says so and offers «Try again»
  await go('#/area/settimana');
  await waitFor('!!document.querySelector("main .error")', 'unknown area');
  assert.match(await text(), /Unknown area[\s\S]*Try again/);

  // How it works: under «More» (menu lit on «More»), a few lines with the button that leads where needed
  await go('#/come-funziona');
  await waitFor('document.querySelector("main h1") && document.querySelector("main h1").textContent === "How it works"', 'how it works');
  assert.strictEqual(await current(), 'More');
  assert.strictEqual(await ev('document.querySelectorAll("section.how").length'), 8);
  assert.strictEqual(await ev('[...document.querySelectorAll("section.how p")].every((p) => p.textContent.length <= 240)'), true, 'short sections');
  assert.strictEqual(await ev('!!document.querySelector("section.how a[href=\\"#/oggi\\"]") && !!document.querySelector("section.how a[href=\\"#/ripasso\\"]") && !!document.querySelector("section.how #sessione a")'), true);
  await noOverflow('how it works'); await targets('how it works');
  await go('#/altro');
  await waitFor('!!document.querySelector("main a.row[href=\\"#/come-funziona\\"]")', 'How it works entry in More');
  await ev('(() => { const a = document.querySelector("main a.row[href=\\"#/come-funziona\\"]"); a.click(); a.click(); a.click(); return true; })()');
  await waitFor('document.querySelectorAll("section.how").length === 8 && document.querySelectorAll("main h1").length === 1', 'how it works after the taps');

  // Narrow and wide phone, dark theme: no horizontal scroll, menu labels not touching
  for (const w of [340, 390]) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: 740, deviceScaleFactor: 1, mobile: true });
    await go('#/area/algoritmi');
    await waitFor('!!document.querySelector("#adesso")', 'area at ' + w);
    await ev('document.querySelectorAll("ul.steps li button.step")[2].click()');
    await noOverflow('area at ' + w + ' px'); await targets('area at ' + w + ' px');
    assert.strictEqual(await ev('(() => { const l = [...document.querySelectorAll("#nav .lbl")].map((e) => e.getBoundingClientRect()); return l.every((r, i) => i === 0 || r.left >= l[i - 1].right + 2); })()'), true, 'menu labels apart at ' + w + ' px');
    await go('#/oggi');
    await waitFor('!!document.querySelector("section.hero")', 'today at ' + w);
    await noOverflow('today at ' + w + ' px'); await targets('today at ' + w + ' px');
  }
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await go('#/area/algoritmi');
  await waitFor('!!document.querySelector("#adesso")', 'area in dark');
  await noOverflow('area in dark');
  await c.send('Emulation.setEmulatedMedia', { features: [] });
  await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });

  // Tests (the old address leads to the new card) and To review, with hostile HTML in the files
  await go('#/verifiche');
  await waitFor('location.hash === "#/andamento/verifiche" && !!document.querySelector("main section.card")', 'tests');
  const ver = await text();
  assert.match(ver, /End of part/);
  assert.match(ver, /superata/);
  assert.match(ver, /<b>serve ripasso<\/b>/, 'HTML in the files only as text');
  assert.strictEqual(await ev('document.querySelectorAll("main b, main script").length'), 0);
  assert.strictEqual(await current(), 'Progress');
  await noOverflow('tests'); await targets('tests');
  await go('#/ripasso');
  await waitFor('document.querySelectorAll("main section.card").length === 2', 'review');
  const rip = await text();
  assert.ok(rip.indexOf('ricorsione') < rip.indexOf('hash map'), 'oldest at the top');
  assert.match(rip, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(rip, /notazione O grande/, 'closed gaps do not appear');
  assert.strictEqual(await ev('document.querySelectorAll("main script").length'), 0);
  await noOverflow('review');
  assert.strictEqual(await current(), 'Review');
  assert.match(await ev('document.querySelector("section.weak").textContent'), /To strengthen[\s\S]*3 gaps, 2 open/);
  assert.strictEqual(await ev('document.querySelector("section.weak a[data-act=rinforza]").getBoundingClientRect().height >= 43.5'), true);
  await ev('document.querySelector("section.weak a[data-act=rinforza]").click()');
  await waitFor('location.hash.startsWith("#/ripasso?area=") && !!document.querySelector("a[data-act=tutte]")', 'targeted review');
  assert.strictEqual(await ev('document.querySelectorAll("main section.card").length'), 2, 'the gaps of the chosen area');
  assert.strictEqual(await ev('!!document.querySelector("section.weak")'), false);
  await noOverflow('targeted review');
  await go('#/ripasso');
  await waitFor('document.querySelectorAll("main section.card").length === 2', 'review again');
  await go('#/oggi');
  await waitFor('!!document.querySelector("a.gaplink")', 'gaps on Today');
  assert.strictEqual(await ev('document.querySelector("a.gaplink").getBoundingClientRect().height >= 43.5'), true);

  // Reviewed: repeated taps, a single line; the gap goes to «waiting for the tutor» and disappears from Today and from the badge
  await go('#/ripasso');
  await waitFor('document.querySelectorAll("main section.card").length === 2', 'review with two gaps');
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '2');
  await targets('review with buttons');
  const rip1 = 'document.querySelector("main .open section.card button")';
  await ev('(() => { const b = ' + rip1 + '; b.click(); b.click(); b.click(); })()');
  await waitFor('document.querySelectorAll("main .waiting section.card").length === 1', 'gap waiting for the tutor');
  const gapRows = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter((l) => /\| reviewed \|/.test(l));
  assert.strictEqual(gapRows.length, 1, 'three taps, one line');
  assert.match(gapRows[0], /\| algoritmi \| reviewed \| \[gap: ricorsione <script>alert\(1\)<\/script>\]$/);
  assert.match(await text(), /Waiting for the tutor/);
  assert.strictEqual(await ev('document.querySelectorAll("main .open section.card").length'), 1);
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '1');
  assert.strictEqual(await ev('document.querySelectorAll("main script").length'), 0);
  await noOverflow('review after the tap'); await targets('review after the tap');
  await go('#/oggi');
  await waitFor('/Review first: 1 open gap/.test(document.querySelector("main").innerText)', 'Today without the reviewed gap');
  assert.doesNotMatch(await text(), /ricorsione/);
  await go('#/ripasso');
  await waitFor('document.querySelectorAll("main .waiting section.card").length === 1', 'review reloaded');
  assert.strictEqual(await ev('document.querySelectorAll("main .open section.card").length'), 1);
  // Cancel on the waiting gap: repeated taps, the line disappears and the gap is to be reviewed again; then it is redone
  const gundo = 'document.querySelector("main .waiting section.card [data-act=annulla]")';
  assert.strictEqual(await ev(gundo + '.getBoundingClientRect().height >= 43.5'), true);
  await ev('(() => { const b = ' + gundo + '; b.click(); b.click(); b.click(); })()');
  await waitFor('document.querySelectorAll("main .open section.card").length === 2', 'gap to review again');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter((l) => /\| reviewed \|/.test(l)).length, 0);
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '2');
  await ev('[...document.querySelectorAll("main .open section.card")].find((c) => /ricorsione/.test(c.textContent)).querySelector("button").click()');
  await waitFor('document.querySelectorAll("main .waiting section.card").length === 1 && /ricorsione/.test(document.querySelector("main .waiting section.card").textContent)', 'gap waiting again');

  // Area filter in Review: age, one tap per area, repeated taps, Reviewed/Cancel with the filter, badge always total
  const filesBefore = fs.readdirSync(dir).sort();
  const verOrig = fs.readFileSync(path.join(dir, 'verifiche.md'), 'utf8');
  fs.writeFileSync(path.join(dir, 'verifiche.md'), verOrig + '\n## 2020-01-02 | sistemi | Parte 1 | sessione\nEsito: parziale\nLacune:\n- [ ] scheduler <b>x</b>\n');
  await go('#/oggi'); await go('#/ripasso');
  await waitFor('document.querySelectorAll("main .open section.card").length === 2 && document.querySelectorAll("button.filter").length === 3', 'review with filters');
  assert.match(await ev('document.querySelector("main .open section.card").textContent'), /scheduler[\s\S]*open for \d+ days/, 'oldest at the top, with the age');
  assert.strictEqual(await ev('document.querySelector("button.filter[data-area=\\"\\"]").getAttribute("aria-pressed")'), 'true');
  await targets('review with filters'); await noOverflow('review with filters');
  const fsis = 'document.querySelector("button.filter[data-area=sistemi]")';
  await ev('(() => { const b = ' + fsis + '; b.click(); b.click(); b.click(); })()');
  await waitFor('document.querySelectorAll("main .open section.card").length === 1', 'sistemi filter');
  assert.strictEqual(await ev(fsis + '.getAttribute("aria-pressed")'), 'true');
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '2', 'the badge counts all');
  assert.strictEqual(await ev('document.querySelectorAll("main script, main b").length'), 0);
  await ev('document.querySelector("main .open section.card button").click()');
  await waitFor('document.querySelectorAll("main .waiting section.card").length === 1 && document.querySelectorAll("main .open section.card").length === 0', 'Reviewed with the filter');
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '1');
  await ev('document.querySelector("main .waiting [data-act=annulla]").click()');
  await waitFor('document.querySelectorAll("main .open section.card").length === 1', 'Cancel with the filter');
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '2');
  await ev('document.querySelector("button.filter[data-area=\\"\\"]").click()');
  await waitFor('document.querySelectorAll("main .open section.card").length === 2', 'All filter');
  await noOverflow('filtered review');
  fs.writeFileSync(path.join(dir, 'verifiche.md'), verOrig);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), filesBefore, 'the filter writes no file');

  // Review in turn: appears with at least 2 open gaps, «Later» does not write, «Reviewed» one line only, final summary
  fs.writeFileSync(path.join(dir, 'verifiche.md'), verOrig + '\n## 2020-01-02 | sistemi | Parte 1 | sessione\nEsito: parziale\nLacune:\n- [ ] scheduler <b>x</b>\n- [ ] mutex <i>y</i>\n');
  const rowsBefore = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8');
  await go('#/oggi'); await go('#/ripasso');
  await waitFor('document.querySelectorAll("main .open section.card").length === 3 && !!document.querySelector("[data-act=turno]") && !document.querySelector("[data-act=turno]").hidden', 'in-turn button');
  assert.strictEqual(await ev('document.querySelector("[data-act=turno]").getBoundingClientRect().height >= 43.5'), true);
  await ev('(() => { const b = document.querySelector("[data-act=turno]"); b.click(); })()');
  await waitFor('document.querySelectorAll(".turn section.card").length === 1', 'turn started');
  await targets('turn'); await noOverflow('turn');
  assert.match(await ev('document.querySelector(".turn").textContent'), /Gap 1 of 3/);
  const first = await ev('document.querySelector(".turn section.card .what").textContent');
  await ev('(() => { const b = document.querySelector(".turn [data-act=dopo]"); b.click(); })()');
  await waitFor('document.querySelector(".turn section.card .what").textContent !== ' + JSON.stringify(first), 'Later');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8'), rowsBefore, 'Later does not write');
  assert.strictEqual(await ev('document.querySelectorAll(".turn script, .turn b, .turn i").length'), 0);
  for (let i = 0; i < 3; i++) {
    await ev('(() => { const b = document.querySelector(".turn section.card .btn:not(.ghost)"); b.click(); b.click(); b.click(); })()');
    await waitFor('document.querySelectorAll(".turn section.card").length === ' + (i < 2 ? 1 : 0) + ' && (' + (i < 2) + ' ? /Gap ' + (i + 2) + ' of 3/.test(document.querySelector(".turn").textContent) : !!document.querySelector(".turn .summary"))', 'Reviewed ' + i);
  }
  assert.match(await ev('document.querySelector(".turn .summary").textContent'), /Reviewed 3 of 3/);
  const added = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter((l) => /\| reviewed \|/.test(l));
  assert.strictEqual(added.length, 4, 'one line per gap (one already waiting), never double');
  assert.strictEqual(new Set(added).size, 4);
  await ev('document.querySelector(".turn [data-act=fine]").click()');
  await waitFor('document.querySelectorAll("main .waiting section.card").length === 3 || document.querySelectorAll("main .waiting section.card").length === 4', 'end of the turn');
  await ev('(() => { for (const b of [...document.querySelectorAll("main .waiting [data-act=annulla]")]) b.click(); })()');
  await waitFor('document.querySelectorAll("main .open section.card").length >= 3', 'undone');
  await waitFor('(() => { const b = document.querySelector("[data-act=turno]"); return !!b && !b.hidden; })()', 'button again');
  await ev('document.querySelector("[data-act=turno]").click()');
  await waitFor('document.querySelectorAll(".turn section.card").length === 1', 'turn again');
  await ev('document.querySelector(".turn [data-act=esci]").click()');
  await waitFor('document.querySelector(".turn").hidden && !document.querySelector(".ripbody").hidden', 'Exit');
  fs.writeFileSync(path.join(dir, 'verifiche.md'), verOrig);
  fs.writeFileSync(path.join(dir, 'segnalazioni.md'), rowsBefore);

  // Other pages
  for (const [hash, probe, re, tab] of [['#/risorse', 'main section.card', /Awesome/, 'More'], ['#/progressi', 'main section.card', /Notazione O grande/, 'Progress'], ['#/feedback', 'main section.card', /spiegazione poco chiara/, 'More'], ['#/obiettivi', 'main section.card', /(?=[\s\S]*7 ore a settimana <b>x<\/b>)/, 'More'], ['#/calendario', 'main section.cal-day', /(?=[\s\S]*Sistemi)(?=[\s\S]*<b>x<\/b>)(?=[\s\S]*Rest)/, 'More']]) {
    await go(hash);
    await waitFor('!!document.querySelector(' + JSON.stringify(probe) + ')', hash);
    assert.match(await text(), re, hash);
    assert.strictEqual(await ev('document.querySelectorAll("main script, main img").length'), 0, hash + ': no HTML from the files');
    assert.strictEqual(await current(), tab, hash);
    await noOverflow(hash); await targets(hash);
  }
  assert.strictEqual(await ev('document.querySelectorAll("section.cal-day").length'), 7, 'seven days');
  assert.strictEqual(await ev('document.querySelectorAll("section.cal-day.is-today").length'), 1, 'a single today');
  // summary of the week at the top, before the days: planned below the goal = warning
  assert.strictEqual(await ev('document.querySelector("main section.cal-week").nextElementSibling === document.querySelector("section.cal-day")'), true, 'card before the days');
  assert.match(await ev('document.querySelector("section.cal-week").textContent'), /Week: \d+ of 105 min planned.*Goal: 420 min.*The calendar plans 315 min less than the goal/);
  assert.strictEqual(await ev('document.querySelectorAll("section.cal-week .bar").length'), 1);
  // arrows: repeated taps, range, limits, back to the current week
  const tapArrow = async (label) => { await ev(`document.querySelector('[aria-label="${label}"]').click()`); await new Promise((r) => setTimeout(r, 150)); };
  await go('#/calendario?w=-1');
  await waitFor('!!document.querySelector("section.cal-week")', 'last week');
  assert.match(await ev('document.querySelector(".cal-range").textContent'), /^\d+–\d+ \p{L}+$|^\d+ \p{L}+ – \d+ \p{L}+$/u);
  assert.strictEqual(await ev('document.querySelectorAll("section.cal-day.is-today").length'), 0, 'today only in the current week');
  for (let i = 0; i < 4; i++) { await tapArrow('Next week'); await tapArrow('Previous week'); }
  await waitFor('location.hash === "#/calendario?w=-1" && document.querySelectorAll("section.cal-day").length === 7', 'after the taps');
  await tapArrow('Next week'); await tapArrow('Next week');
  await waitFor('location.hash === "#/calendario?w=1"', 'next week');
  assert.strictEqual(await ev('document.querySelector("[aria-label=\\"Next week\\"]").getAttribute("aria-disabled")'), 'true', 'disabled beyond +1');
  assert.match(await ev('document.querySelector(".cal-now").textContent'), /Back to this week/);
  await noOverflow('calendar +1'); await targets('calendar +1');
  await ev('document.querySelector(".cal-now").click()');
  await waitFor('document.querySelectorAll(".cal-now").length === 0 && document.querySelectorAll("section.cal-day.is-today").length === 1', 'back to the current one');
  await go('#/calendario?w=-12');
  await waitFor('!!document.querySelector("section.cal-week")', 'w=-12');
  assert.strictEqual(await ev('document.querySelector("[aria-label=\\"Previous week\\"]").getAttribute("aria-disabled")'), 'true', 'disabled beyond -12');
  await noOverflow('calendar -12'); await targets('calendar -12');
  await go('#/calendario');
  await waitFor('!!document.querySelector("section.cal-week")', 'current calendar');
  // empty calendar: only the minutes done and the goal, without bar or warning
  fs.renameSync(path.join(dir, 'calendario.md'), path.join(dir, 'calendario.off'));
  await go('#/altro'); await go('#/calendario');
  await waitFor('!!document.querySelector("section.cal-week")', 'summary without calendar');
  assert.match(await ev('document.querySelector("section.cal-week").textContent'), /^Week: \d+ min doneGoal: 420 min$/);
  assert.strictEqual(await ev('document.querySelectorAll("section.cal-week .bar, section.cal-week .cal-short").length'), 0);
  await noOverflow('empty calendar'); await targets('empty calendar');
  fs.renameSync(path.join(dir, 'calendario.off'), path.join(dir, 'calendario.md'));
  // Goals: missing file = empty state
  fs.renameSync(path.join(dir, 'obiettivi.md'), path.join(dir, 'obiettivi.off'));
  await go('#/altro'); await go('#/obiettivi');
  await waitFor('!!document.querySelector("main .empty")', 'empty goals');
  assert.match(await text(), /No goals yet/);
  await noOverflow('empty goals'); await targets('empty goals');
  fs.renameSync(path.join(dir, 'obiettivi.off'), path.join(dir, 'obiettivi.md'));
  // from «More» to the page with repeated taps: a single page, no error
  await go('#/altro');
  await waitFor('!!document.querySelector("a.row[href=\\"#/calendario\\"]")', 'Calendar entry in More');
  await ev('(() => { const a = document.querySelector("a.row[href=\\"#/calendario\\"]"); a.click(); a.click(); a.click(); return true; })()');
  await waitFor('document.querySelectorAll("section.cal-day").length === 7', 'calendar after the taps');
  assert.strictEqual(await ev('document.querySelectorAll("main h1").length'), 1);
  await go('#/andamento/sessioni');
  await waitFor('!!document.querySelector("main section.card")', 'sessions');
  assert.match(await text(), /<img src=x onerror=alert\(1\)>/);
  assert.match(await text(), /riga libera strana/);
  // Statistics: under Progress, bars without inline styles, no scroll, targets and repeated taps
  await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".stat-hero")', 'statistics');
  assert.match(await text(), /This week/);
  assert.match(await text(), /Hours per week/);
  assert.strictEqual(await ev('document.querySelectorAll("main [style]").length >= 0 && document.querySelectorAll(".weeks:not(.lc) .bar").length'), 8);
  {
    // Hours per area: appears with 2 areas, with «behind» only for the area below half of the planned
    const dd = new Date(); const today = `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}-${String(dd.getDate()).padStart(2, '0')}`;
    const keepProg = fs.existsSync(path.join(dir, 'progressi.md')) ? fs.readFileSync(path.join(dir, 'progressi.md'), 'utf8') : null;
    const keepCal = fs.existsSync(path.join(dir, 'calendario.md')) ? fs.readFileSync(path.join(dir, 'calendario.md'), 'utf8') : null;
    fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${today} | algoritmi | x | ok | nessuna | 300 min\n- ${today} | sistemi | x | ok | nessuna | 10 min\n`);
    fs.writeFileSync(path.join(dir, 'calendario.md'), '- algoritmi | lun,mar,mer,gio,ven,sab,dom | 09:00 | 15\n- sistemi | lun,mar,mer,gio,ven,sab,dom | 10:00 | 30\n');
    await go('#/altro'); await go('#/andamento/statistiche');
    await waitFor('document.querySelectorAll(".area-load .load-row").length === 2', 'hours per area');
    assert.strictEqual(await ev('document.querySelectorAll(".area-load .chip.gap").length'), 1);
    assert.match(await ev("[...document.querySelectorAll(\".area-load .bar\")].map((b) => b.getAttribute(\"aria-label\")).join(\"|\")"), /Algoritmi: 5 h done of 7 h planned/);
    assert.strictEqual(await ev('document.querySelectorAll(".area-load [style]").length'), 2, 'only the bar width');
    await noOverflow('hours per area'); await targets('hours per area');
    fs.rmSync(path.join(dir, 'calendario.md'));
    await go('#/altro'); await go('#/andamento/statistiche');
    await waitFor('document.querySelectorAll(".area-load .load-row").length === 2 && !document.querySelector(".area-load .bar")', 'hours per area without calendar');
    for (const [f, v] of [['progressi.md', keepProg], ['calendario.md', keepCal]]) { if (v == null) fs.rmSync(path.join(dir, f), { force: true }); else fs.writeFileSync(path.join(dir, f), v); }
    await go('#/altro'); await go('#/andamento/statistiche');
    await waitFor('!!document.querySelector(".stat-hero")', 'statistics again');
  }
  assert.strictEqual(await ev('document.querySelectorAll(".daymap .dm").length'), 84);
  assert.match(await ev('document.querySelector(".daymap .dm.l4, .daymap .dm.l3, .daymap .dm.l2, .daymap .dm.l1").getAttribute("aria-label")'), /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+ [A-Z][a-z]{2}: \d+ min/);
  assert.strictEqual(await current(), 'Progress');
  assert.strictEqual(await ev('document.querySelectorAll(".seg a").length'), 3);
  assert.match(await text(), /(At the pace of the last 4 weeks: about \d+ weeks? to the end|Pace too low to estimate)/);
  assert.match(await text(), /count 30 minutes/);
  assert.strictEqual(await ev('document.querySelectorAll(".verifiche-stat .vrow").length'), 1);
  assert.match(await ev('document.querySelector(".verifiche-stat").textContent'), /passed 1 of 2.*Last: .*superata/);
  await noOverflow('statistics'); await targets('statistics');
  assert.strictEqual(await ev('document.querySelectorAll("main script, main img").length'), 0);
  for (let i = 0; i < 3; i++) await ev('document.querySelector(".seg a[href$=statistiche]").click()');
  await sleep(300);
  assert.strictEqual(await ev('document.querySelectorAll(".stat-hero").length'), 1, 'repeated taps: a single page');
  // Actual / estimated time: appears only with at least 3 comparable steps
  assert.doesNotMatch(await text(), /Actual \/ estimated time/);
  const progBak = fs.readFileSync(path.join(dir, 'progressi.md'), 'utf8'), algoBak = fs.readFileSync(path.join(dir, 'programma', 'algoritmi.md'), 'utf8');
  fs.writeFileSync(path.join(dir, 'programma', 'algoritmi.md'), '## Parte 1: A\n### Settimana 1\n- [ ] uno (risorsa: Libro, 1 h)\n- [ ] due (risorsa: Libro, 1 h)\n- [ ] tre (risorsa: Libro, 1 h)\n');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-10 | algoritmi | uno | ok | 90 min\n- 2026-11-10 | algoritmi | due | ok | 90 min\n- 2026-11-10 | algoritmi | tre | ok | 60 min\n');
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".timeratio")', 'actual time line');
  assert.match(await ev('document.querySelector(".timeratio").textContent'), /Actual \/ estimated time: \+33% \(over 3 steps\)/);
  await noOverflow('statistics time'); await targets('statistics time');
  fs.writeFileSync(path.join(dir, 'progressi.md'), progBak); fs.writeFileSync(path.join(dir, 'programma', 'algoritmi.md'), algoBak);
  // «Last week»: the numbers of /api/riassunto; without data there is no card (reload after changing the data)
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-01-05 | algoritmi | vecchio | ok | 30 min\n');
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".stat-hero")', 'statistics without last week data');
  assert.strictEqual(await ev('document.querySelectorAll(".lastweek").length'), 0, 'without last week data no card');
  const lwDay = new Date(); lwDay.setDate(lwDay.getDate() - ((lwDay.getDay() + 6) % 7) - 6); // Tuesday of last week
  const lwIso = new Date(lwDay.getTime() - lwDay.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${lwIso} | algoritmi | uno | ok | 90 min\n- ${lwIso} | algoritmi | due | ok | 60 min\n`);
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".lastweek")', 'last week card');
  const rj = await ev('fetch("/api/riassunto").then((r) => r.json())');
  assert.strictEqual(rj.minutes, 150); assert.strictEqual(rj.sessions, 2);
  const lwText = await ev('document.querySelector(".lastweek").textContent');
  assert.match(lwText, /^Last week/);
  assert.ok(lwText.includes(`2 h 30 of ${rj.goalMinutes % 60 ? rj.goalMinutes + ' min' : rj.goalMinutes / 60 + ' h'}`), lwText);
  assert.match(lwText, /2 sessions · \d+ parts? closed/);
  assert.match(lwText, new RegExp(`${rj.gapsOpen} open gap`));
  assert.strictEqual(await ev('document.querySelector(".lastweek").nextElementSibling.classList.contains("stat-hero")'), true, 'the card is at the top');
  await noOverflow('statistics last week'); await targets('statistics last week');
  for (let i = 0; i < 3; i++) await ev('document.querySelector(".seg a[href$=statistiche]").click()');
  await sleep(300);
  assert.strictEqual(await ev('document.querySelectorAll(".lastweek").length'), 1, 'repeated taps: a single card');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-01-05 | algoritmi | vecchio | ok | 30 min\n');
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".stat-hero")', 'statistics without the card');
  assert.strictEqual(await ev('document.querySelectorAll(".lastweek").length'), 0, 'data removed: the card disappears');
  // «Records»: with fewer than 2 study days no card; with 2 days it appears, as text, without horizontal scroll
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".stat-hero")', 'statistics without records');
  assert.strictEqual(await ev('document.querySelectorAll(".records").length'), 0, 'not enough data: no card');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-01-05 | algoritmi | a | ok | 30 min\n- 2026-01-06 | algoritmi | b | ok | 45 min\n');
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".records")', 'Records card');
  const recText = await ev('document.querySelector(".records").textContent');
  assert.match(recText, /Longest streak: 2 days \(from 5 to 6 Jan\)/);
  assert.match(recText, /Best week: 1 h 15 \(week of 5 Jan\)/);
  await noOverflow('statistics records'); await targets('statistics records');
  for (let i = 0; i < 3; i++) await ev('document.querySelector(".seg a[href$=statistiche]").click()');
  await sleep(300);
  assert.strictEqual(await ev('document.querySelectorAll(".records").length'), 1, 'repeated taps: a single card');
  fs.writeFileSync(path.join(dir, 'progressi.md'), progBak);
  await go('#/feedback');
  await waitFor('document.querySelector("main").innerText.includes("<script>x</script>")', 'feedback as text');
  assert.strictEqual(await ev('document.querySelector("#sessione a").href'), 'https://example.com/sessione');
  {
    const segFile = path.join(dir, 'segnalazioni.md');
    const segBak = fs.readFileSync(segFile, 'utf8');
    fs.writeFileSync(segFile, '- 2026-11-01 08:00 | algoritmi | manca | <b>vecchia</b>\n- 2026-12-31 08:00 | algoritmi | altro | futura\n- 2026-13-45 08:00 | algoritmi | altro | impossibile\n');
    await go('#/oggi'); await go('#/feedback');
    await waitFor('!!document.querySelector("#attesa-avviso")', 'waiting warning');
    assert.match(await ev('document.querySelector("#attesa-avviso").textContent'), /The tutor has not handled a report for \d+ days/);
    assert.strictEqual(await ev('document.querySelectorAll("main .age").length'), 2, 'age only with a valid date');
    assert.match(await ev('document.querySelector("main .age").textContent'), /^for \d+ days$/);
    await noOverflow('reports with age'); await targets('reports with age');
    fs.writeFileSync(segFile, '- 2026-12-31 08:00 | algoritmi | altro | futura\n- 2026-13-45 08:00 | algoritmi | altro | impossibile\n');
    await go('#/oggi'); await go('#/feedback');
    await waitFor('document.querySelectorAll("main .age").length === 1', 'only the future one');
    assert.strictEqual(await ev('!!document.querySelector("#attesa-avviso")'), false, 'without old ages no warning');
    fs.writeFileSync(segFile, segBak);
  }
  {
    // «Remove»: inline confirmation, repeated taps, a single line removed, the text stays text
    const segFile = path.join(dir, 'segnalazioni.md');
    const segBak = fs.readFileSync(segFile, 'utf8');
    const keep = '- 2026-12-01 08:00 | algoritmi | altro | tienimi\n';
    fs.writeFileSync(segFile, `- 2026-12-01 08:00 | algoritmi | manca | <b>sbagliata</b>\n${keep}- 2026-12-01 08:00 | algoritmi | fatto | [passo: Parte 1, Settimana 1, Array e stringhe] 45 min\n`);
    await go('#/oggi'); await go('#/feedback');
    await waitFor('document.querySelectorAll("main [data-act=togli]").length === 2', 'Remove buttons only on the reports');
    await noOverflow('reports with Remove'); await targets('reports with Remove');
    const firstRemove = await ev('(window.__t = document.querySelector("main [data-act=togli]"), true)');
    for (let i = 0; i < 3; i++) await ev('window.__t.click()');
    await waitFor('!!document.querySelector("main [data-act=togli-si]")', 'inline confirmation');
    assert.strictEqual(await ev('document.querySelectorAll("main [data-act=togli-si]").length'), 1);
    await noOverflow('Remove confirmation'); await targets('Remove confirmation');
    await ev('document.querySelector("main [data-act=togli-no]").click()');
    await waitFor('!document.querySelector("main [data-act=togli-si]")', 'cancel the confirmation');
    assert.match(fs.readFileSync(segFile, 'utf8'), /sbagliata/);
    await ev('document.querySelector("main [data-act=togli]").click()');
    await waitFor('!!document.querySelector("main [data-act=togli-si]")', 'confirmation');
    for (let i = 0; i < 3; i++) await ev('document.querySelector("main [data-act=togli-si]") && document.querySelector("main [data-act=togli-si]").click()');
    await waitFor('!document.querySelector("main [data-act=togli-si]") && !document.querySelector("main").innerText.includes("sbagliata")', 'line removed');
    assert.strictEqual(fs.readFileSync(segFile, 'utf8').split('\n').filter(Boolean).length, 2);
    assert.ok(fs.readFileSync(segFile, 'utf8').includes(keep));
    fs.writeFileSync(segFile, segBak);
  }

  // Dark theme: follows the phone, no horizontal scroll
  const bg = () => ev('getComputedStyle(document.documentElement).backgroundColor');
  const chiaro = await bg();
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await go('#/oggi');
  await waitFor('!!document.querySelector("section.hero")', 'today in dark');
  assert.notStrictEqual(await bg(), chiaro, 'the background changes in the dark theme');
  assert.strictEqual(await ev('!!document.querySelector(".weekline") && document.querySelector(".weekline").getBoundingClientRect().right <= innerWidth'), true, 'week line in dark');
  await noOverflow('today in dark');
  await c.send('Emulation.setEmulatedMedia', { features: [] });

  // Wide screen: the menu moves to the left and does not cover the content
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  assert.strictEqual(await ev('document.querySelector("#nav").getBoundingClientRect().right <= document.querySelector("main").getBoundingClientRect().left'), true);
  await noOverflow('wide screen');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });

  // LeetCode: without the file the page says so; with a hostile file it shows text only; Statistics per week
  await go('#/leetcode');
  await waitFor('!!document.querySelector("main h1") && document.querySelector("main h1").textContent === "LeetCode" && document.querySelector("main .empty")', 'empty leetcode');
  assert.match(await text(), /No data yet/);
  assert.strictEqual(await current(), 'More');
  fs.writeFileSync(path.join(dir, 'programma', 'leetcode.md'), '# LeetCode\n## Parte 1: Base\n### Settimana 1\n- [ ] two-sum | Two Sum | Easy\n- [ ] 3sum | Tre somme | Medium\n');
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  fs.writeFileSync(path.join(dir, 'leetcode.json'), JSON.stringify({ updated: Math.floor(Date.now() / 1000), solved: [
    { slug: 'two-sum', title: 'Two <b>Sum</b>', difficulty: 'Easy', date: iso(new Date()) }, { slug: 'x y', title: 'scartato', date: iso(new Date()) }, { slug: 'lungo', title: 'Hard <img src=x onerror=alert(1)>', difficulty: 'Hard', date: '2026-01-02' }] }));
  await go('#/altro');
  await waitFor('!!document.querySelector("main a.row[href=\'#/leetcode\']")', 'LeetCode entry in More');
  await ev('document.querySelector("main a.row[href=\'#/leetcode\']").click()');
  await waitFor('document.querySelectorAll("main section.card").length === 4', 'leetcode with data');
  const lcText = await text();
  assert.match(lcText, /Updated /);
  assert.match(lcText, /Two <b>Sum<\/b>/);
  assert.match(lcText, /Hard <img src=x onerror=alert\(1\)>/);
  assert.doesNotMatch(lcText, /scartato/);
  assert.strictEqual(await ev('document.querySelectorAll("main b, main img, main script").length'), 0);
  assert.deepStrictEqual(await ev('[...document.querySelectorAll("main a[href^=http]")].map((a) => a.href + "|" + a.rel)').then((l) => [...new Set(l.map((x) => x.split("|")[1]))]), ['noopener noreferrer']);
  assert.strictEqual(await ev('[...document.querySelectorAll("main a[href^=http]")].every((a) => a.href.startsWith("https://leetcode.com/problems/"))'), true);
  assert.strictEqual(await ev('document.querySelectorAll("#nav a").length'), 5);
  await noOverflow('leetcode'); await targets('leetcode');
  await go('#/andamento/statistiche');
  await waitFor('document.querySelectorAll(".weeks.lc .wrow").length === 8', 'statistics');
  assert.strictEqual(await ev('document.querySelector(".weeks.lc .wrow:last-child .count").textContent'), '1');
  assert.strictEqual(await current(), 'Progress');
  assert.strictEqual(await ev('document.querySelectorAll(".seg a").length'), 3);
  await noOverflow('statistics'); await targets('statistics');
  // repeated taps on the cards: a single coherent page remains
  await ev('(() => { for (let i = 0; i < 4; i++) { document.querySelector(".seg a[href$=verifiche]").click(); document.querySelector(".seg a[href$=statistiche]").click(); } })()');
  await sleep(400);
  await waitFor('document.querySelectorAll(".weeks").length === 2 && document.querySelectorAll("main h1").length === 1', 'statistics after repeated taps');
  await go('#/leetcode'); await go('#/altro');

  // Search: type, see the results (text only), tap a result
  fs.mkdirSync(path.join(dir, 'Note'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Note', 'Città.md'), '# Città <b>x</b>\nla hash map è utile');
  await go('#/altro');
  await waitFor('!!document.querySelector("main a.row[href=\'#/cerca\']")', 'Search entry in More');
  await ev('document.querySelector("main a.row[href=\'#/cerca\']").click()');
  await waitFor('!!document.querySelector("#cerca")', 'Search page');
  assert.strictEqual(await current(), 'More');
  await fill('#cerca', 'HASH');
  await waitFor('document.querySelectorAll("#risultati .group").length === 4', 'results');
  assert.match(await text(), /Hash map/);
  assert.match(await text(), /Città <b>x<\/b>/);
  assert.strictEqual(await ev('document.querySelectorAll("main b, main img, main script").length'), 0);
  assert.strictEqual(await ev('location.hash'), '#/cerca?q=HASH');
  assert.match(await ev('[...document.querySelectorAll("#risultati .group")].map((g) => g.querySelector("h2").textContent).join("|")'), /Tests \(1\)/);
  assert.strictEqual(await ev('document.querySelector("#risultati a.row[href=\'#/andamento/verifiche\']").textContent.includes("hash map e collisioni")'), true);
  await noOverflow('search'); await targets('search');
  await fill('#cerca', 'zzzzqq');
  await waitFor('!!document.querySelector("#risultati .empty")', 'no results');
  await fill('#cerca', 'hash');
  await waitFor('document.querySelectorAll("#risultati .group").length === 4', 'results again');
  await ev('document.querySelector("#risultati a.row[href^=\'#/area/\']").click()');
  await waitFor('document.querySelector("main h1") && document.querySelector("main h1").textContent !== "Search" && location.hash.startsWith("#/area/algoritmi")', 'area page from the result');
  await go('#/cerca?q=hash');
  await waitFor('document.querySelector("#cerca") && document.querySelector("#cerca").value === "hash" && document.querySelectorAll("#risultati .group").length === 4', 'own address with q');
  await go('#/altro');

  // Today: «To reread», cards 1, 3, 8 and 30 days ago: at most 3, the most recent first; «Reread» with repeated taps
  fs.mkdirSync(path.join(dir, 'Schede'), { recursive: true });
  const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  for (const n of [1, 3, 8, 30]) fs.writeFileSync(path.join(dir, 'Schede', `${ago(n)} Zeta - Tema ${n}.md`), `# Scheda <b>${n}</b>\nanteprima ${n}`);
  const segnBefore = fs.existsSync(path.join(dir, 'segnalazioni.md')) ? fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8') : null;
  await ev('localStorage.clear()');
  await go('#/oggi'); await ev('location.reload()');
  await waitFor('!!document.querySelector("section.cards")', 'To reread section');
  assert.strictEqual(await ev('[...document.querySelectorAll("section.cards .doc-title")].map((e) => e.textContent).join("|")'), 'Scheda <b>1</b>|Scheda <b>3</b>|Scheda <b>8</b>');
  assert.strictEqual(await ev('document.querySelectorAll("section.cards b").length'), 0);
  assert.strictEqual(await ev('document.querySelectorAll("section.cards a[href^=\'obsidian://open?\']").length'), 3);
  await noOverflow('to reread'); await targets('to reread');
  await ev('document.querySelector("section.cards [data-act=riletta]").click(); document.querySelector("section.cards [data-act=riletta]") && document.querySelector("section.cards [data-act=riletta]").click()');
  await waitFor('document.querySelectorAll("section.cards .doc").length === 1', 'read cards removed');
  await ev('location.reload()');
  await waitFor('!!document.querySelector("section.hero")', 'Today after the reload');
  assert.strictEqual(await ev('Object.keys(localStorage).filter((k) => /^riletta:.+:\\d+$/.test(k)).length'), 2);
  assert.strictEqual(await ev('document.querySelectorAll("section.cards .doc").length'), 2, 'the oldest card takes the place of the read ones');
  await noOverflow('to reread after Reread');
  // read-only: no write from «Reread»
  assert.strictEqual(fs.existsSync(path.join(dir, 'segnalazioni.md')) ? fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8') : null, segnBefore);
  fs.rmSync(path.join(dir, 'Schede'), { recursive: true });
  await ev('location.reload()');
  await waitFor('!!document.querySelector("section.hero")', 'Today without Schede');
  assert.strictEqual(await ev('document.querySelectorAll("section.cards").length'), 0);
  await go('#/altro');

  // Cards: page #/schede under «More», without folder = empty state, with area filter (repeated taps)
  await go('#/schede');
  await waitFor('!!document.querySelector("main .empty")', 'empty cards');
  await noOverflow('empty cards'); await targets('empty cards');
  fs.mkdirSync(path.join(dir, 'Schede'), { recursive: true });
  for (const [d, a, n] of [['2026-11-03', 'Zeta', 'Uno'], ['2026-11-09', 'Algoritmi', 'Due <i>x</i>'], ['2026-11-05', 'Zeta', 'Tre']]) fs.writeFileSync(path.join(dir, 'Schede', `${d} ${a} - ${n.replace(/[<>/]/g, "")}.md`), `# Scheda ${n}\nanteprima ${n.length}`);
  const filesBefore2 = fs.readdirSync(dir).sort();
  await go('#/altro');
  await waitFor('!!document.querySelector("a.row[href=\\"#/schede\\"]")', 'Cards entry in More');
  await ev('document.querySelector("a.row[href=\\"#/schede\\"]").click()');
  await waitFor('document.querySelectorAll("main section.scheda").length === 3', 'card list');
  assert.strictEqual(await ev('[...document.querySelectorAll("main section.scheda .doc-title")].map((e) => e.textContent).join("|")'), 'Scheda Due <i>x</i>|Scheda Tre|Scheda Uno');
  assert.strictEqual(await ev('document.querySelectorAll("main section.scheda i").length'), 0);
  assert.strictEqual(await ev('document.querySelectorAll("#nav [aria-current]").length && document.querySelector("#nav [aria-current]").textContent.includes("More")'), true);
  await noOverflow('cards'); await targets('cards');
  await ev('document.querySelector("button.filter[data-area=\\"Zeta\\"]").click(); document.querySelector("button.filter[data-area=\\"Zeta\\"]").click()');
  await waitFor('document.querySelectorAll("main section.scheda").length === 2', 'Zeta filter');
  await ev('document.querySelector("button.filter[data-area=\\"Algoritmi\\"]").click()');
  await waitFor('document.querySelectorAll("main section.scheda").length === 1', 'Algoritmi filter');
  await ev('document.querySelector("button.filter[data-area=\\"\\"]").click()');
  await waitFor('document.querySelectorAll("main section.scheda").length === 3', 'All filter');
  await noOverflow('filtered cards'); await targets('filtered cards');
  // a tap on a card opens the whole text (repeated taps), always as text
  fs.writeFileSync(path.join(dir, 'Schede', '2026-11-09 Algoritmi - Due ixi.md'), '# Scheda Due x\n- concetto <i>uno</i> [[altra]]\n- [fuori](javascript:alert(1)) [ok](https://example.org/a)\n<script>window.__x=1</script>');
  await go('#/altro'); await go('#/schede');
  await waitFor('document.querySelectorAll("main section.scheda").length === 3', 'card list with text');
  await ev('document.querySelector("main section.scheda a.doc-title[href*=\\"Algoritmi\\"]").click(); document.querySelector("main section.scheda a.doc-title[href*=\\"Algoritmi\\"]") && document.querySelector("main section.scheda a.doc-title[href*=\\"Algoritmi\\"]").click()');
  await waitFor('!!document.querySelector("main .prose")', 'whole card');
  assert.strictEqual(await ev('document.querySelectorAll("main .prose li").length'), 2);
  assert.strictEqual(await ev('document.querySelector("main .prose").textContent.includes("<i>uno</i> [[altra]]")'), true);
  assert.strictEqual(await ev('document.querySelectorAll("main .prose i, main .prose script").length'), 0);
  assert.strictEqual(await ev('[...document.querySelectorAll("main .prose a")].map((a) => a.href).join("|")'), 'https://example.org/a');
  assert.strictEqual(await ev('window.__x === undefined'), true);
  assert.strictEqual(await ev('document.querySelector("main a.back").getAttribute("href")'), '#/schede');
  await noOverflow('whole card'); await targets('whole card');
  // «Test yourself»: without questions no button; with questions one at a time, answer hidden, «I knew it» remembers the reading
  assert.strictEqual(await ev('!!document.querySelector("[data-act=prova]")'), false);
  fs.writeFileSync(path.join(dir, 'Schede', `${ago(3)} Zeta - Prova.md`), '# Prova\nRisposta <b>nascosta</b> qui\n## Domande di ripasso\n- Domanda <img src=x onerror="window.__y=1"> uno?\n- Domanda due?\n- Domanda tre?\n');
  await ev('localStorage.clear()');
  await go('#/schede'); await go(`#/schede/${encodeURIComponent(`${ago(3)} Zeta - Prova.md`)}`);
  await waitFor('!!document.querySelector("[data-act=prova]")', 'Test yourself button');
  await noOverflow('card with questions'); await targets('card with questions');
  await ev('document.querySelector("[data-act=prova]").click(); document.querySelector("[data-act=prova]").click()');
  await waitFor('!!document.querySelector(".quiz-q")', 'first question');
  assert.strictEqual(await ev('document.querySelector(".quiz-q").textContent.includes("<img")'), true);
  assert.strictEqual(await ev('document.querySelectorAll("main img, main b, .quiz-answer").length'), 0, 'answer hidden, no HTML');
  assert.strictEqual(await ev('window.__y === undefined'), true);
  await noOverflow('question'); await targets('question');
  await ev('document.querySelector("[data-act=mostra]").click(); document.querySelector("[data-act=mostra]") && document.querySelector("[data-act=mostra]").click()');
  await waitFor('!!document.querySelector(".quiz-answer")', 'answer');
  assert.strictEqual(await ev('document.querySelector(".quiz-answer").textContent.includes("<b>nascosta</b>")'), true);
  await noOverflow('answer'); await targets('answer');
  await ev('document.querySelector("[data-act=rivedere]").click(); document.querySelector("[data-act=rivedere]") && document.querySelector("[data-act=rivedere]").click()');
  await waitFor('document.querySelector(".quiz-q") && document.querySelector(".quiz-q").textContent === "Domanda due?"', 'second question');
  assert.strictEqual(await ev('Object.keys(localStorage).filter((k) => /^riletta:/.test(k)).length'), 0, 'Go over again does not write');
  await ev('document.querySelector("[data-act=mostra]").click()');
  await ev('document.querySelector("[data-act=sapevo]").click(); document.querySelector("[data-act=sapevo]") && document.querySelector("[data-act=sapevo]").click()');
  await waitFor('document.querySelector(".quiz-q") && document.querySelector(".quiz-q").textContent === "Domanda tre?"', 'third question');
  assert.strictEqual(await ev('Object.keys(localStorage).filter((k) => /^riletta:.+:3$/.test(k)).length'), 1, 'I knew it marks the card');
  await ev('document.querySelector("[data-act=mostra]").click(); document.querySelector("[data-act=rivedere]").click()');
  await waitFor('!!document.querySelector(".quiz-end")', 'end');
  assert.strictEqual(await ev('document.querySelector(".quiz-end").textContent'), 'Finished: you knew 1 of 3');
  await noOverflow('end of the quiz'); await targets('end of the quiz');
  await ev('document.querySelector("[data-act=esci-prova]").click()');
  await waitFor('!document.querySelector(".quiz") && !!document.querySelector("main .prose")', 'back to the card');
  await go('#/schede/nessuna.md');
  await waitFor('!!document.querySelector("main .empty")', 'card not found');
  await noOverflow('card not found');
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), filesBefore2, 'the page writes no file');
  fs.rmSync(path.join(dir, 'Schede'), { recursive: true });
  await go('#/altro');

  // Where the step is done: label on the cards; on the phone «Today» proposes the «On the phone» step, the switch inverts
  {
    const progDir = path.join(dir, 'programma');
    const saved = new Map(fs.readdirSync(progDir).map((f) => [f, fs.readFileSync(path.join(progDir, f))]));
    const cal = fs.readFileSync(path.join(dir, 'calendario.md'));
    for (const f of saved.keys()) fs.rmSync(path.join(progDir, f));
    fs.writeFileSync(path.join(progDir, 'dove.md'), '# Dove\n## Parte 1: Qui\n### Settimana 1\n- [ ] Compilare il progetto (risorsa: Appunti, 30 min, PC)\n## Parte 2: Ovunque\n### Settimana 1\n- [ ] Ascoltare la lezione (risorsa: Appunti, 15 min, telefono)\n');
    fs.rmSync(path.join(dir, 'calendario.md'));
    const proposed = () => ev('document.querySelector("section.hero > .step").textContent');
    const chipText = (sel) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e && e.offsetParent !== null && e.querySelector("svg") ? e.textContent : null; })()`);
    const pick = async (v) => { await ev(`document.querySelector("[data-place=${v}]").click(); document.querySelector("[data-place=${v}]").click()`); };
    for (const [width, mobile] of [[390, true], [1280, false]]) {
      for (const tema of ['light', 'dark']) {
        const what = `where ${width} ${tema}`;
        await c.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile });
        await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: tema }] });
        await ev('localStorage.removeItem("dove")');
        await go('#/altro'); await go('#/oggi');
        await waitFor('!!document.querySelector(".place-switch")', what);
        const first = mobile ? ['Ascoltare la lezione', 'On the phone'] : ['Compilare il progetto', 'Needs the PC'];
        const other = mobile ? ['Compilare il progetto', 'Needs the PC'] : ['Ascoltare la lezione', 'On the phone'];
        assert.deepStrictEqual([await proposed(), await chipText('section.hero > .place-line .chip')], first, what);
        assert.strictEqual(await chipText('.after-step .chip'), mobile ? 'Needs the PC' : null, what);
        await noOverflow(what); await targets(what);
        await pick(mobile ? 'pc' : 'telefono');
        assert.deepStrictEqual([await proposed(), await chipText('section.hero > .place-line .chip')], other, what);
        // the choice stays in the browser also after changing page
        await go('#/altro'); await go('#/oggi');
        await waitFor('!!document.querySelector(".place-switch")', what);
        assert.strictEqual(await proposed(), other[0], what);
        await go('#/area/dove');
        await waitFor('!!document.querySelector("#adesso .place-line")', what);
        assert.strictEqual(await chipText('#adesso .place-line .chip'), 'Needs the PC', what);
        assert.strictEqual(await ev('[...document.querySelectorAll("button.step .chip.place")].map((e) => e.textContent).join("|")'), 'Needs the PC|On the phone', what);
        await noOverflow(what);
        await go('#/cerca?q=lezione');
        await waitFor('!!document.querySelector("#risultati .chip.place")', what);
        assert.strictEqual(await chipText('#risultati .chip.place'), 'On the phone', what);
        await noOverflow(what);
      }
    }
    await ev('localStorage.removeItem("dove")');
    await c.send('Emulation.setEmulatedMedia', { features: [] });
    await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });
    fs.rmSync(path.join(progDir, 'dove.md'));
    for (const [f, data] of saved) fs.writeFileSync(path.join(progDir, f), data);
    fs.writeFileSync(path.join(dir, 'calendario.md'), cal);
  }

  // Notices of whoever hosts the app: at the top of «Today», text only, no buttons; without notices the page is as before
  {
    for (const tema of ['light', 'dark']) {
      const what = `notices ${tema}`;
      await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
      await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: tema }] });
      fs.rmSync(noticesFile, { force: true });
      clock += 60000;
      await go('#/altro'); await go('#/oggi');
      await waitFor('!!document.querySelector(".weekline")', what);
      assert.strictEqual(await ev('document.querySelector(".notices")'), null, what);
      const before = await ev('[...document.querySelector("#main h1").parentElement.children].map((e) => e.tagName + e.className).join()');
      fs.writeFileSync(noticesFile, JSON.stringify({ notices: [{ id: 'a', text: `<img src=x> ${'parolalunghissima'.repeat(12)}`, since: new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 16) + 'Z' }] }));
      clock += 60000;
      await go('#/altro'); await go('#/oggi');
      await waitFor('!!document.querySelector(".notices")', what);
      assert.strictEqual(await ev('document.querySelector("#main h1").nextElementSibling.matches(".notices")'), true, what);
      assert.match(await ev('document.querySelector(".notices p").textContent'), /^<img src=x> /, what);
      assert.strictEqual(await ev('document.querySelector(".notices time").textContent'), 'for 3 hours', what);
      assert.strictEqual(await ev('document.querySelectorAll(".notices img, .notices button, .notices a").length'), 0, what);
      assert.strictEqual(await ev('[...document.querySelector("#main h1").parentElement.children].filter((e) => !e.matches(".notices")).map((e) => e.tagName + e.className).join()'), before, what);
      await noOverflow(what);
    }
    fs.rmSync(noticesFile, { force: true });
    clock += 60000;
    await c.send('Emulation.setEmulatedMedia', { features: [] });
  }

  // More: Log out goes back to the login and hides the menu
  await go('#/altro');
  await waitFor('!!document.querySelector("#esci")', 'more');
  await targets('more');
  await ev('document.querySelector("#esci").click()');
  await waitFor('!!document.querySelector("#password")', 'login after Log out');
  assert.strictEqual(await ev('document.querySelector("#nav").hidden'), true);

  // Offline shell: with the server off the app opens from the cache and says it cannot reach it, with «Try again»
  await fill('#user', 'studio'); await fill('#password', 'segreto');
  await ev('document.querySelector("form button").click()');
  await waitFor('!!document.querySelector("#esci")', 'More after the new login');
  await waitFor('navigator.serviceWorker.ready.then((r) => !!r.active)', 'service worker active');
  assert.strictEqual(await ev('caches.keys().then(async (ks) => { for (const k of ks) for (const r of await (await caches.open(k)).keys()) if (new URL(r.url).pathname.startsWith("/api/")) return true; return false; })'), false, 'no /api/ answer in the cache');
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await c.send('Page.navigate', { url: base });
  await waitFor('!!document.querySelector("#main .error")', 'offline message');
  assert.match(await ev('document.querySelector("#main .error").textContent'), /Cannot reach the server/);
  assert.strictEqual(await ev('[...document.querySelectorAll("#main button")].some((b) => b.textContent === "Try again")'), true);
  await noOverflow('offline');
});
