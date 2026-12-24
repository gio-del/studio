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

test('parser: parts, weeks, steps, resources and time', () => {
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

test('summarize: progress and next step', () => {
  const s = P.summarize(P.parseProgram(SRC));
  assert.deepStrictEqual([s.done, s.total, s.part.n, s.week, s.next.text], [1, 5, 1, 1, 'due']);
  const fatto = P.summarize(P.parseProgram('## Parte 1: a\n### Settimana 1\n- [x] a\n'));
  assert.deepStrictEqual([fatto.done, fatto.total, fatto.next], [1, 1, null]);
});

test('parser: an off-format file does not throw and invents nothing', () => {
  for (const junk of ['', null, undefined, '\u0000\u0001', '### Settimana 1\n- [ ] x', '## Parte x\n', '- [ ]', 'a'.repeat(100000)]) {
    assert.doesNotThrow(() => P.summarize(P.parseProgram(junk)));
  }
  assert.strictEqual(P.summarize(P.parseProgram('solo testo')).total, 0);
});

test('safeUrl: only http(s)', () => {
  assert.strictEqual(P.safeUrl('https://example.com/a'), 'https://example.com/a');
  assert.strictEqual(P.safeUrl('http://example.com'), 'http://example.com/');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'JaVaScRiPt:1', '//example.com', 'ftp://x', 'https://a b', '', null]) assert.strictEqual(P.safeUrl(bad), null, String(bad));
});

test('progress and reports: right and wrong lines', () => {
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

test('reportLine: newlines and | neutralised, length limited', () => {
  const l = P.reportLine({ date: '2026-11-09 12:00', area: 'a', type: 'altro', text: 'riga1\nriga2 | x\r\n- 2026-01-01 00:00 | falsa | manca | y' });
  assert.ok(!l.includes('\n'));
  assert.strictEqual(P.parseReports(l).length, 1);
  assert.strictEqual(P.parseReports(l)[0].type, 'altro');
  assert.ok(P.reportLine({ date: 'd', area: 'a', type: 't', text: 'x'.repeat(2000) }).length < 600);
});

test('tests: sections, type, open and closed gaps, odd text', () => {
  const v = P.parseVerifiche(require('./fixture').VERIFICHE);
  assert.strictEqual(v.length, 3);
  assert.strictEqual(v[0].kind, 'sessione');
  assert.strictEqual(v[1].kind, 'fine');
  assert.deepStrictEqual(v[1].questions, ['analizza tre funzioni', 'esercizio da colloquio']);
  assert.deepStrictEqual(v[0].gaps.map((g) => g.open), [true, false]);
  assert.strictEqual(v[0].outcome, 'parziale, <b>serve ripasso</b>');
  assert.strictEqual(v[2].outcome, 'ok testo libero strano');
});

test('tests: an empty, untitled or off-format file does not throw', () => {
  assert.deepStrictEqual(P.parseVerifiche(''), []);
  assert.deepStrictEqual(P.parseVerifiche(undefined), []);
  assert.deepStrictEqual(P.parseVerifiche('niente titoli\n- [ ] orfana\n## data | x\n'), []);
  assert.strictEqual(P.parseVerifiche('## 2026-01-01 |\nEsito:\n').length, 1);
});

test('readable area name: title at the top of the file, otherwise from the file name', () => {
  assert.strictEqual(P.parseProgram('# LLM e RAG\nintro\n## Parte 1: a\n').title, 'LLM e RAG');
  assert.strictEqual(P.parseProgram('# Uno\n# Due\nintro').intro, 'intro');
  assert.strictEqual(P.parseProgram('intro').title, '');
  assert.deepStrictEqual(['llm-rag', 'sql-modellazione', 'system_design', 'algoritmi', 'basi-di-dati', ''].map(P.prettyArea), ['LLM RAG', 'SQL modellazione', 'System design', 'Algoritmi', 'Basi di dati', '']);
});

test('calendar: right lines, off-format lines skipped', () => {
  const c = P.parseCalendar('# Calendario\n- algoritmi | lun, mer,ven | 9:05 | 60\n- x | lun | 25:00 | 60\n- y | boh | 10:00 | 60\n- z | mar | 10:00 | 5\nriga strana\n- sistemi | dom | 18:30 | 180\n');
  assert.deepStrictEqual(c, [{ area: 'algoritmi', days: ['lun', 'mer', 'ven'], time: '09:05', minutes: 60 }, { area: 'sistemi', days: ['dom'], time: '18:30', minutes: 180 }]);
  for (const junk of ['', null, undefined, '- | | |', '\u0000']) assert.deepStrictEqual(P.parseCalendar(junk), []);
  assert.strictEqual(P.parseCalendar('- a | lun | 10:00 | 30\n'.repeat(40)).length, 14);
});

test('fatto: line with the minutes, reading and limits', () => {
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

test('progress: optional minutes from the line', () => {
  const r = P.parseProgress('- 2026-11-09 | a | passo | ok | 25 min\n- 2026-11-09 | a | passo | ok\n- 2026-11-09 | a | passo | ok | 120 minuti');
  assert.deepStrictEqual(r.map((x) => x.minutes), [25, 0, 120]);
});

test('ripassata: valid type, gap text cleaned, open lines as a set', () => {
  assert.ok(P.TIPI.includes('ripassata'));
  assert.strictEqual(P.gapText('a | b\nc'), '[gap: a / b c]');
  assert.ok(P.gapText('x'.repeat(900)).length <= 411);
  const line = P.reportLine({ date: '2026-11-09 12:05', area: 'algo', type: 'ripassata', text: P.gapText('a | b\nc'.repeat(200)) });
  assert.ok(!line.includes('\n') && line.split('|').length === 4 && line.length < 560);
  const rows = P.parseReports(`${P.reportLine({ date: '2026-11-09 12:05', area: 'algo', type: 'ripassata', text: P.gapText('uno') })}\n- 2026-11-09 12:06 | algo | altro | [lacuna: due]\nriga strana\n`);
  const k = P.ripassateKeys(rows);
  assert.ok(k.has(P.gapKey('algo', 'uno')));
  assert.ok(!k.has(P.gapKey('algo', 'due')) && !k.has(P.gapKey('altra', 'uno')));
});

test('stepMinutes: estimated time formats, never errors', () => {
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

test('parser: text cleaned of links and Markdown symbols, extra resources only http(s)', () => {
  const raw = '- [ ] Verifica **grande** a tempo (risorsa: [LeetCode 128](https://leetcode.com/problems/longest-consecutive-sequence/), 30 min). Valid Sudoku ([LeetCode 36](https://leetcode.com/problems/valid-sudoku/)) va nel ripasso, con `dict` e [x](javascript:alert(1)).';
  const s = P.parseStep(raw);
  assert.strictEqual(s.text, 'Verifica grande a tempo. Valid Sudoku (LeetCode 36) va nel ripasso, con dict e x.');
  assert.doesNotMatch(s.text, /\[|\]\(|http|\*\*|`/);
  assert.deepStrictEqual([s.resource, s.time], [{ title: 'LeetCode 128', url: 'https://leetcode.com/problems/longest-consecutive-sequence/' }, '30 min']);
  assert.deepStrictEqual(s.links, [{ title: 'LeetCode 36', url: 'https://leetcode.com/problems/valid-sudoku/' }]);
  const o = P.parseProgram('## Parte 1: a\nObiettivo: leggere **bene** [doc](https://e.com/d)\nnota [a](https://e.com)\n### Settimana 1: s\nnota *forte* `x`\n- [ ] <img src=x onerror=alert(1)> [h](data:text/html,x)\n').parts[0];
  assert.strictEqual(o.objective, 'leggere bene doc');
  assert.deepStrictEqual([o.notes[0], o.weeks[0].notes[0]], ['nota a', 'nota forte x']);
  assert.strictEqual(o.weeks[0].steps[0].text, '<img src=x onerror=alert(1)> h', 'stays text, no HTML');
  assert.deepStrictEqual(o.weeks[0].steps[0].links, []);
});

test('streak week: day states, today, future dates, no data', () => {
  const r = (date, minutes) => ({ date, minutes });
  const cal = P.parseCalendar('- a | lun,mar,mer,gio,ven | 09:00 | 60\n'); // Sat and Sun rest
  const st = (w) => w.days.map((d) => d.state[0]).join('');
  const w = P.streakWeek([r('2026-11-09', 10), r('2026-11-10', 10), r('2026-11-12', 10), r('2026-11-14', 10)], cal, '2026-11-12');
  assert.deepStrictEqual(w.days.map((d) => d.date), ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15']);
  assert.strictEqual(st(w), 'ssvsvrr', 'streak broken on Wednesday; Sat 14 is in the future: ignored, stays rest');
  assert.deepStrictEqual(w.days.map((d) => d.today), [false, false, false, true, false, false, false]);
  assert.strictEqual(w.todayDone, true);
  const w2 = P.streakWeek([r('2026-11-12', 10), r('2026-11-11', 10), r('2026-11-09', 10)], cal, '2026-11-13');
  assert.strictEqual(w2.todayDone, false, 'today without a session');
  assert.strictEqual(P.streak([r('2026-11-12', 10), r('2026-11-11', 10)], cal, '2026-11-13'), 2, 'yesterday\'s streak still holds');
  assert.strictEqual(st(P.streakWeek([r('2026-11-14', 10)], cal, '2026-11-14')), 'vvvvvsr', 'rest Saturday with study: study');
  assert.strictEqual(P.streakWeek([], [], '2026-11-12').todayDone, false);
  assert.strictEqual(st(P.streakWeek(undefined, undefined, '2026-11-12')), 'vvvvvvv', 'no data and no calendar: no rest');
  assert.strictEqual(st(P.streakWeek([r('2026-11-10', 0), r('2026-11-10', null)], cal, '2026-11-12')), 'vvvvvrr', 'without minutes it does not count');
});

test('study day streak: empty, today missing, empty day, calendar rest', () => {
  const r = (date, minutes) => ({ date, minutes });
  const cal = P.parseCalendar('- a | lun,mar,mer,gio,ven | 09:00 | 60\n'); // Sat and Sun are rest
  assert.strictEqual(P.streak([], cal, '2026-11-12'), 0);
  assert.strictEqual(P.streak([r('2026-11-12', null), r('2026-11-11', 0)], cal, '2026-11-12'), 0, 'without minutes it does not count');
  assert.strictEqual(P.streak(undefined, undefined, '2026-11-12'), 0);
  const rows = [r('2026-11-11', 30), r('2026-11-10', 20), r('2026-11-09', 45)];
  assert.strictEqual(P.streak(rows, cal, '2026-11-12'), 3, 'only today is missing: the streak does not reset');
  assert.strictEqual(P.streak([r('2026-11-12', 10), ...rows], cal, '2026-11-12'), 4);
  assert.strictEqual(P.streak([r('2026-11-12', 10), r('2026-11-10', 20)], cal, '2026-11-12'), 1, 'yesterday empty and not rest: streak broken');
  assert.strictEqual(P.streak([r('2026-11-06', 10), r('2026-11-05', 10)], cal, '2026-11-09'), 2, 'rest Sat and Sun do not break it (today Mon without study)');
  assert.strictEqual(P.streak([r('2026-11-13', 10), r('2026-11-12', 10)], cal, '2026-11-14'), 2, 'rest today, without study');
  assert.strictEqual(P.streak([r('2026-11-06', 10), r('2026-11-05', 10)], cal, '2026-11-10'), 0, 'empty Monday: broken');
  assert.strictEqual(P.streak([r('2026-11-10', 5), r('2026-11-08', 5)], [], '2026-11-10'), 1, 'without a calendar no rest');
});

test('streak: all streaks and records, the current one never exceeds the best', () => {
  const r = (date, minutes) => ({ date, minutes });
  const cal = P.parseCalendar('- a | lun,mar,mer,gio,ven | 09:00 | 60\n');
  const rows = [r('2026-11-02', 10), r('2026-11-03', 10), r('2026-11-04', 10), r('2026-11-06', 10), r('2026-11-09', 10), r('2026-11-10', 10), r('2026-11-13', 10)];
  const s = P.streaks(rows, cal, '2026-11-10');
  assert.deepStrictEqual(s.runs, [{ days: 3, from: '2026-11-02', to: '2026-11-04' }, { days: 3, from: '2026-11-06', to: '2026-11-10' }], 'empty Thu 5 breaks it, rest Sat and Sun do not; the future line does not count');
  assert.strictEqual(s.current, 3);
  assert.strictEqual(P.streaks(rows, cal, '2026-11-10').current, P.streak(rows, cal, '2026-11-10'));
  for (const today of ['2026-11-02', '2026-11-05', '2026-11-08', '2026-11-10', '2026-11-12', '2026-11-20']) {
    const x = P.streaks(rows, cal, today);
    assert.ok(x.current <= Math.max(0, ...x.runs.map((q) => q.days)), today);
  }
  assert.deepStrictEqual(P.streaks([], cal, '2026-11-10'), { runs: [], current: 0 });
  assert.deepStrictEqual(P.streaks([r('2026-11-12', 10)], cal, '2026-11-10').runs, [], 'only future dates');
});

test('introduction: lines cleaned of Markdown symbols, never cut mid-word', () => {
  const g = P.parseProgram('# Titolo\n\nObiettivo: capire **Raft** e [Paxos](https://e.com/p)\n\n- Metodo: leggere, poi rifare\n> Ritmo: 3 sessioni\n## Parte 1: a\n### Settimana 1\n- [ ] x\n');
  assert.strictEqual(g.intro, 'Obiettivo: capire Raft e Paxos');
  assert.deepStrictEqual(g.introMore, ['Metodo: leggere, poi rifare', 'Ritmo: 3 sessioni']);
  assert.deepStrictEqual([P.parseProgram('').intro, P.parseProgram('').introMore], ['', []]);
  const lunga = 'Obiettivo: ' + 'parola '.repeat(60).trim();
  assert.strictEqual(P.parseProgram(lunga + '\n## Parte 1: a\n').intro, lunga);
  assert.strictEqual(P.parseProgram('x'.repeat(5000)).intro.length, 2000);
});

test('note name of a step: no forbidden characters, never empty, maximum length', () => {
  assert.strictEqual(P.noteFileName('Leggere il capitolo 5: «Consenso» (Raft/Paxos)?'), 'Leggere il capitolo 5 «Consenso» (Raft Paxos)');
  assert.strictEqual(P.noteFileName('../../etc/passwd'), 'etc passwd');
  assert.strictEqual(P.noteFileName('a\\b|c*d"e<f>g#h^i[j]k'), 'a b c d e f g h i j k');
  for (const bad of ['', '   ', '...', '/', null, undefined, '\u0000\u0001']) assert.strictEqual(P.noteFileName(bad), 'Passo');
  const long = P.noteFileName('parola '.repeat(60));
  assert.ok(long.length <= 80 && !/[. ]$/.test(long));
  assert.strictEqual(P.noteTemplate('Hash  map\nx'), '# Hash map x\n\n## What I understood\n\n## Doubts\n\n## To review\n');
});

test('next step: skips those already declared done (to be checked)', () => {
  const prog = P.parseProgram('## Parte 1: A\n### Settimana 1\n- [x] a\n- [ ] b (risorsa: R, 20 min)\n- [ ] c\n');
  prog.parts[0].weeks[0].steps[1].pending = 20;
  const s = P.summarize(prog);
  assert.deepStrictEqual([s.next.text, s.next.index, s.pending, s.done, s.minutesLeft], ['c', 2, 1, 1, 50]);
});

test('parseGoal: hours from STUDIO_GOAL_HOURS, default 420 if missing or invalid', () => {
  assert.strictEqual(P.parseGoal({ STUDIO_GOAL_HOURS: '5' }), 300);
  assert.strictEqual(P.parseGoal({ STUDIO_GOAL_HOURS: '7.5' }), 450);
  assert.strictEqual(P.parseGoal({ STUDIO_GOAL_HOURS: '40' }), 2400);
  for (const v of ['abc', '0', '99', '41', '2.3', '-3', '', '1e1']) assert.strictEqual(P.parseGoal({ STUDIO_GOAL_HOURS: v }), 420, v);
  assert.strictEqual(P.parseGoal({}), 420);
});

test('fattoKey and isFattoOf: minutes of 1, 2 and 3 digits, text with «min»', () => {
  const step = 'Leggi 20 min di teoria';
  const key = P.fattoKey(1, 2, step);
  assert.strictEqual(key, '[step: Part 1, Week 2, Leggi 20 min di teoria] ');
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

test('dueCards: milestones 1, 3, 7, 21 days, at most 3, most recent first', () => {
  const ago = (n) => new Date(Date.UTC(2026, 10, 14 - n)).toISOString().slice(0, 10);
  const c = (n, rest = 'algoritmi - Passo') => ({ name: `${ago(n)} ${rest}.md`, base: `${ago(n)} ${rest}`, title: `T${n}`, preview: 'p', url: null });
  const due = P.dueCards([c(30), c(8), c(0), c(3), c(1), c(-2)], '2026-11-14');
  assert.deepStrictEqual(due.map((d) => [d.title, d.milestone]), [['T1', 1], ['T3', 3], ['T8', 7]]);
  assert.deepStrictEqual(P.dueCards([c(30), c(21), c(8)], '2026-11-14', 9).map((d) => d.milestone), [7, 21, 21]);
  assert.deepStrictEqual(P.dueCards([{ base: '2026-13-45 a - b' }, { base: 'senza data' }, { base: '2026-02-30 a - b' }, {}], '2026-11-14'), []);
  assert.deepStrictEqual(P.dueCards([c(2)], 'no'), []);
  assert.deepStrictEqual(P.dueCards(null, '2026-11-14'), []);
});

test('parser: actual against estimated time per step', () => {
  const prog = P.parseProgram('## Parte 1: A\n### Settimana 1\n- [ ] lungo (risorsa: Libro, 1 h)\n- [ ] corto (risorsa: Libro, 60 min)\n- [ ] senza stima\n- [ ] Giusto (risorsa: Libro, 30 min)\n');
  const rows = P.parseProgress('- 2026-11-02 | a | lungo | ok | 45 min\n- 2026-11-03 | a | Lungo | ok | 45 min\n- 2026-11-03 | a | corto | ok | 30 min\n- 2026-11-04 | a | senza stima | ok | 90 min\n- 2026-11-04 | a | nome diverso | ok | 90 min\n- 2026-11-05 | a | giusto | ok\n');
  const c = P.compareTime(rows, prog);
  assert.deepStrictEqual([c.compared, c.real, c.estimated], [2, 120, 120]);
  assert.strictEqual(c.ratio, 1);
  const d = P.compareTime(rows.slice(0, 1), prog);
  assert.deepStrictEqual([d.compared, d.real, d.estimated, d.ratio], [1, 45, 60, 0.75]);
  assert.deepStrictEqual(P.compareTime([], prog), { compared: 0, real: 0, estimated: 0, ratio: null });
});

test('weakAreas: order by score, areas without history excluded, at most 5', () => {
  const v = (area, ...open) => ({ area, gaps: open.map((o) => ({ open: o, text: 'x' })) });
  const rows = [v('sistemi', true, false), v('ml', false, false, false), v('llm', true), v('vuota'), v('dati', true), v('hw', true), v('algo', true), v('', true)];
  const w = P.weakAreas(rows);
  // sistemi 2+1=3, ml 3+0=3 (fewer open: after), the others 1+1=2 in name order
  assert.deepStrictEqual(w.map((x) => x.area), ['sistemi', 'ml', 'algo', 'dati', 'hw']);
  assert.deepStrictEqual(w[0], { area: 'sistemi', total: 2, open: 1, score: 3 });
  assert.ok(!P.weakAreas(rows, 10).some((x) => x.area === 'vuota' || x.area === ''));
  assert.deepStrictEqual(P.weakAreas([]), []);
});

test('ageDays on a report line: the leading date is enough', () => {
  const today = Date.UTC(2026, 10, 20);
  const [r, bad] = P.parseReports('- 2026-11-13 09:30 | a | altro | x\n- 2026-02-31 09:30 | a | altro | y');
  assert.strictEqual(P.ageDays(r.date, today), 7);
  assert.strictEqual(P.ageDays(bad.date, today), null);
});

test('ageDays: days from a date, null if impossible, 0 if future', () => {
  const today = Date.UTC(2026, 10, 16);
  assert.strictEqual(P.ageDays('2026-11-16', today), 0);
  assert.strictEqual(P.ageDays('2026-11-15', today), 1);
  assert.strictEqual(P.ageDays('2026-10-31', today), 16);
  assert.strictEqual(P.ageDays('2026-13-45', today), null);
  assert.strictEqual(P.ageDays('boh', today), null);
  assert.strictEqual(P.ageDays('2026-11-20', today), 0);
});

test('parseQuestions: bulleted or numbered list under «Domande…», plain text', () => {
  const t = '# Scheda\n- non una domanda\n## Domande di ripasso\n- Cos\'è <i>un</i> hash?\n2. Come si [risolve](https://a.it) una **collisione**?\n* [ ] terza\ntesto libero\n## Link\n- [[altra]]\n';
  assert.deepStrictEqual(P.parseQuestions(t), ['Cos\'è <i>un</i> hash?', 'Come si risolve una collisione?', 'terza']);
  assert.deepStrictEqual(P.parseQuestions('# Solo\n- uno\n'), []);
  assert.deepStrictEqual(P.parseQuestions('## Domande\n'), []);
  assert.deepStrictEqual(P.parseQuestions(null), []);
  assert.strictEqual(P.parseQuestions('### domande\n' + Array.from({ length: 30 }, (_, i) => `- q${i}`).join('\n')).length, 20);
});

test('nextSession: rest or done for today, the first entry in the following 7 days', () => {
  const cal = P.parseCalendar('- LLM | lun,mer | 18:30 | 30\n- Algo | mer | 07:15 | 45\n- Sistemi | sab | 10:00 | 60\n');
  // 2026-11-09 is a Monday: today there is an entry not done
  assert.strictEqual(P.nextSession(cal, '2026-11-09', false), null);
  // done for today: skips to Wednesday, on the same day the entry with the earliest time, never today
  assert.deepStrictEqual(P.nextSession(cal, '2026-11-09', true), { date: '2026-11-11', time: '07:15', area: 'Algo', minutes: 45 });
  // Tuesday is rest: tomorrow
  assert.deepStrictEqual(P.nextSession(cal, '2026-11-10', false), { date: '2026-11-11', time: '07:15', area: 'Algo', minutes: 45 });
  // Sunday: crosses the weekend to Monday
  assert.deepStrictEqual(P.nextSession(cal, '2026-11-15', false), { date: '2026-11-16', time: '18:30', area: 'LLM', minutes: 30 });
  // Friday: Saturday
  assert.deepStrictEqual(P.nextSession(cal, '2026-11-13', false).date, '2026-11-14');
  // a single weekly entry and done today: in 7 days
  assert.deepStrictEqual(P.nextSession(P.parseCalendar('- LLM | lun | 09:00 | 30'), '2026-11-09', true), { date: '2026-11-16', time: '09:00', area: 'LLM', minutes: 30 });
  assert.strictEqual(P.nextSession([], '2026-11-09', true), null);
  assert.strictEqual(P.nextSession(null, '2026-11-09', false), null);
  assert.strictEqual(P.nextSession(cal, 'boh', false), null);
});

test('fatto: optional choice at the end of the line, old lines without the field', () => {
  const entry = { date: '2026-11-09 12:00', area: 'algo', type: 'fatto', text: P.fattoText(1, 2, 'Passo | strano', 45) };
  const base = '- 2026-11-09 12:00 | algo | done | [step: Part 1, Week 2, Passo / strano] 45 min';
  for (const effort of [undefined, '', 'boh', 'Facile', 'facile | x']) assert.strictEqual(P.reportLine({ ...entry, effort }), base);
  assert.deepStrictEqual(P.parseFatto(entry.text), { part: 1, week: 2, text: 'Passo / strano', minutes: 45 });
  const key = P.fattoKey(1, 2, 'Passo | strano');
  for (const [effort, word] of [['facile', 'easy'], ['giusto', 'right'], ['difficile', 'hard']]) {
    assert.strictEqual(P.reportLine({ ...entry, effort }), `${base} | ${word}`);
    const [r] = P.parseReports(`${base} | ${word}`);
    assert.strictEqual(P.parseFatto(r.text).effort, effort);
    assert.strictEqual(P.parseFatto(r.text).minutes, 45);
    assert.ok(P.isFattoOf(r, 'algo', key));
  }
  assert.strictEqual(P.parseFatto(`${entry.text} | boh`), null);
});

test('step: where it is done (`telefono` / `PC`) next to the time; old lines and unknown values without label', () => {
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
