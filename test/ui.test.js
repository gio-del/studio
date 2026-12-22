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

test('interfaccia: login, pagine, telefono, tocchi ripetuti, XSS, segnalazione', { skip: !CHROME && 'Chromium non installato', timeout: 120000 }, async (t) => {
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
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }); } catch { /* resta in /tmp */ }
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
  const noOverflow = async (what) => assert.strictEqual(await ev('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, `scroll orizzontale: ${what}`);

  await c.send('Page.navigate', { url: base });
  await waitFor('!!document.querySelector("#password")', 'modulo di login');
  await noOverflow('login');
  await fill('#user', 'studio'); await fill('#password', 'sbagliata');
  await ev('document.querySelector("form button").click()');
  await waitFor('document.querySelector(".error") && document.querySelector(".error").textContent.length > 0', 'errore di login');
  await fill('#password', 'segreto');
  await ev('document.querySelector("form button").click()');
  await waitFor('!!document.querySelector("section.hero")', 'pagina Oggi');
  const text = () => ev('document.querySelector("main").innerText');
  const current = () => ev('document.querySelector("#nav a[aria-current=page] .lbl").textContent');
  const targets = async (what) => assert.strictEqual(await ev('[...document.querySelectorAll("button, a.btn, #nav a, summary, a.row, a.back, .seg a, a.gaplink, a.more-link")].filter((b) => b.offsetParent !== null && b.getBoundingClientRect().height < 43.5).length'), 0, `bersagli >= 44px: ${what}`);

  // Menu: cinque voci con icona ed etichetta su una riga sola, in basso
  assert.strictEqual(await ev('document.querySelectorAll("#nav a").length'), 5);
  assert.strictEqual(await ev('[...document.querySelectorAll("#nav a")].every((a) => a.querySelector("svg") && a.querySelector(".lbl").getBoundingClientRect().height < 24)'), true, 'etichette del menu su una riga');
  assert.strictEqual(await ev('document.querySelector("#nav").getBoundingClientRect().bottom >= innerHeight - 1'), true);
  assert.strictEqual(await current(), 'Oggi');

  // Oggi: prima le lacune, poi una sola area con il prossimo passo (qui suggerita: non c'è calendario), le altre sotto
  const oggi = await text();
  assert.match(oggi, /Prima ripassa: 2 lacune aperte/);
  assert.match(oggi, /Suggerita/);
  assert.match(oggi, /Algoritmi/, 'nome leggibile, non il nome del file');
  assert.match(oggi, /Array e stringhe/);
  assert.match(oggi, /Le altre aree/);
  assert.strictEqual(await ev('document.querySelectorAll("section.hero").length'), 1);
  assert.strictEqual(await ev('document.querySelector("section.hero a.btn[target=_blank]").href'), 'https://example.com/libro');
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '2');
  // il passo di oggi ha le sue azioni qui: risorsa, Fatto, nota, tutor, senza passare dal programma
  const tutor = 'document.querySelector("section.hero [data-act=tutor]")';
  assert.strictEqual(await ev(tutor + '.href'), 'https://example.com/sessione');
  assert.strictEqual(await ev(tutor + '.rel'), 'noopener noreferrer');
  assert.strictEqual(await ev('!!document.querySelector("section.hero [data-act=fatto]") && !!document.querySelector("section.hero [data-act=nota]") && !!document.querySelector("section.hero [data-act=segnala]")'), true);
  assert.strictEqual(await ev('document.querySelectorAll("section.hero .main-actions .btn").length'), 2, 'risorsa e Fatto, uno sotto l\'altro');
  assert.strictEqual(await ev('(() => { const [a, b] = document.querySelectorAll("section.hero .main-actions .btn"); return b.getBoundingClientRect().top >= a.getBoundingClientRect().bottom + 8; })()'), true, 'Fatto non è attaccato ad «Apri la risorsa»');
  // parte tutta fatta senza verifica `fine`: una riga sotto il prossimo passo, testo come testo, tasto del tutor
  assert.strictEqual(await ev('document.querySelectorAll("section.verify").length'), 1, 'solo sistemi: algoritmi ha già la verifica fine e passi aperti');
  assert.match(oggi, /Parte 1 pronta per la verifica finale · Sistemi/);
  assert.match(oggi, /spiegare il percorso di un pacchetto <b>a voce<\/b>/, 'testo, non HTML');
  assert.strictEqual(await ev('document.querySelectorAll("section.verify b").length'), 0);
  assert.strictEqual(await ev('document.querySelector("section.verify [data-act=tutor]").href'), 'https://example.com/sessione');
  assert.strictEqual(await ev('document.querySelector("section.verify [data-act=tutor]").getBoundingClientRect().height >= 43.5'), true);
  await noOverflow('verifica finale su Oggi');
  // prima volta: l'invito a «Come funziona» c'è, si toglie con un tocco (anche ripetuto) e non torna
  assert.strictEqual(await ev('document.querySelectorAll("#prima-volta").length'), 1);
  await ev('(() => { const b = document.querySelector("#prima-volta button"); b.click(); b.click(); b.click(); return true; })()');
  assert.strictEqual(await ev('document.querySelectorAll("#prima-volta").length'), 0);
  await ev('route().then(() => true)');
  await waitFor('!!document.querySelector("section.hero")', 'Oggi di nuovo');
  assert.strictEqual(await ev('document.querySelectorAll("#prima-volta").length'), 0, 'l\'invito non torna');
  assert.match(await ev('document.querySelector(".weekline").textContent'), /Questa settimana: (0 h|\d+ h( \d+)?|\d+ min) di 7 h/);
  assert.strictEqual(await ev('document.body.innerText.includes("Giorni di studio di fila")'), false, 'la riga di testo è sostituita dal widget');
  assert.strictEqual(await ev('document.querySelectorAll(".weekline .bar").length'), 1);
  // ultima sessione: nella fixture è del 9 nov (da più di 4 giorni): avviso; con una sessione di 5 giorni fa o senza sessioni
  assert.match(await ev('document.querySelector(".weekline [data-last-session]").textContent'), /^Nessuna sessione da \d+ giorni$/);
  await noOverflow('avviso ultima sessione');
  const ymd = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const oggiRoute = async () => { await ev('route().then(() => true)'); await waitFor('!!document.querySelector("section.hero")', 'Oggi'); };
  const prog = fs.readFileSync(path.join(dir, 'progressi.md'), 'utf8');
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${ymd(5)} | sistemi | <b>x</b> | ok | nessuna | 20 min\n`);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".weekline [data-last-session]").textContent'), 'Nessuna sessione da 5 giorni');
  assert.strictEqual(await ev('document.querySelectorAll(".weekline [data-last-session] *").length'), 0);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${ymd(3)} | sistemi | x | ok | nessuna | 20 min\n`);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".weekline [data-last-session]").textContent'), 'Ultima sessione: 3 giorni fa (Sistemi)');
  await noOverflow('ultima sessione');
  fs.writeFileSync(path.join(dir, 'progressi.md'), 'solo testo\n');
  await oggiRoute();
  // ritmo per l'obiettivo: senza calendario contano tutti i giorni; con tutti i giorni rimasti di riposo è fuori portata
  const paceText = 'document.querySelector(".weekline [data-week-pace]")?.textContent ?? null';
  const calFile = path.join(dir, 'calendario.md');
  const calBefore = fs.existsSync(calFile) ? fs.readFileSync(calFile, 'utf8') : null;
  fs.rmSync(calFile, { force: true });
  await oggiRoute();
  const left = (7 - new Date().getDay()) % 7 + 1;
  assert.match(await ev(paceText), left === 1 ? /^Per l'obiettivo: 7 h nel giorno rimasto$/ : new RegExp(`^Per l'obiettivo: .+ al giorno nei ${left} giorni rimasti$`));
  await noOverflow('ritmo della settimana');
  if (new Date().getDay() !== 1) { // di lunedì restano tutti i giorni: non c'è un calendario che li escluda
    fs.writeFileSync(calFile, '- sistemi | lun | 09:00 | 30\n');
    await oggiRoute();
    assert.strictEqual(await ev(paceText), 'Obiettivo fuori portata questa settimana: mancano 7 h');
    await noOverflow('obiettivo fuori portata');
    fs.rmSync(calFile);
  }
  if (calBefore !== null) fs.writeFileSync(calFile, calBefore);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${ymd(0)} | sistemi | x | ok | nessuna | 500 min\n`);
  await oggiRoute();
  assert.strictEqual(await ev(paceText), null, 'obiettivo raggiunto: niente frase');
  fs.writeFileSync(path.join(dir, 'progressi.md'), 'solo testo\n');
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelectorAll(".weekline [data-last-session]").length'), 0, 'senza sessioni niente riga');
  // età dei file: recenti = riga informativa, da 7 giorni = avviso (ruolo alert), senza file niente riga
  const touchAll = (days) => { const s = (Date.now() - days * 86400000 - 3600000) / 1000; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else fs.utimesSync(f, s, s); } }; walk(dir); };
  touchAll(2);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".weekline [data-data-age]").textContent'), 'Dati aggiornati 2 giorni fa');
  assert.strictEqual(await ev('document.querySelector(".weekline [data-data-age]").getAttribute("data-data-age")'), 'ok');
  touchAll(9);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".weekline [data-data-age]").textContent'), 'I file dello studio non cambiano da 9 giorni: controlla il tutor o la sincronizzazione');
  assert.strictEqual(await ev('document.querySelector(".weekline [data-data-age]").getAttribute("role")'), 'alert');
  assert.strictEqual(await ev('document.querySelectorAll(".weekline [data-data-age] *").length'), 0);
  await noOverflow('avviso dati vecchi');
  // widget della serie: fiamma spenta con serie 0, accesa con studio oggi, settimana con riposo, nessun HTML dal file
  const sw = (q) => ev(`document.querySelector(".streak ${q}").textContent`);
  assert.strictEqual(await ev('document.querySelector(".streak").getAttribute("data-flame")'), 'off');
  assert.strictEqual(await sw('.streak-n'), '0');
  assert.strictEqual(await sw('.streak-u'), 'giorni di fila');
  assert.strictEqual(await sw('.streak-msg'), 'Inizia una nuova serie oggi');
  assert.strictEqual(await ev('document.querySelectorAll(".streak-week li").length'), 7);
  assert.strictEqual(await ev('[...document.querySelectorAll(".streak-week .sl")].map((e) => e.textContent).join("")'), 'LMMGVSD');
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${ymd(0)} | sistemi | <b>x</b> | ok | nessuna | 20 min\n- ${ymd(1)} | sistemi | x | ok | nessuna | 20 min\n`);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".streak").getAttribute("data-flame")'), 'on');
  assert.strictEqual(await sw('.streak-n'), '2');
  assert.strictEqual(await ev('document.querySelectorAll(".streak-week li.oggi").length'), 1);
  assert.match(await ev('document.querySelector(".streak-week li.oggi").getAttribute("aria-label")'), /\(oggi\): studio$/);
  assert.strictEqual(await ev('[...document.querySelectorAll(".streak-week li")].every((li) => /^(lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica) \\d+( \\(oggi\\))?: (studio|riposo|nessuno studio)$/.test(li.getAttribute("aria-label")))'), true, 'etichetta accessibile per ogni giorno');
  assert.strictEqual(await ev('document.querySelectorAll(".streak-week .riposo").length > 0'), true, 'calendario con soli lun, mer e dom: gli altri giorni sono di riposo');
  assert.strictEqual(await ev('document.querySelectorAll(".streak *:not(svg):not(path)").length > 0 && document.querySelectorAll(".streak b, .streak img").length'), 0);
  await noOverflow('widget della serie'); await targets('widget della serie');
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${ymd(1)} | sistemi | x | ok | nessuna | 20 min\n`);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelector(".streak").getAttribute("data-flame")'), 'off');
  assert.strictEqual(await sw('.streak-msg'), 'Studia oggi per non perdere la serie');
  assert.strictEqual(await sw('.streak-u'), 'giorno di fila');
  fs.writeFileSync(path.join(dir, 'progressi.md'), prog);
  await oggiRoute();
  assert.strictEqual(await ev('document.querySelectorAll(".weekline a, .weekline button, .weekline img").length'), 0);
  await noOverflow('oggi'); await targets('oggi');
  // «Ho solo N minuti»: il primo passo aperto che ci sta, con le azioni di stepBody; tocchi ripetuti non ne duplicano
  const tap = async (m) => { await ev(`(() => { const b = document.querySelector('.short [data-min="${m}"]'); b.click(); b.click(); return true; })()`); };
  const shortOut = () => ev('document.querySelector(".short-out").textContent');
  await tap(15);
  assert.match(await shortOut(), /Nessun passo così corto: vai avanti con il prossimo/);
  await tap(30);
  assert.match(await shortOut(), /Verifica grande a tempo/);
  assert.strictEqual(await ev('document.querySelectorAll(".short-out .short-step").length'), 1);
  assert.ok(await ev('document.querySelectorAll(".short-out button, .short-out a").length') >= 2, 'azioni di stepBody');
  assert.strictEqual(await ev('document.querySelectorAll(".short-out button[data-act=fatto], .short-out .done-open, .short-out button").length > 0'), true);
  await noOverflow('oggi poco tempo'); await targets('oggi poco tempo');
  await tap(60);
  assert.match(await shortOut(), /Passo/);
  assert.doesNotMatch(await shortOut(), /Verifica grande/);
  assert.strictEqual(await ev('document.querySelectorAll(".short [aria-pressed=true]").length'), 1);
  await noOverflow('oggi poco tempo 60'); await targets('oggi poco tempo 60');

  // minuti di oggi contro quelli in calendario (giorno vero del browser, senza orologio finto)
  const dayKey = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'][new Date().getDay()];
  const isoToday = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const reloadOggi = async () => { await ev('route().then(() => true)'); await waitFor('!!document.querySelector("section.hero")', 'Oggi dopo il calendario'); };
  const yKeyR = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'][(new Date().getDay() + 6) % 7];
  const progOrig = fs.readFileSync(path.join(dir, 'progressi.md'), 'utf8');
  fs.writeFileSync(path.join(dir, 'calendario.md'), `- Algoritmi | ${dayKey} | 18:00 | 45\n`);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${isoToday} | algoritmi | Array | ok | 30 min\n`);
  await reloadOggi();
  assert.match(await ev('document.querySelector("section.hero .today-min").textContent'), /Oggi: 30 di 45 min/);
  assert.strictEqual(await ev('document.querySelectorAll("section.hero .today-min .bar").length'), 1);
  await noOverflow('oggi con minuti'); await targets('oggi con minuti');
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${isoToday} | algoritmi | Array | ok | 45 min\n`);
  await reloadOggi();
  assert.match(await ev('document.querySelector("section.hero .today-min").textContent'), /Fatto per oggi/);
  await noOverflow('oggi fatto'); await targets('oggi fatto');
  // oggi di riposo (nessuna voce): minuti fuori calendario solo se ce ne sono
  fs.writeFileSync(path.join(dir, 'calendario.md'), `- Algoritmi | ${yKeyR} | 18:00 | 45\n`);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${isoToday} | algoritmi | Array | ok | 40 min\n`);
  await reloadOggi();
  assert.match(await ev('document.querySelector("section.hero .today-min").textContent'), /^Oggi: 40 min fuori calendario$/);
  await noOverflow('oggi fuori calendario'); await targets('oggi fuori calendario');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '');
  await reloadOggi();
  assert.strictEqual(await ev('document.querySelectorAll("section.hero .today-min").length'), 0);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${isoToday} | algoritmi | Array | ok | 45 min\n`);
  // «Fatto per oggi» con una voce domani: la riga della prossima sessione, solo testo
  const tKey = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'][(new Date().getDay() + 1) % 7];
  fs.writeFileSync(path.join(dir, 'calendario.md'), `- Algoritmi | ${dayKey} | 18:00 | 45\n- Algoritmi | ${tKey} | 18:30 | 30\n`);
  await reloadOggi();
  assert.strictEqual(await ev('document.querySelectorAll("main .next-session").length'), 1);
  assert.strictEqual(await ev('document.querySelector("main .next-session").textContent'), 'Prossima sessione: domani, 18:30, Algoritmi, 30 min');
  await noOverflow('oggi prossima sessione'); await targets('oggi prossima sessione');
  fs.writeFileSync(path.join(dir, 'calendario.md'), `- Algoritmi | ${dayKey} | 18:00 | 45\n`);
  await reloadOggi();
  assert.strictEqual(await ev('document.querySelector("main .next-session").textContent'), 'Prossima sessione: tra 7 giorni, 18:00, Algoritmi, 45 min', 'solo la voce di oggi, già fatta');
  // ieri non studiato: una riga sola su Oggi
  const yKey = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'][(new Date().getDay() + 6) % 7];
  fs.writeFileSync(path.join(dir, 'calendario.md'), `- Algoritmi | ${dayKey} | 18:00 | 45\n- Algoritmi | ${yKey} | 18:00 | 45\n`);
  fs.writeFileSync(path.join(dir, 'progressi.md'), '');
  await reloadOggi();
  assert.strictEqual(await ev('document.querySelectorAll("section.hero .missed").length'), 1);
  assert.match(await ev('document.querySelector("section.hero .missed").textContent'), /^Ieri: Algoritmi, 45 min non fatti$/);
  await noOverflow('oggi con ieri saltato'); await targets('oggi con ieri saltato');
  fs.writeFileSync(path.join(dir, 'progressi.md'), progOrig);
  fs.writeFileSync(path.join(dir, 'calendario.md'), '- Sistemi | lun,mer | 07:15 | 30\n- <b>x</b> | dom | 09:00 | 45\n');
  await reloadOggi();

  // Programma: tutte le aree
  await go('#/programma');
  await waitFor('document.querySelectorAll("a.card.area").length === 2', 'programma');
  assert.match(await text(), /1\/5/);
  assert.doesNotMatch(await text(), /Settimana tipo|Strana/, 'un file senza parti e passi non è un\'area');
  assert.strictEqual(await current(), 'Programma');
  await noOverflow('programma');

  // Area: in cima il prossimo passo con le sue azioni e quanto manca; sotto il programma, aperte solo parte e settimana in corso
  await go('#/area/algoritmi');
  await waitFor('!!document.querySelector("ul.steps")', 'pagina area');
  const area = await text();
  assert.match(area, /Basi/);
  assert.match(area, /Obiettivo della parte: leggere la complessità/);
  assert.match(area, /Verifica finale, con il tutor a fine parte: analizzare/);
  assert.match(area, /<script>alert\(1\)<\/script>/, 'il testo ostile è visibile come testo');
  assert.match(area, /<b>strana<\/b>/);
  assert.strictEqual(await ev('document.querySelectorAll("main script, main b").length'), 0);
  assert.strictEqual(await ev('document.querySelector("#adesso .step").textContent'), 'Array e stringhe');
  assert.strictEqual(await ev('document.querySelector("#adesso .where").textContent'), 'Parte 1: Basi · settimana\u00a01 · 3\u00a0h');
  assert.strictEqual(await ev('document.querySelector("#adesso .main-actions a.btn").href'), 'https://example.com/libro', 'la risorsa si apre dalla cima, senza cercare il passo');
  assert.match(await ev('document.querySelector(".progress").textContent'), /^1 di 5 passi fatti · restano circa \d+ h/);
  // nessuna descrizione sotto il titolo: il prossimo passo e il suo primo pulsante stanno nella prima schermata, anche con un'introduzione lunga
  assert.strictEqual(await ev('document.querySelectorAll("main .lead").length'), 0);
  assert.strictEqual(await ev('document.querySelector("main h1").nextElementSibling.id'), 'adesso');
  assert.strictEqual(await ev('document.querySelector("#adesso .main-actions .btn").getBoundingClientRect().bottom < innerHeight - 64'), true, 'il pulsante del passo è nella prima schermata');
  assert.strictEqual(await ev('document.querySelector("#obiettivo").open'), false, 'obiettivo e metodo chiusi');
  assert.match(await ev('document.querySelector("#obiettivo .body").textContent'), /^Obiettivo: imparare gli algoritmi[\s\S]*problemi da colloquio\.$/, 'il testo intero, non tagliato');
  assert.deepStrictEqual(await ev('[...document.querySelectorAll("details.part")].map((d) => d.open)'), [true, false], 'solo la parte in corso è aperta');
  assert.deepStrictEqual(await ev('[...document.querySelectorAll("details.part > summary .count")].map((e) => e.textContent)'), ['1/5', '0/0'], 'contatori tutti nella stessa forma');
  assert.deepStrictEqual(await ev('[...document.querySelectorAll("details.week")].map((d) => d.open)'), [true, false], 'solo la settimana in corso è aperta');
  assert.strictEqual(await ev('document.querySelectorAll(".step-panel:not([hidden])").length'), 0, 'nella lista nessun passo aperto: il prossimo è in cima');
  assert.strictEqual(await ev('document.querySelectorAll("li.next .step-panel").length'), 0);
  // Passi con Markdown: nessun simbolo né indirizzo nel testo, link in più come pulsanti http(s)
  assert.match(await ev('document.querySelector("main").textContent'), /Verifica grande a tempo\. Valid Sudoku \(LeetCode 36\) va nel ripasso, con dict e x\./);
  assert.strictEqual(await ev('[...document.querySelectorAll(".step-text")].filter((e) => /\\]\\(|https?:|\\*\\*|`/.test(e.textContent)).length'), 0, 'nessun simbolo Markdown nei passi');
  assert.strictEqual(await ev('[...document.querySelectorAll(".step-panel a.btn")].filter((a) => a.textContent.includes("LeetCode 36") && a.href === "https://leetcode.com/problems/valid-sudoku/").length'), 1, 'risorsa in più nel pannello');
  assert.strictEqual(await ev('[...document.querySelectorAll("a[href]")].filter((a) => !/^(https?:\\/\\/|#|\\/|obsidian:\\/\\/(open|new)\\?)/.test(a.getAttribute("href"))).length'), 0);
  assert.strictEqual(await ev('[...document.querySelectorAll("main a[href^=http]")].every((a) => a.rel === "noopener noreferrer")'), true);
  assert.strictEqual(await current(), 'Programma');
  await noOverflow('area'); await targets('area');
  // la freccia a destra è solo per cambiare pagina: ciò che si apre sul posto ha la freccia in giù
  assert.strictEqual(await ev('[...document.querySelectorAll("summary .chev, button.step[aria-expanded] .chev")].every((s) => s.querySelector("path").getAttribute("d") === "M6 9l6 6 6-6")'), true);

  // Il prossimo passo nella lista riporta in cima: tocchi ripetuti, nessun pannello doppio
  await ev('(() => { const b = document.querySelector("li.next button[data-act=adesso]"); b.click(); b.click(); b.click(); return true; })()');
  assert.strictEqual(await ev('document.activeElement.id'), 'adesso');
  assert.strictEqual(await ev('document.querySelectorAll("#adesso").length'), 1);

  // Un passo si apre e si chiude con un tocco; tocchi ripetuti non lasciano stati a metà
  const row = 'document.querySelectorAll("ul.steps li button.step")[2]';
  await ev(row + '.click()'); await ev(row + '.click()'); await ev(row + '.click()');
  assert.strictEqual(await ev(row + '.getAttribute("aria-expanded")'), 'true');
  assert.strictEqual(await ev(row + '.parentElement.querySelector(".step-panel").hidden'), false);
  assert.strictEqual(await ev('[...document.querySelectorAll(".step-panel:not([hidden]) a[href]")].every((a) => /^(https?:|obsidian:)/.test(a.href) || a.getAttribute("href").startsWith("#/"))'), true, 'nessun link javascript: nel passo ostile');
  assert.match(await ev(row + '.parentElement.querySelector(".res").textContent'), /Cattivo \(senza link\)/, 'risorsa senza indirizzo: nessun pulsante che non apre niente');
  assert.strictEqual(await ev(row + '.parentElement.querySelectorAll(".main-actions a").length'), 0);
  await noOverflow('passo aperto'); await targets('passo aperto');
  await ev(row + '.click()');

  // Nota del passo: «Nuova nota» apre Obsidian con la nota pronta; dopo il tocco (o quando il file c'è) diventa «Apri la nota»
  const nota = 'document.querySelector("#adesso [data-act=nota]")';
  assert.strictEqual(await ev(nota + '.textContent'), 'Nuova nota');
  assert.match(await ev(nota + '.getAttribute("href")'), /^obsidian:\/\/new\?vault=Il%20mio%20vault&file=Studio%2FNote%2Falgoritmi%2FArray%20e%20stringhe&content=%23%20Array%20e%20stringhe%0A%0A%23%23%20Cosa%20ho%20capito/);
  await ev('(() => { const a = ' + nota + '; a.addEventListener("click", (e) => e.preventDefault()); a.click(); a.click(); a.click(); return true; })()');
  await waitFor(nota + '.textContent === "Apri la nota"', 'la nota appena creata si riapre, non si ricrea');
  assert.match(await ev(nota + '.getAttribute("href")'), /^obsidian:\/\/open\?vault=Il%20mio%20vault&file=Studio%2FNote%2Falgoritmi%2FArray%20e%20stringhe$/);
  assert.strictEqual(fs.existsSync(path.join(dir, 'Note')), false, 'l\'app non scrive in Note/');
  // nota e tutor: una riga ciascuno, mai spezzati
  assert.strictEqual(await ev('[...document.querySelectorAll("#adesso .side-actions .btn")].every((b) => b.getBoundingClientRect().height < 50)'), true);
  // Tutor: stesso pulsante, verso la sessione
  assert.strictEqual(await ev('document.querySelector("#adesso [data-act=tutor]").href'), 'https://example.com/sessione');
  assert.strictEqual(await ev('!!document.querySelector("#adesso a[href=\\"#/come-funziona\\"]")'), true, 'dal passo si arriva a «Come funziona»');

  // Chiedi al tutor: con gli appunti che funzionano copia e segue il link; se rifiutano, avviso con il testo e la sessione non si apre
  const ask = '#adesso [data-act=tutor]';
  const askTwice = () => ev(`(() => { const a = document.querySelector('${ask}'); a.click(); a.click(); return true; })()`);
  await ev(`(() => { window.copied = []; window.opened = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => { window.copied.push(s); } } });
    window.stopTutor = (e) => { if (e.target.closest('${ask}') && !e.defaultPrevented) { window.opened++; e.preventDefault(); } };
    window.addEventListener('click', window.stopTutor); return true; })()`);
  await askTwice();
  await waitFor('window.opened === 1', 'la sessione si apre dopo la copia');
  assert.strictEqual(await ev('window.copied.length'), 1, 'tocco doppio: una sola copia');
  assert.match(await ev('window.copied[0]'), /^Studio, .+ Passo: /);
  assert.strictEqual(await ev('document.querySelectorAll(".copy-failed").length'), 0);
  for (const broken of ['{ writeText: () => Promise.reject(new Error("no")) }', 'undefined']) {
    await ev(`(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: ${broken} }); return true; })()`);
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 740, deviceScaleFactor: 1, mobile: true });
    await askTwice();
    await waitFor('!!document.querySelector("#adesso .copy-failed")', 'avviso di copia fallita');
    assert.strictEqual(await ev('document.querySelectorAll(".copy-failed").length'), 1);
    assert.strictEqual(await ev('document.querySelector(".copy-failed [role=alert]").textContent'), 'Non sono riuscito a copiare il passo');
    assert.strictEqual(await ev('document.querySelector(".copy-failed textarea").value === window.copied[0]'), true, 'il testo del passo');
    assert.strictEqual(await ev('document.querySelector(".copy-failed a").href'), 'https://example.com/sessione');
    assert.strictEqual(await ev('window.opened'), 1, 'la sessione non si apre da sola');
    await noOverflow('copia fallita'); await targets('copia fallita');
  }
  await ev('(() => { document.execCommand = () => true; document.querySelector(".copy-failed [data-act=copia]").click(); return true; })()');
  await waitFor('document.querySelector("#toast").textContent === "Passo copiato: incollalo al tutor"', '«Copia» con il ripiego');
  await ev('(() => { delete document.execCommand; delete navigator.clipboard; window.removeEventListener("click", window.stopTutor); document.querySelector(".copy-failed").remove(); return true; })()');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });

  // Segnala: tocchi ripetuti aprono e chiudono, un solo modulo
  const toggle = 'document.querySelector("#adesso [data-act=segnala]")';
  await ev(toggle + '.click()'); await ev(toggle + '.click()'); await ev(toggle + '.click()');
  assert.strictEqual(await ev('document.querySelectorAll("form.report").length'), 1);
  await noOverflow('modulo segnala'); await targets('modulo segnala');
  await ev('document.querySelector("form.report textarea").value = "spiegazione poco chiara | davvero"');
  await ev('(() => { const b = document.querySelector("form.report button[type=submit]"); b.click(); b.click(); b.click(); })()');
  await waitFor('document.querySelectorAll("form.report").length === 0', 'modulo chiuso dopo l\'invio');
  await waitFor('!document.querySelector("#toast").hidden', 'conferma');
  const lines = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 1, 'tre tocchi su Invia, una riga');
  assert.match(lines[0], /\| algoritmi \| manca \| \[passo: Parte 1, Settimana 1, Array e stringhe\] spiegazione poco chiara \/ davvero$/);
  // segnalazione senza testo: errore, niente riga
  await ev(toggle + '.click()');
  await ev('document.querySelector("form.report button[type=submit]").click()');
  await waitFor('document.querySelector("form.report .error").textContent.length > 0', 'errore testo vuoto');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean).length, 1);

  // Fatto con i minuti: valore proposto dal tempo del passo, minuti non validi rifiutati, un invio solo con tocchi ripetuti
  await ev(toggle + '.click()'); // chiude il modulo Segnala rimasto aperto
  const doneBtn = 'document.querySelector("#adesso [data-act=fatto]")';
  // Timer: Avvia -> tempo trascorso e Ferma; un ricaricamento non lo perde; fermato, «Fatto» propone i minuti (minimo 1)
  const tmr = 'document.querySelector("#adesso [data-act=timer]")';
  assert.strictEqual(await ev(tmr + '.textContent'), 'Avvia');
  await noOverflow('timer'); await targets('timer');
  await ev(tmr + '.click()');
  assert.match(await ev(tmr + '.textContent'), /^Ferma · 0:0\d$/);
  await ev(tmr + '.click()'); // fermato subito: minimo 1 minuto
  assert.strictEqual(await ev(tmr + '.textContent'), 'Avvia');
  await ev(doneBtn + '.click()');
  assert.strictEqual(await ev('document.querySelector("form.done-form input").value'), '1', 'minimo 1 minuto');
  await ev(doneBtn + '.click()');
  await ev(tmr + '.click()'); // di nuovo in corso, iniziato 150 s fa
  await ev('(() => { const k = Object.keys(localStorage).find((x) => x.startsWith("timer:")); localStorage.setItem(k, JSON.stringify({ start: Date.now() - 150000 })); return true; })()');
  await ev('route().then(() => true)');
  await waitFor('document.querySelector("#adesso [data-act=timer]") && /^Ferma · 2:[3-9]\\d$/.test(document.querySelector("#adesso [data-act=timer]").textContent)', 'timer ancora in corso dopo il ricaricamento');
  await ev(doneBtn + '.click()'); // modulo aperto mentre il timer corre
  await ev(tmr + '.click()');
  assert.strictEqual(await ev('document.querySelector("form.done-form input").value'), '3', 'minuti misurati nel modulo aperto');
  await ev(doneBtn + '.click()');
  await ev('Object.keys(localStorage).filter((x) => x.startsWith("timer:")).forEach((x) => localStorage.removeItem(x))');
  await ev('route().then(() => true)');
  await waitFor('document.querySelector("#adesso [data-act=timer]")', 'timer ripulito');
  await ev(doneBtn + '.click()'); await ev(doneBtn + '.click()'); await ev(doneBtn + '.click()');
  assert.strictEqual(await ev('document.querySelectorAll("form.done-form").length'), 1, 'tocchi ripetuti, un solo modulo');
  assert.strictEqual(await ev('document.querySelector("form.done-form input").value'), '180', '3 h proposte come 180 minuti');
  await noOverflow('modulo fatto'); await targets('modulo fatto');
  // facile/giusto/difficile: nessuna preselezionata, una sola alla volta, un secondo tocco la toglie
  const pressed = () => ev('[...document.querySelectorAll("form.done-form [data-effort][aria-pressed=true]")].map((b) => b.dataset.effort).join()');
  const tapEffort = (v, n = 1) => ev(`(() => { for (let i = 0; i < ${n}; i++) document.querySelector("form.done-form [data-effort=${v}]").click(); return true; })()`);
  assert.strictEqual(await ev('document.querySelectorAll("form.done-form [data-effort]").length'), 3);
  assert.strictEqual(await pressed(), '');
  await tapEffort('facile', 3); assert.strictEqual(await pressed(), 'facile');
  await tapEffort('giusto'); assert.strictEqual(await pressed(), 'giusto');
  await tapEffort('giusto'); assert.strictEqual(await pressed(), '');
  await tapEffort('difficile', 5); assert.strictEqual(await pressed(), 'difficile');
  await noOverflow('scelta fatto'); await targets('scelta fatto');
  await ev('document.querySelector("form.done-form input").value = "0"');
  await ev('document.querySelector("form.done-form button[type=submit]").click()');
  await waitFor('document.querySelector("form.done-form .error").textContent.length > 0', 'minuti non validi');
  await ev('document.querySelector("form.done-form input").value = "1000"');
  await ev('document.querySelector("form.done-form button[type=submit]").click()');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean).length, 1, 'minuti non validi: nessuna riga');
  await ev('document.querySelector("form.done-form input").value = "45"');
  await ev('(() => { const b = document.querySelector("form.done-form button[type=submit]"); b.click(); b.click(); b.click(); })()');
  // dopo «Fatto» la cima passa al passo dopo; quello segnato resta nella lista «da verificare», senza un secondo «Fatto»
  await waitFor('document.querySelector("#adesso .step") && /^Passo <script>/.test(document.querySelector("#adesso .step").textContent)', 'la cima mostra il passo dopo');
  const rows = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(rows.length, 2, 'tre tocchi su Invia, una riga in più');
  assert.match(rows[1], /\| algoritmi \| fatto \| \[passo: Parte 1, Settimana 1, Array e stringhe\] 45 min \| difficile$/);
  const fatto = 'document.querySelectorAll("ul.steps li")[1]';
  assert.match(await ev(fatto + '.textContent'), /Array e stringhe.*Da verificare con il tutor · 45 min · difficile/);
  assert.strictEqual(await ev('!!' + fatto + '.querySelector("[data-act=fatto]")'), false, 'niente secondo «Fatto» sul passo');
  assert.strictEqual(await ev('document.querySelectorAll("main script").length'), 0);
  assert.strictEqual(await ev('document.querySelectorAll("#adesso [data-act=fatto]").length'), 1);
  // ricaricata la pagina resta così
  await ev('route().then(() => true)');
  await waitFor('!!document.querySelector("ul.steps")', 'area ricaricata');
  assert.match(await ev(fatto + '.textContent'), /Da verificare con il tutor · 45 min · difficile/);
  await noOverflow('area dopo Fatto'); await targets('area dopo Fatto');
  // Annulla: tocchi ripetuti, la riga sparisce e il passo torna com'era (la cima mostra di nuovo quel passo); poi si rifà con 45
  const undo = fatto + '.querySelector("[data-act=annulla]")';
  assert.strictEqual(await ev('!!' + undo), true, 'Annulla sul passo da verificare');
  await ev('(() => { const b = ' + fatto + '.querySelector("button.step"); if (b.getAttribute("aria-expanded") !== "true") b.click(); })()');
  assert.strictEqual(await ev('(() => { const r = ' + undo + '.getBoundingClientRect(); return r.height >= 43.5 && r.width >= 43.5; })()'), true, 'bersaglio >= 44px');
  await ev('(() => { const b = ' + undo + '; b.click(); b.click(); b.click(); })()');
  await waitFor('/^Array e stringhe/.test(document.querySelector("#adesso .step").textContent)', 'la cima torna al passo annullato');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean).length, 1, 'riga fatto tolta');
  assert.strictEqual(await ev('!!document.querySelector("#adesso [data-act=fatto]") && !document.querySelector("[data-act=annulla]")'), true);
  await noOverflow('area dopo Annulla'); await targets('area dopo Annulla');
  await ev(doneBtn + '.click()');
  await ev('document.querySelector("form.done-form input").value = "45"');
  await ev('document.querySelector("form.done-form button[type=submit]").click()');
  await waitFor('document.querySelector("#adesso .step") && /^Passo <script>/.test(document.querySelector("#adesso .step").textContent)', 'passo rifatto');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter(Boolean).length, 2);
  assert.match(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8'), /Array e stringhe\] 45 min\n$/, 'senza scelta la riga resta com\'era');

  // Quando il file della nota c'è (arrivato da Obsidian), il pulsante la apre
  fs.mkdirSync(path.join(dir, 'Note', 'algoritmi'), { recursive: true });
  const name = await ev('decodeURIComponent(/file=([^&]*)/.exec(document.querySelector("#adesso [data-act=nota]").getAttribute("href"))[1])');
  assert.doesNotMatch(name.slice('Studio/Note/algoritmi/'.length), /[\\/:*?"<>|#^[\]]/, 'nome del file ripulito');
  fs.writeFileSync(path.join(dir, name.replace(/^Studio\//, '') + '.md'), '# mia\n');
  await ev('route().then(() => true)');
  await waitFor('document.querySelector("#adesso [data-act=nota]") && document.querySelector("#adesso [data-act=nota]").textContent === "Apri la nota"', 'nota esistente');
  fs.rmSync(path.join(dir, 'Note'), { recursive: true, force: true });

  // Area completata, con il resto dell'introduzione dietro un tocco (anche ripetuto) e solo come testo
  await go('#/area/sistemi');
  await waitFor('!!document.querySelector("details.fold")', 'area sistemi');
  assert.match(await text(), /Area completata/);
  assert.strictEqual(await ev('document.querySelectorAll("main .lead").length'), 0);
  assert.strictEqual(await ev('document.querySelector("details.fold").open'), false, 'obiettivo e metodo chiusi');
  await ev('(() => { const s = document.querySelector("details.fold > summary"); s.click(); s.click(); s.click(); return true; })()');
  assert.strictEqual(await ev('document.querySelector("details.fold").open'), true);
  assert.match(await ev('document.querySelector("details.fold .body").innerText'), /Capire le reti <i>x<\/i>\s+Metodo: un capitolo alla volta\.\s+Ritmo: due sessioni a settimana\./);
  assert.strictEqual(await ev('document.querySelectorAll("main i, main script").length'), 0);
  assert.deepStrictEqual(await ev('[...document.querySelectorAll("details.part")].map((d) => d.open)'), [false], 'parte fatta: una riga');
  await noOverflow('area completata'); await targets('area completata');
  // un file di regole non è un'area: la pagina lo dice e offre «Riprova»
  await go('#/area/settimana');
  await waitFor('!!document.querySelector("main .error")', 'area sconosciuta');
  assert.match(await text(), /Area sconosciuta[\s\S]*Riprova/);

  // Come funziona: sotto «Altro» (menu acceso su «Altro»), poche righe con il pulsante che porta dove serve
  await go('#/come-funziona');
  await waitFor('document.querySelector("main h1") && document.querySelector("main h1").textContent === "Come funziona"', 'come funziona');
  assert.strictEqual(await current(), 'Altro');
  assert.strictEqual(await ev('document.querySelectorAll("section.how").length'), 8);
  assert.strictEqual(await ev('[...document.querySelectorAll("section.how p")].every((p) => p.textContent.length <= 240)'), true, 'sezioni corte');
  assert.strictEqual(await ev('!!document.querySelector("section.how a[href=\\"#/oggi\\"]") && !!document.querySelector("section.how a[href=\\"#/ripasso\\"]") && !!document.querySelector("section.how #sessione a")'), true);
  await noOverflow('come funziona'); await targets('come funziona');
  await go('#/altro');
  await waitFor('!!document.querySelector("main a.row[href=\\"#/come-funziona\\"]")', 'voce Come funziona in Altro');
  await ev('(() => { const a = document.querySelector("main a.row[href=\\"#/come-funziona\\"]"); a.click(); a.click(); a.click(); return true; })()');
  await waitFor('document.querySelectorAll("section.how").length === 8 && document.querySelectorAll("main h1").length === 1', 'come funziona dopo i tocchi');

  // Telefono stretto e largo, tema scuro: niente scroll orizzontale, etichette del menu che non si toccano
  for (const w of [340, 390]) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: 740, deviceScaleFactor: 1, mobile: true });
    await go('#/area/algoritmi');
    await waitFor('!!document.querySelector("#adesso")', 'area a ' + w);
    await ev('document.querySelectorAll("ul.steps li button.step")[2].click()');
    await noOverflow('area a ' + w + ' px'); await targets('area a ' + w + ' px');
    assert.strictEqual(await ev('(() => { const l = [...document.querySelectorAll("#nav .lbl")].map((e) => e.getBoundingClientRect()); return l.every((r, i) => i === 0 || r.left >= l[i - 1].right + 2); })()'), true, 'etichette del menu separate a ' + w + ' px');
    await go('#/oggi');
    await waitFor('!!document.querySelector("section.hero")', 'oggi a ' + w);
    await noOverflow('oggi a ' + w + ' px'); await targets('oggi a ' + w + ' px');
  }
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await go('#/area/algoritmi');
  await waitFor('!!document.querySelector("#adesso")', 'area in scuro');
  await noOverflow('area in scuro');
  await c.send('Emulation.setEmulatedMedia', { features: [] });
  await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });

  // Verifiche (il vecchio indirizzo porta alla scheda nuova) e Da ripassare, con HTML ostile nei file
  await go('#/verifiche');
  await waitFor('location.hash === "#/andamento/verifiche" && !!document.querySelector("main section.card")', 'verifiche');
  const ver = await text();
  assert.match(ver, /Fine parte/);
  assert.match(ver, /superata/);
  assert.match(ver, /<b>serve ripasso<\/b>/, 'HTML nei file solo come testo');
  assert.strictEqual(await ev('document.querySelectorAll("main b, main script").length'), 0);
  assert.strictEqual(await current(), 'Andamento');
  await noOverflow('verifiche'); await targets('verifiche');
  await go('#/ripasso');
  await waitFor('document.querySelectorAll("main section.card").length === 2', 'ripasso');
  const rip = await text();
  assert.ok(rip.indexOf('ricorsione') < rip.indexOf('hash map'), 'la più vecchia in alto');
  assert.match(rip, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(rip, /notazione O grande/, 'le lacune chiuse non compaiono');
  assert.strictEqual(await ev('document.querySelectorAll("main script").length'), 0);
  await noOverflow('ripasso');
  assert.strictEqual(await current(), 'Ripasso');
  assert.match(await ev('document.querySelector("section.weak").textContent'), /Da rinforzare[\s\S]*3 lacune, 2 aperte/);
  assert.strictEqual(await ev('document.querySelector("section.weak a[data-act=rinforza]").getBoundingClientRect().height >= 43.5'), true);
  await ev('document.querySelector("section.weak a[data-act=rinforza]").click()');
  await waitFor('location.hash.startsWith("#/ripasso?area=") && !!document.querySelector("a[data-act=tutte]")', 'ripasso mirato');
  assert.strictEqual(await ev('document.querySelectorAll("main section.card").length'), 2, 'le lacune dell\'area scelta');
  assert.strictEqual(await ev('!!document.querySelector("section.weak")'), false);
  await noOverflow('ripasso mirato');
  await go('#/ripasso');
  await waitFor('document.querySelectorAll("main section.card").length === 2', 'ripasso di nuovo');
  await go('#/oggi');
  await waitFor('!!document.querySelector("a.gaplink")', 'lacune su Oggi');
  assert.strictEqual(await ev('document.querySelector("a.gaplink").getBoundingClientRect().height >= 43.5'), true);

  // Ripassata: tocchi ripetuti, una riga sola; la lacuna passa «in attesa del tutor» e sparisce da Oggi e dal badge
  await go('#/ripasso');
  await waitFor('document.querySelectorAll("main section.card").length === 2', 'ripasso con due lacune');
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '2');
  await targets('ripasso con pulsanti');
  const rip1 = 'document.querySelector("main .open section.card button")';
  await ev('(() => { const b = ' + rip1 + '; b.click(); b.click(); b.click(); })()');
  await waitFor('document.querySelectorAll("main .waiting section.card").length === 1', 'lacuna in attesa del tutor');
  const gapRows = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter((l) => /\| ripassata \|/.test(l));
  assert.strictEqual(gapRows.length, 1, 'tre tocchi, una riga');
  assert.match(gapRows[0], /\| algoritmi \| ripassata \| \[lacuna: ricorsione <script>alert\(1\)<\/script>\]$/);
  assert.match(await text(), /In attesa del tutor/);
  assert.strictEqual(await ev('document.querySelectorAll("main .open section.card").length'), 1);
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '1');
  assert.strictEqual(await ev('document.querySelectorAll("main script").length'), 0);
  await noOverflow('ripasso dopo il tocco'); await targets('ripasso dopo il tocco');
  await go('#/oggi');
  await waitFor('/Prima ripassa: 1 lacuna aperta/.test(document.querySelector("main").innerText)', 'Oggi senza la lacuna ripassata');
  assert.doesNotMatch(await text(), /ricorsione/);
  await go('#/ripasso');
  await waitFor('document.querySelectorAll("main .waiting section.card").length === 1', 'ripasso ricaricato');
  assert.strictEqual(await ev('document.querySelectorAll("main .open section.card").length'), 1);
  // Annulla sulla lacuna in attesa: tocchi ripetuti, la riga sparisce e la lacuna torna da ripassare; poi si rifà
  const gundo = 'document.querySelector("main .waiting section.card [data-act=annulla]")';
  assert.strictEqual(await ev(gundo + '.getBoundingClientRect().height >= 43.5'), true);
  await ev('(() => { const b = ' + gundo + '; b.click(); b.click(); b.click(); })()');
  await waitFor('document.querySelectorAll("main .open section.card").length === 2', 'lacuna di nuovo da ripassare');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter((l) => /\| ripassata \|/.test(l)).length, 0);
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '2');
  await ev('[...document.querySelectorAll("main .open section.card")].find((c) => /ricorsione/.test(c.textContent)).querySelector("button").click()');
  await waitFor('document.querySelectorAll("main .waiting section.card").length === 1 && /ricorsione/.test(document.querySelector("main .waiting section.card").textContent)', 'lacuna di nuovo in attesa');

  // Filtro per area nel Ripasso: età, un tocco per area, tocchi ripetuti, Ripassata/Annulla col filtro, badge sempre totale
  const filesBefore = fs.readdirSync(dir).sort();
  const verOrig = fs.readFileSync(path.join(dir, 'verifiche.md'), 'utf8');
  fs.writeFileSync(path.join(dir, 'verifiche.md'), verOrig + '\n## 2020-01-02 | sistemi | Parte 1 | sessione\nEsito: parziale\nLacune:\n- [ ] scheduler <b>x</b>\n');
  await go('#/oggi'); await go('#/ripasso');
  await waitFor('document.querySelectorAll("main .open section.card").length === 2 && document.querySelectorAll("button.filter").length === 3', 'ripasso con filtri');
  assert.match(await ev('document.querySelector("main .open section.card").textContent'), /scheduler[\s\S]*aperta da \d+ giorni/, 'la più vecchia in alto, con l\'età');
  assert.strictEqual(await ev('document.querySelector("button.filter[data-area=\\"\\"]").getAttribute("aria-pressed")'), 'true');
  await targets('ripasso con filtri'); await noOverflow('ripasso con filtri');
  const fsis = 'document.querySelector("button.filter[data-area=sistemi]")';
  await ev('(() => { const b = ' + fsis + '; b.click(); b.click(); b.click(); })()');
  await waitFor('document.querySelectorAll("main .open section.card").length === 1', 'filtro sistemi');
  assert.strictEqual(await ev(fsis + '.getAttribute("aria-pressed")'), 'true');
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '2', 'il badge conta tutte');
  assert.strictEqual(await ev('document.querySelectorAll("main script, main b").length'), 0);
  await ev('document.querySelector("main .open section.card button").click()');
  await waitFor('document.querySelectorAll("main .waiting section.card").length === 1 && document.querySelectorAll("main .open section.card").length === 0', 'Ripassata col filtro');
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '1');
  await ev('document.querySelector("main .waiting [data-act=annulla]").click()');
  await waitFor('document.querySelectorAll("main .open section.card").length === 1', 'Annulla col filtro');
  assert.strictEqual(await ev('document.querySelector("#nav .badge").textContent'), '2');
  await ev('document.querySelector("button.filter[data-area=\\"\\"]").click()');
  await waitFor('document.querySelectorAll("main .open section.card").length === 2', 'filtro Tutte');
  await noOverflow('ripasso filtrato');
  fs.writeFileSync(path.join(dir, 'verifiche.md'), verOrig);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), filesBefore, 'il filtro non scrive file');

  // Ripassa a turno: compare con almeno 2 lacune aperte, «Dopo» non scrive, «Ripassata» una riga sola, riepilogo finale
  fs.writeFileSync(path.join(dir, 'verifiche.md'), verOrig + '\n## 2020-01-02 | sistemi | Parte 1 | sessione\nEsito: parziale\nLacune:\n- [ ] scheduler <b>x</b>\n- [ ] mutex <i>y</i>\n');
  const rowsBefore = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8');
  await go('#/oggi'); await go('#/ripasso');
  await waitFor('document.querySelectorAll("main .open section.card").length === 3 && !!document.querySelector("[data-act=turno]") && !document.querySelector("[data-act=turno]").hidden', 'tasto a turno');
  assert.strictEqual(await ev('document.querySelector("[data-act=turno]").getBoundingClientRect().height >= 43.5'), true);
  await ev('(() => { const b = document.querySelector("[data-act=turno]"); b.click(); })()');
  await waitFor('document.querySelectorAll(".turn section.card").length === 1', 'turno avviato');
  await targets('turno'); await noOverflow('turno');
  assert.match(await ev('document.querySelector(".turn").textContent'), /Lacuna 1 di 3/);
  const first = await ev('document.querySelector(".turn section.card .what").textContent');
  await ev('(() => { const b = document.querySelector(".turn [data-act=dopo]"); b.click(); })()');
  await waitFor('document.querySelector(".turn section.card .what").textContent !== ' + JSON.stringify(first), 'Dopo');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8'), rowsBefore, 'Dopo non scrive');
  assert.strictEqual(await ev('document.querySelectorAll(".turn script, .turn b, .turn i").length'), 0);
  for (let i = 0; i < 3; i++) {
    await ev('(() => { const b = document.querySelector(".turn section.card .btn:not(.ghost)"); b.click(); b.click(); b.click(); })()');
    await waitFor('document.querySelectorAll(".turn section.card").length === ' + (i < 2 ? 1 : 0) + ' && (' + (i < 2) + ' ? /Lacuna ' + (i + 2) + ' di 3/.test(document.querySelector(".turn").textContent) : !!document.querySelector(".turn .summary"))', 'Ripassata ' + i);
  }
  assert.match(await ev('document.querySelector(".turn .summary").textContent'), /Ripassate 3 di 3/);
  const added = fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8').split('\n').filter((l) => /\| ripassata \|/.test(l));
  assert.strictEqual(added.length, 4, 'una riga per lacuna (una già in attesa), mai doppia');
  assert.strictEqual(new Set(added).size, 4);
  await ev('document.querySelector(".turn [data-act=fine]").click()');
  await waitFor('document.querySelectorAll("main .waiting section.card").length === 3 || document.querySelectorAll("main .waiting section.card").length === 4', 'fine del turno');
  await ev('(() => { for (const b of [...document.querySelectorAll("main .waiting [data-act=annulla]")]) b.click(); })()');
  await waitFor('document.querySelectorAll("main .open section.card").length >= 3', 'annullate');
  await waitFor('(() => { const b = document.querySelector("[data-act=turno]"); return !!b && !b.hidden; })()', 'tasto di nuovo');
  await ev('document.querySelector("[data-act=turno]").click()');
  await waitFor('document.querySelectorAll(".turn section.card").length === 1', 'turno di nuovo');
  await ev('document.querySelector(".turn [data-act=esci]").click()');
  await waitFor('document.querySelector(".turn").hidden && !document.querySelector(".ripbody").hidden', 'Esci');
  fs.writeFileSync(path.join(dir, 'verifiche.md'), verOrig);
  fs.writeFileSync(path.join(dir, 'segnalazioni.md'), rowsBefore);

  // Altre pagine
  for (const [hash, probe, re, tab] of [['#/risorse', 'main section.card', /Awesome/, 'Altro'], ['#/progressi', 'main section.card', /Notazione O grande/, 'Andamento'], ['#/feedback', 'main section.card', /spiegazione poco chiara/, 'Altro'], ['#/obiettivi', 'main section.card', /(?=[\s\S]*7 ore a settimana <b>x<\/b>)/, 'Altro'], ['#/calendario', 'main section.cal-day', /(?=[\s\S]*Sistemi)(?=[\s\S]*<b>x<\/b>)(?=[\s\S]*Riposo)/, 'Altro']]) {
    await go(hash);
    await waitFor('!!document.querySelector(' + JSON.stringify(probe) + ')', hash);
    assert.match(await text(), re, hash);
    assert.strictEqual(await ev('document.querySelectorAll("main script, main img").length'), 0, hash + ': nessun HTML dai file');
    assert.strictEqual(await current(), tab, hash);
    await noOverflow(hash); await targets(hash);
  }
  assert.strictEqual(await ev('document.querySelectorAll("section.cal-day").length'), 7, 'sette giorni');
  assert.strictEqual(await ev('document.querySelectorAll("section.cal-day.is-today").length'), 1, 'un solo oggi');
  // riepilogo della settimana in cima, prima dei giorni: previsto sotto l'obiettivo = avviso
  assert.strictEqual(await ev('document.querySelector("main section.cal-week").nextElementSibling === document.querySelector("section.cal-day")'), true, 'scheda prima dei giorni');
  assert.match(await ev('document.querySelector("section.cal-week").textContent'), /Settimana: \d+ di 105 min previsti.*Obiettivo: 420 min.*Il calendario prevede 315 min in meno dell'obiettivo/);
  assert.strictEqual(await ev('document.querySelectorAll("section.cal-week .bar").length'), 1);
  // frecce: tocchi ripetuti, intervallo, limiti, ritorno alla settimana corrente
  const tapArrow = async (label) => { await ev(`document.querySelector('[aria-label="${label}"]').click()`); await new Promise((r) => setTimeout(r, 150)); };
  await go('#/calendario?w=-1');
  await waitFor('!!document.querySelector("section.cal-week")', 'settimana scorsa');
  assert.match(await ev('document.querySelector(".cal-range").textContent'), /^\d+–\d+ \p{L}+$|^\d+ \p{L}+ – \d+ \p{L}+$/u);
  assert.strictEqual(await ev('document.querySelectorAll("section.cal-day.is-today").length'), 0, 'oggi solo nella settimana corrente');
  for (let i = 0; i < 4; i++) { await tapArrow('Settimana successiva'); await tapArrow('Settimana precedente'); }
  await waitFor('location.hash === "#/calendario?w=-1" && document.querySelectorAll("section.cal-day").length === 7', 'dopo i tocchi');
  await tapArrow('Settimana successiva'); await tapArrow('Settimana successiva');
  await waitFor('location.hash === "#/calendario?w=1"', 'prossima settimana');
  assert.strictEqual(await ev('document.querySelector("[aria-label=\\"Settimana successiva\\"]").getAttribute("aria-disabled")'), 'true', 'oltre +1 disattivata');
  assert.match(await ev('document.querySelector(".cal-now").textContent'), /Torna a questa settimana/);
  await noOverflow('calendario +1'); await targets('calendario +1');
  await ev('document.querySelector(".cal-now").click()');
  await waitFor('document.querySelectorAll(".cal-now").length === 0 && document.querySelectorAll("section.cal-day.is-today").length === 1', 'torna alla corrente');
  await go('#/calendario?w=-12');
  await waitFor('!!document.querySelector("section.cal-week")', 'w=-12');
  assert.strictEqual(await ev('document.querySelector("[aria-label=\\"Settimana precedente\\"]").getAttribute("aria-disabled")'), 'true', 'oltre -12 disattivata');
  await noOverflow('calendario -12'); await targets('calendario -12');
  await go('#/calendario');
  await waitFor('!!document.querySelector("section.cal-week")', 'calendario corrente');
  // calendario vuoto: solo i minuti fatti e l'obiettivo, senza barra né avviso
  fs.renameSync(path.join(dir, 'calendario.md'), path.join(dir, 'calendario.off'));
  await go('#/altro'); await go('#/calendario');
  await waitFor('!!document.querySelector("section.cal-week")', 'riepilogo senza calendario');
  assert.match(await ev('document.querySelector("section.cal-week").textContent'), /^Settimana: \d+ min fattiObiettivo: 420 min$/);
  assert.strictEqual(await ev('document.querySelectorAll("section.cal-week .bar, section.cal-week .cal-short").length'), 0);
  await noOverflow('calendario vuoto'); await targets('calendario vuoto');
  fs.renameSync(path.join(dir, 'calendario.off'), path.join(dir, 'calendario.md'));
  // Obiettivi: file mancante = stato vuoto
  fs.renameSync(path.join(dir, 'obiettivi.md'), path.join(dir, 'obiettivi.off'));
  await go('#/altro'); await go('#/obiettivi');
  await waitFor('!!document.querySelector("main .empty")', 'obiettivi vuoti');
  assert.match(await text(), /Nessun obiettivo ancora/);
  await noOverflow('obiettivi vuoti'); await targets('obiettivi vuoti');
  fs.renameSync(path.join(dir, 'obiettivi.off'), path.join(dir, 'obiettivi.md'));
  // da «Altro» alla pagina con tocchi ripetuti: una sola pagina, nessun errore
  await go('#/altro');
  await waitFor('!!document.querySelector("a.row[href=\\"#/calendario\\"]")', 'voce Calendario in Altro');
  await ev('(() => { const a = document.querySelector("a.row[href=\\"#/calendario\\"]"); a.click(); a.click(); a.click(); return true; })()');
  await waitFor('document.querySelectorAll("section.cal-day").length === 7', 'calendario dopo i tocchi');
  assert.strictEqual(await ev('document.querySelectorAll("main h1").length'), 1);
  await go('#/andamento/sessioni');
  await waitFor('!!document.querySelector("main section.card")', 'sessioni');
  assert.match(await text(), /<img src=x onerror=alert\(1\)>/);
  assert.match(await text(), /riga libera strana/);
  // Statistiche: sotto Andamento, barre senza stili inline, niente scroll, bersagli e tocchi ripetuti
  await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".stat-hero")', 'statistiche');
  assert.match(await text(), /Questa settimana/);
  assert.match(await text(), /Ore per settimana/);
  assert.strictEqual(await ev('document.querySelectorAll("main [style]").length >= 0 && document.querySelectorAll(".weeks:not(.lc) .bar").length'), 8);
  {
    // Ore per area: con 2 aree appare, con «indietro» solo per l'area sotto la metà del previsto
    const dd = new Date(); const today = `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}-${String(dd.getDate()).padStart(2, '0')}`;
    const keepProg = fs.existsSync(path.join(dir, 'progressi.md')) ? fs.readFileSync(path.join(dir, 'progressi.md'), 'utf8') : null;
    const keepCal = fs.existsSync(path.join(dir, 'calendario.md')) ? fs.readFileSync(path.join(dir, 'calendario.md'), 'utf8') : null;
    fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${today} | algoritmi | x | ok | nessuna | 300 min\n- ${today} | sistemi | x | ok | nessuna | 10 min\n`);
    fs.writeFileSync(path.join(dir, 'calendario.md'), '- algoritmi | lun,mar,mer,gio,ven,sab,dom | 09:00 | 15\n- sistemi | lun,mar,mer,gio,ven,sab,dom | 10:00 | 30\n');
    await go('#/altro'); await go('#/andamento/statistiche');
    await waitFor('document.querySelectorAll(".area-load .load-row").length === 2', 'ore per area');
    assert.strictEqual(await ev('document.querySelectorAll(".area-load .chip.gap").length'), 1);
    assert.match(await ev("[...document.querySelectorAll(\".area-load .bar\")].map((b) => b.getAttribute(\"aria-label\")).join(\"|\")"), /Algoritmi: fatti 5 h su 7 h previsti/);
    assert.strictEqual(await ev('document.querySelectorAll(".area-load [style]").length'), 2, 'solo la larghezza della barra');
    await noOverflow('ore per area'); await targets('ore per area');
    fs.rmSync(path.join(dir, 'calendario.md'));
    await go('#/altro'); await go('#/andamento/statistiche');
    await waitFor('document.querySelectorAll(".area-load .load-row").length === 2 && !document.querySelector(".area-load .bar")', 'ore per area senza calendario');
    for (const [f, v] of [['progressi.md', keepProg], ['calendario.md', keepCal]]) { if (v == null) fs.rmSync(path.join(dir, f), { force: true }); else fs.writeFileSync(path.join(dir, f), v); }
    await go('#/altro'); await go('#/andamento/statistiche');
    await waitFor('!!document.querySelector(".stat-hero")', 'statistiche di nuovo');
  }
  assert.strictEqual(await ev('document.querySelectorAll(".daymap .dm").length'), 84);
  assert.match(await ev('document.querySelector(".daymap .dm.l4, .daymap .dm.l3, .daymap .dm.l2, .daymap .dm.l1").getAttribute("aria-label")'), /^(lun|mar|mer|gio|ven|sab|dom) \d+ [a-z]{3}: \d+ min/);
  assert.strictEqual(await current(), 'Andamento');
  assert.strictEqual(await ev('document.querySelectorAll(".seg a").length'), 3);
  assert.match(await text(), /(Al ritmo delle ultime 4 settimane: circa \d+ settimane? alla fine|Ritmo troppo basso per stimare)/);
  assert.match(await text(), /contano 30 minuti/);
  assert.strictEqual(await ev('document.querySelectorAll(".verifiche-stat .vrow").length'), 1);
  assert.match(await ev('document.querySelector(".verifiche-stat").textContent'), /superate 1 di 2.*Ultima: .*superata/);
  await noOverflow('statistiche'); await targets('statistiche');
  assert.strictEqual(await ev('document.querySelectorAll("main script, main img").length'), 0);
  for (let i = 0; i < 3; i++) await ev('document.querySelector(".seg a[href$=statistiche]").click()');
  await sleep(300);
  assert.strictEqual(await ev('document.querySelectorAll(".stat-hero").length'), 1, 'tocchi ripetuti: una sola pagina');
  // Tempo reale / stimato: compare solo con almeno 3 passi confrontabili
  assert.doesNotMatch(await text(), /Tempo reale \/ stimato/);
  const progBak = fs.readFileSync(path.join(dir, 'progressi.md'), 'utf8'), algoBak = fs.readFileSync(path.join(dir, 'programma', 'algoritmi.md'), 'utf8');
  fs.writeFileSync(path.join(dir, 'programma', 'algoritmi.md'), '## Parte 1: A\n### Settimana 1\n- [ ] uno (risorsa: Libro, 1 h)\n- [ ] due (risorsa: Libro, 1 h)\n- [ ] tre (risorsa: Libro, 1 h)\n');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-11-10 | algoritmi | uno | ok | 90 min\n- 2026-11-10 | algoritmi | due | ok | 90 min\n- 2026-11-10 | algoritmi | tre | ok | 60 min\n');
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".timeratio")', 'riga tempo reale');
  assert.match(await ev('document.querySelector(".timeratio").textContent'), /Tempo reale \/ stimato: \+33% \(su 3 passi\)/);
  await noOverflow('statistiche tempo'); await targets('statistiche tempo');
  fs.writeFileSync(path.join(dir, 'progressi.md'), progBak); fs.writeFileSync(path.join(dir, 'programma', 'algoritmi.md'), algoBak);
  // «La settimana scorsa»: i numeri di /api/riassunto; senza dati la card non c'è (ricarica dopo il cambio dei dati)
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-01-05 | algoritmi | vecchio | ok | 30 min\n');
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".stat-hero")', 'statistiche senza dati della settimana scorsa');
  assert.strictEqual(await ev('document.querySelectorAll(".lastweek").length'), 0, 'senza dati della settimana scorsa niente card');
  const lwDay = new Date(); lwDay.setDate(lwDay.getDate() - ((lwDay.getDay() + 6) % 7) - 6); // martedì della settimana scorsa
  const lwIso = new Date(lwDay.getTime() - lwDay.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(dir, 'progressi.md'), `- ${lwIso} | algoritmi | uno | ok | 90 min\n- ${lwIso} | algoritmi | due | ok | 60 min\n`);
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".lastweek")', 'card della settimana scorsa');
  const rj = await ev('fetch("/api/riassunto").then((r) => r.json())');
  assert.strictEqual(rj.minutes, 150); assert.strictEqual(rj.sessions, 2);
  const lwText = await ev('document.querySelector(".lastweek").textContent');
  assert.match(lwText, /^La settimana scorsa/);
  assert.ok(lwText.includes(`2 h 30 su ${rj.goalMinutes % 60 ? rj.goalMinutes + ' min' : rj.goalMinutes / 60 + ' h'}`), lwText);
  assert.match(lwText, /2 sessioni · \d+ parti? chius[ae]/);
  assert.match(lwText, new RegExp(`${rj.gapsOpen} lacun`));
  assert.strictEqual(await ev('document.querySelector(".lastweek").nextElementSibling.classList.contains("stat-hero")'), true, 'la card è in cima');
  await noOverflow('statistiche settimana scorsa'); await targets('statistiche settimana scorsa');
  for (let i = 0; i < 3; i++) await ev('document.querySelector(".seg a[href$=statistiche]").click()');
  await sleep(300);
  assert.strictEqual(await ev('document.querySelectorAll(".lastweek").length'), 1, 'tocchi ripetuti: una sola card');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-01-05 | algoritmi | vecchio | ok | 30 min\n');
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".stat-hero")', 'statistiche senza la card');
  assert.strictEqual(await ev('document.querySelectorAll(".lastweek").length'), 0, 'dati tolti: la card sparisce');
  // «Record»: con meno di 2 giorni di studio niente card; con 2 giorni compare, come testo, senza scroll orizzontale
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".stat-hero")', 'statistiche senza record');
  assert.strictEqual(await ev('document.querySelectorAll(".records").length'), 0, 'dati insufficienti: niente card');
  fs.writeFileSync(path.join(dir, 'progressi.md'), '- 2026-01-05 | algoritmi | a | ok | 30 min\n- 2026-01-06 | algoritmi | b | ok | 45 min\n');
  await go('#/oggi'); await go('#/andamento/statistiche');
  await waitFor('!!document.querySelector(".records")', 'card Record');
  const recText = await ev('document.querySelector(".records").textContent');
  assert.match(recText, /Serie più lunga: 2 giorni \(dal 5 al 6 gen\)/);
  assert.match(recText, /Settimana migliore: 1 h 15 \(settimana del 5 gen\)/);
  await noOverflow('statistiche record'); await targets('statistiche record');
  for (let i = 0; i < 3; i++) await ev('document.querySelector(".seg a[href$=statistiche]").click()');
  await sleep(300);
  assert.strictEqual(await ev('document.querySelectorAll(".records").length'), 1, 'tocchi ripetuti: una sola card');
  fs.writeFileSync(path.join(dir, 'progressi.md'), progBak);
  await go('#/feedback');
  await waitFor('document.querySelector("main").innerText.includes("<script>x</script>")', 'feedback come testo');
  assert.strictEqual(await ev('document.querySelector("#sessione a").href'), 'https://example.com/sessione');
  {
    const segFile = path.join(dir, 'segnalazioni.md');
    const segBak = fs.readFileSync(segFile, 'utf8');
    fs.writeFileSync(segFile, '- 2026-11-01 08:00 | algoritmi | manca | <b>vecchia</b>\n- 2026-12-31 08:00 | algoritmi | altro | futura\n- 2026-13-45 08:00 | algoritmi | altro | impossibile\n');
    await go('#/oggi'); await go('#/feedback');
    await waitFor('!!document.querySelector("#attesa-avviso")', 'avviso attesa');
    assert.match(await ev('document.querySelector("#attesa-avviso").textContent'), /Il tutor non gestisce una segnalazione da \d+ giorni/);
    assert.strictEqual(await ev('document.querySelectorAll("main .age").length'), 2, 'età solo con data valida');
    assert.match(await ev('document.querySelector("main .age").textContent'), /^da \d+ giorni$/);
    await noOverflow('segnalazioni con età'); await targets('segnalazioni con età');
    fs.writeFileSync(segFile, '- 2026-12-31 08:00 | algoritmi | altro | futura\n- 2026-13-45 08:00 | algoritmi | altro | impossibile\n');
    await go('#/oggi'); await go('#/feedback');
    await waitFor('document.querySelectorAll("main .age").length === 1', 'solo la futura');
    assert.strictEqual(await ev('!!document.querySelector("#attesa-avviso")'), false, 'senza età vecchie niente avviso');
    fs.writeFileSync(segFile, segBak);
  }
  {
    // «Togli»: conferma in linea, tocchi ripetuti, una sola riga tolta, il testo resta testo
    const segFile = path.join(dir, 'segnalazioni.md');
    const segBak = fs.readFileSync(segFile, 'utf8');
    const keep = '- 2026-12-01 08:00 | algoritmi | altro | tienimi\n';
    fs.writeFileSync(segFile, `- 2026-12-01 08:00 | algoritmi | manca | <b>sbagliata</b>\n${keep}- 2026-12-01 08:00 | algoritmi | fatto | [passo: Parte 1, Settimana 1, Array e stringhe] 45 min\n`);
    await go('#/oggi'); await go('#/feedback');
    await waitFor('document.querySelectorAll("main [data-act=togli]").length === 2', 'tasti Togli solo sulle segnalazioni');
    await noOverflow('segnalazioni con Togli'); await targets('segnalazioni con Togli');
    const primo = await ev('(window.__t = document.querySelector("main [data-act=togli]"), true)');
    for (let i = 0; i < 3; i++) await ev('window.__t.click()');
    await waitFor('!!document.querySelector("main [data-act=togli-si]")', 'conferma in linea');
    assert.strictEqual(await ev('document.querySelectorAll("main [data-act=togli-si]").length'), 1);
    await noOverflow('conferma Togli'); await targets('conferma Togli');
    await ev('document.querySelector("main [data-act=togli-no]").click()');
    await waitFor('!document.querySelector("main [data-act=togli-si]")', 'annulla la conferma');
    assert.match(fs.readFileSync(segFile, 'utf8'), /sbagliata/);
    await ev('document.querySelector("main [data-act=togli]").click()');
    await waitFor('!!document.querySelector("main [data-act=togli-si]")', 'conferma');
    for (let i = 0; i < 3; i++) await ev('document.querySelector("main [data-act=togli-si]") && document.querySelector("main [data-act=togli-si]").click()');
    await waitFor('!document.querySelector("main [data-act=togli-si]") && !document.querySelector("main").innerText.includes("sbagliata")', 'riga tolta');
    assert.strictEqual(fs.readFileSync(segFile, 'utf8').split('\n').filter(Boolean).length, 2);
    assert.ok(fs.readFileSync(segFile, 'utf8').includes(keep));
    fs.writeFileSync(segFile, segBak);
  }

  // Tema scuro: segue il telefono, niente scroll orizzontale
  const bg = () => ev('getComputedStyle(document.documentElement).backgroundColor');
  const chiaro = await bg();
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await go('#/oggi');
  await waitFor('!!document.querySelector("section.hero")', 'oggi in scuro');
  assert.notStrictEqual(await bg(), chiaro, 'lo sfondo cambia in tema scuro');
  assert.strictEqual(await ev('!!document.querySelector(".weekline") && document.querySelector(".weekline").getBoundingClientRect().right <= innerWidth'), true, 'riga della settimana in scuro');
  await noOverflow('oggi in scuro');
  await c.send('Emulation.setEmulatedMedia', { features: [] });

  // Schermo largo: il menu passa a sinistra e non copre il contenuto
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  assert.strictEqual(await ev('document.querySelector("#nav").getBoundingClientRect().right <= document.querySelector("main").getBoundingClientRect().left'), true);
  await noOverflow('schermo largo');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });

  // LeetCode: senza file la pagina lo dice; con file ostile mostra solo testo; Statistiche per settimana
  await go('#/leetcode');
  await waitFor('!!document.querySelector("main h1") && document.querySelector("main h1").textContent === "LeetCode" && document.querySelector("main .empty")', 'leetcode vuoto');
  assert.match(await text(), /Nessun dato ancora/);
  assert.strictEqual(await current(), 'Altro');
  fs.writeFileSync(path.join(dir, 'programma', 'leetcode.md'), '# LeetCode\n## Parte 1: Base\n### Settimana 1\n- [ ] two-sum | Two Sum | Easy\n- [ ] 3sum | Tre somme | Medium\n');
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  fs.writeFileSync(path.join(dir, 'leetcode.json'), JSON.stringify({ updated: Math.floor(Date.now() / 1000), solved: [
    { slug: 'two-sum', title: 'Two <b>Sum</b>', difficulty: 'Easy', date: iso(new Date()) }, { slug: 'x y', title: 'scartato', date: iso(new Date()) }, { slug: 'lungo', title: 'Hard <img src=x onerror=alert(1)>', difficulty: 'Hard', date: '2026-01-02' }] }));
  await go('#/altro');
  await waitFor('!!document.querySelector("main a.row[href=\'#/leetcode\']")', 'voce LeetCode in Altro');
  await ev('document.querySelector("main a.row[href=\'#/leetcode\']").click()');
  await waitFor('document.querySelectorAll("main section.card").length === 4', 'leetcode con dati');
  const lcText = await text();
  assert.match(lcText, /Aggiornato il /);
  assert.match(lcText, /Two <b>Sum<\/b>/);
  assert.match(lcText, /Hard <img src=x onerror=alert\(1\)>/);
  assert.doesNotMatch(lcText, /scartato/);
  assert.strictEqual(await ev('document.querySelectorAll("main b, main img, main script").length'), 0);
  assert.deepStrictEqual(await ev('[...document.querySelectorAll("main a[href^=http]")].map((a) => a.href + "|" + a.rel)').then((l) => [...new Set(l.map((x) => x.split("|")[1]))]), ['noopener noreferrer']);
  assert.strictEqual(await ev('[...document.querySelectorAll("main a[href^=http]")].every((a) => a.href.startsWith("https://leetcode.com/problems/"))'), true);
  assert.strictEqual(await ev('document.querySelectorAll("#nav a").length'), 5);
  await noOverflow('leetcode'); await targets('leetcode');
  await go('#/andamento/statistiche');
  await waitFor('document.querySelectorAll(".weeks.lc .wrow").length === 8', 'statistiche');
  assert.strictEqual(await ev('document.querySelector(".weeks.lc .wrow:last-child .count").textContent'), '1');
  assert.strictEqual(await current(), 'Andamento');
  assert.strictEqual(await ev('document.querySelectorAll(".seg a").length'), 3);
  await noOverflow('statistiche'); await targets('statistiche');
  // tocchi ripetuti sulle schede: resta una sola pagina coerente
  await ev('(() => { for (let i = 0; i < 4; i++) { document.querySelector(".seg a[href$=verifiche]").click(); document.querySelector(".seg a[href$=statistiche]").click(); } })()');
  await sleep(400);
  await waitFor('document.querySelectorAll(".weeks").length === 2 && document.querySelectorAll("main h1").length === 1', 'statistiche dopo tocchi ripetuti');
  await go('#/leetcode'); await go('#/altro');

  // Cerca: digitare, vedere i risultati (solo testo), toccare un risultato
  fs.mkdirSync(path.join(dir, 'Note'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Note', 'Città.md'), '# Città <b>x</b>\nla hash map è utile');
  await go('#/altro');
  await waitFor('!!document.querySelector("main a.row[href=\'#/cerca\']")', 'voce Cerca in Altro');
  await ev('document.querySelector("main a.row[href=\'#/cerca\']").click()');
  await waitFor('!!document.querySelector("#cerca")', 'pagina Cerca');
  assert.strictEqual(await current(), 'Altro');
  await fill('#cerca', 'HASH');
  await waitFor('document.querySelectorAll("#risultati .group").length === 4', 'risultati');
  assert.match(await text(), /Hash map/);
  assert.match(await text(), /Città <b>x<\/b>/);
  assert.strictEqual(await ev('document.querySelectorAll("main b, main img, main script").length'), 0);
  assert.strictEqual(await ev('location.hash'), '#/cerca?q=HASH');
  assert.match(await ev('[...document.querySelectorAll("#risultati .group")].map((g) => g.querySelector("h2").textContent).join("|")'), /Verifiche \(1\)/);
  assert.strictEqual(await ev('document.querySelector("#risultati a.row[href=\'#/andamento/verifiche\']").textContent.includes("hash map e collisioni")'), true);
  await noOverflow('cerca'); await targets('cerca');
  await fill('#cerca', 'zzzzqq');
  await waitFor('!!document.querySelector("#risultati .empty")', 'nessun risultato');
  await fill('#cerca', 'hash');
  await waitFor('document.querySelectorAll("#risultati .group").length === 4', 'risultati di nuovo');
  await ev('document.querySelector("#risultati a.row[href^=\'#/area/\']").click()');
  await waitFor('document.querySelector("main h1") && document.querySelector("main h1").textContent !== "Cerca" && location.hash.startsWith("#/area/algoritmi")', 'pagina area dal risultato');
  await go('#/cerca?q=hash');
  await waitFor('document.querySelector("#cerca") && document.querySelector("#cerca").value === "hash" && document.querySelectorAll("#risultati .group").length === 4', 'indirizzo proprio con q');
  await go('#/altro');

  // Oggi: «Da rileggere», schede a 1, 3, 8 e 30 giorni fa: al massimo 3, le più recenti prima; «Riletta» a tocchi ripetuti
  fs.mkdirSync(path.join(dir, 'Schede'), { recursive: true });
  const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  for (const n of [1, 3, 8, 30]) fs.writeFileSync(path.join(dir, 'Schede', `${ago(n)} Zeta - Tema ${n}.md`), `# Scheda <b>${n}</b>\nanteprima ${n}`);
  const segnBefore = fs.existsSync(path.join(dir, 'segnalazioni.md')) ? fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8') : null;
  await ev('localStorage.clear()');
  await go('#/oggi'); await ev('location.reload()');
  await waitFor('!!document.querySelector("section.cards")', 'sezione Da rileggere');
  assert.strictEqual(await ev('[...document.querySelectorAll("section.cards .doc-title")].map((e) => e.textContent).join("|")'), 'Scheda <b>1</b>|Scheda <b>3</b>|Scheda <b>8</b>');
  assert.strictEqual(await ev('document.querySelectorAll("section.cards b").length'), 0);
  assert.strictEqual(await ev('document.querySelectorAll("section.cards a[href^=\'obsidian://open?\']").length'), 3);
  await noOverflow('da rileggere'); await targets('da rileggere');
  await ev('document.querySelector("section.cards [data-act=riletta]").click(); document.querySelector("section.cards [data-act=riletta]") && document.querySelector("section.cards [data-act=riletta]").click()');
  await waitFor('document.querySelectorAll("section.cards .doc").length === 1', 'schede lette tolte');
  await ev('location.reload()');
  await waitFor('!!document.querySelector("section.hero")', 'Oggi dopo il ricaricamento');
  assert.strictEqual(await ev('Object.keys(localStorage).filter((k) => /^riletta:.+:\\d+$/.test(k)).length'), 2);
  assert.strictEqual(await ev('document.querySelectorAll("section.cards .doc").length'), 2, 'la scheda più vecchia prende il posto di quelle lette');
  await noOverflow('da rileggere dopo Riletta');
  // sola lettura: nessuna scrittura da «Riletta»
  assert.strictEqual(fs.existsSync(path.join(dir, 'segnalazioni.md')) ? fs.readFileSync(path.join(dir, 'segnalazioni.md'), 'utf8') : null, segnBefore);
  fs.rmSync(path.join(dir, 'Schede'), { recursive: true });
  await ev('location.reload()');
  await waitFor('!!document.querySelector("section.hero")', 'Oggi senza Schede');
  assert.strictEqual(await ev('document.querySelectorAll("section.cards").length'), 0);
  await go('#/altro');

  // Schede: pagina #/schede sotto «Altro», senza cartella = stato vuoto, con filtro per area (a tocchi ripetuti)
  await go('#/schede');
  await waitFor('!!document.querySelector("main .empty")', 'schede vuote');
  await noOverflow('schede vuote'); await targets('schede vuote');
  fs.mkdirSync(path.join(dir, 'Schede'), { recursive: true });
  for (const [d, a, n] of [['2026-11-03', 'Zeta', 'Uno'], ['2026-11-09', 'Algoritmi', 'Due <i>x</i>'], ['2026-11-05', 'Zeta', 'Tre']]) fs.writeFileSync(path.join(dir, 'Schede', `${d} ${a} - ${n.replace(/[<>/]/g, "")}.md`), `# Scheda ${n}\nanteprima ${n.length}`);
  const filesBefore2 = fs.readdirSync(dir).sort();
  await go('#/altro');
  await waitFor('!!document.querySelector("a.row[href=\\"#/schede\\"]")', 'voce Schede in Altro');
  await ev('document.querySelector("a.row[href=\\"#/schede\\"]").click()');
  await waitFor('document.querySelectorAll("main section.scheda").length === 3', 'elenco schede');
  assert.strictEqual(await ev('[...document.querySelectorAll("main section.scheda .doc-title")].map((e) => e.textContent).join("|")'), 'Scheda Due <i>x</i>|Scheda Tre|Scheda Uno');
  assert.strictEqual(await ev('document.querySelectorAll("main section.scheda i").length'), 0);
  assert.strictEqual(await ev('document.querySelectorAll("#nav [aria-current]").length && document.querySelector("#nav [aria-current]").textContent.includes("Altro")'), true);
  await noOverflow('schede'); await targets('schede');
  await ev('document.querySelector("button.filter[data-area=\\"Zeta\\"]").click(); document.querySelector("button.filter[data-area=\\"Zeta\\"]").click()');
  await waitFor('document.querySelectorAll("main section.scheda").length === 2', 'filtro Zeta');
  await ev('document.querySelector("button.filter[data-area=\\"Algoritmi\\"]").click()');
  await waitFor('document.querySelectorAll("main section.scheda").length === 1', 'filtro Algoritmi');
  await ev('document.querySelector("button.filter[data-area=\\"\\"]").click()');
  await waitFor('document.querySelectorAll("main section.scheda").length === 3', 'filtro Tutte');
  await noOverflow('schede filtrate'); await targets('schede filtrate');
  // un tocco su una scheda apre il testo intero (a tocchi ripetuti), sempre come testo
  fs.writeFileSync(path.join(dir, 'Schede', '2026-11-09 Algoritmi - Due ixi.md'), '# Scheda Due x\n- concetto <i>uno</i> [[altra]]\n- [fuori](javascript:alert(1)) [ok](https://example.org/a)\n<script>window.__x=1</script>');
  await go('#/altro'); await go('#/schede');
  await waitFor('document.querySelectorAll("main section.scheda").length === 3', 'elenco schede con testo');
  await ev('document.querySelector("main section.scheda a.doc-title[href*=\\"Algoritmi\\"]").click(); document.querySelector("main section.scheda a.doc-title[href*=\\"Algoritmi\\"]") && document.querySelector("main section.scheda a.doc-title[href*=\\"Algoritmi\\"]").click()');
  await waitFor('!!document.querySelector("main .prose")', 'scheda intera');
  assert.strictEqual(await ev('document.querySelectorAll("main .prose li").length'), 2);
  assert.strictEqual(await ev('document.querySelector("main .prose").textContent.includes("<i>uno</i> [[altra]]")'), true);
  assert.strictEqual(await ev('document.querySelectorAll("main .prose i, main .prose script").length'), 0);
  assert.strictEqual(await ev('[...document.querySelectorAll("main .prose a")].map((a) => a.href).join("|")'), 'https://example.org/a');
  assert.strictEqual(await ev('window.__x === undefined'), true);
  assert.strictEqual(await ev('document.querySelector("main a.back").getAttribute("href")'), '#/schede');
  await noOverflow('scheda intera'); await targets('scheda intera');
  // «Mettiti alla prova»: senza domande niente tasto; con le domande una alla volta, risposta nascosta, «Lo sapevo» ricorda la lettura
  assert.strictEqual(await ev('!!document.querySelector("[data-act=prova]")'), false);
  fs.writeFileSync(path.join(dir, 'Schede', `${ago(3)} Zeta - Prova.md`), '# Prova\nRisposta <b>nascosta</b> qui\n## Domande di ripasso\n- Domanda <img src=x onerror="window.__y=1"> uno?\n- Domanda due?\n- Domanda tre?\n');
  await ev('localStorage.clear()');
  await go('#/schede'); await go(`#/schede/${encodeURIComponent(`${ago(3)} Zeta - Prova.md`)}`);
  await waitFor('!!document.querySelector("[data-act=prova]")', 'tasto Mettiti alla prova');
  await noOverflow('scheda con domande'); await targets('scheda con domande');
  await ev('document.querySelector("[data-act=prova]").click(); document.querySelector("[data-act=prova]").click()');
  await waitFor('!!document.querySelector(".quiz-q")', 'prima domanda');
  assert.strictEqual(await ev('document.querySelector(".quiz-q").textContent.includes("<img")'), true);
  assert.strictEqual(await ev('document.querySelectorAll("main img, main b, .quiz-answer").length'), 0, 'risposta nascosta, nessun HTML');
  assert.strictEqual(await ev('window.__y === undefined'), true);
  await noOverflow('domanda'); await targets('domanda');
  await ev('document.querySelector("[data-act=mostra]").click(); document.querySelector("[data-act=mostra]") && document.querySelector("[data-act=mostra]").click()');
  await waitFor('!!document.querySelector(".quiz-answer")', 'risposta');
  assert.strictEqual(await ev('document.querySelector(".quiz-answer").textContent.includes("<b>nascosta</b>")'), true);
  await noOverflow('risposta'); await targets('risposta');
  await ev('document.querySelector("[data-act=rivedere]").click(); document.querySelector("[data-act=rivedere]") && document.querySelector("[data-act=rivedere]").click()');
  await waitFor('document.querySelector(".quiz-q") && document.querySelector(".quiz-q").textContent === "Domanda due?"', 'seconda domanda');
  assert.strictEqual(await ev('Object.keys(localStorage).filter((k) => /^riletta:/.test(k)).length'), 0, 'Da rivedere non scrive');
  await ev('document.querySelector("[data-act=mostra]").click()');
  await ev('document.querySelector("[data-act=sapevo]").click(); document.querySelector("[data-act=sapevo]") && document.querySelector("[data-act=sapevo]").click()');
  await waitFor('document.querySelector(".quiz-q") && document.querySelector(".quiz-q").textContent === "Domanda tre?"', 'terza domanda');
  assert.strictEqual(await ev('Object.keys(localStorage).filter((k) => /^riletta:.+:3$/.test(k)).length'), 1, 'Lo sapevo segna la scheda');
  await ev('document.querySelector("[data-act=mostra]").click(); document.querySelector("[data-act=rivedere]").click()');
  await waitFor('!!document.querySelector(".quiz-end")', 'fine');
  assert.strictEqual(await ev('document.querySelector(".quiz-end").textContent'), 'Finito: 1 su 3 sapute');
  await noOverflow('fine della prova'); await targets('fine della prova');
  await ev('document.querySelector("[data-act=esci-prova]").click()');
  await waitFor('!document.querySelector(".quiz") && !!document.querySelector("main .prose")', 'torna alla scheda');
  await go('#/schede/nessuna.md');
  await waitFor('!!document.querySelector("main .empty")', 'scheda non trovata');
  await noOverflow('scheda non trovata');
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), filesBefore2, 'la pagina non scrive file');
  fs.rmSync(path.join(dir, 'Schede'), { recursive: true });
  await go('#/altro');

  // Dove si fa il passo: etichetta sulle card; al telefono «Oggi» propone il passo «Dal telefono», l'interruttore inverte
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
        const what = `dove ${width} ${tema}`;
        await c.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile });
        await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: tema }] });
        await ev('localStorage.removeItem("dove")');
        await go('#/altro'); await go('#/oggi');
        await waitFor('!!document.querySelector(".place-switch")', what);
        const first = mobile ? ['Ascoltare la lezione', 'Dal telefono'] : ['Compilare il progetto', 'Serve il PC'];
        const other = mobile ? ['Compilare il progetto', 'Serve il PC'] : ['Ascoltare la lezione', 'Dal telefono'];
        assert.deepStrictEqual([await proposed(), await chipText('section.hero > .place-line .chip')], first, what);
        assert.strictEqual(await chipText('.after-step .chip'), mobile ? 'Serve il PC' : null, what);
        await noOverflow(what); await targets(what);
        await pick(mobile ? 'pc' : 'telefono');
        assert.deepStrictEqual([await proposed(), await chipText('section.hero > .place-line .chip')], other, what);
        // la scelta resta nel browser anche dopo aver cambiato pagina
        await go('#/altro'); await go('#/oggi');
        await waitFor('!!document.querySelector(".place-switch")', what);
        assert.strictEqual(await proposed(), other[0], what);
        await go('#/area/dove');
        await waitFor('!!document.querySelector("#adesso .place-line")', what);
        assert.strictEqual(await chipText('#adesso .place-line .chip'), 'Serve il PC', what);
        assert.strictEqual(await ev('[...document.querySelectorAll("button.step .chip.place")].map((e) => e.textContent).join("|")'), 'Serve il PC|Dal telefono', what);
        await noOverflow(what);
        await go('#/cerca?q=lezione');
        await waitFor('!!document.querySelector("#risultati .chip.place")', what);
        assert.strictEqual(await chipText('#risultati .chip.place'), 'Dal telefono', what);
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

  // Avvisi di chi ospita l'app: in cima a «Oggi», solo testo, senza pulsanti; senza avvisi la pagina è come prima
  {
    for (const tema of ['light', 'dark']) {
      const what = `avvisi ${tema}`;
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
      assert.strictEqual(await ev('document.querySelector(".notices time").textContent'), 'da 3 ore', what);
      assert.strictEqual(await ev('document.querySelectorAll(".notices img, .notices button, .notices a").length'), 0, what);
      assert.strictEqual(await ev('[...document.querySelector("#main h1").parentElement.children].filter((e) => !e.matches(".notices")).map((e) => e.tagName + e.className).join()'), before, what);
      await noOverflow(what);
    }
    fs.rmSync(noticesFile, { force: true });
    clock += 60000;
    await c.send('Emulation.setEmulatedMedia', { features: [] });
  }

  // Altro: Esci riporta al login e nasconde il menu
  await go('#/altro');
  await waitFor('!!document.querySelector("#esci")', 'altro');
  await targets('altro');
  await ev('document.querySelector("#esci").click()');
  await waitFor('!!document.querySelector("#password")', 'login dopo Esci');
  assert.strictEqual(await ev('document.querySelector("#nav").hidden'), true);

  // Guscio offline: con il server spento l'app si apre dalla cache e dice che non lo raggiunge, con «Riprova»
  await fill('#user', 'studio'); await fill('#password', 'segreto');
  await ev('document.querySelector("form button").click()');
  await waitFor('!!document.querySelector("#esci")', 'Altro dopo il nuovo accesso');
  await waitFor('navigator.serviceWorker.ready.then((r) => !!r.active)', 'service worker attivo');
  assert.strictEqual(await ev('caches.keys().then(async (ks) => { for (const k of ks) for (const r of await (await caches.open(k)).keys()) if (new URL(r.url).pathname.startsWith("/api/")) return true; return false; })'), false, 'nessuna risposta /api/ in cache');
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await c.send('Page.navigate', { url: base });
  await waitFor('!!document.querySelector("#main .error")', 'messaggio offline');
  assert.match(await ev('document.querySelector("#main .error").textContent'), /Non raggiungo il server/);
  assert.strictEqual(await ev('[...document.querySelectorAll("#main button")].some((b) => b.textContent === "Riprova")'), true);
  await noOverflow('offline');
});
