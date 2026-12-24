'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createAuth } = require('./lib/auth');
const { createData } = require('./lib/data');
const P = require('./lib/parser');
const { createNotices } = require('./lib/notices');
const { createRiletta, readKey } = require('./lib/riletta');

const MAX_BODY = 4096;
const MAX_URL = 2048;
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json; charset=utf-8'], '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon-180.png': ['icon-180.png', 'image/png'], '/icon-192.png': ['icon-192.png', 'image/png'], '/icon-512.png': ['icon-512.png', 'image/png'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
};
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

const sessionUrlOk = (u) => /^https?:\/\/\S+$/i.test(u);

// Current session address from STUDIO_SESSION_URL_FILE (one line, https only), reread on every request; otherwise null.
function fileSessionUrl(file) {
  if (!file) return null;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_URL) return null;
    const u = fs.readFileSync(file, 'utf8').replace(/\r?\n$/, '');
    return sessionUrlOk(u) && /^https:/i.test(u) ? u : null;
  } catch { return null; }
}

function readConfig(env) {
  let password = env.AUTH_PASSWORD;
  if (!password && env.AUTH_PASSWORD_FILE) password = fs.readFileSync(env.AUTH_PASSWORD_FILE, 'utf8').replace(/\r?\n$/, '');
  if (!password) throw new Error('missing password: set AUTH_PASSWORD or AUTH_PASSWORD_FILE');
  if (!env.STUDIO_DIR) throw new Error('missing STUDIO_DIR (the study data folder)');
  return {
    host: env.LISTEN_HOST || '127.0.0.1',
    port: Number(env.PORT || 8080),
    studioDir: path.resolve(env.STUDIO_DIR),
    // Optional: where to open the tutor session (http(s) URL or just the name); no value in the repo.
    sessionUrl: sessionUrlOk(env.STUDIO_SESSION_URL || '') ? env.STUDIO_SESSION_URL : null,
    sessionUrlFile: env.STUDIO_SESSION_URL_FILE ? path.resolve(env.STUDIO_SESSION_URL_FILE) : null,
    sessionName: (env.STUDIO_SESSION_NAME || '').trim().slice(0, 60) || null,
    // Optional: notices file of whoever hosts the app, shown in "Today".
    noticesFile: env.STUDIO_NOTICES_FILE ? path.resolve(env.STUDIO_NOTICES_FILE) : null,
    // Optional: Obsidian vault name for the "Open in Obsidian" links; without it the links do not appear.
    obsidianVault: /^[^\u0000-\u001f\u007f]{1,100}$/.test((env.HS_OBSIDIAN_VAULT || '').trim()) ? env.HS_OBSIDIAN_VAULT.trim() : null,
    goalMinutes: P.parseGoal(env),
    stateDir: env.STATE_DIR ? path.resolve(env.STATE_DIR) : null,
    user: env.AUTH_USER || 'studio',
    password,
  };
}

function createServer({ config, now = Date.now }) {
  const data = createData(config.studioDir, now, { obsidianVault: config.obsidianVault, goalMinutes: config.goalMinutes });
  const auth = createAuth({ user: config.user, password: config.password, now, stateDir: config.stateDir });
  const notices = createNotices(config.noticesFile, now);
  const riletta = createRiletta(config.stateDir);
  const publicDir = path.join(__dirname, 'public');

  function send(res, status, body, extra = {}) {
    const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
    res.writeHead(status, { ...HEADERS, ...(isJson ? { 'content-type': 'application/json; charset=utf-8' } : {}), ...extra });
    res.end(isJson ? JSON.stringify(body) : body);
  }
  const token = (req) => { const m = /(?:^|;\s*)sid=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || ''); return m && m[1]; };

  function readJson(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { if (size - c.length <= MAX_BODY) reject(Object.assign(new Error('too large'), { status: 413 })); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (size > MAX_BODY) return;
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          if (v && typeof v === 'object' && !Array.isArray(v)) resolve(v); else throw new Error('x');
        } catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  // The step the page was showing: `{part, week, index, text}`. The tutor rewrites the program while the page stays open, so
  // the position counts only if its text still matches (as in `P.fattoKey`); otherwise the one step of the week with that
  // text, otherwise 409. Without `text` (a cached `app.js`) the position alone, as before.
  function resolveStep(a, ref) {
    const { part, week, index, text } = ref && typeof ref === 'object' ? ref : {};
    const unknown = { status: 400, error: 'Unknown step' };
    if (![part, week, index].every(Number.isInteger) || (text !== undefined && typeof text !== 'string')) return unknown;
    const steps = a.parts.find((p) => p.n === part)?.weeks.find((w) => w.n === week)?.steps || [];
    let step = steps[index];
    if (text !== undefined) {
      const key = (t) => P.fattoKey(part, week, t);
      if (!step || key(step.text) !== key(text)) {
        const same = steps.filter((s) => key(s.text) === key(text));
        if (same.length !== 1) return { status: 409, error: 'The program has changed: reload the page' };
        step = same[0];
      }
    }
    return step ? { part, week, step } : unknown;
  }

  async function segnala(req, res) {
    const b = await readJson(req);
    if (!P.TIPI.includes(b.type)) return send(res, 400, { error: 'Invalid type' });
    if (b.type === 'ripassata') return ripassata(b, res);
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!text) return send(res, 400, { error: 'Write what is wrong' });
    if (text.length > P.MAX_SEGNALAZIONE) return send(res, 400, { error: `At most ${P.MAX_SEGNALAZIONE} characters` });
    const a = typeof b.area === 'string' ? await data.area(b.area) : null;
    if (!a) return send(res, 400, { error: 'Unknown area' });
    let prefix = '';
    if (b.step !== undefined) {
      const r = resolveStep(a, b.step);
      if (r.error) return send(res, r.status, { error: r.error });
      prefix = `[step: Part ${r.part}, Week ${r.week}, ${r.step.text.slice(0, 80)}] `;
    }
    await data.appendReport({ area: b.area, type: b.type, text: prefix + text });
    return send(res, 200, { ok: true });
  }

  // "Reviewed" on an open gap of the area: one `ripassata` line that the tutor handles. A second request writes nothing.
  async function ripassata(b, res) {
    const a = typeof b.area === 'string' ? await data.area(b.area) : null;
    if (!a) return send(res, 400, { error: 'Unknown area' });
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    const g = await data.gaps();
    const key = P.gapKey(b.area, text);
    if (!text || ![...g.gaps, ...g.waiting].some((x) => x.area === b.area && P.gapKey(x.area, x.text) === key)) return send(res, 400, { error: 'Unknown gap' });
    const line = await data.appendReport({ area: b.area, type: 'ripassata', text: P.gapText(text) }, (cur) => P.ripassateKeys(P.parseReports(cur)).has(key));
    return send(res, 200, { ok: true, already: line === null });
  }

  // "Done" on a step, with the minutes and, optionally, `effort` (facile, giusto, difficile): one `fatto` line that the tutor checks. A second identical request writes nothing.
  async function fatto(req, res) {
    const b = await readJson(req);
    if (!P.validMinutes(b.minutes)) return send(res, 400, { error: `Minutes from 1 to ${P.MAX_MINUTES}` });
    if (b.effort !== undefined && !P.validEffort(b.effort)) return send(res, 400, { error: `Invalid choice: ${P.EFFORTS.join(', ')}` });
    const a = typeof b.area === 'string' ? await data.area(b.area) : null;
    if (!a) return send(res, 400, { error: 'Unknown area' });
    const r = resolveStep(a, b.step);
    if (r.error) return send(res, r.status, { error: r.error });
    const { part, week, step: found } = r;
    if (found.done) return send(res, 400, { error: 'Step already done' });
    const key = P.fattoKey(part, week, found.text);
    const same = (cur) => cur.split(/\r?\n/).some((l) => {
      const r = P.parseReports(l)[0];
      return P.isFattoOf(r, b.area, key);
    });
    const line = await data.appendReport({ area: b.area, type: 'fatto', text: P.fattoText(part, week, found.text, b.minutes), effort: b.effort }, same);
    return send(res, 200, { ok: true, already: line === null });
  }

  // "Undo": removes the `fatto`, `ripassata` or report line (`manca`, `rifare`, `risorsa`, `altro`, only one, with exact area and text) still in the file. If it is no longer there it answers `gone`.
  async function annulla(req, res) {
    const b = await readJson(req);
    const togli = P.TIPI_TOGLI.includes(b.type);
    if (b.type !== 'fatto' && b.type !== 'ripassata' && !togli) return send(res, 400, { error: 'Invalid type' });
    const a = typeof b.area === 'string' ? await data.area(b.area) : null;
    if (!a) return send(res, 400, { error: 'Unknown area' });
    let match;
    if (togli) {
      const text = typeof b.text === 'string' ? P.reportText(b.text) : '';
      if (!text) return send(res, 400, { error: 'Unknown report' });
      let done = false; // only one matching line
      match = (r) => { if (done || r.type !== b.type || r.area !== b.area || r.text !== text) return false; done = true; return true; };
    } else if (b.type === 'ripassata') {
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      if (!text) return send(res, 400, { error: 'Unknown gap' });
      const t = P.gapText(text);
      match = (r) => r.type === 'ripassata' && r.area === b.area && P.canonReport(r.text) === t;
    } else {
      const step = resolveStep(a, b.step);
      if (step.error) return send(res, step.status, { error: step.error });
      const key = P.fattoKey(step.part, step.week, step.step.text);
      match = (r) => P.isFattoOf(r, b.area, key);
    }
    const removed = await data.removeReport(match);
    return send(res, 200, removed ? { ok: true } : { ok: true, gone: true });
  }

  // Questions of a step, without answers. `passed`: the score of a test already passed, waiting for the tutor.
  async function findStep(area, part, week, index) {
    const a = typeof area === 'string' ? await data.area(area) : null;
    const step = a && a.parts.find((p) => p.n === part)?.weeks.find((w) => w.n === week)?.steps[index];
    const block = step && step.check ? P.findCheck(await data.checks(area), part, week, step.text) : null;
    return block ? { a, step, block } : null;
  }
  async function domande(req, res) {
    const q = new URL(req.url, 'http://x').searchParams;
    const num = (k) => (/^\d{1,4}$/.test(q.get(k) || '') ? Number(q.get(k)) : -1);
    const found = await findStep(q.get('area'), num('part'), num('week'), num('index'));
    if (!found) return send(res, 404, { error: 'No questions for this step' });
    const { a, step, block } = found;
    return send(res, 200, { title: a.title, text: step.text, done: step.done, passed: step.checked || null,
      ingresso: block.ingresso.map(P.publicQuestion), verifica: block.verifica.map(P.publicQuestion) });
  }

  // Grading. `ingresso` and `ripasso` write nothing; a complete `verifica` writes a `verifica` line for the tutor:
  // never two identical ones, and no other once the step has been passed.
  async function verifica(req, res) {
    const b = await readJson(req);
    if (!['ingresso', 'verifica', 'ripasso'].includes(b.section)) return send(res, 400, { error: 'Unknown test' });
    const given = new Map((Array.isArray(b.answers) ? b.answers : []).filter((x) => x && typeof x.id === 'string'
      && (Number.isInteger(x.a) || (typeof x.a === 'string' && x.a.length <= P.MAX_ANSWER))).map((x) => [x.id, x.a]));
    const changed = () => send(res, 409, { error: 'The questions have changed: reload the page' });
    if (b.section === 'ripasso') {
      const a = typeof b.area === 'string' ? await data.area(b.area) : null;
      if (!a) return send(res, 400, { error: 'Unknown area' });
      const results = (await data.checks(b.area)).flatMap((x) => x.verifica).filter((q) => given.has(q.id)).map((q) => P.gradeQuestion(q, given.get(q.id)));
      return results.length ? send(res, 200, { results }) : changed();
    }
    const { part, week, index } = b.step && typeof b.step === 'object' ? b.step : {};
    const found = await findStep(b.area, part, week, index);
    if (!found) return send(res, 400, { error: 'Unknown step' });
    const list = found.block[b.section];
    if (!list.length || given.size !== list.length || !list.every((q) => given.has(q.id))) return changed();
    const results = list.map((q) => P.gradeQuestion(q, given.get(q.id)));
    const score = results.filter((r) => r.correct).length;
    const out = { results, score, total: list.length };
    if (b.section === 'ingresso') return send(res, 200, { ...out, passed: score === list.length });
    if (found.step.done) return send(res, 400, { error: 'Step already done' });
    const text = P.verificaText(part, week, found.step.text, results);
    const key = P.fattoKey(part, week, found.step.text);
    await data.appendReport({ area: b.area, type: 'verifica', text }, (cur) => P.parseReports(cur)
      .some((r) => r.type === 'verifica' && r.area === b.area && (P.sameVerifica(r.text, text) || (P.canonReport(r.text).startsWith(key) && P.parseVerifica(r.text)?.passed))));
    return send(res, 200, { ...out, passed: P.checkPassed(score, list.length) });
  }

  // "Reread" on a card, the same on all devices. Only with STATE_DIR; never in STUDIO_DIR.
  async function rilettaLetta(req, res) {
    const b = await readJson(req);
    if (!riletta) return send(res, 404, { error: 'Not found' });
    const key = readKey(b.name, b.milestone);
    if (!key) return send(res, 400, { error: 'Invalid card or milestone' });
    riletta.add(key);
    return send(res, 200, { ok: true });
  }

  async function api(req, res, p) {
    if (req.method === 'POST' && p === '/api/login') {
      const b = await readJson(req);
      const r = auth.login(b.user, b.password);
      if (r.error === 'troppi') return send(res, 429, { error: 'Too many attempts, try again later' });
      if (r.error) return send(res, 401, { error: 'Wrong credentials' });
      return send(res, 200, { ok: true }, { 'set-cookie': `sid=${r.token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${auth.maxAge}` });
    }
    if (!auth.valid(token(req))) return send(res, 401, { error: 'Login required' });
    if (req.method === 'POST' && p === '/api/logout') {
      auth.logout(token(req));
      return send(res, 200, { ok: true }, { 'set-cookie': 'sid=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0' });
    }
    if (req.method === 'POST' && p === '/api/segnala') return segnala(req, res);
    if (req.method === 'POST' && p === '/api/fatto') return fatto(req, res);
    if (req.method === 'POST' && p === '/api/annulla') return annulla(req, res);
    if (req.method === 'POST' && p === '/api/verifica') return verifica(req, res);
    if (req.method === 'POST' && p === '/api/ripasso-letto') return rilettaLetta(req, res);
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    const session = { url: fileSessionUrl(config.sessionUrlFile) || config.sessionUrl || null, name: config.sessionName || null };
    if (p === '/api/overview') return send(res, 200, { ...(await data.overview()), session, notices: notices() });
    if (p === '/api/calendario') {
      const w = new URL(req.url, 'http://x').searchParams.get('w');
      if (w === null) return send(res, 200, await data.calendar());
      const n = Number(w);
      if (!/^[+-]?\d{1,3}$/.test(w) || n < -12 || n > 1) return send(res, 400, { error: 'Invalid week' });
      return send(res, 200, await data.calendar(n));
    }
    if (p === '/api/domande') return send(res, 200, { questions: await data.questions(), titles: await data.titles() });
    if (p === '/api/verifica') return domande(req, res);
    if (p === '/api/ripasso-letto') return send(res, 200, { server: !!riletta, keys: riletta ? riletta.list() : [] });
    if (p === '/api/obiettivi') return send(res, 200, await data.goals());
    if (p === '/api/schede') return send(res, 200, { schede: await data.schede() });
    if (p.startsWith('/api/schede/')) {
      let name = '';
      try { name = decodeURIComponent(p.slice('/api/schede/'.length)); } catch { /* invalid name: 404 */ }
      const s = name ? await data.scheda(name) : null;
      return s ? send(res, 200, s) : send(res, 404, { error: 'Card not found' });
    }
    if (p === '/api/resources') return send(res, 200, await data.resources());
    if (p === '/api/verifiche') return send(res, 200, { rows: await data.verifiche(), titles: await data.titles() });
    if (p === '/api/lacune') return send(res, 200, { ...(await data.gaps()), titles: await data.titles() });
    if (p === '/api/cerca') {
      const q = (new URL(req.url, 'http://x').searchParams.get('q') || '').trim();
      if (q.length < 2 || q.length > 80) return send(res, 400, { error: 'Write 2 to 80 characters' });
      if (!/[\p{L}\p{N}]{1}/u.test(q)) return send(res, 400, { error: 'Write at least one letter or number' });
      return send(res, 200, await data.search(q));
    }
    if (p === '/api/stats') return send(res, 200, await data.stats());
    if (p === '/api/riassunto') return send(res, 200, await data.riassunto());
    if (p === '/api/progress') return send(res, 200, { ...(await data.progress()), titles: await data.titles() });
    if (p === '/api/feedback') return send(res, 200, { ...(await data.feedback()), titles: await data.titles(), session });
    if (p === '/api/leetcode') return send(res, 200, await data.leetcode());
    const m = /^\/api\/area\/([A-Za-z0-9_-]+)$/.exec(p);
    if (m) { const a = await data.area(m[1]); return a ? send(res, 200, { ...a, session }) : send(res, 404, { error: 'Unknown area' }); }
    return send(res, 404, { error: 'Not found' });
  }

  return http.createServer(async (req, res) => {
    try {
      const p = new URL(req.url, 'http://x').pathname;
      if (p.startsWith('/api/')) return await api(req, res, p);
      const f = FILES[p];
      if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) return send(res, 404, 'Not found', { 'content-type': 'text/plain; charset=utf-8' });
      return send(res, 200, fs.readFileSync(path.join(publicDir, f[0])), { 'content-type': f[1], ...(p === '/sw.js' ? { 'cache-control': 'no-cache', 'service-worker-allowed': '/' } : {}) });
    } catch (e) {
      return send(res, e.status || 500, { error: e.status ? e.message : 'Internal error' });
    }
  });
}

module.exports = { createServer, readConfig };

if (require.main === module) {
  const config = readConfig(process.env);
  createServer({ config }).listen(config.port, config.host, () => {
    console.log(`studio listening on ${config.host}:${config.port}`);
  });
}
