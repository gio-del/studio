'use strict';
// Screenshot of an app page with sample data (no real data), PNG on stdout:
//   node scripts/shot.js '#/area/sistemi-distribuiti' chiaro|scuro [width] [JS expression to run first] > file.png   (chiaro = light, scuro = dark)
// Needs Chromium. Used to look at the appearance before a change to the interface.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, readConfig } = require('../server');

const PROGRAMMA = `# Distributed systems
Understand how several services agree and what happens when one goes down.

Method: one resource at a time, then redraw the diagram by hand without looking.
Pace: four sessions a week, 40 to 60 minutes.

## Parte 1: Network basics
Obiettivo: explain what happens between two services that talk
Verifica finale: draw a request from the client to the database

### Settimana 1: Protocols
- [x] Watch the lecture on TCP and UDP (risorsa: [Lecture 2](https://example.com/tcp), 45 min)
- [x] Sum up the differences in ten lines (risorsa: Notes, 30 min)

## Parte 2: Consensus and replication
Obiettivo: explain Raft without looking at the notes
Verifica finale: draw from scratch a leader election with a node going down

### Settimana 1: Clocks and order
- [x] Read the chapter on logical clocks (risorsa: [Chapter 3](https://example.com/c3), 1 h)
- [x] Redo the three-node example (risorsa: Notes, 30 min)

### Settimana 2: Leader election
- [x] Watch the lecture on elections (risorsa: [Lecture 6](https://example.com/l6), 50 min)
- [ ] Read the chapter on consensus (Raft) and redraw the election diagram (risorsa: [Chapter 5, «Consensus»](https://example.com/c5), 40 min, PC)
- [ ] Simulate three failures on the Raft visualisation site (risorsa: [Raft in action](https://example.com/raft), 30 min, telefono)
- [ ] Write five questions for review (risorsa: Textbook, 20 min)

### Settimana 3: Log and compaction
- [ ] Read the chapter on the replicated log (risorsa: [Chapter 6](https://example.com/c6), 1 h)
- [ ] Explain aloud when a log can be truncated (risorsa: Notes, 20 min)

## Parte 3: Distributed transactions
Obiettivo: choose between two-phase commit and saga in a concrete case
Verifica finale: design an order with payment and warehouse

### Settimana 1: Two-phase commit
- [ ] Read the chapter on transactions (risorsa: [Chapter 7](https://example.com/c7), 1 h)
- [ ] Find where two-phase commit blocks (risorsa: Notes, 30 min)
`;

const VERIFICA = `## Parte 2, Settimana 2, Simulate three failures on the Raft visualisation site
### Ingresso
Domanda: How many nodes make the majority in a group of five?
- [ ] Two nodes
- [x] Three nodes
- [ ] Just one
### Verifica
Domanda: What does a follower do if it gets no more messages from the leader?
- [x] It starts a new election
- [ ] It shuts down and waits
- [ ] It becomes leader at once
Spiegazione: when the timeout expires it stands and asks for votes.
Domanda: What is the name of the number that grows at every election?
Risposte: term
Spiegazione: every election opens a new term.
Domanda: How many votes are needed to win in a group of five?
- [x] At least three
- [ ] At least two
- [ ] All five
Spiegazione: a majority is needed.
`;

function demoDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-demo-'));
  const d = new Date();
  const iso = (n) => { const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() - n); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
  fs.mkdirSync(path.join(dir, 'programma'));
  fs.mkdirSync(path.join(dir, 'Note', 'sistemi-distribuiti'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'programma', 'sistemi-distribuiti.md'), PROGRAMMA);
  fs.mkdirSync(path.join(dir, 'verifiche-app'));
  fs.writeFileSync(path.join(dir, 'verifiche-app', 'sistemi-distribuiti.md'), VERIFICA);
  fs.writeFileSync(path.join(dir, 'programma', 'sql.md'), '# SQL\nWrite queries with joins and windows.\n## Parte 1: Join\n### Settimana 1\n- [x] Inner joins (risorsa: [Guide](https://example.com/sql), 30 min)\n- [ ] Outer joins (risorsa: [Guide](https://example.com/sql2), 30 min)\n');
  fs.writeFileSync(path.join(dir, 'programma', 'settimana.md'), '# Typical week\nRules of the tutor: not an area.\n');
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${iso(0)} | sistemi-distribuiti | Lecture on elections | 8/10 | nessuna | 50 min\n- ${iso(1)} | sql | Inner joins | ok | nessuna | 35 min\n- ${iso(2)} | sistemi-distribuiti | Logical clocks | 7/10 | nessuna | 60 min\n`);
  fs.writeFileSync(path.join(dir, 'verifiche.md'), `## ${iso(2)} | sistemi-distribuiti | Parte 2 | sessione\nDomande: what a logical clock is for\nEsito: parziale\nLacune:\n- [ ] difference between logical and vector clocks\n`);
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- sistemi-distribuiti | lun,mar,mer,gio,ven,sab,dom | 19:00 | 45\n');
  return dir;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const [, , hash = '#/oggi', tema = 'chiaro', width = '390', action = ''] = process.argv;
  const dir = demoDir();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-shot-'));
  const server = createServer({ config: readConfig({ STUDIO_DIR: dir, STUDIO_NOTICES_FILE: process.env.STUDIO_NOTICES_FILE, AUTH_PASSWORD: 'demo', PORT: '0', STUDIO_SESSION_URL: 'https://example.com/sessione', STUDIO_SESSION_NAME: 'studio', HS_OBSIDIAN_VAULT: 'Demo' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const port = 20000 + Math.floor(Math.random() * 20000);
  const ch = spawn('chromium', ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', `--user-data-dir=${tmp}`, 'about:blank'], { stdio: 'ignore' });
  let list;
  for (let i = 0; i < 300 && !list; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(200); } }
  const ws = new WebSocket(list.find((x) => x.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0;
  const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { pend.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const w = Math.min(1400, Math.max(320, Number(width) || 390));
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 2, mobile: w < 900 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: tema === 'scuro' ? 'dark' : 'light' }] });
  await send('Page.navigate', { url: base });
  await sleep(800);
  await ev(`fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'studio', password: 'demo' }) }).then(() => true)`);
  await ev(`(() => { try { localStorage.setItem('come-funziona-visto', '1'); } catch {} location.hash = ${JSON.stringify(hash)}; return true; })()`);
  await ev('route().then(() => true)');
  await sleep(600);
  if (action) { await ev(action); await sleep(400); }
  if (await ev('document.documentElement.scrollWidth > document.documentElement.clientWidth')) console.error('horizontal scroll');
  await ev("(() => { document.getElementById('nav').style.position = 'static'; document.body.style.padding = '0'; document.getElementById('main').style.paddingBottom = '16px'; return true; })()");
  const h = await ev('document.documentElement.scrollHeight');
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
  process.stdout.write(Buffer.from(r.data, 'base64'), async () => {
    const gone = new Promise((ok) => ch.once('exit', ok));
    ch.kill('SIGKILL'); ws.close(); server.close();
    await gone; await sleep(300);
    fs.rmSync(dir, { recursive: true, force: true });
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* stays in /tmp */ }
    process.exit(0);
  });
})();
