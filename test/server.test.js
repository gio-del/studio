'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, readConfig } = require('../server');
const { createData } = require('../lib/data');
const { makeFixture } = require('./fixture');
const { createRiletta, readKey } = require('../lib/riletta');

async function start(t, env = {}) {
  const dir = makeFixture();
  const config = readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0', ...env });
  const server = createServer({ config, now: () => new Date(2026, 10, 9, 12, 5).getTime() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, p, body, cookie) => fetch(base + p, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const login = async () => (await call('POST', '/api/login', { user: 'studio', password: 'segreto' })).headers.get('set-cookie').split(';')[0];
  return { call, login, dir, base };
}

test('configuration: needs password and folder, listens locally', () => {
  assert.throws(() => readConfig({ STUDIO_DIR: '/x' }), /password/);
  assert.throws(() => readConfig({ AUTH_PASSWORD: 'x' }), /STUDIO_DIR/);
  assert.strictEqual(readConfig({ AUTH_PASSWORD: 'x', STUDIO_DIR: '/x' }).host, '127.0.0.1');
});

test('without login no data; wrong password rejected', async (t) => {
  const { call } = await start(t);
  for (const p of ['/api/overview', '/api/area/algoritmi', '/api/resources', '/api/progress', '/api/feedback', '/api/verifiche', '/api/lacune', '/api/stats']) assert.strictEqual((await call('GET', p)).status, 401, p);
  assert.strictEqual((await call('POST', '/api/segnala', { area: 'algoritmi', type: 'altro', text: 'x' })).status, 401);
  assert.strictEqual((await call('POST', '/api/login', { user: 'studio', password: 'no' })).status, 401);
});

test('too many wrong attempts: 429', async (t) => {
  const { call } = await start(t);
  for (let i = 0; i < 5; i++) await call('POST', '/api/login', { user: 'studio', password: 'no' });
  assert.strictEqual((await call('POST', '/api/login', { user: 'studio', password: 'segreto' })).status, 429);
});

test('page and security headers', async (t) => {
  const { call } = await start(t);
  const r = await call('GET', '/');
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual((await call('GET', '/../server.js')).status, 404);
  assert.strictEqual((await call('GET', '/lib/data.js')).status, 404);
});

test('overview and area: only areas with a valid name, unsafe links without url', async (t) => {
  const { call, login } = await start(t);
  const c = await login();
  const ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.deepStrictEqual(ov.areas.map((a) => a.area), ['algoritmi', 'sistemi'], 'a file without a part with steps (rules, notes) is not an area');
  assert.strictEqual((await call('GET', '/api/area/settimana', null, c)).status, 404);
  assert.strictEqual((await call('GET', '/api/area/strana', null, c)).status, 404);
  assert.strictEqual((await (await call('GET', '/api/cerca?q=regole', null, c)).json()).passi.length, 0);
  assert.deepStrictEqual((await (await call('GET', '/api/stats', null, c)).json()).areas.map((a) => a.area), ['algoritmi', 'sistemi']);
  assert.deepStrictEqual(ov.verifyDue, [{ area: 'sistemi', title: 'Sistemi', part: 1, partTitle: 'Rete', verification: 'spiegare il percorso di un pacchetto <b>a voce</b>' }],
    'parte tutta fatta senza verifica fine: sistemi sì; algoritmi ha passi aperti e la sua verifica fine');
  assert.deepStrictEqual(ov.focus.open.map((x) => x.minutes), [180, 60, 60, 30], 'open steps of today\'s area with the estimated minutes');
  assert.strictEqual(ov.focus.open[3].text.startsWith('Verifica'), true);
  assert.deepStrictEqual(ov.week, { minutes: 120, goalMinutes: 420 }, 'minutes of the current week (Mon 9 Nov)');
  assert.strictEqual(ov.streak, 1);
  // the streak widget: additions only, existing fields stay (Mon 9 Nov: study today, without a calendar no rest)
  assert.deepStrictEqual(ov.streakWeek.days.map((d) => `${d.date}:${d.state}:${d.today}`), ['2026-11-09:studio:true', ...['10', '11', '12', '13', '14', '15'].map((n) => `2026-11-${n}:vuoto:false`)]);
  assert.strictEqual(ov.streakWeek.todayDone, true);
  assert.deepStrictEqual(Object.keys(ov), ['date', 'todayMinutes', 'week', 'weekPace', 'streak', 'streakWeek', 'lastSession', 'missedYesterday', 'todayPlan', 'nextSession', 'areas', 'verifyDue', 'focus', 'later', 'gapsTotal', 'firstGaps', 'schedeDaRileggere', 'dataAge', 'session', 'notices'], 'existing fields with the same name, plus dataAge');
  assert.deepStrictEqual(ov.lastSession, { date: '2026-11-09', area: 'sistemi', days: 0 }, 'most recent line (with equal dates the last in the file)');
  const algo = ov.areas[0];
  assert.deepStrictEqual([algo.done, algo.total, algo.week, algo.next.text], [1, 5, 1, 'Array e stringhe']);
  const a = await (await call('GET', '/api/area/algoritmi', null, c)).json();
  assert.strictEqual(a.parts.length, 2);
  const evil = a.parts[0].weeks[0].steps[2];
  assert.strictEqual(evil.resource.url, null);
  assert.strictEqual((await call('GET', '/api/area/non%20valida', null, c)).status, 404);
  assert.strictEqual((await call('GET', '/api/area/..', null, c)).status, 404);
  assert.strictEqual((await call('GET', '/api/area/nonesiste', null, c)).status, 404);
});

test('resources, progress, feedback: links filtered, odd lines as text', async (t) => {
  const { call, login } = await start(t);
  const c = await login();
  const res = await (await call('GET', '/api/resources', null, c)).json();
  const links = res.areas.find((a) => a.area === 'algoritmi').blocks.flatMap((b) => b.parts).filter((x) => x.url !== undefined);
  assert.deepStrictEqual(links.map((x) => x.url), ['https://example.com/a', null]);
  const pr = await (await call('GET', '/api/progress', null, c)).json();
  assert.strictEqual(pr.rows.length, 6);
  assert.deepStrictEqual(pr.rows[2], { raw: 'riga libera strana' });
  const fb = await (await call('GET', '/api/feedback', null, c)).json();
  assert.deepStrictEqual(fb.open, []);
});

test('statistics: hours per week, per area, tests passed', async (t) => {
  const { call, login } = await start(t);
  const c = await login();
  const st = await (await call('GET', '/api/stats', null, c)).json();
  assert.strictEqual(st.goalMinutes, 420);
  assert.strictEqual(st.weeks.length, 8);
  assert.strictEqual(st.weeks[7].start, '2026-11-09');
  assert.strictEqual(st.weeks[7].minutes, 120);
  assert.strictEqual(st.weeks[6].minutes, 45, 'last week: only the line with minutes');
  assert.strictEqual(st.days['2026-11-09'], 120, 'several lines of the same day add up');
  assert.strictEqual(st.days['2026-11-02'], 45);
  assert.strictEqual(st.days['2026-11-03'], undefined, 'without minutes: empty');
  assert.strictEqual(st.days['2026-09-01'], 60, 'within the 12 weeks');
  assert.ok(Object.keys(st.days).every((d) => d <= st.today), 'nothing in the future');
  assert.strictEqual(st.weeks.reduce((n, w) => n + w.minutes, 0), 165, 'the September line is outside the 8 weeks');
  const algo = st.areas.find((a) => a.area === 'algoritmi');
  assert.strictEqual(algo.minutes, 195);
  assert.strictEqual(algo.weekMinutes, 90);
  assert.deepStrictEqual([algo.verifiche, algo.superate], [2, 1], 'parziale does not count, superata does');
  assert.strictEqual(algo.done, 1);
  assert.deepStrictEqual(st.verifiche, [{ area: 'algoritmi', total: 2, passed: 1, lastDate: '2026-11-08', lastOutcome: 'superata' }], 'sistemi has a single test: not shown');
  assert.strictEqual(st.totals.minutes, 225);
  assert.deepStrictEqual(st.leetcode, [0, 0, 0, 0, 0, 0, 0, 0]);
});

test('statistics: streak record and best week', async (t) => {
  const { call, login, dir } = await start(t); // today is Mon 2026-11-09
  const c = await login();
  const rec = async () => (await (await call('GET', '/api/stats', null, c)).json()).records;
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- algoritmi | lun,mar,mer,gio,ven | 09:00 | 60\n');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-09 | algoritmi | a | ok | 30 min\n');
  assert.strictEqual(await rec(), null, 'a single day: no record');
  fs.writeFileSync(path.join(dir, 'progressi.md'), [
    '- 2026-10-26 | algoritmi | a | ok | 30 min', '- 2026-10-27 | algoritmi | a | ok | 30 min', '- 2026-10-28 | algoritmi | a | ok | 30 min',
    '- 2026-10-30 | algoritmi | a | ok | 200 min', '- 2026-11-02 | algoritmi | a | ok | 30 min', '- 2026-11-03 | algoritmi | a | ok | 30 min', // Fri 30 Oct -> Mon 2 Nov: the weekend is rest; two streaks of 3, the most recent counts
    '- 2026-11-31 | algoritmi | a | ok | 999 min', '- 2026-11-20 | algoritmi | a | ok | 999 min', '- 2026-11-05 | algoritmi | a | ok', ''].join('\n'));
  assert.deepStrictEqual(await rec(), { streak: { days: 3, from: '2026-10-30', to: '2026-11-03' }, bestWeek: { start: '2026-10-26', minutes: 290 } });
  const ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.ok(ov.streak <= (await rec()).streak.days, 'the current streak does not exceed the record');
});

test('report: writes a single line, reads it back, rejects the rest', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const ok = await call('POST', '/api/segnala', { area: 'algoritmi', type: 'manca', text: 'serve la\nricorsione | davvero' }, c);
  assert.strictEqual(ok.status, 200);
  const step = await call('POST', '/api/segnala', { area: 'algoritmi', type: 'rifare', text: 'poco chiaro', step: { part: 1, week: 1, index: 1 } }, c);
  assert.strictEqual(step.status, 200);
  const file = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8');
  assert.strictEqual(file.split('\n').filter(Boolean).length, 2);
  assert.match(file, /^- 2026-11-09 12:05 \| algoritmi \| missing \| serve la ricorsione \/ davvero\n/);
  assert.match(file, /\| redo \| \[step: Part 1, Week 1, Array e stringhe\] poco chiaro\n$/);
  const fb = await (await call('GET', '/api/feedback', null, c)).json();
  assert.strictEqual(fb.open.length, 2);
  assert.strictEqual(fb.open[0].type, 'manca');
  const bad = [
    { area: 'algoritmi', type: 'hack', text: 'x' }, { area: 'algoritmi', type: 'altro', text: '  ' }, { area: 'algoritmi', type: 'altro', text: 'x'.repeat(501) },
    { area: '../x', type: 'altro', text: 'x' }, { area: 'nonesiste', type: 'altro', text: 'x' },
    { area: 'algoritmi', type: 'altro', text: 'x', step: { part: 9, week: 9, index: 9 } },
  ];
  for (const b of bad) assert.strictEqual((await call('POST', '/api/segnala', b, c)).status, 400, JSON.stringify(b));
  assert.strictEqual((await call('POST', '/api/segnala', { area: 'algoritmi', type: 'altro', text: 'x'.repeat(5000) }, c)).status, 413);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8'), file, 'rejected requests do not write');
});

test('parallel reports: no line lost, no other file written', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const before = fs.readdirSync(dir).sort();
  await Promise.all(Array.from({ length: 12 }, (_, i) => call('POST', '/api/segnala', { area: 'sistemi', type: 'altro', text: `n${i}` }, c)));
  const lines = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 12);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), [...before, 'segnalazioni.md'].sort());
});

test('tests and gaps: history, open gaps from the oldest, count per area', async (t) => {
  const { call, login } = await start(t);
  const ck = await login();
  const v = await (await call('GET', '/api/verifiche', null, ck)).json();
  assert.strictEqual(v.rows.length, 3);
  const l = await (await call('GET', '/api/lacune', null, ck)).json();
  assert.deepStrictEqual(l.gaps.map((g) => g.date), ['2026-11-05', '2026-11-08']);
  assert.deepStrictEqual(l.gaps.map((g) => g.ageDays), [4, 1], 'age in days from today (9 Nov)');
  assert.deepStrictEqual(l.perArea, { algoritmi: 2 });
  assert.deepStrictEqual(l.weak.map((w) => [w.area, w.total, w.open]), [['algoritmi', 3, 2]]);
  const o = await (await call('GET', '/api/overview', null, ck)).json();
  assert.strictEqual(o.areas.find((a) => a.area === 'algoritmi').gaps, 2);
  assert.strictEqual(o.areas.find((a) => a.area === 'sistemi').gaps, 0);
  assert.strictEqual((await call('POST', '/api/lacune', {}, ck)).status, 405);
});

test('without verifiche.md the pages answer empty', async (t) => {
  const { call, login, dir } = await start(t);
  fs.rmSync(path.join(dir, 'verifiche.md'));
  const ck = await login();
  assert.deepStrictEqual((await (await call('GET', '/api/verifiche', null, ck)).json()).rows, []);
  assert.deepStrictEqual((await (await call('GET', '/api/lacune', null, ck)).json()).gaps, []);
});

test('tutor session: optional variables, only http(s) URLs', async (t) => {
  assert.strictEqual(readConfig({ AUTH_PASSWORD: 'x', STUDIO_DIR: '/x' }).sessionUrl, null);
  assert.strictEqual(readConfig({ AUTH_PASSWORD: 'x', STUDIO_DIR: '/x', STUDIO_SESSION_URL: 'javascript:alert(1)' }).sessionUrl, null);
  assert.strictEqual(readConfig({ AUTH_PASSWORD: 'x', STUDIO_DIR: '/x', STUDIO_SESSION_URL: 'https://example.com/s' }).sessionUrl, 'https://example.com/s');
  const { call, login } = await start(t);
  const fb = await (await call('GET', '/api/feedback', null, await login())).json();
  assert.deepStrictEqual(fb.session, { url: null, name: null });
});

test('session address from STUDIO_SESSION_URL_FILE: reread on every request, otherwise fallback', async (t) => {
  const dir = makeFixture();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-url-'));
  const file = path.join(tmp, 'url');
  const env = { STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', STUDIO_SESSION_URL_FILE: file, STUDIO_SESSION_NAME: 'tutor' };
  const servers = [];
  t.after(() => { for (const s of servers) s.close(); for (const d of [dir, tmp]) fs.rmSync(d, { recursive: true, force: true }); });
  const session = async (extra) => {
    const server = createServer({ config: readConfig({ ...env, ...extra }) });
    servers.push(server);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'studio', password: 'segreto' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    return async () => (await (await fetch(`${base}/api/feedback`, { headers: { cookie } })).json()).session;
  };
  const fixed = await session({ STUDIO_SESSION_URL: 'https://example.com/fisso' });
  const nameOnly = await session({});
  const check = async (url, what) => {
    assert.deepStrictEqual(await fixed(), { url: url || 'https://example.com/fisso', name: 'tutor' }, what);
    assert.deepStrictEqual(await nameOnly(), { url, name: 'tutor' }, what);
  };
  await check(null, 'missing file');
  for (const v of ['https://example.com/uno', 'https://example.com/due']) {
    fs.writeFileSync(file, `${v}\n`);
    await check(v, 'new address on the next request');
  }
  for (const bad of ['', '\n', 'http://example.com/s', 'javascript:alert(1)', 'https://example.com/s altro', 'https://example.com/s\naltro\n', ' https://example.com/s', `https://example.com/${'a'.repeat(3000)}`]) {
    fs.writeFileSync(file, bad);
    await check(null, JSON.stringify(bad.slice(0, 40)));
  }
  fs.rmSync(file); fs.mkdirSync(file);
  await check(null, 'a folder');
});

test('final test: disappears with the fine line, or with steps still open', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const due = async () => (await (await call('GET', '/api/overview', null, c)).json()).verifyDue.map((v) => `${v.area}:${v.part}`);
  assert.deepStrictEqual(await due(), ['sistemi:1']);
  fs.appendFileSync(path.join(dir, 'verifiche.md'), '\n## 2026-11-09 | Sistemi | Parte 1 | fine parte\nEsito: superata\n');
  assert.deepStrictEqual(await due(), [], 'with the final test (also with the area title) it does not appear');
});

test('today: calendar area, otherwise the most idle one; readable names; manifest and icons', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  let ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.strictEqual(ov.date, '2026-11-09');
  assert.deepStrictEqual({ ...ov.focus, open: undefined }, { area: 'algoritmi', reason: 'suggerita', open: undefined }, 'without a calendar: the only area with open steps');
  assert.deepStrictEqual(ov.areas.map((a) => a.title), ['Algoritmi', 'Sistemi']);
  assert.strictEqual(ov.areas[0].last, '2026-11-09');
  assert.strictEqual(typeof ov.todayMinutes, 'number');
  assert.strictEqual(ov.gapsTotal, 2);
  assert.strictEqual(ov.firstGaps.length, 2);
  // 2026-11-09 is a Monday: the Monday line counts; an area without open steps or unknown does not become «today»
  fs.writeFileSync(path.join(dir, 'calendario.md'), '# Calendario\n- sistemi | lun | 08:00 | 30\n- inventata | lun | 08:30 | 30\n- Algoritmi | lun,gio | 19:00 | 60\n- algoritmi | mar | 07:00 | 45\n<script>\n');
  ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.deepStrictEqual({ ...ov.focus, open: undefined }, { area: 'algoritmi', reason: 'calendario', time: '19:00', minutes: 60, plannedToday: 120, doneToday: 120, open: undefined });
  assert.deepStrictEqual(ov.later, []);
  // today's minutes against the planned ones: only today's progressi.md lines count, not the pending `fatto`
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-09 | algoritmi | Array | ok | 30 min\n- 2026-11-02 | algoritmi | vecchio | ok | 99 min\n');
  fs.writeFileSync(path.join(dir, 'segnalazioni.md'), '- 2026-11-09 12:05 | algoritmi | fatto | [passo: Parte 1, Settimana 1, Array] 40 min\n');
  ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.strictEqual(ov.focus.plannedToday, 120);
  assert.strictEqual(ov.focus.doneToday, 30);
  assert.strictEqual(ov.todayMinutes, 30, 'same sum as doneToday, without the pending fatto');
  assert.deepStrictEqual(ov.todayPlan, [{ area: 'sistemi', time: '08:00', minutes: 30 }, { area: 'algoritmi', time: '19:00', minutes: 60 }], 'today\'s entries in time order, unknown area excluded');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-09 | algoritmi | Array | ok | 120 min\n');
  ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.deepStrictEqual(ov.todayPlan, [], 'Done for today: no entry');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-09 | algoritmi | Array | ok | 30 min\n- 2026-11-02 | algoritmi | vecchio | ok | 99 min\n');
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- sistemi | mar | 08:00 | 30\n');
  ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.deepStrictEqual(ov.todayPlan, [], 'today is rest');
  assert.deepStrictEqual(ov.nextSession, { date: '2026-11-10', time: '08:00', area: 'Sistemi', minutes: 30 }, 'today is rest: tomorrow');
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- sistemi | mar | 18:30 | 30\n- sconosciuta | mar | 07:00 | 30\n');
  ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.deepStrictEqual(ov.nextSession, { date: '2026-11-10', time: '18:30', area: 'Sistemi', minutes: 30 }, 'rest: tomorrow, readable name, unknown area excluded');
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- algoritmi | lun | 19:00 | 60\n- sistemi | mer | 08:00 | 30\n');
  ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.strictEqual(ov.nextSession, null, 'today there is still an entry not done');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-09 | algoritmi | Array | ok | 60 min\n');
  ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.deepStrictEqual(ov.nextSession, { date: '2026-11-11', time: '08:00', area: 'Sistemi', minutes: 30 }, 'Done for today: never today');
  fs.rmSync(path.join(dir, 'calendario.md'));
  ov = await (await call('GET', '/api/overview', null, c)).json();
  assert.deepStrictEqual(ov.todayPlan, [], 'without a calendar');
  assert.strictEqual(ov.nextSession, null, 'without a calendar');
  const a = await (await call('GET', '/api/area/algoritmi', null, c)).json();
  assert.strictEqual(a.title, 'Algoritmi');
  assert.ok(a.resources.length > 0);
  assert.strictEqual((await (await call('GET', '/api/lacune', null, c)).json()).titles.algoritmi, 'Algoritmi');
  const m = await call('GET', '/manifest.webmanifest');
  assert.strictEqual(m.status, 200);
  assert.match(m.headers.get('content-type'), /manifest\+json/);
  const man = await m.json();
  assert.strictEqual(man.display, 'standalone');
  for (const i of man.icons) assert.strictEqual((await call('GET', i.src)).status, 200, i.src);
  assert.match((await call('GET', '/')).headers.get('content-security-policy'), /manifest-src 'self'/);
});

test('service worker: same origin, no-cache, strict CSP, the API never ends up in the cache', async (t) => {
  const { call } = await start(t);
  const r = await call('GET', '/sw.js');
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /javascript/);
  assert.strictEqual(r.headers.get('cache-control'), 'no-cache');
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  const src = await r.text();
  assert.match(src, /startsWith\('\/api\/'\)/, '/api/ requests do not go through the worker');
  assert.doesNotMatch(src, /SHELL = \[[^\]]*\/api/);
  assert.match(await (await call('GET', '/app.js')).text(), /serviceWorker\.register\('\/sw\.js'\)/);
});

test('age of open reports and pending fatto; impossible or future date', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  fs.writeFileSync(path.join(dir, 'segnalazioni.md'), [
    '- 2026-11-01 08:00 | algoritmi | manca | vecchia',
    '- 2026-11-08 08:00 | algoritmi | altro | ieri',
    '- 2026-11-09 08:00 | algoritmi | altro | oggi',
    '- 2026-12-31 08:00 | algoritmi | altro | futura',
    '- 2026-13-45 08:00 | algoritmi | altro | impossibile',
    '- 2026-11-02 09:00 | algoritmi | fatto | [passo: Parte 1, Settimana 1, Array e stringhe] 45 min',
    'riga libera', ''].join('\n'));
  const fb = await (await call('GET', '/api/feedback', null, c)).json();
  assert.deepStrictEqual(fb.open.filter((r) => !r.raw).map((r) => r.ageDays), [8, 1, 0, 0, null, 7]);
  assert.strictEqual(fb.open[6].ageDays, undefined, 'free line: no age');
  const a = await (await call('GET', '/api/area/algoritmi', null, c)).json();
  assert.strictEqual(a.parts[0].weeks[0].steps[1].pendingAge, 7);
});

test('fatto: one line with the minutes, never double, invalid minutes and steps rejected, the step shows as to be checked', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const step = { part: 1, week: 1, index: 1 };
  const ok = await call('POST', '/api/fatto', { area: 'algoritmi', step, minutes: 45 }, c);
  assert.strictEqual(ok.status, 200);
  assert.strictEqual((await ok.json()).already, false);
  const again = await (await call('POST', '/api/fatto', { area: 'algoritmi', step, minutes: 50 }, c)).json();
  assert.strictEqual(again.already, true, 'same step still open: does not write again');
  const file = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8');
  assert.strictEqual(file.split('\n').filter(Boolean).length, 1);
  assert.strictEqual(file, '- 2026-11-09 12:05 | algoritmi | done | [step: Part 1, Week 1, Array e stringhe] 45 min\n');
  const a = await (await call('GET', '/api/area/algoritmi', null, c)).json();
  assert.strictEqual(a.parts[0].weeks[0].steps[1].pending, 45);
  assert.strictEqual(a.parts[0].weeks[0].steps[2].pending, undefined);
  const bad = [
    { area: 'algoritmi', step, minutes: 0 }, { area: 'algoritmi', step, minutes: 1000 }, { area: 'algoritmi', step, minutes: -5 },
    { area: 'algoritmi', step, minutes: 1.5 }, { area: 'algoritmi', step, minutes: '45' }, { area: 'algoritmi', step },
    { area: 'algoritmi', step: { part: 1, week: 1, index: 0 }, minutes: 10 }, // already done
    { area: 'algoritmi', step: { part: 9, week: 9, index: 9 }, minutes: 10 }, { area: 'algoritmi', minutes: 10 },
    { area: 'nonesiste', step, minutes: 10 }, { area: '../x', step, minutes: 10 },
  ];
  for (const b of bad) assert.strictEqual((await call('POST', '/api/fatto', b, c)).status, 400, JSON.stringify(b));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8'), file, 'rejected requests do not write');
  assert.strictEqual((await call('POST', '/api/fatto', { area: 'algoritmi', step, minutes: 5 })).status, 401, 'login needed');
});

test('fatto: parallel requests on the same step write one line; hostile step text stays on one line', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const step = { part: 1, week: 1, index: 2 }; // «Passo <script>…» with hostile text
  await Promise.all(Array.from({ length: 8 }, () => call('POST', '/api/fatto', { area: 'algoritmi', step, minutes: 20 }, c)));
  const lines = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 1);
  assert.match(lines[0], /\| done \| \[step: Part 1, Week 1, Passo <script>alert\(1\)<\/script>\] 20 min$/);
});

test('undo: removes only the fatto or ripassata line, gone if it is no longer there, the other lines identical', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const f = path.join(dir, 'segnalazioni.md');
  const step = { part: 1, week: 1, index: 1 };
  const g = { area: 'algoritmi', type: 'ripassata', text: 'hash map e collisioni' };
  const altre = '- 2026-11-08 10:00 | algoritmi | manca | una cosa  con spazi\nriga libera strana  \n- 2026-11-08 10:01 | algoritmi | rifare | [passo: Parte 1, Settimana 1, Array e stringhe] 45 min\n';
  fs.writeFileSync(f, altre);
  await call('POST', '/api/fatto', { area: 'algoritmi', step, minutes: 45 }, c);
  await call('POST', '/api/segnala', g, c);
  assert.strictEqual(fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length, 5);
  const r = await call('POST', '/api/annulla', { area: 'algoritmi', type: 'fatto', step }, c);
  assert.deepStrictEqual(await r.json(), { ok: true });
  const r2 = await call('POST', '/api/annulla', { area: 'algoritmi', type: 'ripassata', text: g.text }, c);
  assert.deepStrictEqual(await r2.json(), { ok: true });
  assert.strictEqual(fs.readFileSync(f, 'utf8'), altre, 'the other lines stay identical byte for byte');
  assert.deepStrictEqual(await (await call('POST', '/api/annulla', { area: 'algoritmi', type: 'fatto', step }, c)).json(), { ok: true, gone: true });
  assert.deepStrictEqual(await (await call('POST', '/api/annulla', { area: 'algoritmi', type: 'ripassata', text: g.text }, c)).json(), { ok: true, gone: true });
  assert.strictEqual(fs.readFileSync(f, 'utf8'), altre);
  // does not touch lines of another type, even if the text matches
  for (const type of ['manca', 'rifare', 'risorsa', 'altro']) assert.strictEqual((await call('POST', '/api/annulla', { area: 'algoritmi', type, step }, c)).status, 400);
  for (const b of [{ area: 'nonesiste', type: 'fatto', step }, { area: 'algoritmi', type: 'fatto' }, { area: 'algoritmi', type: 'fatto', step: { part: 9, week: 9, index: 9 } }, { area: 'algoritmi', type: 'ripassata' }, { area: 'algoritmi', type: 'ripassata', text: 5 }]) {
    assert.strictEqual((await call('POST', '/api/annulla', b, c)).status, 400, JSON.stringify(b));
  }
  assert.strictEqual((await call('POST', '/api/annulla', { area: 'algoritmi', type: 'fatto', step })).status, 401, 'login needed');
  // after the undo it can be redone with different minutes; in between the step is no longer to be checked
  await call('POST', '/api/fatto', { area: 'algoritmi', step, minutes: 45 }, c);
  await call('POST', '/api/annulla', { area: 'algoritmi', type: 'fatto', step }, c);
  assert.strictEqual((await (await call('GET', '/api/area/algoritmi', null, c)).json()).parts[0].weeks[0].steps[1].pending, undefined);
  assert.strictEqual((await (await call('POST', '/api/fatto', { area: 'algoritmi', step, minutes: 20 }, c)).json()).already, false);
  assert.match(fs.readFileSync(f, 'utf8'), /\| done \| \[step: Part 1, Week 1, Array e stringhe\] 20 min\n$/);
});

test('undo: removes a manca/rifare/risorsa/altro report, a single line, gone, other lines intact', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const f = path.join(dir, 'segnalazioni.md');
  const altre = '- 2026-11-08 10:00 | algoritmi | manca | altro testo\nriga libera  \n- 2026-11-08 10:01 | sistemi | manca | refuso\n';
  fs.writeFileSync(f, altre);
  const b = { area: 'algoritmi', type: 'manca', text: 'refuso' };
  await call('POST', '/api/segnala', b, c);
  await call('POST', '/api/segnala', b, c);
  assert.strictEqual(fs.readFileSync(f, 'utf8').split('\n').filter((l) => /\| algoritmi \| (manca|missing) \| refuso$/.test(l)).length, 2);
  assert.deepStrictEqual(await (await call('POST', '/api/annulla', b, c)).json(), { ok: true });
  assert.strictEqual(fs.readFileSync(f, 'utf8').split('\n').filter((l) => /\| algoritmi \| (manca|missing) \| refuso$/.test(l)).length, 1, 'a single line removed');
  assert.deepStrictEqual(await (await call('POST', '/api/annulla', b, c)).json(), { ok: true });
  assert.strictEqual(fs.readFileSync(f, 'utf8'), altre, 'other lines and other area intact');
  assert.deepStrictEqual(await (await call('POST', '/api/annulla', b, c)).json(), { ok: true, gone: true });
  assert.deepStrictEqual(await (await call('POST', '/api/annulla', { ...b, type: 'altro' }, c)).json(), { ok: true, gone: true });
  assert.strictEqual(fs.readFileSync(f, 'utf8'), altre);
  for (const x of [{ ...b, area: 'nonesiste' }, { ...b, text: '' }, { ...b, text: 3 }, { area: 'algoritmi', type: 'boh', text: 'refuso' }]) assert.strictEqual((await call('POST', '/api/annulla', x, c)).status, 400, JSON.stringify(x));
});

test('undo: in parallel with additions loses no lines', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const step = { part: 1, week: 1, index: 1 };
  await call('POST', '/api/fatto', { area: 'algoritmi', step, minutes: 45 }, c);
  const adds = Array.from({ length: 10 }, (_, i) => call('POST', '/api/segnala', { area: 'algoritmi', type: 'altro', text: `n${i}` }, c));
  const dels = Array.from({ length: 4 }, () => call('POST', '/api/annulla', { area: 'algoritmi', type: 'fatto', step }, c));
  await Promise.all([...adds, ...dels]);
  const lines = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 10);
  assert.ok(lines.every((l) => /\| other \|/.test(l)));
});

test('ripassata: only existing gaps, a single line, the gap moves to waiting for the tutor', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const get = async (p) => (await call('GET', p, null, c)).json();
  const before = await get('/api/lacune');
  assert.strictEqual(before.gaps.length, 2);
  const g = { area: 'algoritmi', type: 'ripassata', text: 'hash map e collisioni' };
  const ok = await call('POST', '/api/segnala', g, c);
  assert.strictEqual(ok.status, 200);
  assert.strictEqual((await ok.json()).already, false);
  assert.strictEqual((await (await call('POST', '/api/segnala', g, c)).json()).already, true, 'second tap: no double line');
  await Promise.all(Array.from({ length: 6 }, () => call('POST', '/api/segnala', g, c)));
  const file = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8');
  assert.strictEqual(file, '- 2026-11-09 12:05 | algoritmi | reviewed | [gap: hash map e collisioni]\n');
  const after = await get('/api/lacune');
  assert.deepStrictEqual(after.gaps.map((x) => x.text), ['ricorsione <script>alert(1)</script>']);
  assert.deepStrictEqual(after.waiting.map((x) => x.text), ['hash map e collisioni']);
  assert.deepStrictEqual(after.perArea, { algoritmi: 1 });
  const o = await get('/api/overview');
  assert.strictEqual(o.gapsTotal, 1);
  assert.strictEqual(o.firstGaps.length, 1);
  assert.strictEqual((await get('/api/area/algoritmi')).gaps, 1);
  const bad = [
    { area: 'algoritmi', type: 'ripassata', text: 'non esiste' }, { area: 'algoritmi', type: 'ripassata', text: 'notazione O grande' }, // closed
    { area: 'sistemi', type: 'ripassata', text: 'ricorsione <script>alert(1)</script>' }, // gap of another area
    { area: 'algoritmi', type: 'ripassata' }, { area: 'algoritmi', type: 'ripassata', text: '' }, { area: 'algoritmi', type: 'ripassata', text: 5 },
    { area: 'nonesiste', type: 'ripassata', text: 'ricorsione' }, { type: 'ripassata', text: 'ricorsione' },
  ];
  for (const b of bad) assert.strictEqual((await call('POST', '/api/segnala', b, c)).status, 400, JSON.stringify(b));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8'), file, 'rejected requests do not write');
  // hostile gap: the line stays on a single line
  const r = await call('POST', '/api/segnala', { area: 'algoritmi', type: 'ripassata', text: 'ricorsione <script>alert(1)</script>' }, c);
  assert.strictEqual(r.status, 200);
  const lines = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 2);
  assert.strictEqual((await get('/api/lacune')).gaps.length, 0);
});

test('leetcode: file missing, empty, odd fields; program steps; statistics per week', async (t) => {
  const { call, login, dir } = await start(t);
  const ck = await login();
  const get = async (p) => (await call('GET', p, null, ck)).json();
  // missing
  let lc = await get('/api/leetcode');
  assert.deepStrictEqual(lc, { updated: null, solved: [], steps: [] });
  let st = await get('/api/stats');
  assert.strictEqual(st.weeks.length, 8);
  assert.strictEqual(st.weeks[7].start, '2026-11-09', '9 Nov 2026 is a Monday');
  assert.deepStrictEqual(st.leetcode, [0, 0, 0, 0, 0, 0, 0, 0]);
  // empty and not JSON
  for (const body of ['', '   ', 'non json', '[]', 'null', '{"solved": 5}']) {
    fs.writeFileSync(path.join(dir, 'leetcode.json'), body);
    assert.deepStrictEqual((await get('/api/leetcode')).solved, [], JSON.stringify(body));
    assert.strictEqual((await call('GET', '/api/stats', null, ck)).status, 200);
  }
  // odd fields: only the right entries are valid
  const ok = (slug, date, extra = {}) => ({ slug, title: 'T ' + slug, difficulty: 'Easy', date, ...extra });
  fs.writeFileSync(path.join(dir, 'leetcode.json'), JSON.stringify({
    updated: 1794000000,
    solved: [ok('two-sum', '2026-11-10'), ok('two-sum', '2026-11-01'), ok('add-two-numbers', '2026-11-03', { difficulty: 'Brutale' }),
      ok('../etc/passwd', '2026-11-10'), ok('Bad Slug', '2026-11-10'), ok('bad-date', '2026-02-30'), ok('bad-date2', '10/11/2026'), ok('num-date', 20261110),
      { slug: 5, date: '2026-11-10' }, { slug: 'hostile', title: '<img src=x onerror=alert(1)>', difficulty: null, date: '2026-10-20' },
      { slug: 'no-title', date: '2026-10-19', title: 7 }, null, 'x', [], ok('old-one', '2025-01-01'), ok('future', '2026-11-12')],
  }));
  lc = await get('/api/leetcode');
  assert.deepStrictEqual(lc.solved.map((e) => e.slug), ['future', 'two-sum', 'add-two-numbers', 'hostile', 'no-title', 'old-one']);
  assert.strictEqual(lc.updated, 1794000000);
  assert.strictEqual(lc.solved.find((e) => e.slug === 'add-two-numbers').difficulty, null);
  assert.strictEqual(lc.solved.find((e) => e.slug === 'no-title').title, 'no-title');
  assert.strictEqual(lc.solved.find((e) => e.slug === 'two-sum').url, 'https://leetcode.com/problems/two-sum/');
  st = await get('/api/stats');
  // weeks from Monday: 21 Sep … 9 Nov; 2025 stays out, the 12 Nov entry falls in the current week
  assert.deepStrictEqual(st.leetcode, [0, 0, 0, 0, 2, 0, 1, 2]);
  // program steps: done if `[x]` or if the slug is in solved; lines without a valid slug skipped
  fs.writeFileSync(path.join(dir, 'programma', 'leetcode.md'), '# LeetCode\n\n## Parte 1: Base\n\n### Settimana 1\n- [ ] two-sum | Two Sum | Easy\n- [ ] valid-parentheses | Valid Parentheses | Easy\n- [x] merge-intervals | Merge Intervals | Medium\n- [ ] ../x | Cattivo | Hard\n- [ ] solo testo\n- [ ] median-of-two | Mediana | Impossibile\n');
  lc = await get('/api/leetcode');
  assert.deepStrictEqual(lc.steps.map((s) => [s.slug, s.done, s.difficulty]),
    [['two-sum', true, 'Easy'], ['valid-parentheses', false, 'Easy'], ['merge-intervals', true, 'Medium'], ['median-of-two', false, null]]);
  assert.strictEqual(lc.steps[1].url, 'https://leetcode.com/problems/valid-parentheses/');
  assert.strictEqual((await call('GET', '/api/leetcode')).status, 401);
});

test('notes and cards next to the step, with Obsidian links', async (t) => {
  const dir = makeFixture();
  const config = readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0', HS_OBSIDIAN_VAULT: 'Il mio vault' });
  const server = createServer({ config });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'studio', password: 'segreto' }) })).headers.get('set-cookie').split(';')[0];
  const get = async () => (await (await fetch(`${base}/api/area/algoritmi`, { headers: { cookie } })).json()).parts[0].weeks[0].steps;

  // missing folders: no error, no document
  assert.deepStrictEqual((await get()).map((s) => s.docs), [[], [], []]);
  // empty folders
  fs.mkdirSync(path.join(dir, 'Note')); fs.mkdirSync(path.join(dir, 'Schede'));
  assert.deepStrictEqual((await get()).map((s) => s.docs), [[], [], []]);

  fs.writeFileSync(path.join(dir, 'Schede', '2026-11-06 algoritmi - Array e stringhe.md'), '# Array\nConcetti chiave: indici <b>x</b>\n[[Libro]]\n');
  fs.writeFileSync(path.join(dir, 'Schede', '2026-11-06 sistemi - Array e stringhe.md'), 'altra area');
  fs.writeFileSync(path.join(dir, 'Note', 'mie "note" <img> & più.md'), 'Appunti su Array e stringhe\nsecondo rigo');
  fs.writeFileSync(path.join(dir, 'Note', 'altro.md'), 'nothing linked');
  const before = fs.readdirSync(path.join(dir, 'Note')).concat(fs.readdirSync(path.join(dir, 'Schede')));
  const docs = (await get())[1].docs;
  assert.deepStrictEqual(docs.map((d) => d.kind), ['Schede', 'Note']);
  assert.strictEqual(docs[0].title, 'Array');
  assert.match(docs[0].preview, /<b>x<\/b>/);
  assert.strictEqual(docs[0].url, 'obsidian://open?vault=Il%20mio%20vault&file=Studio%2FSchede%2F2026-11-06%20algoritmi%20-%20Array%20e%20stringhe.md');
  assert.strictEqual(docs[1].name, 'mie "note" <img> & più.md');
  assert.ok(docs[1].url.includes(encodeURIComponent('Studio/Note/mie "note" <img> & più.md')));
  assert.deepStrictEqual((await get())[0].docs, []);
  // read-only: no writes in Note/ and Schede/
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'Note')).concat(fs.readdirSync(path.join(dir, 'Schede'))), before);
});

test('without HS_OBSIDIAN_VAULT the link does not appear', async (t) => {
  const dir = makeFixture();
  fs.mkdirSync(path.join(dir, 'Note'));
  fs.writeFileSync(path.join(dir, 'Note', 'a.md'), 'Hash map');
  const config = readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'x', PORT: '0' });
  assert.strictEqual(config.obsidianVault, null);
  const server = createServer({ config });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'studio', password: 'x' }) })).headers.get('set-cookie').split(';')[0];
  const a = await (await fetch(`${base}/api/area/algoritmi`, { headers: { cookie } })).json();
  const d = a.parts[0].weeks[1].steps[0].docs;
  assert.strictEqual(d.length, 1);
  assert.strictEqual(d[0].url, null);
});

test('calendar: the week with entries and minutes done, empty if the file is missing', async (t) => {
  const { call, login, dir } = await start(t);
  assert.strictEqual((await call('GET', '/api/calendario')).status, 401);
  const c = await login();
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- algoritmi | lun,mer | 18:30 | 60\n- Sistemi | lun | 07:15 | 30\n- <b>x</b> | dom | 09:00 | 45\nriga strana\n');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-09 | algoritmi | Array | ok | 25 min\n- 2026-11-09 | sistemi | lettura | ok | 20 min\n- 2026-11-02 | algoritmi | vecchio | ok | 99 min\n');
  const r = await (await call('GET', '/api/calendario', null, c)).json();
  assert.deepStrictEqual(r.days.map((d) => d.day), ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom']);
  assert.deepStrictEqual(r.days.map((d) => d.date)[0], '2026-11-09');
  assert.strictEqual(r.days[0].today, true);
  assert.deepStrictEqual(r.days[0].items.map((e) => [e.time, e.title, e.minutes]), [['07:15', 'Sistemi', 30], ['18:30', 'Algoritmi', 60]]);
  assert.strictEqual(r.days[0].planned, 90);
  assert.strictEqual(r.days[0].done, 45);
  assert.strictEqual(r.days[1].items.length, 0);
  assert.strictEqual(r.days[6].items[0].area, null);
  assert.deepStrictEqual([r.weekPlanned, r.weekDone, r.goalMinutes], [195, 45, 420]);
  fs.writeFileSync(path.join(dir, 'calendario.md'), '\u0000 niente di valido\n');
  const e = await call('GET', '/api/calendario', null, c);
  assert.strictEqual(e.status, 200);
  const ej = await e.json();
  assert.ok(ej.days.every((d) => d.items.length === 0));
  assert.deepStrictEqual([ej.weekPlanned, ej.weekDone, ej.goalMinutes], [0, 45, 420]);
  fs.rmSync(path.join(dir, 'calendario.md'));
  assert.strictEqual((await call('GET', '/api/calendario', null, c)).status, 200);
});

test('calendar: browses the weeks with w, 400 if invalid, missing file', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const get = (w) => call('GET', `/api/calendario?w=${w}`, null, c);
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- algoritmi | lun,mer | 18:30 | 60\n');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-09 | algoritmi | Array | ok | 25 min\n- 2026-11-03 | algoritmi | Liste | ok | 40 min\n- 2026-11-05 | sistemi | x | ok | 10 min\n');
  const prev = await (await get(-1)).json();
  assert.deepStrictEqual(prev.days.map((d) => d.date), ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08']);
  assert.deepStrictEqual([prev.weekDone, prev.weekPlanned], [50, 120]);
  assert.ok(prev.days.every((d) => !d.today));
  const cur = await (await get(0)).json();
  assert.deepStrictEqual([cur.weekDone, cur.weekPlanned, cur.days[0].today], [25, 120, true]);
  const next = await (await get(1)).json();
  assert.deepStrictEqual([next.days[0].date, next.weekDone, next.weekPlanned], ['2026-11-16', 0, 120]);
  assert.strictEqual((await get(-12)).status, 200);
  for (const w of ['-13', '2', 'x', '', '1.5', '1e1', '--1']) assert.strictEqual((await get(w)).status, 400, w);
  fs.rmSync(path.join(dir, 'calendario.md'));
  const m = await (await get(-1)).json();
  assert.deepStrictEqual([m.weekDone, m.weekPlanned], [50, 0]);
});

test('goals: text present, file missing, hostile HTML', async (t) => {
  const { call, login, dir } = await start(t);
  assert.strictEqual((await call('GET', '/api/obiettivi')).status, 401);
  const c = await login();
  const miss = await call('GET', '/api/obiettivi', null, c);
  assert.strictEqual(miss.status, 200);
  assert.deepStrictEqual(await miss.json(), { text: '', blocks: [] });
  fs.writeFileSync(path.join(dir, 'obiettivi.md'), '# Obiettivi\n- imparare, 7 ore a settimana\n- <img src=x onerror=alert(1)> [x](javascript:alert(1)) [ok](https://example.com/a)\n');
  const r = await (await call('GET', '/api/obiettivi', null, c)).json();
  assert.match(r.text, /7 ore a settimana/);
  assert.ok(r.blocks.length >= 2);
  const urls = r.blocks.flatMap((b) => b.parts.map((x) => x.url).filter(Boolean));
  assert.deepStrictEqual(urls, ['https://example.com/a']);
  assert.ok(r.blocks.some((b) => b.parts.some((x) => x.text.includes('<img'))), 'the HTML stays text');
});

test('summary of last week: only numbers and valid areas', async (t) => {
  const { call, login, dir } = await start(t);
  const bin = path.join(__dirname, '..', 'bin', 'riassunto.js');
  const { execFileSync, spawnSync } = require('node:child_process');
  assert.strictEqual((await call('GET', '/api/riassunto')).status, 401);
  const r0 = await (await call('GET', '/api/riassunto', null, await login())).json();
  assert.deepStrictEqual(r0, { week: '2026-11-02', goalMinutes: 420, minutes: 45, sessions: 2, partsClosed: 1, pendingMinutes: 0, gapsOpen: 2, areas: [{ area: 'algoritmi', minutes: 45 }] });
  assert.strictEqual(JSON.parse(execFileSync(process.execPath, [bin], { env: { ...process.env, STUDIO_DIR: dir } })).week.length, 10);

  // dirty data: invalid area with minutes, upper-case name, duration in the step, impossible date, more than five areas
  for (const n of ['a1', 'a2', 'a3', 'a4']) fs.writeFileSync(path.join(dir, 'programma', n + '.md'), '# ' + n + '\n## Parte 1\n### Settimana 1\n- [ ] x\n');
  fs.appendFileSync(path.join(dir, 'progressi.md'), [
    '- 2026-11-04 | Algoritmi | Maiuscolo | ok | nessuna | 10 min', '- 2026-11-05 | constructor | x | ok | 20 min',
    '- 2026-11-06 | sistemi | Video di 20 min | ok | nessuna | 45 min', '- 2026-11-32 | algoritmi | data impossibile | ok | 99 min',
    '- 2026-11-04 | a1 | x | ok | 5 min', '- 2026-11-04 | a2 | x | ok | 15 min', '- 2026-11-04 | a3 | x | ok | 25 min', '- 2026-11-04 | a4 | x | ok | 35 min', ''].join('\n'));
  fs.appendFileSync(path.join(dir, 'verifiche.md'), [
    '', '## 2026-11-07 | algoritmi | Parte 1 | fine parte', 'Esito: superata', '', '## 2026-11-06 | sistemi | Parte 1 | fine parte', 'Esito: non ancora superata',
    '', '## 2026-11-07 | sistemi | Parte 2 | fine parte', 'Esito: parziale, superate 3 su 5', '', '## 2026-10-20 | sistemi | Parte 3 | fine parte', 'Esito: superata', ''].join('\n'));
  fs.writeFileSync(path.join(dir, 'segnalazioni.md'), '- 2026-11-06 10:00 | algoritmi | fatto | [passo: Parte 1, Settimana 1, Array] 30 min\n- 2026-10-01 10:00 | algoritmi | fatto | [passo: Parte 1, Settimana 1, Vecchio] 50 min\n');
  const r = await (await call('GET', '/api/riassunto', null, await login())).json();
  assert.deepStrictEqual(r, { week: '2026-11-02', goalMinutes: 420, minutes: 200, sessions: 9, partsClosed: 1, pendingMinutes: 30, gapsOpen: 2,
    areas: [{ area: 'algoritmi', minutes: 55 }, { area: 'sistemi', minutes: 45 }, { area: 'a4', minutes: 35 }, { area: 'a3', minutes: 25 }, { area: 'a2', minutes: 15 }] });
  assert.strictEqual((await call('GET', '/api/stats', null, await login())).status, 200);

  // without the folder or progressi.md: non-zero exit, no summary of zeros
  const run = (env) => spawnSync(process.execPath, [bin], { env, encoding: 'utf8' });
  assert.strictEqual(run({ PATH: process.env.PATH }).status, 2);
  assert.strictEqual(run({ PATH: process.env.PATH, STUDIO_DIR: path.join(dir, 'manca') }).status, 1);
  fs.rmSync(path.join(dir, 'progressi.md'));
  const miss = run({ PATH: process.env.PATH, STUDIO_DIR: dir });
  assert.strictEqual(miss.status, 1);
  assert.strictEqual(miss.stdout, '');
});

test('statistics: forecast of the area end from the pace of the last 4 weeks', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  fs.writeFileSync(path.join(dir, 'programma', 'algoritmi.md'), '## Parte 1: A\n### Settimana 1\n- [x] fatto (risorsa: [R](https://e.com), 5 h)\n- [ ] uno (risorsa: [R](https://e.com), 1 h)\n- [ ] due (risorsa: Libro, 1h30)\n- [ ] tre\n');
  fs.writeFileSync(path.join(dir, 'programma', 'sistemi.md'), '## Parte 1: A\n### Settimana 1\n- [ ] uno (risorsa: Libro, 30 min)\n');
  fs.writeFileSync(path.join(dir, 'programma', 'strana.md'), '## Parte 1: A\n### Settimana 1\n- [x] fatto\n');
  // fixed test date: 2026-11-12, current week from 9 Nov; last 4 weeks from 19 Oct
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-10 | algoritmi | a | ok | 60 min\n- 2026-11-03 | algoritmi | a | ok | 60 min\n- 2026-10-20 | algoritmi | a | ok | 40 min\n- 2026-10-12 | algoritmi | a | ok | 500 min\n- 2026-10-12 | sistemi | a | ok | 500 min\n');
  const st = await (await call('GET', '/api/stats', null, c)).json();
  const algo = st.areas.find((a) => a.area === 'algoritmi');
  assert.strictEqual(algo.minutesLeft, 60 + 90 + 30, 'step without estimate: 30 nominal minutes');
  assert.strictEqual(algo.paceWeek, 40, '(60+60+40+0)/4');
  assert.strictEqual(algo.weeksLeft, 5, '180 / 40 rounded up');
  const sis = st.areas.find((a) => a.area === 'sistemi');
  assert.deepStrictEqual([sis.minutesLeft, sis.paceWeek, sis.weeksLeft], [30, 0, null], 'pace 0: no estimate');
  const done = st.areas.find((a) => a.area === 'strana');
  assert.strictEqual(done.minutesLeft, 0);
});

test('search: groups, accents, minimum and maximum, read-only', async (t) => {
  const { call, login, dir } = await start(t);
  assert.strictEqual((await call('GET', '/api/cerca?q=hash')).status, 401);
  const cookie = await login();
  const get = (q) => call('GET', `/api/cerca?q=${encodeURIComponent(q)}`, null, cookie);
  assert.strictEqual((await get('a')).status, 400);
  assert.strictEqual((await get(' a ')).status, 400);
  assert.strictEqual((await get('x'.repeat(81))).status, 400);
  assert.strictEqual((await call('GET', '/api/cerca', null, cookie)).status, 400);
  assert.strictEqual((await get('--')).status, 400);
  fs.mkdirSync(path.join(dir, 'Note')); fs.mkdirSync(path.join(dir, 'Schede'));
  fs.writeFileSync(path.join(dir, 'Note', 'Città.md'), '# Città <b>x</b>\nla HASH map è utile');
  fs.writeFileSync(path.join(dir, 'Schede', '2026-11-06 algoritmi - Hash map.md'), '# Scheda\nconcetti');
  const before = [fs.readdirSync(path.join(dir, 'Note')), fs.readdirSync(path.join(dir, 'Schede')), fs.readFileSync(path.join(dir, 'verifiche.md'), 'utf8')];
  const r = await (await get('HASH Map')).json();
  assert.deepStrictEqual(r.passi.map((p) => [p.area, p.part, p.week, p.text]), [['algoritmi', 1, 2, 'Hash map']]);
  assert.deepStrictEqual(r.lacune.map((g) => g.text), ['hash map e collisioni']);
  assert.deepStrictEqual(r.note.map((n) => n.name), ['Città.md']);
  assert.deepStrictEqual(r.schede.map((n) => n.name), ['2026-11-06 algoritmi - Hash map.md']);
  assert.strictEqual(r.note[0].title, 'Città <b>x</b>');
  assert.deepStrictEqual(r.sessioni, []);
  assert.deepStrictEqual(r.verifiche.map((v) => [v.date, v.area, v.part, v.label, v.text]), [['2026-11-08', 'algoritmi', 'Parte 1', 'Gap', 'hash map e collisioni']]);
  fs.appendFileSync(path.join(dir, 'progressi.md'), '- 2026-11-12 | algoritmi | Hash map: collisioni | ok | nessuna | 30 min\n- 2026-11-13 | algoritmi | Hash map <b>x</b> | 6/10\nriga raw hash map\n');
  const s2 = await (await get('hash map')).json();
  assert.deepStrictEqual(s2.sessioni.map((x) => [x.date, x.area, x.step, x.outcome]), [['2026-11-13', 'algoritmi', 'Hash map <b>x</b>', '6/10'], ['2026-11-12', 'algoritmi', 'Hash map: collisioni', 'ok']]);
  fs.renameSync(path.join(dir, 'progressi.md'), path.join(dir, 'p.bak')); fs.renameSync(path.join(dir, 'verifiche.md'), path.join(dir, 'v.bak'));
  const s3 = await (await get('hash map')).json();
  assert.deepStrictEqual([s3.sessioni, s3.verifiche], [[], []]);
  fs.renameSync(path.join(dir, 'p.bak'), path.join(dir, 'progressi.md')); fs.renameSync(path.join(dir, 'v.bak'), path.join(dir, 'verifiche.md'));
  assert.deepStrictEqual((await (await get('citta')).json()).note.map((n) => n.name), ['Città.md']);
  const none = await (await get('zzzzqq')).json();
  assert.deepStrictEqual(none, { passi: [], lacune: [], note: [], schede: [], sessioni: [], verifiche: [] });
  // closed gap does not appear; at most 30 per group
  assert.deepStrictEqual((await (await get('notazione')).json()).lacune, []);
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(dir, 'Note', `n${i}.md`), 'parola comune');
  assert.strictEqual((await (await get('comune')).json()).note.length, 30);
  assert.deepStrictEqual([fs.readdirSync(path.join(dir, 'Schede')), fs.readFileSync(path.join(dir, 'verifiche.md'), 'utf8')], [before[1], before[2]]);
});

test('server.js: no /api/… path declared twice in api()', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const seen = new Map();
  for (const m of src.matchAll(/(?:req\.method === '(\w+)' && )?p === '(\/api\/[^']*)'/g)) {
    const key = `${m[1] || 'GET'} ${m[2]}`;
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  const dup = [...seen].filter(([, n]) => n > 1).map(([k]) => k);
  assert.deepStrictEqual(dup, []);
});

test('area: one goal line, the rest apart; next step after those to be checked; step note', async (t) => {
  const dir = makeFixture();
  const config = readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0', HS_OBSIDIAN_VAULT: 'Il mio vault' });
  const server = createServer({ config, now: () => new Date(2026, 10, 9, 12, 5).getTime() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'studio', password: 'segreto' }) })).headers.get('set-cookie').split(';')[0];
  const get = async (p) => (await fetch(base + p, { headers: { cookie } })).json();
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  const sis = await get('/api/area/sistemi');
  assert.strictEqual(sis.intro, 'Capire le reti <i>x</i>');
  assert.deepStrictEqual(sis.introMore, ['Metodo: un capitolo alla volta.', 'Ritmo: due sessioni a settimana.']);
  assert.deepStrictEqual([sis.next, sis.done, sis.total, sis.pending, sis.minutesLeft], [null, 1, 1, 0, 0]);

  let a = await get('/api/area/algoritmi');
  assert.match(a.intro, /^Obiettivo: imparare gli algoritmi.*problemi da colloquio\.$/, 'whole, without cuts');
  assert.deepStrictEqual(a.introMore, []);
  assert.strictEqual(a.minutesLeft, 180 + 60 + 60 + 30);
  assert.deepStrictEqual([a.next.part, a.next.week, a.next.index], [1, 1, 1]);
  const note = a.parts[0].weeks[0].steps[1].note;
  assert.deepStrictEqual(note, { path: 'Studio/Note/algoritmi/Array e stringhe.md', exists: false,
    openUrl: 'obsidian://open?vault=Il%20mio%20vault&file=Studio%2FNote%2Falgoritmi%2FArray%20e%20stringhe',
    newUrl: 'obsidian://new?vault=Il%20mio%20vault&file=Studio%2FNote%2Falgoritmi%2FArray%20e%20stringhe&content=' + encodeURIComponent('# Array e stringhe\n\n## What I understood\n\n## Doubts\n\n## To review\n') });
  const evil = a.parts[0].weeks[0].steps[2].note.path;
  assert.doesNotMatch(evil.slice('Studio/Note/algoritmi/'.length, -3), /[\\/:*?"<>|#^[\]]/);
  assert.deepStrictEqual((await get('/api/overview')).areas[0].next.note, note, 'the note of today\'s step reaches «Today» too');

  // the note exists (written by the owner in Obsidian): it opens, it is not recreated; it does not appear twice among the step's documents
  fs.mkdirSync(path.join(dir, 'Note', 'algoritmi'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Note', 'algoritmi', 'Array e stringhe.md'), '# Array e stringhe\n\n## Cosa ho capito\nindici\n');
  fs.writeFileSync(path.join(dir, 'Note', 'algoritmi', 'Altra.md'), 'cita Array e stringhe qui');
  a = await get('/api/area/algoritmi');
  assert.strictEqual(a.parts[0].weeks[0].steps[1].note.exists, true);
  assert.deepStrictEqual(a.parts[0].weeks[0].steps[1].docs.map((d) => d.name), ['algoritmi/Altra.md']);
  assert.strictEqual((await get('/api/cerca?q=indici')).note.length, 1, 'step notes are found with Search');
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'Note', 'algoritmi')).sort(), ['Altra.md', 'Array e stringhe.md'], 'the app does not write in Note/');

  // after «Done» the next step is the following one; the marked step stays to be checked
  assert.strictEqual((await post('/api/fatto', { area: 'algoritmi', step: { part: 1, week: 1, index: 1 }, minutes: 45 })).status, 200);
  a = await get('/api/area/algoritmi');
  assert.deepStrictEqual([a.next.index, a.pending, a.done], [2, 1, 1]);
  assert.strictEqual(a.parts[0].weeks[0].steps[1].pending, 45);
  assert.strictEqual((await get('/api/overview')).areas[0].next.index, 2);
  // all steps marked: no next step, but the area does not count as completed
  for (const [week, index] of [[1, 2], [2, 0], [2, 1]]) assert.strictEqual((await post('/api/fatto', { area: 'algoritmi', step: { part: 1, week, index }, minutes: 10 })).status, 200);
  a = await get('/api/area/algoritmi');
  assert.deepStrictEqual([a.next, a.pending, a.done, a.total], [null, 4, 1, 5]);
});

test('without the vault name the note has only the path', async (t) => {
  const { call, login } = await start(t);
  const a = await (await call('GET', '/api/area/algoritmi', null, await login())).json();
  assert.deepStrictEqual(a.parts[0].weeks[0].steps[1].note, { path: 'Studio/Note/algoritmi/Array e stringhe.md', exists: false, openUrl: null, newUrl: null });
});

test('STUDIO_GOAL_HOURS: Today, Statistics and summary use the value; invalid = 420', async (t) => {
  for (const [v, want] of [['5', 300], ['abc', 420], ['99', 420], [undefined, 420]]) {
    const dir = makeFixture();
    const env = { STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0' };
    if (v !== undefined) env.STUDIO_GOAL_HOURS = v;
    const data = require('../lib/data').createData(dir, () => new Date(2026, 10, 9, 12, 5).getTime(), { goalMinutes: readConfig(env).goalMinutes });
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    assert.strictEqual((await data.overview()).week.goalMinutes, want);
    assert.strictEqual((await data.stats()).goalMinutes, want);
    assert.strictEqual((await data.riassunto()).goalMinutes, want);
  }
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(!/7 ore|7 h\b/.test(src), 'no fixed «7 hours» in the interface');
});

test('overview: cards to reread from the file names, read-only', async (t) => {
  const dir = makeFixture();
  const server = createServer({ config: readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0', HS_OBSIDIAN_VAULT: 'V' }), now: () => new Date(2026, 10, 9, 12, 5).getTime() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'studio', password: 'segreto' }) })).headers.get('set-cookie').split(';')[0];
  const ov = async () => (await (await fetch(`${base}/api/overview`, { headers: { cookie } })).json()).schedeDaRileggere;
  assert.deepStrictEqual(await ov(), []); // without Schede/
  fs.mkdirSync(path.join(dir, 'Schede'));
  assert.deepStrictEqual(await ov(), []);
  for (const [d, n] of [['2026-11-08', 'uno'], ['2026-11-06', 'tre'], ['2026-11-01', 'otto'], ['2026-10-10', 'trenta'], ['2026-11-09', 'oggi']]) fs.writeFileSync(path.join(dir, 'Schede', `${d} algoritmi - ${n}.md`), `# Scheda <b>${n}</b>\ntesto`);
  fs.writeFileSync(path.join(dir, 'Schede', 'senza data.md'), 'x');
  const before = fs.readdirSync(path.join(dir, 'Schede')).sort();
  const list = await ov();
  assert.deepStrictEqual(list.map((c) => [c.title, c.milestone]), [['Scheda <b>uno</b>', 1], ['Scheda <b>tre</b>', 3], ['Scheda <b>otto</b>', 7], ['Scheda <b>trenta</b>', 21]].slice(0, 4));
  assert.ok(list[0].url.startsWith('obsidian://open?vault=V&file=Studio%2FSchede%2F'));
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'Schede')).sort(), before);
});

test('today: yesterday not studied (missedYesterday), read-only', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const get = async () => (await (await call('GET', '/api/overview', null, c)).json()).missedYesterday;
  assert.strictEqual(await get(), null, 'without a calendar');
  // 2026-11-09 is a Monday: yesterday is Sunday (2026-11-08)
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- Algoritmi | dom | 19:00 | 45\n- sistemi | lun | 08:00 | 30\n');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-07 | algoritmi | Array | ok | 45 min\n');
  fs.writeFileSync(path.join(dir, 'segnalazioni.md'), '');
  assert.deepStrictEqual(await get(), { area: 'algoritmi', minutes: 45 });
  fs.writeFileSync(path.join(dir, 'segnalazioni.md'), '- 2026-11-08 20:00 | algoritmi | fatto | [passo: Parte 1, Settimana 1, Array] 40 min\n');
  assert.strictEqual(await get(), null, 'the pending fatto line counts');
  fs.writeFileSync(path.join(dir, 'segnalazioni.md'), '');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-08 | algoritmi | Array | ok | 20 min\n');
  assert.strictEqual(await get(), null, 'study recorded for that area');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '');
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- Algoritmi | sab | 19:00 | 45\n');
  assert.strictEqual(await get(), null, 'rest yesterday');
});

test('statistics: actual against estimated time per area', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  fs.writeFileSync(path.join(dir, 'programma', 'algoritmi.md'), '## Parte 1: A\n### Settimana 1\n- [ ] lungo (risorsa: Libro, 1 h)\n- [ ] corto (risorsa: Libro, 60 min)\n- [ ] senza stima\n- [ ] giusto (risorsa: Libro, 30 min)\n');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-10 | algoritmi | lungo | ok | 90 min\n- 2026-11-10 | algoritmi | corto | ok | 30 min\n- 2026-11-10 | algoritmi | senza stima | ok | 90 min\n- 2026-11-10 | algoritmi | altro nome | ok | 90 min\n- 2026-11-11 | algoritmi | giusto | ok | 30 min\n- 2026-11-11 | sistemi | lungo | ok | 30 min\n');
  const st = await (await call('GET', '/api/stats', null, c)).json();
  const algo = st.areas.find((a) => a.area === 'algoritmi');
  assert.strictEqual(algo.compared, 3);
  assert.strictEqual(algo.ratio, 150 / 150);
  const sis = st.areas.find((a) => a.area === 'sistemi');
  assert.deepStrictEqual([sis.compared, sis.ratio], [0, null]);
});

test('last session: impossible and future dates and free lines ignored; without lines null', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const ov = async () => (await call('GET', '/api/overview', null, c)).json();
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-04 | algoritmi | A | ok | nessuna | 20 min\n- 2026-02-31 | sistemi | B | ok\n- 2026-11-12 | sistemi | futura | ok\nriga libera 2026-11-08\n');
  assert.deepStrictEqual((await ov()).lastSession, { date: '2026-11-04', area: 'algoritmi', days: 5 });
  fs.writeFileSync(path.join(dir, 'progressi.md'), 'solo testo\n- 2026-11-12 | sistemi | futura | ok\n');
  assert.strictEqual((await ov()).lastSession, null);
  fs.rmSync(path.join(dir, 'progressi.md'));
  assert.strictEqual((await ov()).lastSession, null);
});

test('GET /api/schede: list from the most recent, readable area, read-only', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const get = async () => (await call('GET', '/api/schede', null, c)).json();
  assert.deepStrictEqual((await get()).schede, [], 'without Schede/');
  fs.mkdirSync(path.join(dir, 'Schede'));
  assert.deepStrictEqual((await get()).schede, [], 'empty folder');
  for (const [d, a, n] of [['2026-11-01', 'algoritmi', 'uno'], ['2026-11-08', 'Sistemi', 'due'], ['2026-11-05', 'Altro tema', 'tre']]) fs.writeFileSync(path.join(dir, 'Schede', `${d} ${a} - ${n}.md`), `# Scheda <b>${n}</b>\ntesto ${n}`);
  fs.writeFileSync(path.join(dir, 'Schede', 'senza data.md'), 'x');
  const before = fs.readdirSync(path.join(dir, 'Schede')).sort();
  const { schede } = await get();
  assert.deepStrictEqual(schede.map((s) => [s.date, s.step, s.title, s.preview]), [['2026-11-08', 'due', 'Scheda <b>due</b>', 'testo due'], ['2026-11-05', 'tre', 'Scheda <b>tre</b>', 'testo tre'], ['2026-11-01', 'uno', 'Scheda <b>uno</b>', 'testo uno']]);
  assert.strictEqual(schede[1].area, 'Altro tema');
  assert.strictEqual(schede[0].url, null, 'without vault no link');
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'Schede')).sort(), before);
  assert.strictEqual((await call('GET', '/api/schede', null, null)).status, 401);
});

test('GET /api/schede/<name>: whole text safe, 404 outside Schede/, over 1 MB not read', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const get = (n) => call('GET', `/api/schede/${n}`, null, c);
  fs.mkdirSync(path.join(dir, 'Schede'));
  fs.writeFileSync(path.join(dir, 'Schede', '2026-11-08 Sistemi - due.md'), '---\nx: 1\n---\n# Scheda <b>due</b>\n- punto [[altra]]\n- [ok](https://a.it/x) [no](javascript:alert(1))\n<script>alert(1)</script>\n');
  fs.writeFileSync(path.join(dir, 'Schede', '2026-11-09 Sistemi - grande.md'), '# G\n' + 'x'.repeat(1024 * 1024 + 10));
  fs.writeFileSync(path.join(dir, 'segreto.md'), 'segreto');
  const r = await get(encodeURIComponent('2026-11-08 Sistemi - due.md'));
  assert.strictEqual(r.status, 200);
  const j = await r.json();
  assert.deepStrictEqual([j.name, j.date, j.step, j.title], ['2026-11-08 Sistemi - due.md', '2026-11-08', 'due', 'Scheda <b>due</b>']);
  const all = JSON.stringify(j.blocks);
  assert.ok(all.includes('[[altra]]') && all.includes('<script>'), 'plain text');
  assert.ok(!all.includes('javascript:alert') || !j.blocks.some((b) => b.parts.some((x) => x.url && x.url.startsWith('javascript'))), 'no javascript: link');
  assert.ok(j.blocks.some((b) => b.parts.some((x) => x.url === 'https://a.it/x')));
  assert.deepStrictEqual(j.questions, [], 'without a Domande section no question');
  fs.writeFileSync(path.join(dir, 'Schede', '2026-11-07 Sistemi - tre.md'), '# T\ntesto\n## Domande di ripasso\n- Perché <b>x</b>?\n- Come y?\n');
  const q = await (await get(encodeURIComponent('2026-11-07 Sistemi - tre.md'))).json();
  assert.deepStrictEqual(q.questions, ['Perché <b>x</b>?', 'Come y?']);
  assert.ok(q.milestone === null || Number.isInteger(q.milestone));
  const big = await (await get(encodeURIComponent('2026-11-09 Sistemi - grande.md'))).json();
  assert.strictEqual(big.tooBig, true);
  assert.deepStrictEqual(big.blocks, []);
  for (const n of ['nessuna', '..%2Fsegreto.md', '..%2Fsegreto', '%2e%2e%2fsegreto.md', '2026-11-08%20Sistemi%20-%20due.md%2F..%2F..%2Fsegreto.md', '%00', '%E0%A4%A', 'senza%20data.md']) assert.strictEqual((await get(n)).status, 404, n);
  assert.strictEqual((await call('GET', '/api/schede/x', null, null)).status, 401);
});

test('overview: weekPace, minutes per day until Sunday', async (t) => {
  const dir = makeFixture();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  // November 2026: the 9th is a Monday, the 13th a Friday, the 15th a Sunday
  const pace = async (day) => (await require('../lib/data').createData(dir, () => new Date(2026, 10, day, 12, 5).getTime()).overview()).weekPace;
  fs.rmSync(path.join(dir, 'calendario.md'), { force: true });
  write('progressi.md', '- 2026-11-09 | algoritmi | a | ok | nessuna | 270 min\n');
  assert.deepStrictEqual(await pace(13), { missing: 150, days: 3, perDay: 50 }, 'without a calendar all days count');
  assert.deepStrictEqual(await pace(9), { missing: 150, days: 7, perDay: 25 }, 'rounded up to 5 min');
  assert.deepStrictEqual(await pace(15), { missing: 150, days: 1, perDay: 150 });
  write('calendario.md', '- algoritmi | ven,dom | 09:00 | 60\n- sistemi | lun | 10:00 | 30\n');
  assert.deepStrictEqual(await pace(13), { missing: 150, days: 2, perDay: 75 }, 'rest Saturday');
  write('calendario.md', '- algoritmi | lun,ven | 09:00 | 60\n');
  assert.deepStrictEqual(await pace(15), { missing: 150, days: 0, perDay: null }, 'rest Sunday: out of reach');
  write('progressi.md', '- 2026-11-09 | algoritmi | a | ok | nessuna | 420 min\n');
  assert.strictEqual(await pace(13), null, 'obiettivo raggiunto');
});

test('overview: the JSON of /api/overview on the fixture does not change', async (t) => {
  const { call, login, dir } = await start(t);
  const fixed = new Date(2026, 10, 7, 9, 0).getTime() / 1000; // fixed mtimes: dataAge does not depend on the real clock
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else fs.utimesSync(f, fixed, fixed); } };
  walk(dir);
  const ov = await (await call('GET', '/api/overview', null, await login())).json();
  const file = path.join(__dirname, 'overview.snapshot.json');
  if (process.env.UPDATE_SNAPSHOT) fs.writeFileSync(file, JSON.stringify(ov, null, 2) + '\n');
  assert.deepStrictEqual(ov, JSON.parse(fs.readFileSync(file, 'utf8')));
});

test('statistics: areaLoad, hours per area against the calendar (4 weeks)', async (t) => {
  const { call, login, dir } = await start(t); // today is Mon 2026-11-09
  const c = await login();
  const load = async () => (await (await call('GET', '/api/stats', null, c)).json()).areaLoad;
  fs.writeFileSync(path.join(dir, 'progressi.md'), [
    '- 2026-11-09 | algoritmi | a | ok | 60 min', '- 2026-10-20 | algoritmi | a | ok | 30 min', '- 2026-10-19 | sistemi | a | ok | 40 min',
    '- 2026-10-05 | sistemi | a | ok | 99 min', ''].join('\n')); // the last one is outside the 4 weeks
  fs.writeFileSync(path.join(dir, 'segnalazioni.md'), '- 2026-11-09 12:00 | sistemi | fatto | [passo: Parte 1, Settimana 1, x] 50 min\n');
  fs.rmSync(path.join(dir, 'calendario.md'), { force: true });
  assert.deepStrictEqual(await load(), [{ area: 'algoritmi', done: 90, planned: 0 }, { area: 'sistemi', done: 40, planned: 0 }], 'without calendar: planned 0, pending `fatto` does not count');
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- algoritmi | lun,mar | 09:00 | 60\n- sistemi | gio | 10:00 | 30\n- inventata | lun | 11:00 | 30\n');
  assert.deepStrictEqual(await load(), [{ area: 'algoritmi', done: 90, planned: 480 }, { area: 'sistemi', done: 40, planned: 120 }]);
  fs.writeFileSync(path.join(dir, 'calendario.md'), '<script>fuori formato\n');
  assert.deepStrictEqual((await load()).map((e) => e.planned), [0, 0]);
});

test('overview: dataAge from the most recent modification date, without reading or writing', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const now = new Date(2026, 10, 9, 12, 5).getTime();
  const set = (rel, days) => { const s = (now - days * 86400000 - 3600000) / 1000; fs.utimesSync(path.join(dir, rel), s, s); };
  const age = async () => (await (await call('GET', '/api/overview', null, c)).json()).dataAge;
  const all = ['progressi.md', 'verifiche.md', 'feedback.md'].filter((f) => fs.existsSync(path.join(dir, f)));
  for (const f of all) set(f, 10);
  for (const f of fs.readdirSync(path.join(dir, 'programma'))) set(`programma/${f}`, 10);
  assert.deepStrictEqual(await age(), { days: 10, file: (await age()).file });
  // «Done» with stale tutor files: segnalazioni.md is written by the app and does not count
  const step = { part: 1, week: 1, index: 1 };
  assert.strictEqual((await call('POST', '/api/fatto', { area: 'algoritmi', step, minutes: 45 }, c)).status, 200);
  set('segnalazioni.md', 0);
  assert.strictEqual((await age()).days, 10);
  fs.writeFileSync(path.join(dir, 'feedback.md'), '# Note\n');
  set('feedback.md', 1);
  assert.deepStrictEqual(await age(), { days: 1, file: 'feedback.md' });
  set('feedback.md', 10);
  const before = fs.readdirSync(dir).sort().join();
  const prog = `programma/${fs.readdirSync(path.join(dir, 'programma'))[0]}`;
  set(prog, 2);
  assert.deepStrictEqual(await age(), { days: 2, file: prog });
  set(prog, 0);
  assert.strictEqual((await age()).days, 0);
  assert.strictEqual(fs.readdirSync(dir).sort().join(), before, 'nothing written in STUDIO_DIR');
  fs.rmSync(path.join(dir, 'programma'), { recursive: true });
  for (const f of ['progressi.md', 'verifiche.md', 'feedback.md']) fs.rmSync(path.join(dir, f), { force: true });
  assert.strictEqual(await age(), null, 'no tutor file: null, even with segnalazioni.md');
});

test('fatto with effort: extended line, invalid value 400, no duplicates, undo', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const f = path.join(dir, 'segnalazioni.md');
  const step = { part: 1, week: 1, index: 1 };
  const post = (effort) => call('POST', '/api/fatto', { area: 'algoritmi', step, minutes: 45, effort }, c);
  for (const effort of ['', 'boh', 'Difficile', null, 1, ['facile'], 'facile\n- x']) assert.strictEqual((await post(effort)).status, 400, JSON.stringify(effort));
  assert.strictEqual(fs.existsSync(f), false, 'no line');
  assert.strictEqual((await (await post('difficile')).json()).already, false);
  const line = '- 2026-11-09 12:05 | algoritmi | done | [step: Part 1, Week 1, Array e stringhe] 45 min | hard\n';
  assert.strictEqual(fs.readFileSync(f, 'utf8'), line);
  for (const effort of ['difficile', 'facile', undefined]) assert.strictEqual((await (await post(effort)).json()).already, true);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), line);
  const a = await (await call('GET', '/api/area/algoritmi', null, c)).json();
  assert.strictEqual(a.parts[0].weeks[0].steps[1].pending, 45);
  assert.strictEqual(a.parts[0].weeks[0].steps[1].pendingEffort, 'difficile');
  assert.deepStrictEqual(await (await call('POST', '/api/annulla', { area: 'algoritmi', type: 'fatto', step }, c)).json(), { ok: true });
  assert.strictEqual(fs.readFileSync(f, 'utf8').trim(), '');
});

// Symbolic links: others may write to the data folder, so nothing that leads out of it is followed.
function outside(t) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-fuori-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  return out;
}

test('segnalazioni.md link to an external file: error and no content copied', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const secret = path.join(outside(t), 'password');
  fs.writeFileSync(secret, '- 2026-11-09 10:00 · algoritmi · ripassata · segreto\n');
  const before = fs.readFileSync(secret, 'utf8');
  const file = path.join(dir, 'segnalazioni.md');
  fs.rmSync(file, { force: true });
  fs.symlinkSync(secret, file);
  assert.strictEqual((await call('POST', '/api/segnala', { area: 'algoritmi', type: 'altro', text: 'x' }, c)).status, 500);
  assert.strictEqual((await call('POST', '/api/fatto', { area: 'algoritmi', step: { part: 1, week: 1, index: 1 }, minutes: 30 }, c)).status, 500);
  const data = createData(dir);
  await assert.rejects(data.removeReport(() => true), /outside STUDIO_DIR/);
  assert.deepStrictEqual((await data.feedback()).open, []);
  assert.strictEqual(fs.lstatSync(file).isSymbolicLink(), true);
  assert.strictEqual(fs.readFileSync(secret, 'utf8'), before);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
});

test('link with the temporary file name: the pointed file does not change', async (t) => {
  const { dir } = await start(t);
  const target = path.join(outside(t), 'altro');
  fs.writeFileSync(target, 'intatto\n');
  fs.symlinkSync(target, path.join(dir, `.segnalazioni.md.${process.pid}.tmp`));
  const data = createData(dir);
  await data.appendReport({ area: 'algoritmi', type: 'altro', text: 'x' });
  assert.strictEqual(await data.removeReport((r) => r.text === 'x'), true);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'intatto\n');
  assert.strictEqual(fs.lstatSync(path.join(dir, 'segnalazioni.md')).isFile(), true);
});

test('external links in programma/, Schede/, Note/ and progressi.md: like missing files', async (t) => {
  const { dir } = await start(t);
  const out = outside(t);
  fs.writeFileSync(path.join(out, 'fuori.md'), '# Fuori\n\n## Parte 1: X\n\n### Settimana 1\n\n- [ ] segretissimo\n');
  fs.writeFileSync(path.join(out, '2026-11-01 algoritmi - segretissimo.md'), '# segretissimo\n');
  fs.writeFileSync(path.join(out, 'progressi.md'), '- 2026-11-09 · algoritmi · segretissimo · 90 min\n');
  const link = (target, ...rel) => {
    const p = path.join(dir, ...rel);
    fs.rmSync(p, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.symlinkSync(target, p);
  };
  const data = createData(dir, () => new Date(2026, 10, 9, 12, 5).getTime());
  link(path.join(out, 'fuori.md'), 'programma', 'fuori.md');
  link(path.join(out, 'progressi.md'), 'progressi.md');
  link(out, 'Schede');
  link(out, 'Note', 'algoritmi');
  assert.ok(!(await data.areas()).includes('fuori'));
  assert.deepStrictEqual((await data.progress()).rows, []);
  assert.deepStrictEqual(await data.schede(), []);
  assert.strictEqual(await data.scheda('2026-11-01 algoritmi - segretissimo.md'), null);
  const found = await data.search('segretissimo');
  assert.deepStrictEqual([found.passi, found.sessioni, found.note, found.schede], [[], [], [], []]);
  await assert.rejects(data.riassunto(), /outside STUDIO_DIR/);
  link(out, 'Note');
  link(out, 'programma');
  assert.deepStrictEqual((await data.search('segretissimo')).note, []);
  assert.deepStrictEqual(await data.areas(), []);
});

test('STUDIO_DIR that is a link and links staying inside: everything works', async (t) => {
  const { dir } = await start(t);
  const alias = path.join(outside(t), 'studio');
  fs.symlinkSync(dir, alias);
  fs.renameSync(path.join(dir, 'progressi.md'), path.join(dir, 'vero.md'));
  fs.symlinkSync('vero.md', path.join(dir, 'progressi.md'));
  const data = createData(alias);
  assert.deepStrictEqual(await data.areas(), ['algoritmi', 'sistemi']);
  assert.strictEqual((await data.progress()).rows.length, 6);
  await data.appendReport({ area: 'algoritmi', type: 'altro', text: 'x' });
  assert.ok((await data.feedback()).open.some((r) => r.text === 'x'));
});

test('cards beyond the limit: the 300 most recent remain, files without a date do not count', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const get = async (p) => (await call('GET', p, null, c)).json();
  fs.mkdirSync(path.join(dir, 'Schede'));
  const names = Array.from({ length: 305 }, (_, i) => `${new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10)} algoritmi - passo ${i}.md`);
  for (const n of names) fs.writeFileSync(path.join(dir, 'Schede', n), '# S\ncomunissimo');
  // sorted by name, these would be both before and after the dated ones
  for (const n of ['0 appunti.md', 'zz appunti.md']) fs.writeFileSync(path.join(dir, 'Schede', n), 'comunissimo');
  const newest = names[304];
  const { schede } = await get('/api/schede');
  assert.deepStrictEqual(schede.map((s) => s.name), names.slice(5).reverse());
  const one = await call('GET', `/api/schede/${encodeURIComponent(newest)}`, null, c);
  assert.strictEqual(one.status, 200);
  assert.strictEqual((await get('/api/cerca?q=comunissimo')).schede[0].name, newest, 'even with more than 30 results');
});

test('notices of whoever hosts the app: STUDIO_NOTICES_FILE in /api/overview, untrusted data, short cache', async (t) => {
  const dir = makeFixture();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-notices-'));
  const file = path.join(tmp, 'notices.json');
  let clock = new Date(2026, 10, 9, 12, 5).getTime();
  const server = createServer({ config: readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', STUDIO_NOTICES_FILE: file }), now: () => clock });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(tmp, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'studio', password: 'segreto' }) })).headers.get('set-cookie').split(';')[0];
  const get = async () => { clock += 60000; return (await (await fetch(`${base}/api/overview`, { headers: { cookie } })).json()).notices; };
  const write = (v) => fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v));
  const n = (id, extra) => ({ id, text: `Avviso ${id}`, since: '2026-11-09T09:30Z', ...extra });

  assert.deepStrictEqual(await get(), [], 'missing file');
  write({ notices: [n('a')] });
  assert.deepStrictEqual(await get(), [n('a')]);
  write({ notices: [n('b')] });
  clock += 1000; // one second after the last read: the cache applies
  assert.deepStrictEqual((await (await fetch(`${base}/api/overview`, { headers: { cookie } })).json()).notices, [n('a')]);
  assert.deepStrictEqual(await get(), [n('b')]);
  for (const bad of ['{rotto', 'null', '[]', '{"notices":"x"}', JSON.stringify({ notices: [n('a')], x: 'y'.repeat(70000) })]) {
    write(bad);
    assert.deepStrictEqual(await get(), [], bad.slice(0, 30));
  }
  write({ notices: [null, 'x', n(''), n(1), n('s', { since: '2026-02-30T10:00Z' }), n('t', { since: 'ieri' }), n('v', { text: '  ' }), ...[1, 2, 3, 4, 5, 6, 7].map((i) => n(`ok${i}`))] });
  assert.deepStrictEqual((await get()).map((x) => x.id), ['ok1', 'ok2', 'ok3', 'ok4', 'ok5'], 'invalid entries discarded, at most 5');
  write({ notices: [n('lungo', { text: 'è'.repeat(400), extra: 'no' })] });
  assert.deepStrictEqual(await get(), [n('lungo', { text: `${'è'.repeat(299)}…` })]);
  write({ notices: [n('h', { text: '<img src=x onerror=alert(1)>' })] });
  assert.strictEqual((await get())[0].text, '<img src=x onerror=alert(1)>', 'stays text');
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.deepStrictEqual(await get(), [], 'it is not a file');
});

test('ripasso-letto: with STATE_DIR it saves, rejects invalid keys and POST without session, restarts from a corrupted file', async (t) => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-state-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const file = path.join(state, 'riletta.json');
  fs.writeFileSync(file, '{rotto');
  t.mock.method(console, 'warn', () => {});
  const { call, login, dir } = await start(t, { STATE_DIR: state });
  const c = await login();
  const before = fs.readdirSync(dir).sort();
  const get = async () => (await call('GET', '/api/ripasso-letto', null, c)).json();
  assert.deepStrictEqual(await get(), { server: true, keys: [] });
  const one = { name: '2026-11-08 Zeta - Uno.md', milestone: 1 };
  assert.strictEqual((await call('POST', '/api/ripasso-letto', one)).status, 401);
  assert.strictEqual((await call('GET', '/api/ripasso-letto')).status, 401);
  for (const bad of [{}, { ...one, milestone: 2 }, { ...one, milestone: '1' }, { ...one, name: '../x.md' }, { ...one, name: '2026-11-08 a/b - c.md' }, { ...one, name: `2026-11-08 Zeta - ${'x'.repeat(300)}.md` }]) {
    assert.strictEqual((await call('POST', '/api/ripasso-letto', bad, c)).status, 400, JSON.stringify(bad));
  }
  for (let i = 0; i < 2; i++) assert.strictEqual((await call('POST', '/api/ripasso-letto', one, c)).status, 200);
  assert.deepStrictEqual((await get()).keys, ['riletta:2026-11-08 Zeta - Uno.md:1']);
  assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepStrictEqual(createRiletta(state).list(), (await get()).keys, 'stays after a restart');
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), before, 'nothing in STUDIO_DIR');
  const small = createRiletta(state, 2);
  for (const n of [3, 7]) small.add(readKey(one.name, n));
  assert.deepStrictEqual(small.list(), [3, 7].map((n) => readKey(one.name, n)), 'the oldest ones removed');
});

test('ripasso-letto without STATE_DIR: the server does not save', async (t) => {
  const { call, login } = await start(t);
  const c = await login();
  assert.deepStrictEqual(await (await call('GET', '/api/ripasso-letto', null, c)).json(), { server: false, keys: [] });
  assert.strictEqual((await call('POST', '/api/ripasso-letto', { name: '2026-11-08 Zeta - Uno.md', milestone: 1 }, c)).status, 404);
});

test('the step the page shows: found again after the tutor moves it, 409 without writing if removed or reworded', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const program = path.join(dir, 'programma', 'algoritmi.md');
  const original = fs.readFileSync(program, 'utf8');
  const file = path.join(dir, 'segnalazioni.md');
  const step = { part: 1, week: 1, index: 1, text: 'Array e stringhe' };
  const fatto = { area: 'algoritmi', step, minutes: 45 };
  const undo = { area: 'algoritmi', type: 'fatto', step };
  const report = { area: 'algoritmi', type: 'altro', text: 'refuso', step };
  const post = (p, b) => call('POST', p, b, c);

  fs.writeFileSync(program, original.replace('- [ ] Array e stringhe', '- [ ] Nuovo passo (1 h)\n- [ ] Array e stringhe'));
  assert.strictEqual((await post('/api/fatto', fatto)).status, 200);
  assert.strictEqual((await post('/api/segnala', report)).status, 200);
  assert.match(fs.readFileSync(file, 'utf8'), /\| done \| \[step: Part 1, Week 1, Array e stringhe\] 45 min\n.*\| other \| \[step: Part 1, Week 1, Array e stringhe\] refuso\n$/);
  assert.deepStrictEqual(await (await post('/api/annulla', undo)).json(), { ok: true });
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\| done \|/);

  assert.strictEqual((await post('/api/fatto', fatto)).status, 200);
  const before = fs.readFileSync(file);
  const changed = {
    reworded: original.replace('Array e stringhe', 'Array, stringhe e matrici'),
    removed: original.replace(/- \[ \] Array e stringhe.*\n/, ''),
    'twice elsewhere': original.replace(/- \[ \] Array e stringhe.*\n/, '- [ ] Altro\n- [ ] Altro ancora\n- [ ] Array e stringhe\n- [ ] Array e stringhe\n'),
    'week gone': original.replace('### Settimana 1', '### Settimana 7'),
  };
  for (const [what, text] of Object.entries(changed)) {
    fs.writeFileSync(program, text);
    for (const [p, b] of [['/api/fatto', fatto], ['/api/annulla', undo], ['/api/segnala', report]]) {
      const r = await post(p, b);
      assert.strictEqual(r.status, 409, `${what}: ${p}`);
      assert.deepStrictEqual(await r.json(), { error: 'The program has changed: reload the page' });
    }
    assert.ok(fs.readFileSync(file).equals(before), `${what}: file unchanged`);
  }
  fs.writeFileSync(program, original);
  assert.strictEqual((await post('/api/fatto', { ...fatto, step: { ...step, text: 5 } })).status, 400);
});

test('the step text is compared on the first 80 characters', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const long = 'x'.repeat(80);
  fs.writeFileSync(path.join(dir, 'programma', 'algoritmi.md'), `## Parte 1: A\n### Settimana 1\n- [ ] ${long} coda nuova\n`);
  assert.strictEqual((await call('POST', '/api/fatto', { area: 'algoritmi', step: { part: 1, week: 1, index: 0, text: `${long} coda vecchia` }, minutes: 5 }, c)).status, 200);
});

test('done: steps with «|», «]» or a cut at 80 characters show as to be checked, can be cancelled; old lines still match', async (t) => {
  const { call, login, dir } = await start(t);
  const c = await login();
  const long = `${'a'.repeat(79)} and more`; // the cut at 80 characters ends on a space
  const texts = ['two-sum | Two Sum | Easy', 'Read a[0] and b[1]', long, `${'b'.repeat(90)} | end`];
  fs.writeFileSync(path.join(dir, 'programma', 'pipes.md'), `## Parte 1: A\n### Settimana 1\n${texts.map((x) => `- [ ] ${x}\n`).join('')}`);
  const steps = async () => (await (await call('GET', '/api/area/pipes', null, c)).json()).parts[0].weeks[0].steps;
  const next = async () => (await (await call('GET', '/api/overview', null, c)).json()).areas.find((a) => a.area === 'pipes').next;
  for (const [index, text] of texts.entries()) {
    const step = { part: 1, week: 1, index };
    assert.strictEqual((await call('POST', '/api/fatto', { area: 'pipes', step, minutes: 15 }, c)).status, 200);
    assert.strictEqual((await steps())[index].pending, 15, text);
    assert.notStrictEqual((await next())?.text, (await steps())[index].text, text);
    assert.deepStrictEqual(await (await call('POST', '/api/annulla', { area: 'pipes', type: 'fatto', step }, c)).json(), { ok: true }, text);
    assert.strictEqual((await steps())[index].pending, undefined, text);
  }
  const stored = (x) => x.replace(/[|\]]/g, '/').slice(0, 80);
  for (const line of [(x) => `done | [step: Part 1, Week 1, ${stored(x)}] 20 min`, (x) => `fatto | [passo: Parte 1, Settimana 1, ${stored(x)}] 20 min`]) {
    fs.writeFileSync(path.join(dir, 'segnalazioni.md'), texts.map((x) => `- 2026-11-09 12:00 | pipes | ${line(x)}\n`).join(''));
    assert.deepStrictEqual((await steps()).map((s) => s.pending), texts.map(() => 20));
  }
});
