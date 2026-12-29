'use strict';
// Behind ./ui-shots: screenshots of the main screens into a folder, with invented data only (long lists, real-length
// titles, one long unbroken word). At most 60 PNG: phone (405x909 at 2.2, then 390 wide), then 1280, light and dark.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, readConfig } = require('../server');

const LONG = 'Donaudampfschifffahrtsgesellschaftskapitaensmuetzenhalterung';
const TOPICS = [
  'Distributed systems and the protocols behind agreement', 'SQL', 'Operating systems', 'Computer networks',
  'Algorithms and data structures', 'Security of web applications', 'Compilers', 'Linear algebra for machine learning',
  'Probability and statistics', 'Software architecture', 'Containers and orchestration', 'Functional programming',
  'Databases internals', 'Cryptography', 'Observability and incident response', 'Technical writing',
  'Human-computer interaction', 'Testing strategies', 'Performance engineering', 'English for interviews', 'LeetCode',
];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const AREAS = TOPICS.map((title) => ({ title, id: title.startsWith('Distributed') ? 'distributed-systems' : slug(title) }));
const MAIN = AREAS[0].id;
const SUBJECTS = [
  'the election of a new leader when a node stops answering', 'logical clocks and the order of events',
  'how a replicated log is compacted without losing entries', 'two-phase commit and the cases where it blocks',
  'the difference between consistency and availability during a partition', `the word ${LONG} in a single identifier`,
  'quorums for reads and writes', 'idempotent requests and safe retries',
];
const subject = (i) => SUBJECTS[i % SUBJECTS.length];
const NEXT = 'Simulate three failures on the visualisation site and write down what every node does';
const CARD = `Review of ${LONG}`;

function writeData(dir, now = new Date()) {
  const iso = (n) => { const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() - n); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
  const put = (rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

  // Main area: a finished part, then the current one with the next step (which has a test) and 24 more.
  put(`programma/${MAIN}.md`, `# ${AREAS[0].title}
Understand how several services agree and what happens when one of them goes down.

Method: one resource at a time, then redraw the diagram by hand without looking. Four sessions a week.

## Part 1: Network basics
Goal: explain what happens between two services that talk
Final test: draw a request from the client to the database

### Week 1: Protocols
${many(6, (i) => `- [x] Read about ${subject(i)} (resource: [Chapter ${i + 1}](https://example.com/c${i}), 40 min)\n`)}
## Part 2: Consensus and replication
Goal: explain consensus to a colleague without looking at the notes
Final test: draw from scratch a leader election with a node going down

### Week 1: Elections
- [x] Watch the lecture on elections (resource: [Lecture 6](https://example.com/l6), 50 min)
- [ ] ${NEXT} (resource: [Simulator](https://example.com/sim), 30 min, phone)
${many(24, (i) => `- [ ] ${i % 2 ? 'Explain aloud' : 'Take notes on'} ${subject(i)}, step ${i + 1} (resource: [Chapter ${i + 7}](https://example.com/d${i}), ${15 + (i % 4) * 15} min${i % 3 ? ', PC' : ''})\n`)}
### Week 2: Log and compaction
${many(5, (i) => `- [ ] Summarise ${subject(i + 2)} (resource: Notes, 20 min)\n`)}
## Part 3: Distributed transactions
Goal: choose between two-phase commit and a saga in a concrete case
Final test: design an order with payment and warehouse

### Week 1: Commit protocols
${many(5, (i) => `- [ ] Compare ${subject(i + 3)} (resource: Textbook, 1 h)\n`)}`);
  AREAS.slice(1, -1).forEach((a, n) => put(`programma/${a.id}.md`, `# ${a.title}\n## Part 1: Foundations\n### Week 1\n${many(4, (i) => `- [${i < n % 4 ? 'x' : ' '}] Study ${subject(i + n)} (resource: [Guide](https://example.com/${a.id}/${i}), 30 min)\n`)}`));
  put('programma/leetcode.md', `# LeetCode\n## Part 1: Patterns\n### Week 1\n${many(24, (i) => `- [ ] problem-${i + 1} | ${i === 3 ? LONG : `Longest window with at most ${i + 2} distinct letters`} | ${['Easy', 'Medium', 'Hard'][i % 3]}\n`)}`);
  put('leetcode.json', JSON.stringify({ updated: Math.floor(now.getTime() / 1000), solved: Array.from({ length: 22 }, (_, i) => ({ slug: `problem-${i + 1}`, title: `Longest window with at most ${i + 2} distinct letters`, difficulty: ['Easy', 'Medium', 'Hard'][i % 3], date: iso(i) })) }));

  put(`verifiche-app/${MAIN}.md`, `## Part 2, Week 1, ${NEXT}\n### Test\n${many(6, (i) => `Question: What does a follower do about ${subject(i)} when the leader is silent?\n- [x] It starts a new election after a timeout\n- [ ] It shuts down and waits for an operator\n- [ ] It becomes the leader at once without votes\nExplanation: when the timeout expires it stands and asks for votes.\n`)}`);
  put('progressi.md', many(32, (i) => `- ${iso(i)} | ${AREAS[i % 4].id} | Notes on ${subject(i)} | ${i % 3 ? 'ok' : '7/10'} | none | ${25 + (i % 4) * 15} min\n`));
  put('verifiche.md', many(24, (i) => `## ${iso(i + 1)} | ${AREAS[i % 5].id} | Part 1 | session\nQuestions: how would you explain ${subject(i)}?\nOutcome: ${i % 3 ? 'partial' : 'passed'}\nGaps:\n- [ ] Still unclear: ${subject(i + 1)}\n\n`));
  put('calendario.md', AREAS.slice(0, 4).map((a, i) => `- ${a.id} | mon,tue,wed,thu,fri,sat,sun | ${18 + i}:00 | ${[45, 30, 25, 20][i]}\n`).join(''));
  put('obiettivi.md', `# Why I study\nTo design services that keep working when parts of them fail, and to explain the choices clearly.\n## Goals\n${many(20, (i) => `- Be able to explain ${subject(i)}\n`)}## Time\n- Seven hours a week, mostly in the evening\n`);
  put(`risorse/${MAIN}.md`, `## Books and lectures\n${many(20, (i) => `- [A long guide to ${subject(i)}](https://example.com/r${i}): chosen for its worked examples\n`)}`);
  AREAS.slice(1, 4).forEach((a) => put(`risorse/${a.id}.md`, `- [Reference for ${a.title}](https://example.com/${a.id}): short and precise\n`));
  put(`Schede/${iso(1)} ${MAIN} - ${CARD}.md`, `# ${CARD}\n## Key concepts\n${many(8, (i) => `- A node must handle ${subject(i)} before it answers.\n`)}\n## Questions\n${many(5, (i) => `- How would you explain ${subject(i)}?\n`)}`);
  for (let i = 0; i < 23; i++) put(`Schede/${iso(i + 2)} ${AREAS[i % 4].id} - Card ${i + 1} on ${subject(i).slice(0, 60)}.md`, `# Key ideas about ${subject(i)}\nA short summary of what matters and of the mistakes to avoid.\n`);
  put(`Note/${MAIN}/${NEXT.slice(0, 80)}.md`, `# What I understood about failures\n${NEXT}\nA majority is needed to elect a leader.\n`);
  const day = (i) => `${iso(i)} 19:${String(10 + i).padStart(2, '0')}`;
  put('segnalazioni.md', many(22, (i) => `- ${day(i)} | ${AREAS[i % 4].id} | ${['missing', 'redo', 'resource', 'other'][i % 4]} | The explanation of ${subject(i)} needs one more worked example\n`)
    + `- ${day(0)} | ${MAIN} | done | [step: Part 2, Week 2, Summarise ${subject(2)}] 25 min\n`);
  put('feedback.md', `## ${iso(2)}\n${many(20, (i) => `- Added an example about ${subject(i)}\n`)}`);
}

// [name, address, extra]: the main ones get all six variants, the others only the first phone size (light and dark).
const MAIN_PAGES = [['today', '#/oggi'], ['program', '#/programma'], ['area', `#/area/${MAIN}`], ['review', '#/ripasso'], ['statistics', '#/andamento/statistiche']];
const OTHER_PAGES = [['more', '#/altro'], ['test', null], ['sessions', '#/andamento/sessioni'], ['test-history', '#/andamento/verifiche'],
  ['calendar', '#/calendario'], ['cards', '#/schede'], ['card', 'card'], ['goals', '#/obiettivi'], ['leetcode', '#/leetcode'],
  ['resources', '#/risorse'], ['reports', '#/feedback'], ['search', '#/cerca?q=leader'], ['how-it-works', '#/come-funziona'], ['login', 'login']];
const PHONE = { width: 405, height: 909, scale: 2.2 };
const SIZES = [PHONE, { width: 390, height: 844, scale: 2 }, { width: 1280, height: 800, scale: 1 }];
const THEMES = ['light', 'dark'];
// Phone first: every page at 405, then the main pages at 390 and at 1280.
function plan() {
  const shots = [];
  for (const size of SIZES) {
    for (const theme of THEMES) {
      for (const [name, hash] of size === PHONE ? [...MAIN_PAGES, ...OTHER_PAGES] : MAIN_PAGES) shots.push({ name, hash, size, theme, file: `${name}-${size.width}-${theme}.png` });
    }
  }
  // the login page needs a logged out browser: after all the others
  return [...shots.filter((s) => s.hash !== 'login'), ...shots.filter((s) => s.hash === 'login')];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function main(out) {
  fs.mkdirSync(out, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ui-shots-'));
  const data = path.join(tmp, 'data');
  writeData(data);
  const notices = path.join(tmp, 'notices.json');
  fs.writeFileSync(notices, JSON.stringify({ notices: [{ id: 'sync', text: 'Sync of the study files has stopped: the last copy is from yesterday evening', since: `${new Date(Date.now() - 86400000).toISOString().slice(0, 16)}Z` }] }));
  const server = createServer({ config: readConfig({ STUDIO_DIR: data, STUDIO_NOTICES_FILE: notices, AUTH_PASSWORD: 'demo', PORT: '0', STUDIO_SESSION_URL: 'https://example.com/session', STUDIO_SESSION_NAME: 'tutor', HS_OBSIDIAN_VAULT: 'Demo' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const profile = path.join(tmp, 'chrome');
  const chrome = spawn('chromium', ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--hide-scrollbars', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let failed = null;
  chrome.on('error', (e) => { failed = e; });
  let ws;
  try {
    let page;
    for (let i = 0; i < 300 && !page; i++) {
      if (failed || chrome.exitCode !== null) throw new Error(`chromium did not start${failed ? `: ${failed.message}` : ''}`);
      try {
        const port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
        page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page');
      } catch { /* not ready yet */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error('chromium does not answer');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('DevTools connection')); });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    const send = (method, params = {}) => new Promise((ok, ko) => {
      const timer = setTimeout(() => ko(new Error(`no answer to ${method}`)), 60000);
      pending.set(++id, (m) => { clearTimeout(timer); if (m.error) ko(new Error(m.error.message)); else ok(m.result); });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const ev = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`in the page: ${expression}`);
      return r.result.value;
    };
    const waitFor = async (expression, what) => { for (let i = 0; i < 150; i++) { if (await ev(expression)) return; await sleep(100); } throw new Error(`timeout: ${what}`); };
    const viewport = (size, height) => send('Emulation.setDeviceMetricsOverride', { width: size.width, height, deviceScaleFactor: size.scale, mobile: size.width < 900 });

    await send('Page.enable');
    await viewport(PHONE, PHONE.height);
    await send('Page.navigate', { url: base });
    await waitFor('!!document.querySelector("form.login")', 'login page');
    await ev("fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'studio', password: 'demo' }) }).then((r) => r.ok)");
    await ev("(() => { localStorage.setItem('come-funziona-visto', '1'); return true; })()");
    await ev('route().then(() => true)');
    let test = null;
    for (const shot of plan()) {
      const { size, theme, name, file } = shot;
      await viewport(size, size.height);
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
      let hash = shot.hash;
      if (name === 'login') {
        await send('Network.clearBrowserCookies');
        await send('Page.navigate', { url: `${base}/?${theme}` });
        await waitFor(`location.search === '?${theme}' && !!document.querySelector("form.login")`, file);
      } else {
        if (name === 'card') hash = `#/schede/${await ev("fetch('/api/schede').then((r) => r.json()).then((r) => encodeURIComponent(r.schede[0].name))")}`;
        if (name === 'test') {
          // the address of the test is the one of the button on the area page
          if (!test) {
            await ev(`(() => { location.hash = ${JSON.stringify(`#/area/${MAIN}`)}; return route().then(() => true); })()`);
            await waitFor('!!document.querySelector(\'a[href^="#/verifica/"][href$="/verifica"]\')', 'test button');
            test = await ev('document.querySelector(\'a[href^="#/verifica/"][href$="/verifica"]\').getAttribute("href")');
          }
          hash = test;
        }
        // the address changes and the page is drawn again, also when it is the same as before
        await ev(`(() => { history.replaceState(null, '', ${JSON.stringify(hash)}); return route().then(() => true); })()`);
        await ev('(() => { window.scrollTo(0, 0); return true; })()');
      }
      await sleep(300);
      if (await ev('!!document.querySelector("main p.error[role=alert] + .actions button")')) throw new Error(`${file}: the page shows an error`);
      if (await ev('document.documentElement.scrollWidth > document.documentElement.clientWidth')) console.error(`${file}: horizontal scroll`);
      // up to three screens of a long page, so that the picture stays readable
      const height = await ev('document.documentElement.scrollHeight');
      await viewport(size, Math.max(size.height, Math.min(height, size.height * 3)));
      await sleep(100);
      const png = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(out, file), Buffer.from(png.data, 'base64'));
    }
    console.log(`${plan().length} screenshots in ${out}`);
  } finally {
    if (ws) ws.close();
    if (chrome.pid && chrome.exitCode === null && chrome.signalCode === null) {
      const gone = new Promise((r) => chrome.once('exit', r));
      chrome.kill('SIGKILL');
      await gone;
    }
    server.close();
    server.closeAllConnections();
    // Chromium may still write for a moment after closing
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* stays in /tmp */ }
  }
}

if (require.main === module) main(path.resolve(process.argv[2])).catch((e) => { console.error(`ui-shots: ${e.message}`); process.exit(1); });
module.exports = { writeData, plan, LONG, MAIN };
