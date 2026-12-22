'use strict';
// Verifiche nell'app: parser di verifiche-app/<area>.md, correzione, riga `verifica` e passo «da confermare».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../lib/parser');
const { createServer, readConfig } = require('../server');
const { makeChecks } = require('./fixture');

test('parser: blocco valido, senza Ingresso, domande senza soluzione scartate, HTML come testo', () => {
  const [a, b] = P.parseChecks(`## Parte 1, Settimana 2, **Uno** (testo)
### Ingresso
Domanda: A <b>x</b>?
- [x] <img src=x>
- [ ] [link](javascript:alert(1))
### Verifica
Domanda: Breve?
Risposte: Hash map; tabella hash
Spiegazione: perché sì.
Domanda: senza soluzione
- [ ] a
- [ ] b
Domanda: due soluzioni
- [x] a
- [x] b
Domanda: senza risposte
Domanda: tutte e due le forme
- [x] a
- [ ] b
Risposte: a
## Parte 1, Settimana 2, Due
### Verifica
Domanda: C?
- [ ] no
- [x] sì
## Parte 1, Settimana 2, Solo ingresso
### Ingresso
Domanda: D?
Risposte: d
## altro titolo
### Verifica
Domanda: fuori da un blocco
Risposte: x
`);
  assert.deepStrictEqual([a.part, a.week, a.step], [1, 2, 'Uno (testo)']);
  assert.deepStrictEqual(a.ingresso.map((q) => [q.q, q.options, q.right]), [['A <b>x</b>?', ['<img src=x>', 'link'], 0]]);
  assert.deepStrictEqual(a.verifica.map((q) => [q.q, q.accepted, q.explain]), [['Breve?', ['Hash map', 'tabella hash'], 'perché sì.']]);
  assert.deepStrictEqual([b.step, b.ingresso.length, b.verifica.length], ['Due', 0, 1]);
  assert.strictEqual(P.parseChecks(`## Parte 1, Settimana 2, Due\n### Verifica\nDomanda: C?\n- [x] sì`).length, 0, 'una sola opzione');
  const q = a.verifica[0];
  for (const ok of ['hash map', '  HASH   MAP. ', 'Tabella Hash', '«hash map»']) assert.strictEqual(P.gradeQuestion(q, ok).correct, true, ok);
  for (const ko of ['hash', '', 0, undefined]) assert.strictEqual(P.gradeQuestion(q, ko).correct, false, String(ko));
  assert.deepStrictEqual(Object.keys(P.publicQuestion(a.ingresso[0])), ['id', 'q', 'options']);
  assert.deepStrictEqual([[4, 5], [3, 5], [2, 3], [3, 3]].map(([s, t]) => P.checkPassed(s, t)), [true, false, false, true]);
});

test('riga verifica: formato, senza `|`, al massimo 500 caratteri, riletta', () => {
  const results = [{ q: 'uno', correct: true }, { q: `due | ${'x'.repeat(100)}`, correct: false }, { q: 'tre', correct: false }];
  const text = P.verificaText(2, 1, 'Passo [a] | b', results);
  assert.strictEqual(text, `[passo: Parte 2, Settimana 1, Passo [a/ / b] 1/3 non superata · sbagliate: 2. due / ${'x'.repeat(54)}; 3. tre`);
  assert.deepStrictEqual(P.parseVerifica(text), { part: 2, week: 1, text: 'Passo [a/ / b', score: 1, total: 3, passed: false });
  assert.strictEqual(P.parseVerifica(P.verificaText(1, 1, 'x', [{ q: 'a', correct: true }])).passed, true);
  assert.ok(P.verificaText(1, 1, 'x', Array(10).fill({ q: 'y'.repeat(300), correct: false })).length <= 500);
  assert.strictEqual(P.parseVerifica('[passo: Parte 1, Settimana 1, x] 45 min'), null);
});

test('server: domande senza soluzioni, correzione, una sola riga, passo da confermare', async (t) => {
  const dir = makeChecks();
  const server = createServer({ config: readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (url, body) => {
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
    if (url === '/api/login') cookie = r.headers.get('set-cookie').split(';')[0];
    return { status: r.status, body: await r.json() };
  };
  assert.strictEqual((await call('/api/verifica?area=telefono&part=1&week=1&index=0')).status, 401);
  assert.strictEqual((await call('/api/verifica', { section: 'verifica' })).status, 401);
  await call('/api/login', { user: 'studio', password: 'segreto' });
  const area = (await call('/api/area/telefono')).body;
  const steps = area.parts[0].weeks[0].steps;
  assert.deepStrictEqual(steps.map((s) => s.check || null), [{ ingresso: 1, verifica: 2 }, null, null], 'solo il passo «Dal telefono» con il blocco');
  assert.deepStrictEqual((await call('/api/overview')).body.focus.open[0].check, { ingresso: 1, verifica: 2 });
  const d = (await call('/api/verifica?area=telefono&part=1&week=1&index=0')).body;
  assert.doesNotMatch(JSON.stringify(d), /right|accepted|explain|perché|term/);
  assert.strictEqual((await call('/api/verifica?area=telefono&part=1&week=1&index=1')).status, 404);
  assert.strictEqual((await call('/api/verifica?area=..&part=1&week=1&index=0')).status, 404);

  const file = path.join(dir, 'segnalazioni.md');
  const lines = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
  const [choice, short] = d.verifica;
  const right = choice.options.indexOf('giusta');
  const answers = (a, b) => [{ id: choice.id, a }, { id: short.id, a: b }];
  const step = { part: 1, week: 1, index: 0 };
  const send = (section, list) => call('/api/verifica', { area: 'telefono', step, section, answers: list });
  const entry = await send('ingresso', [{ id: d.ingresso[0].id, a: 'si' }]);
  assert.deepStrictEqual([entry.body.passed, entry.body.score], [true, 1]);
  assert.strictEqual(lines().length, 0, 'l\'ingresso non scrive');
  assert.strictEqual((await send('verifica', answers(right, 'term').slice(1))).status, 409, 'manca una risposta');
  assert.strictEqual(lines().length, 0);

  const bad = await send('verifica', answers(right, 'boh'));
  assert.deepStrictEqual([bad.body.passed, bad.body.score, bad.body.results[1].solution, bad.body.results[1].explain], [false, 1, 'term', 'perché sì']);
  await send('verifica', answers(right, 'boh'));
  assert.strictEqual(lines().length, 1, 'stesso esito, una riga');
  assert.match(lines()[0], /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2} \| telefono \| verifica \| \[passo: Parte 1, Settimana 1, Passo al telefono\] 1\/2 non superata · sbagliate: 2\. Numero\?$/);
  assert.strictEqual((await call('/api/area/telefono')).body.next.index, 0, 'non superata: resta il prossimo');

  const both = await Promise.all([send('verifica', answers(right, 'Term')), send('verifica', answers(right, 'Term'))]);
  assert.ok(both.every((r) => r.body.passed));
  await send('verifica', answers(right, 'no'));
  assert.strictEqual(lines().length, 2, 'dopo una superata niente altre righe');
  assert.match(lines()[1], /\| verifica \| \[passo: Parte 1, Settimana 1, Passo al telefono\] 2\/2 superata$/);
  let a = (await call('/api/area/telefono')).body;
  const s = a.parts[0].weeks[0].steps[0];
  assert.deepStrictEqual([s.pending, s.checked, a.next.index, a.pending, a.done], ['verifica', { score: 2, total: 2 }, 1, 1, 0]);
  assert.ok((await call('/api/overview')).body.focus.open.every((x) => x.index !== 0));

  // «Fatto» registra ancora i minuti; «Annulla» toglie solo quella riga, mai la verifica
  await call('/api/fatto', { area: 'telefono', step, minutes: 20 });
  a = (await call('/api/area/telefono')).body;
  assert.strictEqual(a.parts[0].weeks[0].steps[0].pending, 20);
  assert.strictEqual((await call('/api/annulla', { area: 'telefono', type: 'verifica', text: 'x' })).status, 400);
  await call('/api/annulla', { area: 'telefono', type: 'fatto', step });
  assert.strictEqual(lines().length, 2);
  assert.strictEqual((await call('/api/segnala', { area: 'telefono', type: 'verifica', text: 'x' })).status, 400, 'la scrive solo la correzione');

  // ripasso: corregge senza scrivere
  const all = (await call('/api/domande')).body.questions;
  assert.deepStrictEqual(all.map((q) => q.q), ['Quale <b>x</b>?', 'Numero?', 'no?']);
  assert.doesNotMatch(JSON.stringify(all), /right|accepted|explain/);
  const rev = await call('/api/verifica', { area: 'telefono', section: 'ripasso', answers: [{ id: short.id, a: 'mandato' }] });
  assert.deepStrictEqual(rev.body.results.map((r) => r.correct), [true]);
  assert.strictEqual(lines().length, 2);
});
