'use strict';
// The words inside the study files: English (what the app writes) and the old Italian ones, also mixed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../lib/parser');
const { createServer, readConfig } = require('../server');

const OLD_PROGRAM = `## Parte 1: Basi
Obiettivo: o1
Verifica finale: v1
### Settimana 1
- [ ] uno (risorsa: Appunti, 1 h, telefono)
- [ ] due (risorsa: Appunti, 20 min, PC)
`;
const NEW_PROGRAM = `## Part 1: Basi
Goal: o1
Final test: v1
### Week 1
- [ ] uno (resource: Appunti, 1 hour, phone)
- [ ] due (resource: Appunti, 20 minutes, PC)
`;
const MIXED_PROGRAM = `## Part 1: Basi
Obiettivo: o1
Final test: v1
### Settimana 1
- [ ] uno (resource: Appunti, 1 h, telefono)
- [ ] due (risorsa: Appunti, 20 min, PC)
`;

test('words: program in either form reads the same', () => {
  for (const src of [OLD_PROGRAM, NEW_PROGRAM, MIXED_PROGRAM]) {
    const [part] = P.parseProgram(src).parts;
    assert.deepStrictEqual([part.n, part.objective, part.verification, part.weeks[0].n], [1, 'o1', 'v1', 1]);
    assert.deepStrictEqual(part.weeks[0].steps.map((s) => [s.text, s.resource.title, s.place, P.stepMinutes(s.time)]),
      [['uno', 'Appunti', 'telefono', 60], ['due', 'Appunti', 'pc', 20]]);
  }
  assert.strictEqual(P.parseProgress('- 2026-11-02 | a | x | ok | 45 minutes')[0].minutes, 45);
});

test('words: tests file, questions, cards and calendar', () => {
  const [a, b, c] = P.parseVerifiche(`## 2026-11-02 | a | Part 1 | session
Questions: q
Outcome: not passed
Gaps:
- [ ] g
## 2026-11-03 | a | Part 1 | end of part
Domande: q
Outcome: passed
## 2026-11-04 | a | Parte 1 | fine parte
Questions: q
Esito: superata
`);
  assert.deepStrictEqual([a.kind, a.questions, a.outcome, a.gaps.length], ['sessione', ['q'], 'not passed', 1]);
  assert.deepStrictEqual([b.kind, b.questions, b.outcome, c.kind, c.questions, c.outcome], ['fine', ['q'], 'passed', 'fine', ['q'], 'superata']);
  const [block] = P.parseChecks(`## Part 1, Week 1, uno
### Entry
Question: a?
Answers: x
### Verifica
Domanda: b?
- [x] yes
- [ ] no
Explanation: e
Question: c?
Risposte: y
Spiegazione: f
`);
  assert.deepStrictEqual([block.part, block.week, block.ingresso.length, block.verifica.map((q) => q.explain)], [1, 1, 1, ['e', 'f']]);
  assert.deepStrictEqual(P.parseQuestions('## Questions\n- one\n## Domande di ripasso\n- two\n'), ['one', 'two']);
  assert.deepStrictEqual(P.parseCalendar('- a | mon,tue,wed,thu,fri,sat,sun | 19:00 | 45\n- b | lun, Tuesday | 19:00 | 45').map((r) => r.days),
    [['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'], ['lun', 'mar']]);
});

test('words: report lines are written in English and old ones read the same', () => {
  const line = P.reportLine({ date: '2026-11-09 12:00', area: 'a', type: 'fatto', text: P.fattoText(1, 2, 'uno', 45), effort: 'difficile' });
  assert.strictEqual(line, '- 2026-11-09 12:00 | a | done | [step: Part 1, Week 2, uno] 45 min | hard');
  const old = '- 2026-11-09 12:00 | a | fatto | [passo: Parte 1, Settimana 2, uno] 45 min | difficile';
  const key = P.fattoKey(1, 2, 'uno');
  for (const l of [line, old]) {
    const [r] = P.parseReports(l);
    assert.strictEqual(r.type, 'fatto', 'the API value stays');
    assert.ok(P.isFattoOf(r, 'a', key));
    assert.deepStrictEqual(P.parseFatto(r.text), { part: 1, week: 2, text: 'uno', minutes: 45, effort: 'difficile' });
  }
  for (const [word, type] of [['missing', 'manca'], ['redo', 'rifare'], ['resource', 'risorsa'], ['other', 'altro'], ['reviewed', 'ripassata'], ['test', 'verifica']]) {
    assert.strictEqual(P.parseReports(`- 2026-11-09 12:00 | a | ${word} | x`)[0].type, type);
    assert.strictEqual(P.reportLine({ date: '2026-11-09 12:00', area: 'a', type, text: 'x' }), `- 2026-11-09 12:00 | a | ${word} | x`);
  }
  assert.deepStrictEqual(P.parseVerifica('[passo: Parte 1, Settimana 2, uno] 2/2 superata'), P.parseVerifica('[step: Part 1, Week 2, uno] 2/2 passed'));
  assert.ok(P.ripassateKeys(P.parseReports('- 2026-11-09 12:00 | a | ripassata | [lacuna: g]')).has(P.gapKey('a', 'g')));
});

test('words: a long test line cut at the limit still matches the old one', () => {
  const wrong = Array(10).fill({ q: 'y'.repeat(80), correct: false });
  const text = P.verificaText(1, 1, 'uno', wrong);
  const old = P.reportText(`[passo: Parte 1, Settimana 1, uno] 0/10 non superata · sbagliate: ${wrong.map((r, i) => `${i + 1}. ${r.q.slice(0, 60)}`).join('; ')}`);
  assert.ok(P.sameVerifica(old, text));
  assert.ok(!P.sameVerifica('[passo: Parte 1, Settimana 1, uno] 0/10 non superata', text));
});

test('words: lines already written in Italian keep matching', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-words-'));
  fs.mkdirSync(path.join(dir, 'programma'));
  fs.mkdirSync(path.join(dir, 'verifiche-app'));
  fs.writeFileSync(path.join(dir, 'programma', 'a.md'), MIXED_PROGRAM);
  fs.writeFileSync(path.join(dir, 'verifiche-app', 'a.md'), '## Part 1, Week 1, uno\n### Test\nQuestion: n?\nAnswers: x\n');
  fs.writeFileSync(path.join(dir, 'verifiche.md'), '## 2026-11-02 | a | Part 1 | session\nGaps:\n- [ ] g\n- [ ] h\n');
  const old = ['- 2026-11-08 10:00 | a | fatto | [passo: Parte 1, Settimana 1, due] 20 min | facile',
    '- 2026-11-08 10:01 | a | ripassata | [lacuna: g]',
    '- 2026-11-08 10:02 | a | verifica | [passo: Parte 1, Settimana 1, uno] 1/1 superata',
    '- 2026-11-08 10:03 | a | manca | [passo: Parte 1, Settimana 1, uno] refuso', ''].join('\n');
  const file = path.join(dir, 'segnalazioni.md');
  fs.writeFileSync(file, old);
  const server = createServer({ config: readConfig({ STUDIO_DIR: dir, AUTH_PASSWORD: 'segreto', PORT: '0' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  let cookie = '';
  const call = async (url, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method: body ? 'POST' : 'GET', headers: { cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
    if (url === '/api/login') cookie = r.headers.get('set-cookie').split(';')[0];
    return r.json();
  };
  await call('/api/login', { user: 'studio', password: 'segreto' });
  const step = (index) => ({ part: 1, week: 1, index });
  const [uno, due] = (await call('/api/area/a')).parts[0].weeks[0].steps;
  assert.deepStrictEqual([due.pending, due.pendingEffort, uno.checked], [20, 'facile', { score: 1, total: 1 }]);
  assert.strictEqual((await call('/api/fatto', { area: 'a', step: step(1), minutes: 30 })).already, true);
  assert.strictEqual((await call('/api/segnala', { area: 'a', type: 'ripassata', text: 'g' })).already, true);
  await call('/api/verifica', { area: 'a', step: step(0), section: 'verifica', answers: [{ id: (await call('/api/verifica?area=a&part=1&week=1&index=0')).verifica[0].id, a: 'no' }] });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), old, 'nothing repeated, nothing rewritten');

  // new lines in English next to the old ones, then each old one is removed
  await call('/api/segnala', { area: 'a', type: 'ripassata', text: 'h' });
  await call('/api/segnala', { area: 'a', type: 'altro', text: 'x', step: step(0) });
  const added = fs.readFileSync(file, 'utf8').slice(old.length);
  assert.match(added, /\| a \| reviewed \| \[gap: h\]\n.*\| a \| other \| \[step: Part 1, Week 1, uno\] x\n$/);
  const row = (await call('/api/feedback')).open.find((r) => r.type === 'manca');
  assert.deepStrictEqual(await call('/api/annulla', { area: 'a', type: row.type, text: row.text }), { ok: true });
  assert.deepStrictEqual(await call('/api/annulla', { area: 'a', type: 'fatto', step: step(1) }), { ok: true });
  assert.deepStrictEqual(await call('/api/annulla', { area: 'a', type: 'ripassata', text: 'g' }), { ok: true });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), `${old.split('\n')[2]}\n${added}`);
});
