'use strict';
// Parser tollerante dei file di studio (docs/formato.md). Non lancia mai: ciò che non capisce resta testo.
const crypto = require('node:crypto');
const AREA_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const TIPI = ['manca', 'rifare', 'risorsa', 'altro', 'ripassata'];
const GOAL_MINUTES = 7 * 60; // default dell'obiettivo settimanale (STUDIO_GOAL_HOURS lo cambia)
// Obiettivo in minuti da STUDIO_GOAL_HOURS: intero o mezze ore da 1 a 40; assente o non valido = default.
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

// Nome leggibile da un nome di file: "llm-rag" -> "LLM RAG", "sql-modellazione" -> "SQL modellazione".
// Vale solo se il file dell'area non ha un titolo `# …` in cima.
function prettyArea(slug) {
  const words = String(slug || '').split(/[-_]+/).filter(Boolean)
    .map((w) => (w.length <= 3 && !PICCOLE.has(w.toLowerCase()) ? w.toUpperCase() : w.toLowerCase()));
  if (!words.length) return '';
  if (words[0] === words[0].toLowerCase()) words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  return words.join(' ');
}

// calendario.md: `- area | giorni | HH:MM | minuti`. Le righe fuori formato si saltano; al massimo 14.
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

// Serie di giorni di studio di fila (AAAA-MM-GG): conta i giorni con almeno una riga con minuti, fino a oggi (le date future non
// contano). I giorni senza voci nel calendario (riposo) non interrompono né si contano; senza calendario nessun riposo.
// Restituisce tutte le serie ({days, from, to}, dalla più vecchia) e `current`: i giorni della serie in corso (se oggi non c'è
// ancora studio parte da ieri; 0 se ieri era un giorno di studio saltato).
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

// I 7 giorni della settimana di `today` (lunedì-domenica) per il widget della serie: `studio` (almeno una riga con minuti, mai
// oltre oggi), `riposo` (giorno senza voci nel calendario; senza calendario nessuno) o `vuoto`. `todayDone`: oggi c'è studio.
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

// La prossima voce di calendario quando oggi non c'è più niente da fare: oggi è riposo (nessuna voce) o `doneToday` (Fatto per
// oggi). Cerca nei 7 giorni dopo `today` (AAAA-MM-GG, date in UTC), a parità di giorno la voce con l'ora più bassa. `null` se oggi
// c'è ancora una voce non fatta, se manca il calendario o se nessuna voce cade nella finestra.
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

// Solo http(s); qualunque altro schema (javascript:, data:, …) diventa null.
function safeUrl(u) {
  const s = String(u || '').trim();
  if (!/^https?:\/\/[^\s<>"']+$/i.test(s)) return null;
  try { const x = new URL(s); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : null; } catch { return null; }
}

// "[titolo](link)" -> { title, url } (url null se non sicuro)
function parseLink(s) {
  const m = /\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)/.exec(s);
  return m ? { title: m[1], url: safeUrl(m[2]), end: m.index + m[0].length } : null;
}

// Testo da mostrare: ogni "[titolo](url)" diventa il solo titolo, `**`, `*`, `_` e `\`` attorno alle parole spariscono.
// Restituisce anche i link http(s) trovati ({ title, url }); resta testo, mai HTML.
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
  // (resource: [titolo](link), tempo), or (risorsa: …), anche in mezzo alla riga: il primo è la risorsa, il resto della frase resta nel testo
  const r = /\(\s*(?:resource|risorsa):\s*((?:\[[^\]]*\]\((?:[^()\s]|\([^()\s]*\))*\)|[^()])*)\)/i.exec(step.text);
  let rest = step.text;
  if (r) {
    rest = `${step.text.slice(0, r.index)} ${step.text.slice(r.index + r[0].length)}`;
    let inner = r[1];
    let place = null;
    const l = parseLink(inner);
    if (l) {
      // il titolo e l'indirizzo del link non si toccano: il campo si cerca solo dopo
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

// Tempo stimato di un passo dal testo libero (`30 min`, `1 h`, `1h30`, `1,5 h`): minuti interi o null.
// Tollerante: mai errori, valori fuori 1-1440 scartati.
const NOMINAL_STEP_MINUTES = 30;
function stepMinutes(text) {
  const s = String(text == null ? '' : text).slice(0, 200).toLowerCase();
  let m, v = null;
  if ((m = /(\d{1,2})\s*(?:hours?|hrs?|h|ore|ora)\s*(\d{1,2})(?!\d)(?!\s*(?:h|ore|ora))/.exec(s))) v = Number(m[1]) * 60 + Number(m[2]);
  else if ((m = /(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:hours?|hrs?|h|ore|ora)(?![a-z])/.exec(s))) v = Math.round(parseFloat(m[1].replace(',', '.')) * 60);
  else if ((m = /(\d{1,4})\s*(?:minutes?|mins?|minuti|minuto|m)(?![a-z])/.exec(s))) v = Number(m[1]);
  return v >= 1 && v <= 1440 ? v : null;
}

// Tempo reale contro stimato: abbina le righe di `progressi.md` con minuti (già dell'area) ai passi del programma
// che hanno un tempo stimato, per testo normalizzato (come `fattoKey`, senza maiuscole). Più righe dello stesso passo
// si sommano; un passo senza stima o un nome che non corrisponde non conta. `ratio` = reale / stimato (1.25 = +25%).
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

// Nome del file della nota di un passo (`Note/<area>/<nome>.md`): il testo del passo senza i caratteri che un nome
// di file o un link di Obsidian non reggono, al massimo 80 caratteri, mai vuoto né con il punto in testa.
function noteFileName(text) {
  const n = String(text == null ? '' : text).replace(/[\\/:*?"<>|#^[\]\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^[. ]+/, '').slice(0, 80).replace(/[. ]+$/, '');
  return n || 'Passo';
}
// Contenuto iniziale della nota: titolo e tre intestazioni vuote.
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
      // il primo titolo `# …` è il nome leggibile dell'area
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
  // l'introduzione (obiettivo, livello, metodo) non sta in cima alla pagina: l'app la tiene tutta in un blocco chiuso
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

// Avanzamento e prossimo passo: la parte/settimana corrente è quella del primo passo non fatto e non già
// dichiarato «fatto» (`pending`: aspetta la verifica del tutor). `minutesLeft`: tempi stimati dei passi non fatti.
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

// `- AAAA-MM-GG | area | passo | esito | lacune` -> campi; le righe diverse restano { raw }.
function parseProgress(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^\s*[-*]\s+(\d{4}-\d{2}-\d{2})\s*\|(.*)$/.exec(line);
    if (!m || !validDate(m[1])) { if (!/^#/.test(line)) rows.push({ raw: line.trim() }); continue; }
    const f = m[2].split('|').map((x) => x.trim());
    // durata facoltativa: «25 min» nell'ultimo campo della riga (un «20 min» in un altro campo, p. es. nel passo, non conta)
    const dur = /^(\d{1,3})\s*min(?:s|utes?|uti)?\b/i.exec(f.length > 1 ? f[f.length - 1] : '');
    rows.push({ date: m[1], area: f[0] || '', step: f[1] || '', outcome: f[2] || '', gaps: f.slice(3).join(' | '), minutes: dur ? Number(dur[1]) : 0 });
  }
  return rows;
}

// verifiche.md: `## AAAA-MM-GG | area | Part N | session/end of part`, then `Questions:`, `Outcome:`, `Gaps:` with lines `- [ ]` (aperta) o `- [x]` (ripassata).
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

// Una riga di segnalazione sicura: niente a capo né `|`, lunghezza limitata.
const cleanReport = (s) => String(s).replace(/[\r\n]+/g, ' ').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
// `effort` (solo righe `fatto`) va in coda dopo ` | `: l'unico `|` del testo, scritto solo se è uno della lista.
function reportLine({ date, area, type, text, effort }) {
  const word = Object.hasOwn(TYPE_WORDS, type) ? TYPE_WORDS[type] : type;
  return `- ${date} | ${cleanReport(area)} | ${cleanReport(word)} | ${cleanReport(text).slice(0, MAX_SEGNALAZIONE)}${validEffort(effort) ? ` | ${EFFORT_WORDS[effort]}` : ''}`;
}
// Il testo come lo scrive reportLine (per riconoscere una riga scritta dall'app) e i tipi di segnalazione che l'app può togliere.
const reportText = (text) => cleanReport(text).slice(0, MAX_SEGNALAZIONE);
const TIPI_TOGLI = ['manca', 'rifare', 'risorsa', 'altro'];

// Riga «done» (studio da solo): `[step: Part N, Week N, testo] 45 min`, con in coda ` | easy|right|hard`
// se l'owner l'ha scelto. Minuti interi 1-999.
const MAX_MINUTES = 999;
const validMinutes = (m) => Number.isInteger(m) && m >= 1 && m <= MAX_MINUTES;
function fattoText(part, week, stepText, minutes) {
  const clean = String(stepText).replace(/[\r\n]+/g, ' ').replace(/[|\]]/g, '/').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `[step: Part ${part}, Week ${week}, ${clean}] ${minutes} min`;
}
// Chiave di un passo: il testo della riga `fatto` senza minuti e scelta. Due righe dello stesso passo hanno la stessa chiave.
const fattoKey = (part, week, stepText) => fattoText(part, week, stepText, '').replace(/ min$/, '');
// Vero se `report` (riga di segnalazioni.md) è la riga `fatto` dell'area con quella chiave, con qualunque minuto e scelta.
const isFattoOf = (report, area, key) => !!report && report.type === 'fatto' && report.area === area && canonReport(report.text).replace(new RegExp(FATTO_TAIL), '') === key;
// Dal testo di una riga `fatto` al passo, ai minuti e alla scelta (`effort`, assente se non c'è); null se non è nel formato.
function parseFatto(text) {
  const m = new RegExp(`^${STEP_HEAD}(.*)\\] ${FATTO_TAIL}`).exec(String(text || ''));
  return m ? { part: Number(m[1]), week: Number(m[2]), text: m[3], minutes: Number(m[4]), ...(m[5] && { effort: internal(EFFORT_WORDS, m[5]) }) } : null;
}

// verifiche-app/<area>.md: un blocco per passo (`## Part N, Week N, testo`), con le sezioni `### Entry` e
// `### Test`. Una domanda è `Question: …` seguita dalle opzioni (`- [x]` la giusta, `- [ ]` le altre) oppure da
// `Answers: a; b`, più `Explanation: …`. Solo testo. Le domande senza una soluzione chiara si scartano.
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
// Il blocco di un passo: stessa parte, settimana e testo (come le righe `fatto`); il primo vince.
const findCheck = (blocks, part, week, stepText) => blocks.find((b) => b.part === part && b.week === week && fattoKey(part, week, b.step) === fattoKey(part, week, stepText)) || null;
// Quello che il client vede prima di rispondere: mai soluzioni né spiegazioni.
const publicQuestion = (q) => ({ id: q.id, q: q.q, ...(q.options && { options: q.options }) });
// Risposta breve: senza maiuscole, accenti, spazi doppi, virgolette e punto finale.
const foldAnswer = (s) => String(s).normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/["'«»“”‘’`]/g, '').replace(/\s+/g, ' ').trim().replace(/[.!?;:]+$/, '').trim();
function gradeQuestion(q, a) {
  const correct = q.options ? a === q.right : typeof a === 'string' && q.accepted.some((x) => foldAnswer(x) === foldAnswer(a));
  return { id: q.id, q: q.q, correct, solution: q.options ? q.options[q.right] : q.accepted[0], explain: q.explain };
}
// Superata con almeno l'80% di risposte giuste.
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

// Riga «reviewed»: il testo è `[gap: …]` (testo della lacuna ripulito come in reportLine, al massimo 400 caratteri).
const gapText = (text) => `[gap: ${String(text).replace(/[\r\n]+/g, ' ').replace(/\|/g, '/').replace(/\s+/g, ' ').trim().slice(0, 400)}]`;
// Lacune già segnate come ripassate (righe aperte di segnalazioni.md): insieme di chiavi `area\0[gap: …]`.
const gapKey = (area, text) => `${area}\0${gapText(text)}`;
// Argomenti (aree) da rinforzare: per area contano tutte le lacune scritte nelle verifiche, quelle ancora aperte il doppio.
// Un'area senza lacune non compare; a parità di punteggio prima chi ha più lacune aperte, poi il nome. I primi `max`.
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
// Giorni fra una data AAAA-MM-GG e oggi (todayMs = mezzanotte UTC del giorno di oggi); data impossibile = null, futura = 0.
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

// Markdown semplice (titoli, elenchi, link) in blocchi che il client costruisce con textContent.
function parseMarkdown(text) {
  const blocks = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let m;
    let b;
    if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) b = { kind: 'h', text: m[2].trim() };
    else if ((m = /^\s*[-*]\s+(.*)$/.exec(line))) b = { kind: 'li', text: m[1] };
    else b = { kind: 'p', text: line.trim() };
    // parti di testo e link alternati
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

// Le domande di ripasso di una scheda: elenco puntato o numerato sotto un titolo che comincia per «Questions» o «Domande». Testo semplice, mai un errore.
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

// leetcode.json (scritto da un job esterno, dati non fidati): campi non validi scartati, mai un errore.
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

// Passi LeetCode del programma: `- [ ] slug | titolo | difficoltà`; le righe senza slug valido si saltano.
function leetcodeSteps(prog) {
  const out = [];
  for (const { step } of allSteps(prog)) {
    const [slug, title, diff] = step.text.split('|').map((x) => x.trim());
    if (!SLUG_RE.test(slug || '')) continue;
    out.push({ slug, title: (title || slug).slice(0, 120), difficulty: DIFFICOLTA.includes(diff) ? diff : null, url: leetcodeUrl(slug), done: step.done });
  }
  return out;
}

// Esercizi per settimana (lunedì-domenica), le ultime n fino a quella di `todayIso` (AAAA-MM-GG); la più vecchia per prima.
function weeklyCounts(solved, todayIso, n = 8) {
  const day = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
  const iso = (days) => new Date(days * 86400000).toISOString().slice(0, 10);
  const t = day(todayIso);
  const monday = t - ((t + 3) % 7); // il 1970-01-01 era giovedì
  const starts = Array.from({ length: n }, (_, i) => monday - 7 * (n - 1 - i));
  const counts = starts.map(() => 0);
  for (const e of solved) {
    const i = Math.floor((day(e.date) - starts[0]) / 7);
    if (i >= 0 && i < n) counts[i]++;
  }
  return { weeks: starts.map(iso), leetcode: counts };
}

// Schede di ripasso da rileggere: la data sta nel nome file («AAAA-MM-GG area - passo»); traguardi a 1, 3, 7 e 21 giorni.
// Per ogni scheda vale l'ultimo traguardo raggiunto; le più recenti prima. Funzione pura, sola lettura.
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
