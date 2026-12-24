'use strict';
// Read-only access to the study files and writing of segnalazioni.md, the only file the app writes.
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');
const P = require('./parser');

const MAX_FILE = 1024 * 1024;
const MAX_DOCS = 300;

function createData(dir, now = Date.now, opts = {}) {
  const vault = opts.obsidianVault || null;
  const goal = Number.isInteger(opts.goalMinutes) && opts.goalMinutes > 0 ? opts.goalMinutes : P.GOAL_MINUTES;
  const pad = (n) => String(n).padStart(2, '0');
  // The real path of a data file or folder. A symbolic link leading outside STUDIO_DIR (which may itself
  // be a link) is an error: the resolved path is always the one read, never the original one.
  const realPath = async (...rel) => {
    const root = await fsp.realpath(dir);
    const f = await fsp.realpath(path.join(dir, ...rel));
    const r = path.relative(root, f);
    if (r === '..' || r.startsWith(`..${path.sep}`)) throw new Error(`${rel.join('/')} leads outside STUDIO_DIR`);
    return f;
  };
  const list = async (rel, options) => fsp.readdir(await realPath(...rel), options);
  const read = async (...rel) => {
    try {
      const f = await realPath(...rel);
      const st = await fsp.stat(f);
      if (!st.isFile() || st.size > MAX_FILE) return '';
      return await fsp.readFile(f, 'utf8');
    } catch { return ''; }
  };

  // Most recent modification date of the tutor's files (not segnalazioni.md, written by the app; stat only, never the content): {days, file} or null. Unreadable or missing ones are skipped.
  async function dataAge() {
    const files = ['progressi.md', 'verifiche.md', 'feedback.md'];
    try {
      for (const n of await list(['programma'])) if (n.endsWith('.md')) files.push(`programma/${n}`);
    } catch { /* no programma/ */ }
    let best = null;
    for (const rel of files) {
      try {
        const st = await fsp.stat(await realPath(...rel.split('/')));
        if (st.isFile() && Number.isFinite(st.mtimeMs) && (!best || st.mtimeMs > best.ms)) best = { ms: st.mtimeMs, file: rel };
      } catch { /* missing or unreadable */ }
    }
    if (!best) return null;
    return { days: Math.max(0, Math.floor((now() - best.ms) / 86400000)), file: best.file };
  }

  const program = async (area) => P.parseProgram(await read('programma', `${area}.md`));
  // A file in programma/ is an area only if it has at least one part with a step: notes and rules in there are ignored.
  async function areas() {
    let names;
    try {
      names = (await list(['programma']))
        .filter((n) => n.endsWith('.md')).map((n) => n.slice(0, -3)).filter((n) => P.AREA_RE.test(n)).sort();
    } catch { return []; }
    const out = [];
    for (const n of names) if (P.allSteps(await program(n)).length) out.push(n);
    return out;
  }

  const titleOf = (area, prog) => prog.title || P.prettyArea(area);
  // file name -> readable name, for the pages that show only the area name
  async function titles() {
    const t = {};
    for (const a of await areas()) t[a] = titleOf(a, await program(a));
    return t;
  }

  // Minutes recorded in progressi.md per day (pending `fatto` lines are in segnalazioni.md and do not count).
  async function minutesByDate(rows) {
    const done = {};
    for (const r of rows || P.parseProgress(await read('progressi.md'))) if (r.date) done[r.date] = (done[r.date] || 0) + (r.minutes || 0);
    return done;
  }

  // Minutes per day to reach the goal by Sunday: today included, without rest days (no entry in the calendar;
  // without a calendar all count). null once the goal is reached; perDay (rounded up to 5 min) is null if no days are left.
  function pace(missing, cal, today) {
    if (missing <= 0) return null;
    const studyDays = new Set(cal.flatMap((c) => c.days));
    let days = 0;
    for (let d = today.getDay(), left = (7 - d) % 7; left >= 0; d++, left--) if (!studyDays.size || studyDays.has(P.GIORNI[d % 7])) days++;
    return { missing, days, perDay: days ? Math.ceil(missing / days / 5) * 5 : null };
  }

  // Overview and "what do I study today": the area in today's calendar (calendario.md), otherwise the one idle the longest.
  async function overview() {
    const today = new Date(now());
    const rows = P.parseProgress(await read('progressi.md'));
    const cal = P.parseCalendar(await read('calendario.md'));
    const { gaps: gapList, perArea } = await gaps();
    const last = {};
    for (const r of rows) if (r.date && r.area && !(last[r.area] >= r.date)) last[r.area] = r.date;
    const list = [];
    const verifyDue = [];
    const rep = await reports();
    const fine = (await verifiche()).filter((v) => v.kind === 'fine');
    for (const area of await areas()) {
      const prog = await program(area);
      markPending(prog, area, rep);
      // a part with all steps done (or pending) and no `fine` test is ready for the final test
      const title = titleOf(area, prog);
      const key = (x) => String(x).toLowerCase();
      const due = prog.parts.find((p) => {
        const steps = p.weeks.flatMap((w) => w.steps);
        return steps.length && steps.every((x) => x.done || x.pending)
          && !fine.some((v) => (key(v.area) === key(area) || key(v.area) === key(title)) && Number((/\d+/.exec(v.part) || [])[0]) === p.n);
      });
      if (due) verifyDue.push({ area, title, part: due.n, partTitle: due.title, verification: due.verification });
      list.push({ area, title, ...P.summarize(prog), gaps: perArea[area] || 0, last: last[area] || null });
    }
    const find = (name) => { const k = name.toLowerCase(); return list.find((a) => a.area.toLowerCase() === k || a.title.toLowerCase() === k); };
    const day = P.GIORNI[today.getDay()];
    const seen = new Set();
    const planned = cal.filter((c) => c.days.includes(day))
      .sort((x, y) => (x.time < y.time ? -1 : x.time > y.time ? 1 : 0))
      .map((c) => ({ a: find(c.area), time: c.time, minutes: c.minutes }))
      .filter((c) => c.a && c.a.next && !seen.has(c.a.area) && seen.add(c.a.area))
      .map((c) => ({ area: c.a.area, reason: 'calendario', time: c.time, minutes: c.minutes }));
    let focus = planned[0] || null;
    if (focus) {
      focus = { ...focus, plannedToday: cal.filter((c) => c.days.includes(day)).reduce((n, c) => n + c.minutes, 0),
        doneToday: (await minutesByDate(rows))[`${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`] || 0 };
    }
    if (!focus) {
      const frac = (a) => (a.total ? a.done / a.total : 0);
      const open = list.filter((a) => a.next).sort((x, y) => ((x.last || '') < (y.last || '') ? -1 : (x.last || '') > (y.last || '') ? 1 : frac(x) - frac(y)));
      if (open.length) focus = { area: open[0].area, reason: 'suggerita' };
    }
    const name = Object.fromEntries(list.map((a) => [a.area, a.title]));
    // the note of today's step, to open (or create) it from "Today"
    const fa = focus && list.find((a) => a.area === focus.area);
    const blocks = fa && fa.next ? await checks(fa.area) : [];
    if (fa && fa.next) {
      fa.next.note = noteFor(fa.area, fa.next.text, await noteNames(fa.area));
      Object.assign(fa.next, checkCount(blocks, fa.next, fa.next.part, fa.next.week));
    }
    // the first open steps of today's area with the estimated minutes (no estimate: 30), for "I only have N minutes"
    if (fa && fa.next) {
      const names = await noteNames(fa.area);
      const prog = await program(fa.area);
      markPending(prog, fa.area, rep);
      focus.open = P.allSteps(prog).filter((x) => !x.step.done && !x.step.pending).slice(0, 40).map((x) => ({
        ...checkCount(blocks, x.step, x.part.n, x.week.n),
        text: x.step.text, resource: x.step.resource, time: x.step.time, links: x.step.links || [], part: x.part.n, week: x.week.n, index: x.index,
        minutes: P.stepMinutes(x.step.time) ?? P.NOMINAL_STEP_MINUTES, note: noteFor(fa.area, x.step.text, names),
        // the part title is needed only if "Today" may propose this step instead of the next one
        ...(x.step.place && { place: x.step.place }), ...(x.step.place === 'telefono' && { partTitle: x.part.title }) }));
    }
    // the gaps of today's area first, then the oldest
    const first = [...gapList].sort((x, y) => (focus ? (y.area === focus.area) - (x.area === focus.area) : 0)).slice(0, 2)
      .map((g) => ({ ...g, title: name[g.area] || g.area }));
    const iso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const week = { minutes: weekTotals(rows, weekStart(iso), () => null).minutes, goalMinutes: goal };
    const weekPace = pace(goal - week.minutes, cal, today);
    const streak = P.streak(rows, cal, iso);
    const streakWeek = P.streakWeek(rows, cal, iso);
    // yesterday: a calendar entry with no lines in progressi.md (nor a pending `fatto`) for that area and date
    const yd = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const yIso = `${yd.getFullYear()}-${pad(yd.getMonth() + 1)}-${pad(yd.getDate())}`;
    let missedYesterday = null;
    for (const c of cal.filter((x) => x.days.includes(P.GIORNI[yd.getDay()]))
      .sort((x, y) => (x.time < y.time ? -1 : x.time > y.time ? 1 : 0))) {
      const a = find(c.area);
      if (!a) continue;
      const same = (n) => { const k = String(n).toLowerCase(); return k === a.area.toLowerCase() || k === a.title.toLowerCase(); };
      const fatto = rows.some((r) => r.date === yIso && same(r.area))
        || rep.some((r) => r.type === 'fatto' && String(r.date).slice(0, 10) === yIso && same(r.area));
      if (!fatto) { missedYesterday = { area: a.area, minutes: c.minutes }; break; }
    }
    // last session: most recent line of progressi.md with a valid date not in the future (`raw` lines have no date)
    let lastSession = null;
    for (const r of rows) {
      if (!r.date || r.date > iso || (lastSession && r.date < lastSession.date)) continue;
      lastSession = { date: r.date, area: r.area || '' };
    }
    if (lastSession) lastSession.days = Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8)) - Date.UTC(+lastSession.date.slice(0, 4), +lastSession.date.slice(5, 7) - 1, +lastSession.date.slice(8))) / 86400000);
    // today's calendar entries for the Android app reminder: empty if today is rest or the minutes done reached the planned ones
    const allToday = cal.filter((c) => c.days.includes(day));
    const todayCal = allToday.filter((c) => find(c.area));
    const plannedMin = allToday.reduce((n, c) => n + c.minutes, 0);
    const doneMin = (await minutesByDate(rows))[iso] || 0;
    const todayPlan = plannedMin > 0 && doneMin < plannedMin
      ? todayCal.sort((x, y) => (x.time < y.time ? -1 : x.time > y.time ? 1 : 0)).map((c) => ({ area: find(c.area).area, time: c.time, minutes: c.minutes }))
      : [];
    const todayMinutes = (await minutesByDate(rows))[iso] || 0;
    // next session in the calendar when today is rest or "Done for today" (known areas only, with the readable name)
    const nextSession = P.nextSession(cal.filter((c) => find(c.area)).map((c) => ({ ...c, area: find(c.area).title })), iso, plannedMin > 0 && doneMin >= plannedMin);
    return { date: iso, todayMinutes, week, weekPace, streak, streakWeek, lastSession, missedYesterday, todayPlan, nextSession, areas: list, verifyDue, focus, later: planned.slice(1), gapsTotal: gapList.length, firstGaps: first, schedeDaRileggere: P.dueCards(await folder('Schede'), iso, 12), dataAge: await dataAge() };
  }

  // The questions prepared by the tutor for the "On the phone" steps of an area (verifiche-app/<area>.md).
  const checks = async (area) => P.parseChecks(await read('verifiche-app', `${area}.md`));
  // `check`: how many questions the step has, only if it is "On the phone".
  function checkCount(blocks, step, part, week) {
    const b = step.place === 'telefono' && P.findCheck(blocks, part, week, step.text);
    return b ? { check: { ingresso: b.ingresso.length, verifica: b.verifica.length } } : {};
  }
  // All the questions, without answers, to redo the wrong ones during review.
  async function questions() {
    const out = [];
    for (const area of await areas()) {
      for (const b of await checks(area)) for (const q of b.verifica) out.push({ area, ...P.publicQuestion(q) });
    }
    return out;
  }

  // A step with a `fatto` line (declared minutes) or a passed `verifica` still in segnalazioni.md is pending until
  // the tutor ticks it: `pending` is the minutes, or `'verifica'` if there is only the test; `checked` its score.
  function markPending(prog, name, rows) {
    const t0 = new Date(now());
    const todayMs = Date.UTC(t0.getFullYear(), t0.getMonth(), t0.getDate());
    for (const r of rows) {
      if ((r.type !== 'fatto' && r.type !== 'verifica') || r.area !== name) continue;
      const f = r.type === 'fatto' ? P.parseFatto(r.text) : P.parseVerifica(r.text);
      if (!f || (r.type === 'verifica' && !f.passed)) continue;
      const s = prog.parts.find((p) => p.n === f.part)?.weeks.find((w) => w.n === f.week)?.steps
        .find((x) => !x.done && (r.type === 'fatto' ? x.text.slice(0, 80) === f.text : P.fattoKey(f.part, f.week, x.text) === P.fattoKey(f.part, f.week, f.text)));
      if (!s) continue;
      if (r.type === 'verifica') { s.checked = { score: f.score, total: f.total }; s.pending = s.pending || 'verifica'; }
      else { s.pending = f.minutes; s.pendingEffort = f.effort; s.pendingAge = P.ageDays(r.date, todayMs); }
    }
  }

  // Calendar of one week (Monday-Sunday; offsetWeeks: 0 current, -1 last, 1 next): planned entries and minutes recorded in progressi.md per day.
  async function calendar(offsetWeeks = 0) {
    const today = new Date(now());
    const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const t = await titles();
    const name = (a) => { const k = a.toLowerCase(); const hit = Object.keys(t).find((x) => x.toLowerCase() === k || t[x].toLowerCase() === k); return hit ? { area: hit, title: t[hit] } : { area: null, title: a }; };
    const entries = P.parseCalendar(await read('calendario.md'));
    const done = await minutesByDate();
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7) + 7 * offsetWeeks);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const key = P.GIORNI[d.getDay()];
      const items = entries.filter((e) => e.days.includes(key)).sort((x, y) => (x.time < y.time ? -1 : x.time > y.time ? 1 : 0))
        .map((e) => ({ ...name(e.area), time: e.time, minutes: e.minutes }));
      const date = ymd(d);
      days.push({ date, day: key, today: date === ymd(today), items, planned: items.reduce((n, e) => n + e.minutes, 0), done: done[date] || 0 });
    }
    const sum = (k) => days.reduce((n, d) => n + d[k], 0);
    return { days, weekPlanned: sum('planned'), weekDone: sum('done'), goalMinutes: goal };
  }

  // Note/ (the owner's) and Schede/ (the tutor's): read-only. A file is about a step if it quotes its text
  // (a card: area and step in the name `AAAA-MM-GG area - passo.md`).
  const norm = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const link = (folder, file) => (vault ? `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(`Studio/${folder}/${file}`)}` : null);
  // Note of a step: `Note/<area>/<name>.md` (name from the step text). The app does not write it: it gives Obsidian the
  // link to create it with title and headings, or to open it if it already exists. Without the vault name only the path.
  async function noteNames(area) {
    try { return new Set(await list(['Note', area])); } catch { return new Set(); }
  }
  function noteFor(area, text, names) {
    const name = P.noteFileName(text);
    const file = `Studio/Note/${area}/${name}`;
    const q = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    return {
      path: `${file}.md`, exists: names.has(`${name}.md`),
      openUrl: vault ? `obsidian://open?${q({ vault, file })}` : null,
      newUrl: vault ? `obsidian://new?${q({ vault, file, content: P.noteTemplate(text) })}` : null,
    };
  }

  // The .md files of a folder and, for Note/, of its subfolders (one level: Note/<area>/).
  async function folder(kind) {
    let names;
    try {
      const top = (await list([kind], { withFileTypes: true })).filter((e) => !e.name.startsWith('.'));
      names = top.filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => e.name);
      if (kind === 'Note') {
        for (const e of top.filter((x) => x.isDirectory()).slice(0, 50)) {
          try { for (const n of await list([kind, e.name])) if (n.endsWith('.md') && !n.startsWith('.')) names.push(`${e.name}/${n}`); } catch { /* unreadable folder */ }
        }
      }
      names.sort();
      // Schede/: the name starts with the date, so beyond the limit the most recent ones remain (files without a date do not count).
      if (kind === 'Schede') names = names.filter((n) => /^\d{4}-\d{2}-\d{2} .+? - .+\.md$/.test(n)).reverse();
      names = names.slice(0, MAX_DOCS);
    } catch { return []; }
    const out = [];
    for (const n of names) {
      const text = await read(kind, n);
      const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
      const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const head = lines.find((l) => /^#\s+/.test(l));
      const preview = lines.filter((l) => !/^#/.test(l)).join(' ').slice(0, 160);
      const base = n.slice(n.lastIndexOf('/') + 1, -3);
      out.push({ kind, name: n, title: head ? head.replace(/^#\s+/, '').slice(0, 100) : base, preview, url: link(kind, n), key: norm(`${base} ${text}`), base });
    }
    return out;
  }
  // List of the cards (read-only), most recent first: only the files `AAAA-MM-GG area - passo.md`.
  async function schede() {
    const t = await titles();
    const byNorm = new Map();
    for (const [id, title] of Object.entries(t)) { byNorm.set(norm(id), title); byNorm.set(norm(title), title); }
    const list = [];
    for (const c of await folder('Schede')) {
      const m = /^(\d{4}-\d{2}-\d{2}) (.+?) - (.+)$/.exec(c.base);
      if (!m) continue;
      list.push({ name: c.name, date: m[1], area: byNorm.get(norm(m[2])) || m[2], step: m[3], title: c.title, preview: c.preview, url: c.url });
    }
    return list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.name < b.name ? -1 : 1));
  }
  // One whole card (read-only): the name must be one of those in the list, so never a path outside Schede/.
  // Beyond MAX_FILE it is not read: `tooBig` and no text.
  async function scheda(name) {
    if (typeof name !== 'string') return null;
    const item = (await schede()).find((c) => c.name === name);
    if (!item) return null;
    const out = { name: item.name, date: item.date, area: item.area, step: item.step, title: item.title, blocks: [], questions: [], milestone: null };
    let big = false;
    try { big = (await fsp.stat(await realPath('Schede', item.name))).size > MAX_FILE; } catch { return null; }
    if (big) return { ...out, tooBig: true };
    const text = (await read('Schede', item.name)).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
    out.blocks = P.parseMarkdown(text);
    out.questions = P.parseQuestions(text);
    const t0 = new Date(now());
    const iso = `${t0.getFullYear()}-${pad(t0.getMonth() + 1)}-${pad(t0.getDate())}`;
    const due = P.dueCards([{ name: item.name, base: item.name.slice(0, -3) }], iso, 1)[0];
    out.milestone = due ? due.milestone : null;
    return out;
  }
  function attachDocs(name, prog, notes, cards, own, blocks) {
    const t = norm(titleOf(name, prog)), id = norm(name);
    for (const p of prog.parts) for (const w of p.weeks) for (const s of w.steps) {
      const st = norm(s.text);
      const docs = [];
      if (st.length >= 4) {
        for (const c of cards) {
          const m = /^\d{4}-\d{2}-\d{2} (.+?) - (.+)$/.exec(c.base);
          if (!m) continue;
          const a = norm(m[1]), b = norm(m[2]);
          if ((a === id || a === t) && b.length >= 4 && (b.includes(st) || st.includes(b))) docs.push(c);
        }
        // the step's own note has its button: here only the others that quote it
        for (const c of notes) if (c.key.includes(st) && c.name !== `${name}/${P.noteFileName(s.text)}.md`) docs.push(c);
      }
      s.note = noteFor(name, s.text, own);
      Object.assign(s, checkCount(blocks, s, p.n, w.n));
      s.docs = docs.map(({ kind, name: n, title, preview, url }) => ({ kind, name: n, title, preview, url }));
    }
  }

  async function area(name) {
    if (!P.AREA_RE.test(name) || !(await areas()).includes(name)) return null;
    const prog = await program(name);
    markPending(prog, name, await reports());
    attachDocs(name, prog, await folder('Note'), await folder('Schede'), await noteNames(name), await checks(name));
    return { area: name, ...prog, title: titleOf(name, prog), ...P.summarize(prog), gaps: (await gaps()).perArea[name] || 0, resources: P.parseMarkdown(await read('risorse', `${name}.md`)) };
  }

  // Search (read-only) ignoring case and accents in steps, open gaps, notes and cards.
  const fold = (t) => norm(String(t).normalize('NFD').replace(/\p{M}+/gu, ''));
  async function search(q) {
    const needle = fold(q);
    if (!needle) return { passi: [], lacune: [], note: [], schede: [], sessioni: [], verifiche: [] };
    const hit = (t) => fold(t).includes(needle);
    const passi = [];
    for (const a of await areas()) {
      const prog = await program(a);
      const title = titleOf(a, prog);
      for (const p of prog.parts) for (const w of p.weeks) for (const s of w.steps) {
        if (hit(s.text)) passi.push({ area: a, title, part: p.n, week: w.n, text: s.text, done: !!s.done, ...(s.place && { place: s.place }) });
      }
    }
    const lacune = (await gaps()).gaps.filter((g) => hit(g.text)).map((g) => ({ area: g.area, date: g.date, text: g.text }));
    const docs = async (kind) => (await folder(kind)).filter((d) => fold(d.key).includes(needle)).map(({ kind: k, name: n, title, preview, url }) => ({ kind: k, name: n, title, preview, url }));
    const MAX = 30;
    const recent = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
    const sessioni = (await progress()).rows.filter((r) => r.date && [r.area, r.step, r.outcome, r.gaps].some(hit))
      .sort(recent).slice(0, MAX).map((r) => ({ date: r.date, area: r.area, step: r.step, outcome: r.outcome }));
    const verifichee = [];
    for (const v of await verifiche()) {
      const lines = [['Question', v.questions], ['Outcome', v.outcome ? [v.outcome] : []], ['Gap', v.gaps.map((g) => g.text)], ['Note', v.notes]];
      let found = null;
      for (const [label, list] of lines) { const t = list.find(hit); if (t !== undefined) { found = { label, text: t }; break; } }
      if (found) verifichee.push({ date: v.date, area: v.area, part: v.part, kind: v.kind, label: found.label, text: found.text });
    }
    return { sessioni, verifiche: verifichee.sort(recent).slice(0, MAX), passi: passi.slice(0, MAX), lacune: lacune.slice(0, MAX), note: (await docs('Note')).slice(0, MAX), schede: (await docs('Schede')).slice(0, MAX) };
  }

  async function resources() {
    const out = [];
    const t = await titles();
    for (const a of await areas()) out.push({ area: a, title: t[a], blocks: P.parseMarkdown(await read('risorse', `${a}.md`)) });
    return { areas: out };
  }

  // Why study: obiettivi.md as text blocks (headings, lists, http/https links); missing file = empty.
  async function goals() {
    const text = await read('obiettivi.md');
    return { text, blocks: P.parseMarkdown(text) };
  }

  const verifiche = async () => P.parseVerifiche(await read('verifiche.md'));
  // Open gaps, oldest first; how many are open per area. Those with an open `ripassata` line
  // in segnalazioni.md are no longer to be reviewed: they are kept apart in `waiting` (waiting for the tutor).
  async function gaps() {
    const marked = P.ripassateKeys(await reports());
    const t0 = new Date(now());
    const todayMs = Date.UTC(t0.getFullYear(), t0.getMonth(), t0.getDate());
    const list = [];
    const waiting = [];
    for (const v of await verifiche()) v.gaps.forEach((g) => {
      if (!g.open) return;
      const e = { date: v.date, area: v.area, part: v.part, kind: v.kind, text: g.text, ageDays: P.ageDays(v.date, todayMs) };
      (marked.has(P.gapKey(v.area, g.text)) ? waiting : list).push(e);
    });
    const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    list.sort(byDate); waiting.sort(byDate);
    const perArea = {};
    for (const g of list) perArea[g.area] = (perArea[g.area] || 0) + 1;
    return { gaps: list, waiting, perArea, weak: P.weakAreas(await verifiche()) };
  }
  const progress = async () => ({ rows: P.parseProgress(await read('progressi.md')) });
  // Monday of the week (AAAA-MM-GG, no time zones: this works on the calendar).
  const weekStart = (iso) => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
  const addDays = (iso, n) => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  // Outcome of a test: it counts only if the first word is «passed» or «superata» (the others: «partial», «not passed», …).
  const passed = (text) => /^\s*(?:passed|superat[ao])\b/i.test(String(text || ''));

  // Totals of one week (Monday `start`, through Sunday) from progressi.md lines: minutes and sessions of all lines,
  // minutes per area only for the lines `resolve` recognises (its result is the key; null = discarded). A Map: the names
  // come from the file and must not touch an object.
  function weekTotals(rows, start, resolve) {
    const end = addDays(start, 6);
    const t = { minutes: 0, sessions: 0, byArea: new Map() };
    for (const r of rows) {
      if (!r.date || r.date < start || r.date > end) continue;
      t.sessions += 1; t.minutes += r.minutes || 0;
      const k = r.minutes ? resolve(r.area) : null;
      if (k) t.byArea.set(k, (t.byArea.get(k) || 0) + r.minutes);
    }
    return t;
  }

  // Statistics: hours per week (last 8) against the goal, and per area steps, hours and tests passed.
  async function stats() {
    const nowD = new Date(now());
    const iso = `${nowD.getFullYear()}-${pad(nowD.getMonth() + 1)}-${pad(nowD.getDate())}`;
    const thisWeek = weekStart(iso);
    const vs = await verifiche();
    const lc = P.parseLeetcode(await read('leetcode.json'));
    const lcw = P.weeklyCounts(lc.solved, iso, 8);
    const rows = P.parseProgress(await read('progressi.md')).filter((r) => r.date);
    const raw = (a) => a || null;
    const weeks = [];
    for (let i = 7; i >= 0; i--) {
      const start = addDays(thisWeek, -7 * i);
      const t = weekTotals(rows, start, raw);
      weeks.push({ start, minutes: t.minutes, sessions: t.sessions, areas: Object.fromEntries(t.byArea) });
    }
    const per = new Map();
    const slot = (a) => { if (!per.has(a)) per.set(a, { minutes: 0, sessions: 0, weekMinutes: 0, verifiche: 0, superate: 0 }); return per.get(a); };
    for (const r of rows) { const s = slot(r.area); s.sessions += 1; s.minutes += r.minutes || 0; }
    for (const [a, m] of weekTotals(rows, thisWeek, raw).byArea) slot(a).weekMinutes = m;
    for (const v of vs) { const s = slot(v.area); s.verifiche += 1; if (passed(v.outcome)) s.superate += 1; }
    const list = [];
    for (const a of await areas()) {
      const prog = await program(a);
      const sum = P.summarize(prog);
      // Forecast: remaining minutes (estimated times of the steps not done, 30 min if missing) / weekly average of the last 4 weeks.
      const minutesLeft = P.allSteps(prog).filter((x) => !x.step.done).reduce((n, x) => n + (P.stepMinutes(x.step.time) ?? P.NOMINAL_STEP_MINUTES), 0);
      const paceWeek = Math.round(weeks.slice(-4).reduce((n, w) => n + (w.areas[a] || 0), 0) / 4);
      const weeksLeft = paceWeek > 0 ? Math.ceil(minutesLeft / paceWeek) : null;
      const cmp = P.compareTime(rows.filter((r) => r.area === a), prog);
      list.push({ area: a, title: titleOf(a, prog), done: sum.done, total: sum.total, ...slot(a), minutesLeft, paceWeek, weeksLeft, ratio: cmp.ratio, compared: cmp.compared });
    }
    // Day map: minutes per date in the last 12 weeks (from Monday), without the future; only days with minutes.
    const mapStart = addDays(thisWeek, -77);
    const days = {};
    for (const r of rows) if (r.minutes > 0 && r.date >= mapStart && r.date <= iso) days[r.date] = (days[r.date] || 0) + r.minutes;
    // Rest weekdays: no entry in the calendar (without a calendar none is a rest day).
    const cal = P.parseCalendar(await read('calendario.md'));
    const planned = new Set(cal.flatMap((c) => c.days));
    const restDays = planned.size ? P.GIORNI.filter((g) => !planned.has(g)) : [];
    // Hours per area, last 4 weeks (current one included): done from progressi.md and planned from the current calendar
    // (entry minutes for each listed day, for 4 weeks). Pending `fatto` lines do not count.
    const tl = await titles();
    const known = (a) => { const k = String(a).toLowerCase(); return Object.keys(tl).find((x) => x.toLowerCase() === k || String(tl[x]).toLowerCase() === k) || null; };
    const load = new Map();
    const lslot = (a) => { if (!load.has(a)) load.set(a, { area: a, done: 0, planned: 0 }); return load.get(a); };
    for (const w of weeks.slice(-4)) for (const [a, m] of Object.entries(w.areas)) if (m > 0) lslot(a).done += m;
    for (const c of cal) { const a = known(c.area); if (a) lslot(a).planned += 4 * c.minutes * c.days.length; }
    const areaLoad = [...load.values()].filter((e) => e.done > 0 || e.planned > 0).sort((x, y) => y.planned - x.planned || y.done - x.done || (x.area < y.area ? -1 : 1));
    // Records: longest streak (same function as the streak in Today; with equal days the most recent) and best week (all the
    // weeks with lines, not only the last 8). Fewer than 2 study days: null.
    const sr = P.streaks(rows, cal, iso);
    let records = null;
    if (sr.runs.reduce((n, r) => n + r.days, 0) >= 2) {
      const best = sr.runs.reduce((b, r) => (r.days >= b.days ? r : b));
      const perWeek = new Map();
      for (const r of rows) if (r.minutes > 0 && r.date <= iso) { const k = weekStart(r.date); perWeek.set(k, (perWeek.get(k) || 0) + r.minutes); }
      let bw = null;
      for (const [start, minutes] of perWeek) if (!bw || minutes > bw.minutes || (minutes === bw.minutes && start > bw.start)) bw = { start, minutes };
      records = { streak: { days: best.days, from: best.from, to: best.to }, bestWeek: bw };
    }
    // Tests per area (only with at least 2): passed, date and outcome of the last one (with equal dates the first in the file, the most recent, wins).
    const ver = new Map();
    for (const v of vs) {
      const e = ver.get(v.area) || { area: v.area, total: 0, passed: 0, lastDate: null, lastOutcome: '' };
      e.total += 1; if (passed(v.outcome)) e.passed += 1;
      if (v.date && (!e.lastDate || v.date > e.lastDate)) { e.lastDate = v.date; e.lastOutcome = v.outcome || ''; }
      ver.set(v.area, e);
    }
    const verificheArea = [...ver.values()].filter((e) => e.total >= 2);
    return {
      goalMinutes: goal, today: iso, weeks, areas: list, days, restDays, areaLoad, records, verifiche: verificheArea,
      totals: { minutes: list.reduce((n, a) => n + a.minutes, 0), done: list.reduce((n, a) => n + a.done, 0), total: list.reduce((n, a) => n + a.total, 0), verifiche: list.reduce((n, a) => n + a.verifiche, 0), superate: list.reduce((n, a) => n + a.superate, 0) },
      leetcode: lcw.leetcode, updated: lc.updated, // LeetCode exercises per week, in the same order as weeks
    };
  }
  // Summary of last week (Monday-Sunday) for a weekly email: only numbers and area file
  // names (AREA_RE), never free text from the tutor. If progressi.md cannot be read it fails: a summary
  // of zeros would say "0 hours" instead of "no data".
  async function riassunto() {
    await realPath('programma');
    await fsp.readFile(await realPath('progressi.md'));
    const nowD = new Date(now());
    const thisWeek = weekStart(`${nowD.getFullYear()}-${pad(nowD.getMonth() + 1)}-${pad(nowD.getDate())}`);
    const start = addDays(thisWeek, -7), end = addDays(thisWeek, -1);
    const real = await areas();
    const t = await titles();
    const resolve = (name) => { const k = String(name || '').toLowerCase(); return real.find((a) => a.toLowerCase() === k || t[a].toLowerCase() === k) || null; };
    const tot = weekTotals(P.parseProgress(await read('progressi.md')), start, resolve);
    // closed parts: one per area and part, even if the test is written twice
    const closed = new Set();
    for (const v of await verifiche()) {
      const a = resolve(v.area);
      if (a && v.kind === 'fine' && v.date >= start && v.date <= end && passed(v.outcome)) closed.add(`${a}\0${(/\d+/.exec(v.part) || [v.part])[0]}`);
    }
    // study on one's own declared with "Done" and not yet checked by the tutor
    let pending = 0;
    for (const r of await reports()) {
      const f = r.type === 'fatto' ? P.parseFatto(r.text) : null;
      const day = (r.date || '').slice(0, 10);
      if (f && resolve(r.area) && day >= start && day <= end) pending += f.minutes;
    }
    const areasTop = [...tot.byArea].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5).map(([area, min]) => ({ area, minutes: min }));
    return { week: start, goalMinutes: goal, minutes: tot.minutes, sessions: tot.sessions, partsClosed: closed.size, pendingMinutes: pending, gapsOpen: (await gaps()).gaps.length, areas: areasTop };
  }

  const reports = async () => P.parseReports(await read('segnalazioni.md'));
  async function feedback() {
    const t0 = new Date(now());
    const todayMs = Date.UTC(t0.getFullYear(), t0.getMonth(), t0.getDate());
    const open = (await reports()).map((r) => (r.raw ? r : { ...r, ageDays: P.ageDays(r.date, todayMs) }));
    return { blocks: P.parseMarkdown(await read('feedback.md')), open };
  }

  // leetcode.json (may be missing or old) and the steps of the «leetcode» area of the program.
  async function leetcode() {
    const lc = P.parseLeetcode(await read('leetcode.json'));
    const solved = new Set(lc.solved.map((e) => e.slug));
    const steps = (await areas()).includes('leetcode') ? P.leetcodeSteps(await program('leetcode')).map((s) => ({ ...s, done: s.done || solved.has(s.slug) })) : [];
    const done = [...lc.solved].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return { updated: lc.updated, solved: done, steps };
  }

  const stamp = () => { const d = new Date(now()); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

  // segnalazioni.md before rewriting it: '' if missing, error if unreadable or leading outside STUDIO_DIR
  // (the target content would end up copied inside, where the tutor reads it).
  async function currentReports() {
    try { return await fsp.readFile(await realPath('segnalazioni.md'), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; }
  }
  // Temporary file in the same folder (random name, exclusive creation: an existing file or link is not followed), then rename.
  async function writeReports(text) {
    const tmp = path.join(dir, `.segnalazioni.md.${crypto.randomBytes(12).toString('hex')}.tmp`);
    await fsp.writeFile(tmp, text, { mode: 0o660, flag: 'wx' });
    await fsp.rename(tmp, path.join(dir, 'segnalazioni.md'));
  }

  let chain = Promise.resolve();
  // Appends a line: read, append, temporary file in the same folder, rename. Writes are queued.
  function appendReport(entry, skip) {
    const run = chain.then(async () => {
      let cur = await currentReports();
      if (skip && skip(cur)) return null;
      if (cur && !cur.endsWith('\n')) cur += '\n';
      const line = P.reportLine({ date: stamp(), ...entry });
      await writeReports(`${cur}${line}\n`);
      return line;
    });
    chain = run.catch(() => {});
    return run;
  }

  // Removes from the file the lines for which match(parsed line) is true, in the same chain as appendReport; the other lines stay
  // identical. If there is none it writes nothing and answers false.
  function removeReport(match) {
    const run = chain.then(async () => {
      const cur = await currentReports();
      const lines = cur.split('\n');
      const keep = lines.filter((l) => { const r = l.trim() ? P.parseReports(l)[0] : null; return !(r && !r.raw && match(r)); });
      if (keep.length === lines.length) return false;
      await writeReports(keep.join('\n'));
      return true;
    });
    chain = run.catch(() => {});
    return run;
  }

  return { checks, questions, areas, titles, verifiche, gaps, overview, calendar, area, schede, scheda, search, resources, goals, progress, feedback, leetcode, stats, riassunto, appendReport, removeReport };
}

module.exports = { createData };
