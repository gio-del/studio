'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../lib/parser');

const SRC = `Intro

## Parte 1: Basi
Obiettivo: o1
Verifica finale: v1

### Settimana 1
- [x] uno (risorsa: [R](https://e.com/x), 2 h)
- [ ] due (risorsa: [Cat](javascript:alert(1)), 1 h)
- [ ] tre (risorsa: Solo testo, 30 min)
- [ ] quattro
nota

### Settimana 2
- [ ] cinque
`;

test('parser: parti, settimane, passi, risorse e tempo', () => {
  const p = P.parseProgram(SRC);
  assert.strictEqual(p.intro, 'Intro');
  assert.strictEqual(p.parts.length, 1);
  const part = p.parts[0];
  assert.deepStrictEqual([part.n, part.title, part.objective, part.verification], [1, 'Basi', 'o1', 'v1']);
  const [s1, s2, s3, s4] = part.weeks[0].steps;
  assert.deepStrictEqual([s1.done, s1.text, s1.resource, s1.time], [true, 'uno', { title: 'R', url: 'https://e.com/x' }, '2 h']);
  assert.strictEqual(s2.resource.url, null, 'javascript: non è un link');
  assert.deepStrictEqual([s3.resource, s3.time], [{ title: 'Solo testo', url: null }, '30 min']);
  assert.deepStrictEqual([s4.resource, s4.text], [null, 'quattro']);
  assert.deepStrictEqual(part.weeks[0].notes, ['nota']);
});

test('summarize: avanzamento e prossimo passo', () => {
  const s = P.summarize(P.parseProgram(SRC));
  assert.deepStrictEqual([s.done, s.total, s.part.n, s.week, s.next.text], [1, 5, 1, 1, 'due']);
  const fatto = P.summarize(P.parseProgram('## Parte 1: a\n### Settimana 1\n- [x] a\n'));
  assert.deepStrictEqual([fatto.done, fatto.total, fatto.next], [1, 1, null]);
});

test('parser: file fuori formato non lancia e non inventa', () => {
  for (const junk of ['', null, undefined, '\u0000\u0001', '### Settimana 1\n- [ ] x', '## Parte x\n', '- [ ]', 'a'.repeat(100000)]) {
    assert.doesNotThrow(() => P.summarize(P.parseProgram(junk)));
  }
  assert.strictEqual(P.summarize(P.parseProgram('solo testo')).total, 0);
});

test('safeUrl: solo http(s)', () => {
  assert.strictEqual(P.safeUrl('https://example.com/a'), 'https://example.com/a');
  assert.strictEqual(P.safeUrl('http://example.com'), 'http://example.com/');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'JaVaScRiPt:1', '//example.com', 'ftp://x', 'https://a b', '', null]) assert.strictEqual(P.safeUrl(bad), null, String(bad));
});

test('progressi e segnalazioni: righe giuste e sbagliate', () => {
  const rows = P.parseProgress('- 2026-11-02 | algo | passo | 8/10 | lacuna | con barra\nstrana\n');
  assert.deepStrictEqual(rows[0], { date: '2026-11-02', area: 'algo', step: 'passo', outcome: '8/10', gaps: 'lacuna | con barra', minutes: 0 });
  assert.strictEqual(P.parseProgress('- 2026-11-02 | algo | passo | ok | nessuna | 45 min')[0].minutes, 45);
  assert.strictEqual(P.parseProgress('- 2026-11-02 | algo | passo | ok | 9999 min')[0].minutes, 0);
  assert.strictEqual(P.parseProgress('- 2026-11-02 | algo | Video di 20 min | ok | nessuna | 45 min')[0].minutes, 45);
  assert.strictEqual(P.parseProgress('- 2026-11-02 | algo | Video di 20 min | ok')[0].minutes, 0);
  assert.deepStrictEqual(P.parseProgress('- 2026-11-32 | algo | x | ok | 5 min'), [{ raw: '- 2026-11-32 | algo | x | ok | 5 min' }]);
  assert.deepStrictEqual(rows[1], { raw: 'strana' });
  const rep = P.parseReports('- 2026-11-09 12:00 | algo | manca | testo | con barra\nqualcosa\n');
  assert.deepStrictEqual(rep[0], { date: '2026-11-09 12:00', area: 'algo', type: 'manca', text: 'testo | con barra' });
  assert.deepStrictEqual(rep[1], { raw: 'qualcosa' });
});

test('reportLine: a capo e | neutralizzati, lunghezza limitata', () => {
  const l = P.reportLine({ date: '2026-11-09 12:00', area: 'a', type: 'altro', text: 'riga1\nriga2 | x\r\n- 2026-01-01 00:00 | falsa | manca | y' });
  assert.ok(!l.includes('\n'));
  assert.strictEqual(P.parseReports(l).length, 1);
  assert.strictEqual(P.parseReports(l)[0].type, 'altro');
  assert.ok(P.reportLine({ date: 'd', area: 'a', type: 't', text: 'x'.repeat(2000) }).length < 600);
});

test('verifiche: sezioni, tipo, lacune aperte e chiuse, testo strano', () => {
  const v = P.parseVerifiche(require('./fixture').VERIFICHE);
  assert.strictEqual(v.length, 3);
  assert.strictEqual(v[0].kind, 'sessione');
  assert.strictEqual(v[1].kind, 'fine');
  assert.deepStrictEqual(v[1].questions, ['analizza tre funzioni', 'esercizio da colloquio']);
  assert.deepStrictEqual(v[0].gaps.map((g) => g.open), [true, false]);
  assert.strictEqual(v[0].outcome, 'parziale, <b>serve ripasso</b>');
  assert.strictEqual(v[2].outcome, 'ok testo libero strano');
});

test('verifiche: file vuoto, senza titoli o fuori formato non lanciano', () => {
  assert.deepStrictEqual(P.parseVerifiche(''), []);
  assert.deepStrictEqual(P.parseVerifiche(undefined), []);
  assert.deepStrictEqual(P.parseVerifiche('niente titoli\n- [ ] orfana\n## data | x\n'), []);
  assert.strictEqual(P.parseVerifiche('## 2026-01-01 |\nEsito:\n').length, 1);
});

test('nome leggibile dell\'area: titolo in cima al file, altrimenti dal nome del file', () => {
  assert.strictEqual(P.parseProgram('# LLM e RAG\nintro\n## Parte 1: a\n').title, 'LLM e RAG');
  assert.strictEqual(P.parseProgram('# Uno\n# Due\nintro').intro, 'intro');
  assert.strictEqual(P.parseProgram('intro').title, '');
  assert.deepStrictEqual(['llm-rag', 'sql-modellazione', 'system_design', 'algoritmi', 'basi-di-dati', ''].map(P.prettyArea), ['LLM RAG', 'SQL modellazione', 'System design', 'Algoritmi', 'Basi di dati', '']);
});

test('calendario: righe giuste, righe fuori formato saltate', () => {
  const c = P.parseCalendar('# Calendario\n- algoritmi | lun, mer,ven | 9:05 | 60\n- x | lun | 25:00 | 60\n- y | boh | 10:00 | 60\n- z | mar | 10:00 | 5\nriga strana\n- sistemi | dom | 18:30 | 180\n');
  assert.deepStrictEqual(c, [{ area: 'algoritmi', days: ['lun', 'mer', 'ven'], time: '09:05', minutes: 60 }, { area: 'sistemi', days: ['dom'], time: '18:30', minutes: 180 }]);
  for (const junk of ['', null, undefined, '- | | |', '\u0000']) assert.deepStrictEqual(P.parseCalendar(junk), []);
  assert.strictEqual(P.parseCalendar('- a | lun | 10:00 | 30\n'.repeat(40)).length, 14);
});

test('fatto: riga con i minuti, lettura e limiti', () => {
  const t = P.fattoText(1, 2, 'Passo | con ] strano\nsu due righe', 45);
  assert.ok(!t.includes('\n') && !t.includes('|'));
  assert.deepStrictEqual(P.parseFatto(t), { part: 1, week: 2, text: 'Passo / con / strano su due righe', minutes: 45 });
  assert.strictEqual(P.parseFatto('[passo: Parte 1, Settimana 1, x] 0 min').minutes, 0);
  assert.strictEqual(P.parseFatto('testo libero'), null);
  assert.strictEqual(P.parseFatto('[passo: Parte 1, Settimana 1, x] 45 minuti'), null);
  assert.deepStrictEqual([0, 1, 999, 1000, 1.5, '5', NaN].map(P.validMinutes), [false, true, true, false, false, false, false]);
  const rows = P.parseReports(`- 2026-11-09 12:00 | algo | fatto | ${t}`);
  assert.strictEqual(rows[0].type, 'fatto');
});

test('progressi: minuti facoltativi dalla riga', () => {
  const r = P.parseProgress('- 2026-11-09 | a | passo | ok | 25 min\n- 2026-11-09 | a | passo | ok\n- 2026-11-09 | a | passo | ok | 120 minuti');
  assert.deepStrictEqual(r.map((x) => x.minutes), [25, 0, 120]);
});

test('ripassata: tipo valido, testo della lacuna ripulito, righe aperte come insieme', () => {
  assert.ok(P.TIPI.includes('ripassata'));
  assert.strictEqual(P.gapText('a | b\nc'), '[lacuna: a / b c]');
  assert.ok(P.gapText('x'.repeat(900)).length <= 411);
  const line = P.reportLine({ date: '2026-11-09 12:05', area: 'algo', type: 'ripassata', text: P.gapText('a | b\nc'.repeat(200)) });
  assert.ok(!line.includes('\n') && line.split('|').length === 4 && line.length < 560);
  const rows = P.parseReports(`${P.reportLine({ date: '2026-11-09 12:05', area: 'algo', type: 'ripassata', text: P.gapText('uno') })}\n- 2026-11-09 12:06 | algo | altro | [lacuna: due]\nriga strana\n`);
  const k = P.ripassateKeys(rows);
  assert.ok(k.has(P.gapKey('algo', 'uno')));
  assert.ok(!k.has(P.gapKey('algo', 'due')) && !k.has(P.gapKey('altra', 'uno')));
});

test('stepMinutes: formati del tempo stimato, mai errori', () => {
  assert.strictEqual(P.stepMinutes('30 min'), 30);
  assert.strictEqual(P.stepMinutes('1 h'), 60);
  assert.strictEqual(P.stepMinutes('2 h'), 120);
  assert.strictEqual(P.stepMinutes('1h30'), 90);
  assert.strictEqual(P.stepMinutes('1 h 30 min'), 90);
  assert.strictEqual(P.stepMinutes('1,5 h'), 90);
  assert.strictEqual(P.stepMinutes('45 minuti'), 45);
  for (const x of ['', null, undefined, 'circa un po', 'h', '0 min', '99999 min', '<img onerror=1>', 42, {}, 'x'.repeat(100000)]) assert.strictEqual(P.stepMinutes(x), null, String(x).slice(0, 20));
  const prog = P.parseProgram('## Parte 1: A\n### Settimana 1\n- [ ] a (risorsa: [R](https://e.com), 1h30)\n- [ ] b\n');
  assert.deepStrictEqual(P.allSteps(prog).map((x) => P.stepMinutes(x.step.time)), [90, null]);
});

test('parser: testo pulito da link e simboli Markdown, risorse in più solo http(s)', () => {
  const raw = '- [ ] Verifica **grande** a tempo (risorsa: [LeetCode 128](https://leetcode.com/problems/longest-consecutive-sequence/), 30 min). Valid Sudoku ([LeetCode 36](https://leetcode.com/problems/valid-sudoku/)) va nel ripasso, con `dict` e [x](javascript:alert(1)).';
  const s = P.parseStep(raw);
  assert.strictEqual(s.text, 'Verifica grande a tempo. Valid Sudoku (LeetCode 36) va nel ripasso, con dict e x.');
  assert.doesNotMatch(s.text, /\[|\]\(|http|\*\*|`/);
  assert.deepStrictEqual([s.resource, s.time], [{ title: 'LeetCode 128', url: 'https://leetcode.com/problems/longest-consecutive-sequence/' }, '30 min']);
  assert.deepStrictEqual(s.links, [{ title: 'LeetCode 36', url: 'https://leetcode.com/problems/valid-sudoku/' }]);
  const o = P.parseProgram('## Parte 1: a\nObiettivo: leggere **bene** [doc](https://e.com/d)\nnota [a](https://e.com)\n### Settimana 1: s\nnota *forte* `x`\n- [ ] <img src=x onerror=alert(1)> [h](data:text/html,x)\n').parts[0];
  assert.strictEqual(o.objective, 'leggere bene doc');
  assert.deepStrictEqual([o.notes[0], o.weeks[0].notes[0]], ['nota a', 'nota forte x']);
  assert.strictEqual(o.weeks[0].steps[0].text, '<img src=x onerror=alert(1)> h', 'resta testo, nessun HTML');
  assert.deepStrictEqual(o.weeks[0].steps[0].links, []);
});

test('settimana della serie: stati dei giorni, oggi, date future, nessun dato', () => {
  const r = (date, minutes) => ({ date, minutes });
  const cal = P.parseCalendar('- a | lun,mar,mer,gio,ven | 09:00 | 60\n'); // sab e dom di riposo
  const st = (w) => w.days.map((d) => d.state[0]).join('');
  const w = P.streakWeek([r('2026-11-09', 10), r('2026-11-10', 10), r('2026-11-12', 10), r('2026-11-14', 10)], cal, '2026-11-12');
  assert.deepStrictEqual(w.days.map((d) => d.date), ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15']);
  assert.strictEqual(st(w), 'ssvsvrr', 'serie spezzata mercoledì; sab 14 è futuro: ignorato, resta di riposo');
  assert.deepStrictEqual(w.days.map((d) => d.today), [false, false, false, true, false, false, false]);
  assert.strictEqual(w.todayDone, true);
  const w2 = P.streakWeek([r('2026-11-12', 10), r('2026-11-11', 10), r('2026-11-09', 10)], cal, '2026-11-13');
  assert.strictEqual(w2.todayDone, false, 'oggi senza sessione');
  assert.strictEqual(P.streak([r('2026-11-12', 10), r('2026-11-11', 10)], cal, '2026-11-13'), 2, 'la serie di ieri resta valida');
  assert.strictEqual(st(P.streakWeek([r('2026-11-14', 10)], cal, '2026-11-14')), 'vvvvvsr', 'sabato di riposo con studio: studio');
  assert.strictEqual(P.streakWeek([], [], '2026-11-12').todayDone, false);
  assert.strictEqual(st(P.streakWeek(undefined, undefined, '2026-11-12')), 'vvvvvvv', 'nessun dato e nessun calendario: nessun riposo');
  assert.strictEqual(st(P.streakWeek([r('2026-11-10', 0), r('2026-11-10', null)], cal, '2026-11-12')), 'vvvvvrr', 'senza minuti non conta');
});

test('serie di giorni di studio: vuota, oggi mancante, giorno vuoto, riposo del calendario', () => {
  const r = (date, minutes) => ({ date, minutes });
  const cal = P.parseCalendar('- a | lun,mar,mer,gio,ven | 09:00 | 60\n'); // sab e dom sono riposo
  assert.strictEqual(P.streak([], cal, '2026-11-12'), 0);
  assert.strictEqual(P.streak([r('2026-11-12', null), r('2026-11-11', 0)], cal, '2026-11-12'), 0, 'senza minuti non conta');
  assert.strictEqual(P.streak(undefined, undefined, '2026-11-12'), 0);
  const rows = [r('2026-11-11', 30), r('2026-11-10', 20), r('2026-11-09', 45)];
  assert.strictEqual(P.streak(rows, cal, '2026-11-12'), 3, 'manca solo oggi: la serie non si azzera');
  assert.strictEqual(P.streak([r('2026-11-12', 10), ...rows], cal, '2026-11-12'), 4);
  assert.strictEqual(P.streak([r('2026-11-12', 10), r('2026-11-10', 20)], cal, '2026-11-12'), 1, 'ieri vuoto e non di riposo: serie interrotta');
  assert.strictEqual(P.streak([r('2026-11-06', 10), r('2026-11-05', 10)], cal, '2026-11-09'), 2, 'sab e dom di riposo non interrompono (oggi lun senza studio)');
  assert.strictEqual(P.streak([r('2026-11-13', 10), r('2026-11-12', 10)], cal, '2026-11-14'), 2, 'oggi di riposo, senza studio');
  assert.strictEqual(P.streak([r('2026-11-06', 10), r('2026-11-05', 10)], cal, '2026-11-10'), 0, 'lunedì vuoto: interrotta');
  assert.strictEqual(P.streak([r('2026-11-10', 5), r('2026-11-08', 5)], [], '2026-11-10'), 1, 'senza calendario nessun riposo');
});

test('serie: tutte le serie e record, la corrente non supera mai il migliore', () => {
  const r = (date, minutes) => ({ date, minutes });
  const cal = P.parseCalendar('- a | lun,mar,mer,gio,ven | 09:00 | 60\n');
  const rows = [r('2026-11-02', 10), r('2026-11-03', 10), r('2026-11-04', 10), r('2026-11-06', 10), r('2026-11-09', 10), r('2026-11-10', 10), r('2026-11-13', 10)];
  const s = P.streaks(rows, cal, '2026-11-10');
  assert.deepStrictEqual(s.runs, [{ days: 3, from: '2026-11-02', to: '2026-11-04' }, { days: 3, from: '2026-11-06', to: '2026-11-10' }], 'gio 5 vuoto interrompe, sab e dom di riposo no; la riga futura non conta');
  assert.strictEqual(s.current, 3);
  assert.strictEqual(P.streaks(rows, cal, '2026-11-10').current, P.streak(rows, cal, '2026-11-10'));
  for (const today of ['2026-11-02', '2026-11-05', '2026-11-08', '2026-11-10', '2026-11-12', '2026-11-20']) {
    const x = P.streaks(rows, cal, today);
    assert.ok(x.current <= Math.max(0, ...x.runs.map((q) => q.days)), today);
  }
  assert.deepStrictEqual(P.streaks([], cal, '2026-11-10'), { runs: [], current: 0 });
  assert.deepStrictEqual(P.streaks([r('2026-11-12', 10)], cal, '2026-11-10').runs, [], 'solo date future');
});

test('introduzione: righe ripulite dai simboli Markdown, mai tagliate a metà parola', () => {
  const g = P.parseProgram('# Titolo\n\nObiettivo: capire **Raft** e [Paxos](https://e.com/p)\n\n- Metodo: leggere, poi rifare\n> Ritmo: 3 sessioni\n## Parte 1: a\n### Settimana 1\n- [ ] x\n');
  assert.strictEqual(g.intro, 'Obiettivo: capire Raft e Paxos');
  assert.deepStrictEqual(g.introMore, ['Metodo: leggere, poi rifare', 'Ritmo: 3 sessioni']);
  assert.deepStrictEqual([P.parseProgram('').intro, P.parseProgram('').introMore], ['', []]);
  const lunga = 'Obiettivo: ' + 'parola '.repeat(60).trim();
  assert.strictEqual(P.parseProgram(lunga + '\n## Parte 1: a\n').intro, lunga);
  assert.strictEqual(P.parseProgram('x'.repeat(5000)).intro.length, 2000);
});

test('nome della nota di un passo: niente caratteri vietati, mai vuoto, lunghezza massima', () => {
  assert.strictEqual(P.noteFileName('Leggere il capitolo 5: «Consenso» (Raft/Paxos)?'), 'Leggere il capitolo 5 «Consenso» (Raft Paxos)');
  assert.strictEqual(P.noteFileName('../../etc/passwd'), 'etc passwd');
  assert.strictEqual(P.noteFileName('a\\b|c*d"e<f>g#h^i[j]k'), 'a b c d e f g h i j k');
  for (const bad of ['', '   ', '...', '/', null, undefined, '\u0000\u0001']) assert.strictEqual(P.noteFileName(bad), 'Passo');
  const long = P.noteFileName('parola '.repeat(60));
  assert.ok(long.length <= 80 && !/[. ]$/.test(long));
  assert.strictEqual(P.noteTemplate('Hash  map\nx'), '# Hash map x\n\n## Cosa ho capito\n\n## Dubbi\n\n## Da rivedere\n');
});

test('prossimo passo: salta quelli già dichiarati fatti (da verificare)', () => {
  const prog = P.parseProgram('## Parte 1: A\n### Settimana 1\n- [x] a\n- [ ] b (risorsa: R, 20 min)\n- [ ] c\n');
  prog.parts[0].weeks[0].steps[1].pending = 20;
  const s = P.summarize(prog);
  assert.deepStrictEqual([s.next.text, s.next.index, s.pending, s.done, s.minutesLeft], ['c', 2, 1, 1, 50]);
});

test('parseGoal: ore da STUDIO_GOAL_HOURS, default 420 se assente o non valido', () => {
  assert.strictEqual(P.parseGoal({ STUDIO_GOAL_HOURS: '5' }), 300);
  assert.strictEqual(P.parseGoal({ STUDIO_GOAL_HOURS: '7.5' }), 450);
  assert.strictEqual(P.parseGoal({ STUDIO_GOAL_HOURS: '40' }), 2400);
  for (const v of ['abc', '0', '99', '41', '2.3', '-3', '', '1e1']) assert.strictEqual(P.parseGoal({ STUDIO_GOAL_HOURS: v }), 420, v);
  assert.strictEqual(P.parseGoal({}), 420);
});

test('fattoKey e isFattoOf: minuti di 1, 2 e 3 cifre, testo con «min»', () => {
  const step = 'Leggi 20 min di teoria';
  const key = P.fattoKey(1, 2, step);
  assert.strictEqual(key, '[passo: Parte 1, Settimana 2, Leggi 20 min di teoria] ');
  for (const m of [5, 45, 120]) {
    const r = { type: 'fatto', area: 'a', text: P.fattoText(1, 2, step, m) };
    assert.ok(P.isFattoOf(r, 'a', key), `minuti ${m}`);
  }
  const r = { type: 'fatto', area: 'a', text: P.fattoText(1, 2, step, 45) };
  assert.ok(!P.isFattoOf(r, 'b', key));
  assert.ok(!P.isFattoOf({ ...r, type: 'ripassata' }, 'a', key));
  assert.ok(!P.isFattoOf({ ...r, text: P.fattoText(1, 3, step, 45) }, 'a', key));
  assert.ok(!P.isFattoOf(r, 'a', P.fattoKey(1, 2, 'Leggi 20')));
  assert.ok(!P.isFattoOf(undefined, 'a', key));
});

test('dueCards: traguardi 1, 3, 7, 21 giorni, al massimo 3, più recenti prima', () => {
  const ago = (n) => new Date(Date.UTC(2026, 10, 14 - n)).toISOString().slice(0, 10);
  const c = (n, rest = 'algoritmi - Passo') => ({ name: `${ago(n)} ${rest}.md`, base: `${ago(n)} ${rest}`, title: `T${n}`, preview: 'p', url: null });
  const due = P.dueCards([c(30), c(8), c(0), c(3), c(1), c(-2)], '2026-11-14');
  assert.deepStrictEqual(due.map((d) => [d.title, d.milestone]), [['T1', 1], ['T3', 3], ['T8', 7]]);
  assert.deepStrictEqual(P.dueCards([c(30), c(21), c(8)], '2026-11-14', 9).map((d) => d.milestone), [7, 21, 21]);
  assert.deepStrictEqual(P.dueCards([{ base: '2026-13-45 a - b' }, { base: 'senza data' }, { base: '2026-02-30 a - b' }, {}], '2026-11-14'), []);
  assert.deepStrictEqual(P.dueCards([c(2)], 'no'), []);
  assert.deepStrictEqual(P.dueCards(null, '2026-11-14'), []);
});

test('parser: tempo reale contro stimato per passo', () => {
  const prog = P.parseProgram('## Parte 1: A\n### Settimana 1\n- [ ] lungo (risorsa: Libro, 1 h)\n- [ ] corto (risorsa: Libro, 60 min)\n- [ ] senza stima\n- [ ] Giusto (risorsa: Libro, 30 min)\n');
  const rows = P.parseProgress('- 2026-11-02 | a | lungo | ok | 45 min\n- 2026-11-03 | a | Lungo | ok | 45 min\n- 2026-11-03 | a | corto | ok | 30 min\n- 2026-11-04 | a | senza stima | ok | 90 min\n- 2026-11-04 | a | nome diverso | ok | 90 min\n- 2026-11-05 | a | giusto | ok\n');
  const c = P.compareTime(rows, prog);
  assert.deepStrictEqual([c.compared, c.real, c.estimated], [2, 120, 120]);
  assert.strictEqual(c.ratio, 1);
  const d = P.compareTime(rows.slice(0, 1), prog);
  assert.deepStrictEqual([d.compared, d.real, d.estimated, d.ratio], [1, 45, 60, 0.75]);
  assert.deepStrictEqual(P.compareTime([], prog), { compared: 0, real: 0, estimated: 0, ratio: null });
});

test('weakAreas: ordine per punteggio, aree senza storico escluse, al massimo 5', () => {
  const v = (area, ...open) => ({ area, gaps: open.map((o) => ({ open: o, text: 'x' })) });
  const rows = [v('sistemi', true, false), v('ml', false, false, false), v('llm', true), v('vuota'), v('dati', true), v('hw', true), v('algo', true), v('', true)];
  const w = P.weakAreas(rows);
  // sistemi 2+1=3, ml 3+0=3 (meno aperte: dopo), le altre 1+1=2 in ordine di nome
  assert.deepStrictEqual(w.map((x) => x.area), ['sistemi', 'ml', 'algo', 'dati', 'hw']);
  assert.deepStrictEqual(w[0], { area: 'sistemi', total: 2, open: 1, score: 3 });
  assert.ok(!P.weakAreas(rows, 10).some((x) => x.area === 'vuota' || x.area === ''));
  assert.deepStrictEqual(P.weakAreas([]), []);
});

test('ageDays su una riga di segnalazioni: la data in testa basta', () => {
  const today = Date.UTC(2026, 10, 20);
  const [r, bad] = P.parseReports('- 2026-11-13 09:30 | a | altro | x\n- 2026-02-31 09:30 | a | altro | y');
  assert.strictEqual(P.ageDays(r.date, today), 7);
  assert.strictEqual(P.ageDays(bad.date, today), null);
});

test('ageDays: giorni da una data, null se impossibile, 0 se futura', () => {
  const today = Date.UTC(2026, 10, 16);
  assert.strictEqual(P.ageDays('2026-11-16', today), 0);
  assert.strictEqual(P.ageDays('2026-11-15', today), 1);
  assert.strictEqual(P.ageDays('2026-10-31', today), 16);
  assert.strictEqual(P.ageDays('2026-13-45', today), null);
  assert.strictEqual(P.ageDays('boh', today), null);
  assert.strictEqual(P.ageDays('2026-11-20', today), 0);
});

test('parseQuestions: elenco puntato o numerato sotto «Domande…», testo semplice', () => {
  const t = '# Scheda\n- non una domanda\n## Domande di ripasso\n- Cos\'è <i>un</i> hash?\n2. Come si [risolve](https://a.it) una **collisione**?\n* [ ] terza\ntesto libero\n## Link\n- [[altra]]\n';
  assert.deepStrictEqual(P.parseQuestions(t), ['Cos\'è <i>un</i> hash?', 'Come si risolve una collisione?', 'terza']);
  assert.deepStrictEqual(P.parseQuestions('# Solo\n- uno\n'), []);
  assert.deepStrictEqual(P.parseQuestions('## Domande\n'), []);
  assert.deepStrictEqual(P.parseQuestions(null), []);
  assert.strictEqual(P.parseQuestions('### domande\n' + Array.from({ length: 30 }, (_, i) => `- q${i}`).join('\n')).length, 20);
});

test('nextSession: riposo o fatto per oggi, la prima voce nei 7 giorni dopo', () => {
  const cal = P.parseCalendar('- LLM | lun,mer | 18:30 | 30\n- Algo | mer | 07:15 | 45\n- Sistemi | sab | 10:00 | 60\n');
  // 2026-11-09 è lunedì: oggi c'è una voce non fatta
  assert.strictEqual(P.nextSession(cal, '2026-11-09', false), null);
  // fatto per oggi: salta a mercoledì, a parità di giorno la voce con l'ora più bassa, mai oggi
  assert.deepStrictEqual(P.nextSession(cal, '2026-11-09', true), { date: '2026-11-11', time: '07:15', area: 'Algo', minutes: 45 });
  // martedì è riposo: domani
  assert.deepStrictEqual(P.nextSession(cal, '2026-11-10', false), { date: '2026-11-11', time: '07:15', area: 'Algo', minutes: 45 });
  // domenica: attraversa il fine settimana verso lunedì
  assert.deepStrictEqual(P.nextSession(cal, '2026-11-15', false), { date: '2026-11-16', time: '18:30', area: 'LLM', minutes: 30 });
  // venerdì: il sabato
  assert.deepStrictEqual(P.nextSession(cal, '2026-11-13', false).date, '2026-11-14');
  // una sola voce settimanale e oggi fatto: tra 7 giorni
  assert.deepStrictEqual(P.nextSession(P.parseCalendar('- LLM | lun | 09:00 | 30'), '2026-11-09', true), { date: '2026-11-16', time: '09:00', area: 'LLM', minutes: 30 });
  assert.strictEqual(P.nextSession([], '2026-11-09', true), null);
  assert.strictEqual(P.nextSession(null, '2026-11-09', false), null);
  assert.strictEqual(P.nextSession(cal, 'boh', false), null);
});

test('fatto: scelta facoltativa in coda alla riga, righe vecchie senza campo', () => {
  const entry = { date: '2026-11-09 12:00', area: 'algo', type: 'fatto', text: P.fattoText(1, 2, 'Passo | strano', 45) };
  const base = '- 2026-11-09 12:00 | algo | fatto | [passo: Parte 1, Settimana 2, Passo / strano] 45 min';
  for (const effort of [undefined, '', 'boh', 'Facile', 'facile | x']) assert.strictEqual(P.reportLine({ ...entry, effort }), base);
  assert.deepStrictEqual(P.parseFatto(entry.text), { part: 1, week: 2, text: 'Passo / strano', minutes: 45 });
  const key = P.fattoKey(1, 2, 'Passo | strano');
  for (const effort of ['facile', 'giusto', 'difficile']) {
    assert.strictEqual(P.reportLine({ ...entry, effort }), `${base} | ${effort}`);
    const [r] = P.parseReports(`${base} | ${effort}`);
    assert.strictEqual(P.parseFatto(r.text).effort, effort);
    assert.strictEqual(P.parseFatto(r.text).minutes, 45);
    assert.ok(P.isFattoOf(r, 'algo', key));
  }
  assert.strictEqual(P.parseFatto(`${entry.text} | boh`), null);
});

test('passo: dove si fa (`telefono` / `PC`) accanto al tempo; righe vecchie e valori sconosciuti senza etichetta', () => {
  const P = require('../lib/parser');
  const step = (inner) => P.parseStep(`- [ ] Leggere (risorsa: ${inner})`);
  for (const [inner, place, time, title] of [
    ['[Guida](https://example.com/a), 30 min, telefono', 'telefono', '30 min', 'Guida'],
    ['[Guida](https://example.com/a), 1,5 h, PC', 'pc', '1,5 h', 'Guida'],
    ['[Guida](https://example.com/a), Telefono, 30 min', 'telefono', '30 min', 'Guida'],
    ['Appunti, 30 min, pc', 'pc', '30 min', 'Appunti'],
    ['Appunti, TELEFONO', 'telefono', '', 'Appunti'],
    ['[Guida](https://example.com/a), 30 min', undefined, '30 min', 'Guida'],
    ['Appunti, 30 min', undefined, '30 min', 'Appunti'],
    ['[Guida](https://example.com/a), 30 min, tablet', undefined, '30 min, tablet', 'Guida'],
    ['[Il mio, PC](https://example.com/a), 30 min', undefined, '30 min', 'Il mio, PC'],
    ['Telefono, 10 min', undefined, '10 min', 'Telefono'],
  ]) {
    const s = step(inner);
    assert.deepStrictEqual([s.place, s.time, s.resource.title, s.text], [place, time, title, 'Leggere'], inner);
    assert.strictEqual('place' in s, !!place, inner);
  }
  const sum = P.summarize(P.parseProgram('## Parte 1: A\n### Settimana 1\n- [ ] x (risorsa: Appunti, 5 min, PC)\n'));
  assert.strictEqual(sum.next.place, 'pc');
});
