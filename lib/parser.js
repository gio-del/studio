'use strict';
// Tolerant parser of the study files (docs/formato.md). Never throws: what it does not understand stays text.
const crypto = require('node:crypto');
const AREA_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const TIPI = ['manca', 'rifare', 'risorsa', 'altro', 'ripassata'];
const GOAL_MINUTES = 7 * 60; // default weekly goal (STUDIO_GOAL_HOURS changes it)
// Goal in minutes from STUDIO_GOAL_HOURS: whole or half hours from 1 to 40; missing or invalid = default.
function parseGoal(env = {}) {
  const raw = String((env || {}).STUDIO_GOAL_HOURS ?? '').trim();
  if (!/^\d{1,2}(\.5)?$/.test(raw)) return GOAL_MINUTES;
  const h = Number(raw);
  return h >= 1 && h <= 40 ? h * 60 : GOAL_MINUTES;
}
const MAX_SEGNALAZIONE = 500;
const GIORNI = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
// The words inside the study files are English (docs/formato.md); the old Italian ones are still read. Inside the app
// (and in the API) the values stay the Italian ones: the maps go from those to the words written in the files.
const DAY_WORDS = { sun: 'dom', mon: 'lun', tue: 'mar', wed: 'mer', thu: 'gio', fri: 'ven', sat: 'sab' };
const TYPE_WORDS = { manca: 'missing', rifare: 'redo', risorsa: 'resource', altro: 'other', fatto: 'done', ripassata: 'reviewed', verifica: 'test' };
const EFFORT_WORDS = { facile: 'easy', giusto: 'right', difficile: 'hard' };
const internal = (words, w) => Object.keys(words).find((k) => words[k] === w) || w;
const PICCOLE = new Set(['e', 'ed', 'di', 'da', 'del', 'dei', 'in', 'con', 'per', 'su', 'a', 'il', 'la', 'le', 'lo', 'gli', 'un', 'una']);

// Readable name from a file name: "llm-rag" -> "LLM RAG", "sql-modellazione" -> "SQL modellazione".
// Used only if the area file has no `# …` title at the top.
function prettyArea(slug) {
  const words = String(slug || '').split(/[-_]+/).filter(Boolean)
    .map((w) => (w.length <= 3 && !PICCOLE.has(w.toLowerCase()) ? w.toUpperCase() : w.toLowerCase()));
  if (!words.length) return '';
  if (words[0] === words[0].toLowerCase()) words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  return words.join(' ');
}

// calendario.md: `- area | days | HH:MM | minutes`. Lines out of format are skipped; 14 at most.
function parseCalendar(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*[-*]\s+([^|]{1,60})\|([^|]+)\|\s*(\d{1,2}):(\d{2})\s*\|\s*(\d{1,3})\s*$/.exec(line);
    if (!m) continue;
    const days = [...new Set(m[2].split(',').map((d) => d.trim().toLowerCase().slice(0, 3)).map((d) => (Object.hasOwn(DAY_WORDS, d) ? DAY_WORDS[d] : d)).filter((d) => GIORNI.includes(d)))];
    const hh = Number(m[3]);
    const minutes = Number(m[5]);
    if (!m[1].trim() || !days.length || hh > 23 || Number(m[4]) > 59 || minutes < 15 || minutes > 180) continue;
    rows.push({ area: m[1].trim(), days, time: `${String(hh).padStart(2, '0')}:${m[4]}`, minutes });
    if (rows.length >= 14) break;
  }
  return rows;
}

// Streak of study days in a row (YYYY-MM-DD): counts the days with at least one line with minutes, up to today (future dates do not
// count). Days with no calendar entry (rest) neither break it nor are counted; without a calendar there is no rest.
// Returns all the streaks ({days, from, to}, oldest first) and `current`: the days of the running streak (if there is no study
// yet today it starts from yesterday; 0 if yesterday was a missed study day).
function streaks(rows, calendar, today) {
  const studied = new Set();
  for (const r of rows || []) if (r && r.date && r.minutes > 0 && r.date <= today) studied.add(r.date);
  const out = { runs: [], current: 0 };
  if (!studied.size) return out;
  const planned = new Set();
  for (const c of calendar || []) for (const d of c.days) planned.add(d);
  const step = (iso, n) => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const end = studied.has(today) ? today : step(today, -1);
  let run = null;
  for (let cur = [...studied].sort()[0]; cur <= end; cur = step(cur, 1)) {
    if (studied.has(cur)) {
      if (!run) run = { days: 0, from: cur, to: cur };
      run.days += 1; run.to = cur;
    } else if (run && (!planned.size || planned.has(GIORNI[new Date(`${cur}T00:00:00Z`).getUTCDay()]))) {
      out.runs.push(run); run = null;
    }
  }
  if (run) { out.runs.push(run); out.current = run.days; }
  return out;
}
const streak = (rows, calendar, today) => streaks(rows, calendar, today).current;

// The 7 days of the week of `today` (Monday-Sunday) for the streak widget: `studio` (at least one line with minutes, never
// after today), `riposo` (day with no calendar entry; none without a calendar) or `vuoto`. `todayDone`: there is study today.
function streakWeek(rows, calendar, today) {
  const studied = new Set();
  for (const r of rows || []) if (r && r.date && r.minutes > 0 && r.date <= today) studied.add(r.date);
  const planned = new Set();
  for (const c of calendar || []) for (const d of c.days) planned.add(d);
  const t = new Date(`${today}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  const days = [];
  for (let i = 0; i < 7; i++, t.setUTCDate(t.getUTCDate() + 1)) {
    const date = t.toISOString().slice(0, 10);
    const state = studied.has(date) ? 'studio' : planned.size && !planned.has(GIORNI[t.getUTCDay()]) ? 'riposo' : 'vuoto';
    days.push({ date, state, today: date === today });
  }
  return { days, todayDone: studied.has(today) };
}

// The next calendar entry when there is nothing left to do today: today is rest (no entry) or `doneToday` (Done for
// today). Searches the 7 days after `today` (YYYY-MM-DD, UTC dates), on the same day the entry with the earliest time. `null` if today
// still has an entry not done, if there is no calendar or if no entry falls in the window.
function nextSession(calendar, today, doneToday) {
  const cal = calendar || [];
  const dayOf = (t) => GIORNI[t.getUTCDay()];
  const t = new Date(`${today}T00:00:00Z`);
  if (Number.isNaN(t.getTime())) return null;
  if (!doneToday && cal.some((c) => c.days.includes(dayOf(t)))) return null;
  for (let i = 1; i <= 7; i++) {
    t.setUTCDate(t.getUTCDate() + 1);
    const c = cal.filter((x) => x.days.includes(dayOf(t))).sort((x, y) => (x.time < y.time ? -1 : x.time > y.time ? 1 : 0))[0];
    if (c) return { date: t.toISOString().slice(0, 10), time: c.time, area: c.area, minutes: c.minutes };
  }
  return null;
}

// http(s) only; any other scheme (javascript:, data:, …) becomes null.
function safeUrl(u) {
  const s = String(u || '').trim();
  if (!/^https?:\/\/[^\s<>"']+$/i.test(s)) return null;
  try { const x = new URL(s); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : null; } catch { return null; }
}

// "[title](link)" -> { title, url } (url null if not safe)
function parseLink(s) {
  const m = /\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)/.exec(s);
  return m ? { title: m[1], url: safeUrl(m[2]), end: m.index + m[0].length } : null;
}

// Text to show: every "[title](url)" becomes the title alone, `**`, `*`, `_` and `\`` around words disappear.
// Also returns the http(s) links found ({ title, url }); it stays text, never HTML.
function cleanText(s) {
  const links = [];
  let t = String(s == null ? '' : s).replace(/!?\[([^\]]*)\]\(\s*((?:[^()\s]|\([^()\s]*\))*)[^)]*\)/g, (_, title, url) => {
    const u = safeUrl(url);
    if (u) links.push({ title: title.trim(), url: u });
    return title;
  });
  t = t.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=$|[\s).,;:!?])/g, '$1$2')
    .replace(/(^|[\s(])__?([^_\s][^_]*)__?(?=$|[\s).,;:!?])/g, '$1$2').replace(/`+([^`]*)`+/g, '$1');
  return { text: t.replace(/\s+/g, ' ').trim(), links };
}
const clean = (s) => cleanText(s).text;

// Where the step is done: `phone` (or `telefono`) or `PC`, an entry of its own inside the resource parentheses. Only these
// values (case ignored); anything else stays in the time text as is. `[text without the field, 'telefono' | 'pc' | null]`.
function takePlace(s) {
  let place = null;
  const kept = s.split(',').filter((v, i) => {
    const k = i ? v.trim().toLowerCase() : '';
    if (k !== 'phone' && k !== 'telefono' && k !== 'pc') return true;
    place = place || (k === 'phone' ? 'telefono' : k);
    return false;
  });
  return [kept.join(','), place];
}

function parseStep(line) {
  const m = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line);
  if (!m) return null;
  const step = { done: m[1] !== ' ', text: m[2].trim(), resource: null, time: '', links: [] };
  // (resource: [title](link), time), or (risorsa: …), also in the middle of the line: the first is the resource, the rest of the sentence stays in the text
  const r = /\(\s*(?:resource|risorsa):\s*((?:\[[^\]]*\]\((?:[^()\s]|\([^()\s]*\))*\)|[^()])*)\)/i.exec(step.text);
  let rest = step.text;
  if (r) {
    rest = `${step.text.slice(0, r.index)} ${step.text.slice(r.index + r[0].length)}`;
    let inner = r[1];
    let place = null;
    const l = parseLink(inner);
    if (l) {
      // the title and address of the link are not touched: the field is searched only after them
      const [after, found] = takePlace(inner.slice(l.end));
      inner = inner.slice(0, l.end) + after;
      place = found;
    } else [inner, place] = takePlace(inner);
    if (place) step.place = place;
    if (l) {
      step.resource = { title: clean(l.title), url: l.url };
      step.time = clean(inner.slice(l.end).replace(/^[\s,;]+/, ''));
    } else {
      const i = inner.lastIndexOf(',');
      step.resource = { title: clean(i < 0 ? inner : inner.slice(0, i)), url: null };
      step.time = i < 0 ? '' : clean(inner.slice(i + 1));
    }
  }
  const c = cleanText(rest);
  step.text = c.text.replace(/\s+([.,;:!?])/g, '$1');
  step.links = c.links.filter((x) => x.url !== (step.resource && step.resource.url)).slice(0, 5);
  return step;
}

// Estimated time of a step from free text (`30 min`, `1 h`, `1h30`, `1,5 h`): whole minutes or null.
// Tolerant: never errors, values outside 1-1440 are discarded.
const NOMINAL_STEP_MINUTES = 30;
function stepMinutes(text) {
  const s = String(text == null ? '' : text).slice(0, 200).toLowerCase();
  let m, v = null;
  if ((m = /(\d{1,2})\s*(?:hours?|hrs?|h|ore|ora)\s*(\d{1,2})(?!\d)(?!\s*(?:h|ore|ora))/.exec(s))) v = Number(m[1]) * 60 + Number(m[2]);
  else if ((m = /(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:hours?|hrs?|h|ore|ora)(?![a-z])/.exec(s))) v = Math.round(parseFloat(m[1].replace(',', '.')) * 60);
  else if ((m = /(\d{1,4})\s*(?:minutes?|mins?|minuti|minuto|m)(?![a-z])/.exec(s))) v = Number(m[1]);
  return v >= 1 && v <= 1440 ? v : null;
}

// Actual time against estimate: matches the lines of `progressi.md` with minutes (already of the area) to the program steps
// that have an estimated time, by normalised text (like `fattoKey`, ignoring case). Several lines of the same step
// are summed; a step without an estimate or a name that does not match does not count. `ratio` = actual / estimated (1.25 = +25%).
const stepKey = (t) => String(t == null ? '' : t).replace(/[\r\n]+/g, ' ').replace(/[|\]]/g, '/').replace(/\s+/g, ' ').trim().slice(0, 80).toLowerCase();
function compareTime(rows, program) {
  const est = new Map();
  for (const x of allSteps(program)) {
    const m = stepMinutes(x.step.time), k = stepKey(x.step.text);
    if (m != null && k && !est.has(k)) est.set(k, m);
  }
  const real = new Map();
  for (const r of rows || []) {
    const k = stepKey(r && r.step);
    if (r && r.minutes > 0 && est.has(k)) real.set(k, (real.get(k) || 0) + r.minutes);
  }
  let r = 0, e = 0;
  for (const [k, m] of real) { r += m; e += est.get(k); }
  return { compared: real.size, real: r, estimated: e, ratio: e > 0 ? r / e : null };
}

// File name of the note of a step (`Note/<area>/<name>.md`): the step text without the characters that a file name
// or an Obsidian link cannot take, 80 characters at most, never empty nor with a leading dot.
function noteFileName(text) {
  const n = String(text == null ? '' : text).replace(/[\\/:*?"<>|#^[\]\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^[. ]+/, '').slice(0, 80).replace(/[. ]+$/, '');
  return n || 'Passo';
}
// Initial content of the note: title and three empty headings.
const noteTemplate = (text) => `# ${String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 200)}\n\n## What I understood\n\n## Doubts\n\n## To review\n`;

function parseProgram(text) {
  const out = { title: '', intro: '', introMore: [], parts: [] };
  const intro = [];
  let part = null;
  let week = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    let m;
    if ((m = /^##\s+(?:Part|Parte)\s+(\d+)\s*:?\s*(.*)$/i.exec(line))) {
      part = { n: Number(m[1]), title: m[2].trim(), objective: '', verification: '', weeks: [], notes: [] };
      out.parts.push(part); week = null;
    } else if (part && (m = /^###\s+(?:Week|Settimana)\s+(\d+)\s*:?\s*(.*)$/i.exec(line))) {
      week = { n: Number(m[1]), title: m[2].trim(), steps: [], notes: [] };
      part.weeks.push(week);
    } else if (!part) {
      // the first `# …` title is the readable name of the area
      if (/^#\s/.test(line)) { if (!out.title) out.title = line.replace(/^#\s+/, '').trim().slice(0, 60); } else intro.push(line);
    } else if ((m = /^\s*(?:Goal|Obiettivo):\s*(.*)$/i.exec(line)) && !week) {
      part.objective = clean(m[1]);
    } else if ((m = /^\s*(?:Final test|Verifica finale):\s*(.*)$/i.exec(line)) && !week) {
      part.verification = clean(m[1]);
    } else if (week) {
      const s = parseStep(line);
      if (s) week.steps.push(s); else if (line.trim()) week.notes.push(clean(line));
    } else if (line.trim()) {
      part.notes.push(clean(line));
    }
  }
  // the introduction (goal, level, method) is not at the top of the page: the app keeps it all in a closed block
  const lines = intro.map((l) => clean(l.replace(/^\s*(?:[-*]\s+|>\s*)/, ''))).filter(Boolean);
  out.intro = (lines.shift() || '').slice(0, 2000);
  out.introMore = lines.slice(0, 40).map((l) => l.slice(0, 2000));
  return out;
}

function allSteps(prog) {
  const r = [];
  for (const p of prog.parts) for (const w of p.weeks) w.steps.forEach((s, i) => r.push({ part: p, week: w, index: i, step: s }));
  return r;
}

// Progress and next step: the current part/week is that of the first step neither done nor already
// declared «done» (`pending`: waiting for the tutor's check). `minutesLeft`: estimated times of the steps not done.
function summarize(prog) {
  const all = allSteps(prog);
  const done = all.filter((x) => x.step.done).length;
  const next = all.find((x) => !x.step.done && !x.step.pending) || null;
  return {
    done, total: all.length,
    pending: all.filter((x) => !x.step.done && x.step.pending).length,
    minutesLeft: all.filter((x) => !x.step.done).reduce((n, x) => n + (stepMinutes(x.step.time) ?? NOMINAL_STEP_MINUTES), 0),
    part: next ? { n: next.part.n, title: next.part.title } : null,
    week: next ? next.week.n : null,
    next: next ? { text: next.step.text, resource: next.step.resource, time: next.step.time, links: next.step.links || [], part: next.part.n, week: next.week.n, index: next.index, ...(next.step.place && { place: next.step.place }) } : null,
  };
}

// `- YYYY-MM-DD | area | step | outcome | gaps` -> fields; lines that differ stay { raw }.
function parseProgress(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^\s*[-*]\s+(\d{4}-\d{2}-\d{2})\s*\|(.*)$/.exec(line);
    if (!m || !validDate(m[1])) { if (!/^#/.test(line)) rows.push({ raw: line.trim() }); continue; }
    const f = m[2].split('|').map((x) => x.trim());
    // optional duration: «25 min» in the last field of the line (a «20 min» in another field, e.g. in the step, does not count)
    const dur = /^(\d{1,3})\s*min(?:s|utes?|uti)?\b/i.exec(f.length > 1 ? f[f.length - 1] : '');
    rows.push({ date: m[1], area: f[0] || '', step: f[1] || '', outcome: f[2] || '', gaps: f.slice(3).join(' | '), minutes: dur ? Number(dur[1]) : 0 });
  }
  return rows;
}

// verifiche.md: `## YYYY-MM-DD | area | Part N | session/end of part`, then `Questions:`, `Outcome:`, `Gaps:` with lines `- [ ]` (open) or `- [x]` (reviewed).
function parseVerifiche(text) {
  const out = [];
  let v = null;
  let field = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    let m;
    if ((m = /^##\s+(\d{4}-\d{2}-\d{2})\s*\|(.*)$/.exec(line))) {
      const f = m[2].split('|').map((x) => x.trim());
      const kind = /fine\s*parte|end\s*of\s*part/i.test(f[2] || '') ? 'fine' : 'sessione';
      v = { date: m[1], area: f[0] || '', part: f[1] || '', kind, questions: [], outcome: '', gaps: [], notes: [] };
      out.push(v); field = null; continue;
    }
    if (!v || !line.trim()) continue;
    if ((m = /^\s*(Questions|Domande|Outcome|Esito|Gaps|Lacune)\s*:\s*(.*)$/i.exec(line))) {
      const word = m[1].toLowerCase();
      field = { questions: 'domande', outcome: 'esito', gaps: 'lacune' }[word] || word;
      const rest = m[2].trim();
      if (rest) { if (field === 'esito') v.outcome = rest; else if (field === 'domande') v.questions.push(rest); else v.notes.push(rest); }
      continue;
    }
    const g = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line);
    if (g) { v.gaps.push({ open: g[1] === ' ', text: g[2].trim() }); continue; }
    const t = line.replace(/^\s*[-*]\s+/, '').trim();
    if (field === 'domande') v.questions.push(t);
    else if (field === 'esito') v.outcome = (v.outcome ? v.outcome + ' ' : '') + t;
    else v.notes.push(t);
  }
  return out;
}

function parseReports(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^\s*-\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s?(.*)$/.exec(line);
    rows.push(m ? { date: m[1], area: m[2], type: internal(TYPE_WORDS, m[3]), text: m[4].trim() } : { raw: line.trim() });
  }
  return rows;
}

// How demanding a step marked done was: optional, closed list.
const EFFORTS = Object.keys(EFFORT_WORDS);
const validEffort = (e) => EFFORTS.includes(e);
const FATTO_TAIL = `(\\d{1,3}) min(?: \\| (${[...EFFORTS, ...Object.values(EFFORT_WORDS)].join('|')}))?$`;
// Start of a step reference, in both forms: `[step: Part N, Week N, ` or `[passo: Parte N, Settimana N, `.
const STEP_HEAD = '\\[(?:step|passo): (?:Part|Parte) (\\d+), (?:Week|Settimana) (\\d+), ';
// The text of a report line with the structural words in English, to compare old and new lines. Free text is untouched.
const canonReport = (text) => String(text)
  .replace(new RegExp(`^${STEP_HEAD}`), '[step: Part $1, Week $2, ')
  .replace(/^\[lacuna: /, '[gap: ')
  .replace(/^(\[step: [^\]]*\] \d{1,2}\/\d{1,2} )(non superata|superata)/, (_, head, o) => `${head}${o === 'superata' ? '' : 'not '}passed`)
  .replace(/^(\[step: [^\]]*\] \d{1,2}\/\d{1,2} (?:not )?passed · )sbagliate: /, '$1wrong: ');

// A safe report line: no newlines nor `|`, limited length.
const cleanReport = (s) => String(s).replace(/[\r\n]+/g, ' ').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
// `effort` (`fatto` lines only) goes at the end after ` | `: the only `|` of the text, written only if it is one of the list.
function reportLine({ date, area, type, text, effort }) {
  const word = Object.hasOwn(TYPE_WORDS, type) ? TYPE_WORDS[type] : type;
  return `- ${date} | ${cleanReport(area)} | ${cleanReport(word)} | ${cleanReport(text).slice(0, MAX_SEGNALAZIONE)}${validEffort(effort) ? ` | ${EFFORT_WORDS[effort]}` : ''}`;
}
// The text as reportLine writes it (to recognise a line written by the app) and the report types that the app can remove.
const reportText = (text) => cleanReport(text).slice(0, MAX_SEGNALAZIONE);
const TIPI_TOGLI = ['manca', 'rifare', 'risorsa', 'altro'];

// «done» line (self-study): `[step: Part N, Week N, text] 45 min`, followed by ` | easy|right|hard`
// if the owner chose it. Whole minutes 1-999.
const MAX_MINUTES = 999;
const validMinutes = (m) => Number.isInteger(m) && m >= 1 && m <= MAX_MINUTES;
function fattoText(part, week, stepText, minutes) {
  const clean = String(stepText).replace(/[\r\n]+/g, ' ').replace(/[|\]]/g, '/').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `[step: Part ${part}, Week ${week}, ${clean}] ${minutes} min`;
}
// Key of a step: the text of the `fatto` line without minutes and choice. Two lines of the same step have the same key.
const fattoKey = (part, week, stepText) => fattoText(part, week, stepText, '').replace(/ min$/, '');
// True if `report` (line of segnalazioni.md) is the `fatto` line of the area with that key, with any minutes and choice.
const isFattoOf = (report, area, key) => !!report && report.type === 'fatto' && report.area === area && canonReport(report.text).replace(new RegExp(FATTO_TAIL), '') === key;
// From the text of a `fatto` line to the step, the minutes and the choice (`effort`, absent if there is none); null if not in the format.
function parseFatto(text) {
  const m = new RegExp(`^${STEP_HEAD}(.*)\\] ${FATTO_TAIL}`).exec(String(text || ''));
  return m ? { part: Number(m[1]), week: Number(m[2]), text: m[3], minutes: Number(m[4]), ...(m[5] && { effort: internal(EFFORT_WORDS, m[5]) }) } : null;
}

// verifiche-app/<area>.md: one block per step (`## Part N, Week N, text`), with the sections `### Entry` and
// `### Test`. A question is `Question: …` followed by the options (`- [x]` the right one, `- [ ]` the others) or by
// `Answers: a; b`, plus `Explanation: …`. Text only. Questions without a clear solution are discarded.
const MAX_CHECK = 10;
const MAX_OPTIONS = 6;
const MAX_ANSWER = 100;
const checkText = (s) => cleanText(s).text.slice(0, 300);
function checkQuestion(d) {
  if (!d.q || (d.options.length > 0) === (d.accepted.length > 0)) return null;
  const right = d.options.flatMap((o, i) => (o.right ? [i] : []));
  if (d.options.length && (d.options.length < 2 || d.options.length > MAX_OPTIONS || right.length !== 1)) return null;
  const out = { q: d.q, explain: d.explain };
  if (d.options.length) Object.assign(out, { options: d.options.map((o) => o.text), right: right[0] });
  else out.accepted = d.accepted;
  out.id = crypto.createHash('sha256').update(JSON.stringify([out.q, out.options || out.accepted])).digest('hex').slice(0, 12);
  return out;
}
function parseChecks(text) {
  const blocks = [];
  let block = null, list = null, draft = null;
  const close = () => {
    const q = draft && list && checkQuestion(draft);
    if (q && list.length < MAX_CHECK && !list.some((x) => x.id === q.id)) list.push(q);
    draft = null;
  };
  for (const line of String(text || '').split(/\r?\n/)) {
    let m;
    if (/^#{1,2}(?!#)/.test(line)) {
      close(); list = null; block = null;
      if ((m = /^##\s+(?:Part|Parte)\s+(\d+)\s*,\s*(?:Week|Settimana)\s+(\d+)\s*,\s*(.+)$/i.exec(line))) {
        block = { part: Number(m[1]), week: Number(m[2]), step: cleanText(m[3]).text, ingresso: [], verifica: [] };
        blocks.push(block);
      }
    } else if (/^###/.test(line)) {
      close();
      m = /^###\s+(?:(Entry|Ingresso)|(Test|Verifica))\s*$/i.exec(line);
      list = block && m ? block[m[1] ? 'ingresso' : 'verifica'] : null;
    } else if (!list) continue;
    else if ((m = /^\s*(?:Question|Domanda)\s*:\s*(.*)$/i.exec(line))) { close(); draft = { q: checkText(m[1]), options: [], accepted: [], explain: '' }; }
    else if (!draft) continue;
    else if ((m = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line))) { const t = checkText(m[2]); if (t) draft.options.push({ text: t, right: m[1] !== ' ' }); }
    else if ((m = /^\s*(?:Answers|Risposte)\s*:\s*(.*)$/i.exec(line))) draft.accepted = m[1].split(';').map(checkText).filter((a) => a && a.length <= MAX_ANSWER);
    else if ((m = /^\s*(?:Explanation|Spiegazione)\s*:\s*(.*)$/i.exec(line))) draft.explain = checkText(m[1]);
  }
  close();
  return blocks.filter((b) => b.verifica.length);
}
// The block of a step: same part, week and text (like the `fatto` lines); the first wins.
const findCheck = (blocks, part, week, stepText) => blocks.find((b) => b.part === part && b.week === week && fattoKey(part, week, b.step) === fattoKey(part, week, stepText)) || null;
// What the client sees before answering: never solutions or explanations.
const publicQuestion = (q) => ({ id: q.id, q: q.q, ...(q.options && { options: q.options }) });
// Short answer: ignoring case, accents, double spaces, quotes and the final full stop.
const foldAnswer = (s) => String(s).normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/["'«»“”‘’`]/g, '').replace(/\s+/g, ' ').trim().replace(/[.!?;:]+$/, '').trim();
function gradeQuestion(q, a) {
  const correct = q.options ? a === q.right : typeof a === 'string' && q.accepted.some((x) => foldAnswer(x) === foldAnswer(a));
  return { id: q.id, q: q.q, correct, solution: q.options ? q.options[q.right] : q.accepted[0], explain: q.explain };
}
// Passed with at least 80% of right answers.
const checkPassed = (score, total) => total > 0 && score * 5 >= total * 4;
// `test` line: `[step: …] 4/5 passed` (or `not passed`), then ` · wrong: 2. text; 4. text`.
function verificaText(part, week, stepText, results) {
  const score = results.filter((r) => r.correct).length;
  const wrong = results.flatMap((r, i) => (r.correct ? [] : [`${i + 1}. ${r.q.slice(0, 60)}`]));
  return reportText(`${fattoKey(part, week, stepText)} ${score}/${results.length} ${checkPassed(score, results.length) ? '' : 'not '}passed${wrong.length ? ` · wrong: ${wrong.join('; ')}` : ''}`);
}
function parseVerifica(text) {
  const m = /^\[step: Part (\d+), Week (\d+), ([^\]]*)\] (\d{1,2})\/(\d{1,2}) (not passed|passed)(?: · |$)/.exec(canonReport(text || ''));
  return m ? { part: Number(m[1]), week: Number(m[2]), text: m[3], score: Number(m[4]), total: Number(m[5]), passed: m[6] === 'passed' } : null;
}
// Whether the report text `old` (either form) is the `test` line `text`. A line cut at the length limit counts as equal
// when it is the start of the new one: the English words are shorter, so the two are cut at different points.
function sameVerifica(old, text) {
  const c = canonReport(old);
  return c === text || (String(old).length >= MAX_SEGNALAZIONE - 1 && text.startsWith(c));
}

// «reviewed» line: the text is `[gap: …]` (gap text cleaned as in reportLine, 400 characters at most).
const gapText = (text) => `[gap: ${String(text).replace(/[\r\n]+/g, ' ').replace(/\|/g, '/').replace(/\s+/g, ' ').trim().slice(0, 400)}]`;
// Gaps already marked as reviewed (open lines of segnalazioni.md): set of keys `area\0[gap: …]`.
const gapKey = (area, text) => `${area}\0${gapText(text)}`;
// Topics (areas) to strengthen: per area all the gaps written in the tests count, those still open twice.
// An area without gaps does not appear; on equal score first the one with more open gaps, then the name. The first `max`.
function weakAreas(rows, max = 5) {
  const by = new Map();
  for (const v of rows) {
    if (!v.area) continue;
    for (const g of v.gaps) {
      const e = by.get(v.area) || { area: v.area, total: 0, open: 0 };
      e.total += 1; if (g.open) e.open += 1;
      by.set(v.area, e);
    }
  }
  return [...by.values()].map((e) => ({ ...e, score: e.total + e.open }))
    .sort((a, b) => b.score - a.score || b.open - a.open || (a.area < b.area ? -1 : a.area > b.area ? 1 : 0)).slice(0, max);
}
// Days between a YYYY-MM-DD date and today (todayMs = UTC midnight of today); impossible date = null, future = 0.
function ageDays(iso, todayMs) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return null;
  const t = Date.UTC(+m[1], m[2] - 1, +m[3]);
  const d = new Date(t);
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
  return Math.max(0, Math.round((todayMs - t) / 86400000));
}
function ripassateKeys(reports) {
  const s = new Set();
  for (const r of reports) if (r.type === 'ripassata') s.add(`${r.area}\0${canonReport(r.text)}`);
  return s;
}

// Simple Markdown (headings, lists, links) into blocks that the client builds with textContent.
function parseMarkdown(text) {
  const blocks = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let m;
    let b;
    if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) b = { kind: 'h', text: m[2].trim() };
    else if ((m = /^\s*[-*]\s+(.*)$/.exec(line))) b = { kind: 'li', text: m[1] };
    else b = { kind: 'p', text: line.trim() };
    // alternating text and link parts
    const parts = [];
    let rest = b.text;
    let l;
    while ((l = parseLink(rest))) {
      const start = rest.indexOf('[');
      if (start > 0) parts.push({ text: rest.slice(0, start) });
      parts.push({ text: l.title, url: l.url });
      rest = rest.slice(l.end);
    }
    if (rest) parts.push({ text: rest });
    blocks.push({ kind: b.kind, parts });
  }
  return blocks;
}

// The review questions of a card: bulleted or numbered list under a heading that begins with «Questions» or «Domande». Plain text, never an error.
const MAX_QUESTIONS = 20;
function parseQuestions(text) {
  const out = [];
  let inside = false;
  for (const line of String(text || '').split(/\r?\n/)) {
    const h = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    if (h) { inside = /^(?:questions|domande)\b/i.test(h[1].trim()); continue; }
    if (!inside) continue;
    const m = /^\s*(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
    const q = m && cleanText(m[1]).text.slice(0, 300);
    if (q && out.length < MAX_QUESTIONS) out.push(q);
  }
  return out;
}

// leetcode.json (written by an external job, untrusted data): invalid fields discarded, never an error.
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;
const DIFFICOLTA = ['Easy', 'Medium', 'Hard'];
const MAX_LEETCODE = 5000;
function validDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof s === 'string' ? s : '');
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === m[2] - 1 && d.getUTCDate() === +m[3];
}
const leetcodeUrl = (slug) => `https://leetcode.com/problems/${slug}/`;
function parseLeetcode(text) {
  const out = { updated: null, solved: [] };
  let j;
  try { j = JSON.parse(String(text || '')); } catch { return out; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return out;
  if (typeof j.updated === 'number' && Number.isFinite(j.updated) && j.updated > 0 && j.updated < 4e10) out.updated = Math.floor(j.updated);
  if (!Array.isArray(j.solved)) return out;
  const seen = new Set();
  for (const e of j.solved.slice(0, MAX_LEETCODE)) {
    if (!e || typeof e !== 'object' || typeof e.slug !== 'string' || !SLUG_RE.test(e.slug) || !validDate(e.date)) continue;
    if (seen.has(e.slug)) continue;
    seen.add(e.slug);
    const title = typeof e.title === 'string' ? e.title.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120) : '';
    out.solved.push({ slug: e.slug, title: title || e.slug, difficulty: DIFFICOLTA.includes(e.difficulty) ? e.difficulty : null, date: e.date, url: leetcodeUrl(e.slug) });
  }
  return out;
}

// LeetCode steps of the program: `- [ ] slug | title | difficulty`; lines without a valid slug are skipped.
function leetcodeSteps(prog) {
  const out = [];
  for (const { step } of allSteps(prog)) {
    const [slug, title, diff] = step.text.split('|').map((x) => x.trim());
    if (!SLUG_RE.test(slug || '')) continue;
    out.push({ slug, title: (title || slug).slice(0, 120), difficulty: DIFFICOLTA.includes(diff) ? diff : null, url: leetcodeUrl(slug), done: step.done });
  }
  return out;
}

// Exercises per week (Monday-Sunday), the last n up to that of `todayIso` (YYYY-MM-DD); the oldest first.
function weeklyCounts(solved, todayIso, n = 8) {
  const day = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
  const iso = (days) => new Date(days * 86400000).toISOString().slice(0, 10);
  const t = day(todayIso);
  const monday = t - ((t + 3) % 7); // 1970-01-01 was a Thursday
  const starts = Array.from({ length: n }, (_, i) => monday - 7 * (n - 1 - i));
  const counts = starts.map(() => 0);
  for (const e of solved) {
    const i = Math.floor((day(e.date) - starts[0]) / 7);
    if (i >= 0 && i < n) counts[i]++;
  }
  return { weeks: starts.map(iso), leetcode: counts };
}

// Review cards to reread: the date is in the file name («YYYY-MM-DD area - step»); milestones at 1, 3, 7 and 21 days.
// For each card the last milestone reached counts; the most recent first. Pure function, read only.
const REVIEW_DAYS = [1, 3, 7, 21];
function dueCards(cards, iso, max = 3) {
  const day = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); if (!m) return null; const t = Date.UTC(+m[1], +m[2] - 1, +m[3]); const d = new Date(t); return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? t / 86400000 : null; };
  const today = day(iso);
  if (today === null || !Array.isArray(cards)) return [];
  const out = [];
  for (const c of cards) {
    const m = /^(\d{4}-\d{2}-\d{2}) (.+?) - (.+)$/.exec(String(c.base || ''));
    const d = m && day(m[1]);
    if (d === null || d === undefined) continue;
    const age = today - d;
    const step = REVIEW_DAYS.filter((x) => x <= age).pop();
    if (step) out.push({ name: c.name, title: c.title, preview: c.preview, url: c.url, date: m[1], days: age, milestone: step });
  }
  return out.sort((a, b) => a.days - b.days || (a.name < b.name ? -1 : 1)).slice(0, max);
}

module.exports = { canonReport, sameVerifica, MAX_ANSWER, parseChecks, findCheck, publicQuestion, gradeQuestion, checkPassed, verificaText, parseVerifica, parseQuestions, dueCards, REVIEW_DAYS, noteFileName, noteTemplate, allSteps, stepMinutes, compareTime, NOMINAL_STEP_MINUTES, gapText, gapKey, ageDays, weakAreas, ripassateKeys, MAX_MINUTES, validMinutes, EFFORTS, validEffort, fattoText, fattoKey, isFattoOf, parseFatto, GOAL_MINUTES, parseGoal, SLUG_RE, parseLeetcode, leetcodeSteps, weeklyCounts, leetcodeUrl, AREA_RE, TIPI, MAX_SEGNALAZIONE, GIORNI, prettyArea, parseCalendar, streak, streaks, streakWeek, nextSession, safeUrl, cleanText, parseStep, parseProgram, summarize, parseProgress, parseVerifiche, parseReports, reportLine, reportText, TIPI_TOGLI, parseMarkdown };
