'use strict';
// All text from the study files enters the page only through textContent (it is untrusted data).
const $ = (s) => document.querySelector(s);
const TIPI = [['manca', 'Something is missing'], ['rifare', 'Explanation to redo'], ['risorsa', 'Wrong resource'], ['altro', 'Other']];
const TIPI_VISTA = [...TIPI, ['fatto', 'Done, to be checked'], ['verifica', 'Test in the app']];
const SVG = 'http://www.w3.org/2000/svg';
const MESI = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}

// Icons drawn here (no external files). They are decorative: the text next to them always says what they are.
const ICONS = {
  oggi: [['circle', { cx: 12, cy: 12, r: 4 }], ['path', { d: 'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4' }]],
  programma: [['path', { d: 'M10 6h11M10 12h11M10 18h11M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17' }]],
  ripasso: [['path', { d: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5' }]],
  andamento: [['path', { d: 'M5 20v-9M12 20V5M19 20v-6' }]],
  altro: [['circle', { cx: 5, cy: 12, r: 1.7 }], ['circle', { cx: 12, cy: 12, r: 1.7 }], ['circle', { cx: 19, cy: 12, r: 1.7 }]],
  fatto: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M8.5 12.5l2.5 2.5 4.5-5' }]],
  dafare: [['circle', { cx: 12, cy: 12, r: 4 }]],
  prossimo: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M10 8.5l5 3.5-5 3.5z' }]],
  avanti: [['path', { d: 'M9 6l6 6-6 6' }]],
  giu: [['path', { d: 'M6 9l6 6 6-6' }]],
  su: [['path', { d: 'M12 19V6M6 11l6-6 6 6' }]],
  nota: [['path', { d: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6' }]],
  aiuto: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.8M12 17v.01' }]],
  indietro: [['path', { d: 'M15 6l-6 6 6 6' }]],
  fuori: [['path', { d: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5' }]],
  segnala: [['path', { d: 'M5 21V4h11l-2 4 2 4H5' }]],
  telefono: [['rect', { x: 7, y: 3, width: 10, height: 18, rx: 2 }], ['path', { d: 'M11 17.5h2' }]],
  pc: [['rect', { x: 4, y: 5, width: 16, height: 11, rx: 1.5 }], ['path', { d: 'M2 19h20' }]],
  tempo: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 7v5l3 2' }]],
  libro: [['path', { d: 'M5 4h13a1 1 0 0 1 1 1v15H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h12' }]],
  tutor: [['path', { d: 'M4 5h16v11H9l-5 4z' }]],
  esci: [['path', { d: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9' }]],
  obiettivi: [['circle', { cx: 12, cy: 12, r: 9 }], ['circle', { cx: 12, cy: 12, r: 5 }], ['circle', { cx: 12, cy: 12, r: 1 }]],
  calendario: [['rect', { x: 4, y: 5, width: 16, height: 15, rx: 2 }], ['path', { d: 'M4 10h16M8 3v4M16 3v4' }]],
  codice: [['path', { d: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16' }]],
  cerca: [['circle', { cx: 11, cy: 11, r: 6.5 }], ['path', { d: 'M16 16l5 5' }]],
  timer: [['circle', { cx: 12, cy: 13, r: 8 }], ['path', { d: 'M12 9v4l2.5 2M9 2h6' }]],
  fiamma: [['path', { d: 'M12 2.5c.6 3.2-1.4 4.6-3.2 6.7C7 11.3 6 13 6 15a6 6 0 0 0 12 0c0-2.4-1.2-4-2.4-5.3-.4 1.2-1 1.9-1.8 2.3.4-3.5-.2-7.2-1.8-9.5z' }]],
  lacuna: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 8v5M12 16.5v.01' }]],
};
function icon(name, cls) {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `ic${name === 'altro' ? ' dots' : ''}${cls ? ` ${cls}` : ''}`);
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  for (const [tag, attrs] of ICONS[name]) {
    const e = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    s.append(e);
  }
  return s;
}

// Link only if the URL is http(s) (the server has already filtered it, checked again here).
const isHttp = (url) => typeof url === 'string' && /^https?:\/\//i.test(url);
function link(text, url) {
  if (isHttp(url)) return h('a', { href: url, rel: 'noopener noreferrer', target: '_blank' }, text || url);
  return document.createTextNode(text || '');
}
function extBtn(text, url, cls) {
  return isHttp(url) ? h('a', { class: `btn${cls ? ` ${cls}` : ''}`, href: url, rel: 'noopener noreferrer', target: '_blank' }, text, icon('fuori')) : null;
}
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

let apiDown = 0; // requests that got no answer or a server error
async function api(path, body) {
  let r;
  try { r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); } catch { apiDown++; throw new Error('Cannot reach the server. Check the connection and try again.'); }
  if (r.status === 401 && path !== '/api/login') { showLogin(); throw new Error('login'); }
  if (r.status >= 500) apiDown++;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Error ${r.status}`), { status: r.status });
  return j;
}

// Dates: «today», «yesterday», «9 Nov» (with the year only if it is not the current one).
function dayDiff(iso, from) {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(from || '');
  const t = new Date();
  const end = b ? Date.UTC(+b[1], b[2] - 1, +b[3]) : Date.UTC(t.getFullYear(), t.getMonth(), t.getDate());
  return a ? Math.round((end - Date.UTC(+a[1], a[2] - 1, +a[3])) / 86400000) : null;
}
function when(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?$/.exec(s || '');
  if (!m || m[2] < 1 || m[2] > 12) return document.createTextNode(s || '');
  const [, y, mo, d, hm] = m;
  const diff = dayDiff(s);
  let txt = diff === 0 ? 'today' : diff === 1 ? 'yesterday' : `${+d} ${MESI[mo - 1]}${+y === new Date().getFullYear() ? '' : ` ${y}`}`;
  if (hm) txt += `, ${hm}`;
  return h('time', { datetime: hm ? `${y}-${mo}-${d}T${hm}` : `${y}-${mo}-${d}` }, txt);
}
function longDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  const d = m ? new Date(+m[1], m[2] - 1, +m[3]) : new Date();
  try { return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(d); } catch { return iso || ''; }
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const areaHref = (name) => `#/area/${encodeURIComponent(name)}`;
const chip = (text, cls, ic) => h('span', { class: `chip${cls ? ` ${cls}` : ''}` }, ic ? icon(ic) : null, text);
const areaName = (area, titles) => (titles && Object.prototype.hasOwnProperty.call(titles, area) ? titles[area] : area) || '(no area)';

function bar(done, total) {
  const pct = total ? Math.round((100 * done) / total) : 0;
  const b = h('div', { class: 'bar', role: 'progressbar', 'aria-label': 'Progress', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct });
  const s = h('span'); s.style.width = `${pct}%`; b.append(s);
  return b;
}
// Where a step is done (`place` field written by the tutor): icon and word; without the field, nothing.
const PLACES = { telefono: 'On the phone', pc: 'Needs the PC' };
const placeChip = (s) => (s && PLACES[s.place] ? chip(PLACES[s.place], 'place', s.place) : null);
const placeLine = (s) => (placeChip(s) ? h('div', { class: 'chips place-line' }, placeChip(s)) : null);
// On the phone or on the PC: the choice of the switch (in the browser), otherwise Android shell or narrow screen.
let placeChoice = null;
function onPhone() {
  try { placeChoice = localStorage.getItem('dove'); } catch { /* only for this visit */ }
  if (placeChoice === 'telefono' || placeChoice === 'pc') return placeChoice === 'telefono';
  return /Android.*; wv\)/.test(navigator.userAgent) || matchMedia('(max-width: 899px)').matches;
}
function placeSwitch(phone, onPick) {
  return h('div', { class: 'seg place-switch', role: 'group', 'aria-label': 'Where you are' }, [['telefono', 'I’m on the phone'], ['pc', 'I’m on the PC']].map(([v, label]) =>
    h('button', { type: 'button', 'data-place': v, 'aria-pressed': String(phone === (v === 'telefono')), onclick: () => {
      placeChoice = v;
      try { localStorage.setItem('dove', v); } catch { /* only for this visit */ }
      onPick(v);
    } }, label)));
}
// «Today: 30 of 45 min» (minutes in progressi.md against those in the calendar); once the goal is reached, «Done for today».
// «I only have N minutes»: the first open step of today's area that fits (only on the page, nothing is written).
function shortBox(f, open) {
  // on the phone the «On the phone» steps come first; the order among the others does not change
  if (onPhone()) open = [...open].sort((x, y) => (y.place === 'telefono') - (x.place === 'telefono'));
  const out = h('div', { class: 'short-out' });
  const btns = [15, 30, 60].map((m) => {
    const b = h('button', { class: 'btn ghost', type: 'button', 'data-min': String(m), 'aria-pressed': 'false' }, `${m} min`);
    b.addEventListener('click', () => {
      for (const x of btns) x.setAttribute('aria-pressed', String(x === b));
      const hit = open.find((x) => x.minutes <= m);
      out.replaceChildren(hit
        ? h('div', { class: 'short-step' }, h('p', { class: 'step' }, hit.text), placeLine(hit), hit.time ? h('p', { class: 'where time' }, icon('tempo'), hit.time) : null,
          stepBody(f.area, f.title, { part: hit.part, week: hit.week, index: hit.index }, hit, null, () => route()))
        : h('p', { class: 'small short-none' }, 'No step that short: carry on with the next one'));
    });
    return b;
  });
  return h('div', { class: 'short', role: 'group', 'aria-label': 'Short on time' }, h('div', { class: 'small muted' }, 'I only have…'), h('div', { class: 'chips' }, btns), out);
}

function todayLine(focus, todayMinutes) {
  if (focus && focus.reason !== 'calendario' && todayMinutes > 0) return h('div', { class: 'today-min' }, h('p', { class: 'small' }, `Today: ${todayMinutes} min outside the calendar`));
  if (focus.reason !== 'calendario' || !(focus.plannedToday > 0)) return null;
  const done = focus.doneToday || 0;
  const over = done >= focus.plannedToday;
  return h('div', { class: 'today-min' },
    h('p', { class: 'small' }, over ? [h('strong', null, 'Done for today'), ` · ${done} of ${focus.plannedToday} min. You can stop here or carry on with the next step.`]
      : `Today: ${done} of ${focus.plannedToday} min`),
    bar(done, focus.plannedToday));
}
function empty(ic, title, text) {
  return h('div', { class: 'empty' }, icon(ic), h('div', null, h('strong', null, title)), text ? h('div', { class: 'small' }, text) : null);
}
// Outcome of a test: the colour comes from known words or a mark out of 10; the text stays the tutor's.
function outcomeClass(text) {
  const t = String(text || '').toLowerCase();
  const m = /(\d+(?:[.,]\d+)?)\s*\/\s*10\b/.exec(t);
  const vote = m ? parseFloat(m[1].replace(',', '.')) : null;
  if (/non superat|not passed|insuff|fallit|\bfail|da rifare/.test(t) || (vote !== null && vote < 5)) return 'ko';
  if (/parzial|partial|incert|unsure|ripass/.test(t) || (vote !== null && vote < 7)) return 'warn';
  if (/superat|\bpassed\b|\bok\b|bene|ottim|buon|\bgood\b/.test(t) || vote !== null) return 'ok';
  return '';
}
function outcome(text) {
  if (!text) return [null, null];
  return text.length <= 28 ? [chip(text, outcomeClass(text)), null] : [null, h('p', { class: 'what' }, h('strong', null, 'Outcome: '), text)];
}

// Error under an action. On a 409 the page is out of date: offer to reload it; what was typed stays until then.
function showError(box, e) {
  box.replaceChildren(e.message, ...(e.status === 409 ? [h('div', null, h('button', { class: 'btn ghost', type: 'button', 'data-act': 'ricarica', onclick: () => route() }, 'Reload'))] : []));
}

// «Report» form: one tap opens/closes it, sending disables the button until the server answers.
function reportBox(area, step, label) {
  const holder = h('div');
  const open = h('button', { class: 'btn quiet', type: 'button', 'aria-expanded': 'false', 'data-act': 'segnala' }, icon('segnala'), label || 'Report a problem');
  let form = null;
  open.addEventListener('click', () => {
    if (form) { form.remove(); form = null; open.setAttribute('aria-expanded', 'false'); return; }
    open.setAttribute('aria-expanded', 'true');
    const type = h('select', { 'aria-label': 'Type of report' }, TIPI.map(([v, l]) => h('option', { value: v }, l)));
    const text = h('textarea', { maxlength: 500, 'aria-label': 'What is wrong', placeholder: 'What is wrong?' });
    const err = h('div', { class: 'error', role: 'alert' });
    const send = h('button', { class: 'btn', type: 'submit' }, 'Send');
    form = h('form', { class: 'report' }, type, text, h('p', { class: 'small muted hint' }, 'The tutor reads it at the next session and fixes the program.'), err, h('div', { class: 'row-btn' }, send));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (send.disabled) return;
      send.disabled = true; err.textContent = '';
      try {
        await api('/api/segnala', { area, type: type.value, text: text.value, ...(step ? { step } : {}) });
        form.remove(); form = null; open.setAttribute('aria-expanded', 'false');
        toast('Report sent');
      } catch (e) { showError(err, e); send.disabled = false; }
    });
    holder.append(form); text.focus();
  });
  return { open, holder };
}

// Minutes proposed from the estimated time of the step ("2 h", "45 min"); 30 if unclear.
function guessMinutes(time) {
  const t = String(time || '').toLowerCase();
  let m = /(\d+(?:[.,]\d+)?)\s*(?:h|or[ae])\b/.exec(t);
  if (m) return Math.min(999, Math.max(1, Math.round(parseFloat(m[1].replace(',', '.')) * 60)));
  m = /(\d+)\s*min/.exec(t);
  return m ? Math.min(999, Math.max(1, Number(m[1]))) : 30;
}

// Step timer: the state is only in the browser (localStorage), so a reload does not lose it.
// {start} = running; {min} = stopped, measured minutes (rounded, at least 1) that «Done» proposes.
const timerKey = (area, step) => `timer:${area}:${step.part}:${step.week}:${step.index}`;
const timerGet = (key) => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const timerSet = (key, v) => { try { if (v) localStorage.setItem(key, JSON.stringify(v)); else localStorage.removeItem(key); } catch { /* without storage the timer is not kept */ } };
const clock = (ms) => { const t = Math.max(0, Math.floor(ms / 1000)); const p = (n) => String(n).padStart(2, '0'); return t >= 3600 ? `${Math.floor(t / 3600)}:${p(Math.floor(t / 60) % 60)}:${p(t % 60)}` : `${Math.floor(t / 60)}:${p(t % 60)}`; };
const measured = (ms) => Math.min(999, Math.max(1, Math.round(ms / 60000)));
function timerBtn(key, onStop) {
  const label = h('span');
  const b = h('button', { class: 'btn ghost', type: 'button', 'data-act': 'timer' }, icon('timer'), label);
  let tick = null;
  const sync = () => {
    const t = timerGet(key);
    if (tick) { clearInterval(tick); tick = null; }
    if (t && Number.isFinite(t.start)) {
      const show = () => { label.textContent = `Stop · ${clock(Date.now() - t.start)}`; };
      show(); b.dataset.running = '1';
      tick = setInterval(() => { if (!b.isConnected) { clearInterval(tick); return; } show(); }, 1000);
    } else { delete b.dataset.running; label.textContent = 'Start'; }
  };
  b.addEventListener('click', () => {
    const t = timerGet(key);
    if (t && Number.isFinite(t.start)) { const m = measured(Date.now() - t.start); timerSet(key, { min: m }); sync(); onStop(m); }
    else timerSet(key, { start: Date.now() });
    sync();
  });
  sync();
  return b;
}

// Three optional choices, one at a time, none preselected; a second tap removes it.
const EFFORT = { facile: 'Easy', giusto: 'Just right', difficile: 'Hard' };
function effortPick() {
  let value;
  const buttons = Object.entries(EFFORT).map(([v, label]) => {
    const b = h('button', { class: 'btn ghost', type: 'button', 'aria-pressed': 'false', 'data-effort': v }, label);
    b.addEventListener('click', () => {
      value = value === v ? undefined : v;
      for (const x of buttons) x.setAttribute('aria-pressed', String(x.dataset.effort === value));
    });
    return b;
  });
  return { el: h('fieldset', { class: 'effort' }, h('legend', null, 'How was it? (optional)'), h('div', null, buttons)), value: () => value };
}

// «Done» with the minutes: writes a line that the tutor checks; the step stays «to be checked». A single send.
function doneBox(area, step, time, onSent, second, onTimerStop) {
  const holder = h('div');
  const open = h('button', { class: `btn${second ? ' ghost strong' : ''}`, type: 'button', 'aria-expanded': 'false', 'data-act': 'fatto' }, icon('fatto'), 'Done');
  let form = null;
  open.addEventListener('click', () => {
    if (form) { form.remove(); form = null; open.setAttribute('aria-expanded', 'false'); return; }
    open.setAttribute('aria-expanded', 'true');
    const min = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 999, step: 1, value: (timerGet(timerKey(area, step)) || {}).min || guessMinutes(time), 'aria-label': 'Minutes studied' });
    const err = h('div', { class: 'error', role: 'alert' });
    const send = h('button', { class: 'btn', type: 'submit' }, 'Send');
    const effort = effortPick();
    form = h('form', { class: 'report done-form', novalidate: '' }, h('label', { class: 'small muted' }, 'Minutes studied'), min, h('p', { class: 'small muted hint' }, 'Proposed from the timer or the expected time: correct them. The tutor checks the step at the next session.'), effort.el, err, h('div', { class: 'row-btn' }, send));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (send.disabled) return;
      const n = Number(min.value);
      if (!Number.isInteger(n) || n < 1 || n > 999) { err.textContent = 'Write the minutes, from 1 to 999'; return; }
      send.disabled = true; err.textContent = '';
      try {
        const chosen = effort.value();
        await api('/api/fatto', { area, step, minutes: n, effort: chosen });
        timerSet(timerKey(area, step), null); form.remove(); form = null; onSent(n, chosen);
        toast('Noted: the tutor checks it at the next session');
      } catch (e) { showError(err, e); send.disabled = false; }
    });
    holder.append(form); min.focus(); min.select();
  });
  return { open, holder };
}

// Links to Obsidian: only those the server builds (open or create a note).
const obsidianUrl = (u) => (typeof u === 'string' && /^obsidian:\/\/(open|new)\?/.test(u) ? u : null);
const NOTE_WAIT = 10 * 60 * 1000;
// «New note» opens Obsidian with the step note ready; once it exists it becomes «Open the note». After the tap it counts
// as «created» for ten minutes even if the server does not see it yet (files arrive with some delay): no duplicates.
function noteBtn(note) {
  if (!note) return { btn: null, hint: null };
  const open = obsidianUrl(note.openUrl), create = obsidianUrl(note.newUrl);
  if (!open || !create) return { btn: null, hint: h('p', { class: 'small muted hint' }, icon('nota'), h('span', null, `The note for this step: in Obsidian, ${note.path}`)) };
  const key = `nota:${note.path}`;
  const made = () => { try { return Date.now() - Number(localStorage.getItem(key) || 0) < NOTE_WAIT; } catch { return false; } };
  const label = h('span');
  const a = h('a', { class: 'btn ghost', href: create, 'data-act': 'nota' }, icon('nota'), label, icon('fuori', 'out'));
  const sync = () => { const there = note.exists || made(); a.href = there ? open : create; label.textContent = there ? 'Open the note' : 'New note'; };
  a.addEventListener('click', () => { try { localStorage.setItem(key, String(Date.now())); } catch { /* without storage it stays «New note» */ } setTimeout(sync, 500); });
  sync();
  return { btn: a, hint: null };
}

// «Ask the tutor»: copies the step (so it need not be retyped) and opens the session; if the app knows only the name it says where to go.
// If copying fails it says so, with the text to copy by hand, and the session opens only afterwards, with another tap.
const writeClipboard = (text) => new Promise((ok) => ok(navigator.clipboard.writeText(text)));
function copyFailed(context, ...after) {
  const text = h('textarea', { readonly: '', rows: '6', 'aria-label': 'Step text' });
  text.value = context;
  const again = h('button', { class: 'btn', type: 'button', 'data-act': 'copia' }, 'Copy');
  again.addEventListener('click', async () => {
    try { await writeClipboard(context); } catch {
      text.focus(); text.select();
      if (!document.execCommand('copy')) { toast('Press and hold the text to copy it'); return; }
    }
    toast('Step copied: paste it to the tutor');
  });
  return h('div', { class: 'copy-failed' }, h('p', { class: 'small', role: 'alert' }, 'I could not copy the step'), text, h('div', { class: 'row-btn' }, again, after));
}
function tutorBtn(session, context) {
  if (!session || (!session.url && !session.name)) return { btn: null, holder: null };
  const holder = h('div');
  const copied = () => toast('Step copied: paste it to the tutor');
  if (isHttp(session.url)) {
    const a = h('a', { class: 'btn ghost', href: session.url, rel: 'noopener noreferrer', target: '_blank', 'data-act': 'tutor' }, icon('tutor'), h('span', null, 'Ask the tutor'), icon('fuori', 'out'));
    let open = false;
    let busy = false;
    a.addEventListener('click', (e) => {
      if (open) return; // the second «click», after a successful copy, follows the link
      e.preventDefault();
      if (busy) return;
      busy = true;
      writeClipboard(context).then(() => {
        holder.replaceChildren(); copied();
        open = true; a.click(); open = false;
      }, () => holder.replaceChildren(copyFailed(context, extBtn('Open the session', session.url, 'ghost')))).finally(() => { busy = false; });
    });
    return { btn: a, holder };
  }
  const b = h('button', { class: 'btn ghost', type: 'button', 'aria-expanded': 'false', 'data-act': 'tutor' }, icon('tutor'), h('span', null, 'Ask the tutor'));
  const where = `Open the tutor session «${session.name}» and paste`;
  b.addEventListener('click', () => {
    if (b.getAttribute('aria-expanded') === 'true') { holder.replaceChildren(); b.setAttribute('aria-expanded', 'false'); return; }
    b.setAttribute('aria-expanded', 'true');
    const show = (node) => { if (b.getAttribute('aria-expanded') === 'true') holder.replaceChildren(node); };
    writeClipboard(context).then(() => { copied(); show(h('p', { class: 'small muted hint' }, `${where}: the step is already copied.`)); },
      () => show(copyFailed(context, h('p', { class: 'small muted' }, `${where}.`))));
  });
  return { btn: b, holder };
}

// The actions of a step, the same everywhere (Today, top of the area, inside the list): first the resource, then «Done» full
// width; below note and tutor (they leave the app); at the bottom «Report a problem» and «How it works».
function stepBody(area, title, ref, s, session, onDone) {
  const sent = { ...ref, text: s.text }; // the server checks that the step at this position is still the one shown
  const rb = reportBox(area, sent);
  const undoErr = h('div', { class: 'error', role: 'alert' });
  const res = s.resource;
  const main = isHttp(res && res.url);
  const pending = h('div', { class: 'chips pending' });
  const passed = s.checked ? chip(checkedText(s.checked), 'ok') : null;
  const showPending = (min, effort, age) => { pending.replaceChildren(...[passed, chip(pendingText(min, effort, age), 'pri')].filter(Boolean)); };
  // after a passed test «Done» stays, to record the minutes
  const logged = typeof s.pending === 'number';
  const fb = s.done || logged ? null : doneBox(area, sent, s.time, (min, effort) => { showPending(min, effort); fb.open.remove(); if (onDone) onDone(min); }, main || !!s.check);
  if (!logged && passed) pending.append(passed);
  if (logged) {
    showPending(s.pending, s.pendingEffort, s.pendingAge);
    const undo = h('button', { class: 'btn ghost', type: 'button', 'data-act': 'annulla' }, 'Cancel');
    undo.addEventListener('click', async () => {
      if (undo.disabled) return;
      undo.disabled = true;
      undoErr.textContent = '';
      try { await api('/api/annulla', { area, type: 'fatto', step: sent }); toast('Undone'); if (onDone) onDone(0); } catch (e) { if (e.status === 409) showError(undoErr, e); else toast(e.message); undo.disabled = false; }
    });
    pending.append(undo);
  }
  const tm = fb ? timerBtn(timerKey(area, ref), (m) => { const i = fb.holder.querySelector('input[type=number]'); if (i) i.value = m; }) : null;
  const nb = noteBtn(s.note);
  const tb = tutorBtn(session, `Study, ${title}, part ${ref.part}, week ${ref.week}. Step: ${s.text}\nQuestion: `);
  // Tutor's questions («On the phone» steps only): the entry check before the resource, the test after
  const ask = (section, label, ic) => (s.check && s.check[section] && !s.done && !s.checked
    ? h('a', { class: 'btn ghost', href: checkHref(area, ref, section), 'data-act': section }, icon(ic), label, icon('avanti')) : null);
  return h('div', { class: 'step-body' },
    res && (res.title || res.url) ? h('div', { class: 'res' }, icon('libro'), h('span', null, res.title || 'Resource', main ? null : h('span', { class: 'muted' }, ' (no link)'))) : null,
    docsBlock(s.docs), pending, undoErr,
    h('div', { class: 'main-actions' }, ask('ingresso', 'Entry check: know it already?', 'aiuto'), main ? extBtn('Open the resource', res.url) : null,
      (s.links || []).map((l) => extBtn(l.title ? `Open: ${l.title}` : 'Open another resource', l.url, 'ghost')),
      ask('verifica', s.check ? `Test: ${plural(s.check.verifica, 'question', 'questions')}` : '', 'lacuna'), fb ? fb.open : null),
    tm ? h('div', { class: 'side-actions' }, tm) : null,
    fb ? fb.holder : null,
    nb.btn || tb.btn ? h('div', { class: 'side-actions' }, nb.btn, tb.btn) : null, nb.hint, tb.holder,
    h('div', { class: 'low-actions' }, rb.open, h('a', { class: 'btn quiet help', href: '#/come-funziona', 'aria-label': 'How it works', title: 'How it works' }, icon('aiuto'))),
    rb.holder);
}
const meta = (...parts) => parts.filter(Boolean).map((p) => String(p).replace(/^(\S+) (\S+)$/, '$1\u00a0$2')).join(' · ');

function tutorLine(session) {
  if (!session || (!session.url && !session.name)) return null;
  return h('div', { class: 'tutor small muted', id: 'sessione' }, icon('tutor'),
    h('span', null, session.url ? link(session.name ? `Open the session «${session.name}»` : 'Open the tutor session', session.url) : `With the tutor: ${session.name ? `session «${session.name}»` : 'the tutor session'} in the Claude (Code) app.`));
}

function areaRows(areas, extra) {
  return h('div', { class: 'list' }, areas.map((a) => h('a', { class: 'row', href: areaHref(a.area) },
    h('div', { class: 'grow' }, h('div', { class: 'title' }, a.title), bar(a.done, a.total),
      h('div', { class: 'small muted' }, extra && extra[a.area] ? extra[a.area] : a.next ? `Part ${a.part.n} · week ${a.week}` : a.total ? 'Completed' : 'No steps')),
    a.gaps ? chip(plural(a.gaps, 'gap', 'gaps'), 'gap') : null,
    h('span', { class: 'count' }, `${a.done}/${a.total}`), icon('avanti', 'chev'))));
}

const docRow = (d, extra) => h('div', { class: 'doc' },
  d.kind !== 'Note' && /^\d{4}-\d{2}-\d{2} .+\.md$/.test(d.name || '') ? h('a', { class: 'doc-title', href: `#/schede/${encodeURIComponent(d.name)}` }, d.title) : h('div', { class: 'doc-title' }, d.title),
  d.preview ? h('p', { class: 'small muted doc-prev' }, d.preview) : null,
  obsidianUrl(d.url) || extra ? h('div', { class: 'row-btn' }, obsidianUrl(d.url) ? h('a', { class: 'btn ghost', href: d.url }, 'Open in Obsidian', icon('fuori')) : null, extra || null) : null);

// Cards to reread: «Reread» is remembered per card and milestone, on the server if it can save it (the same on every device);
// localStorage is a copy, and the only storage when the server does not save.
let readServer = null; // not asked yet
const readKey = (c) => `riletta:${c.name}:${c.milestone}`;
const readGet = (c) => { try { return !!localStorage.getItem(readKey(c)); } catch { return false; } };
const readCache = (key) => { try { localStorage.setItem(key, '1'); } catch { /* without storage it comes back at the next visit */ } };
// A failed send is not lost: the entry stays in localStorage and `readSync` retries it.
const readSend = (name, milestone) => api('/api/ripasso-letto', { name, milestone }).catch(() => {});
const readSet = (c) => { readCache(readKey(c)); if (readServer !== false) readSend(c.name, c.milestone); };
// Merge: the server entries go into the copy, the local-only ones go up to the server.
async function readSync() {
  let r;
  try { r = await api('/api/ripasso-letto'); } catch { return; }
  readServer = r.server === true;
  if (!readServer) return;
  const known = new Set(r.keys);
  known.forEach(readCache);
  let local = [];
  try { local = Object.keys(localStorage).filter((k) => !known.has(k)); } catch { return; }
  const missing = local.map((k) => /^riletta:(.+):(\d+)$/.exec(k)).filter(Boolean);
  (async () => { for (const [, name, milestone] of missing) await readSend(name, Number(milestone)); })();
}
function cardsDue(list) {
  const due = (Array.isArray(list) ? list : []).filter((c) => c && typeof c.name === 'string' && Number.isInteger(c.milestone) && !readGet(c)).slice(0, 3);
  if (!due.length) return null;
  const sec = h('section', { class: 'card cards', 'aria-label': 'To reread' });
  const draw = () => {
    const left = due.filter((c) => !readGet(c));
    sec.replaceChildren(h('div', { class: 'head' }, icon('lacuna'), 'To reread'),
      ...left.map((c) => docRow(c, h('button', { class: 'btn', type: 'button', 'data-act': 'riletta', onclick: () => { readSet(c); draw(); } }, 'Reread'))));
    if (!left.length) sec.remove();
  };
  draw();
  return sec;
}

// Last recorded session: «yesterday», «3 days ago»; from 4 days on a warning. Without sessions no line.
function lastSessionLine(ls, areas) {
  if (!ls || !Number.isInteger(ls.days) || ls.days < 0) return null;
  if (ls.days >= 4) return h('div', { class: 'small missed', 'data-last-session': 'stale' }, `No session for ${ls.days} days`);
  const titles = Object.fromEntries((areas || []).map((x) => [x.area, x.title]));
  const when = ls.days === 0 ? 'today' : ls.days === 1 ? 'yesterday' : `${ls.days} days ago`;
  return h('div', { class: 'small muted', 'data-last-session': 'ok' }, `Last session: ${when}${ls.area ? ` (${areaName(ls.area, titles)})` : ''}`);
}

// Age of the tutor's files: from 7 days on a warning, before that an information line. Without data no line.
function dataAgeLine(da) {
  if (!da || !Number.isInteger(da.days) || da.days < 0) return null;
  if (da.days >= 7) return h('div', { class: 'small', role: 'alert', 'data-data-age': 'stale' }, `The study files have not changed for ${da.days} days: check the tutor or the sync`);
  return h('div', { class: 'small muted', 'data-data-age': 'ok' }, `Data updated ${da.days === 0 ? 'today' : da.days === 1 ? 'yesterday' : `${da.days} days ago`}`);
}

// When today is rest or «Done for today»: the next calendar entry («tomorrow, 18:30, LLM e RAG, 30 min»). Without data no line.
function nextSessionLine(ns, today) {
  const m = ns && /^(\d{4})-(\d{2})-(\d{2})$/.exec(ns.date || '');
  if (!m || !ns.area || !Number.isInteger(ns.minutes)) return null;
  const n = dayDiff(today, ns.date);
  if (!Number.isInteger(n) || n < 1) return null;
  const wd = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(Date.UTC(+m[1], m[2] - 1, +m[3])).getUTCDay()];
  const label = n === 1 ? 'tomorrow' : n >= 7 ? `in ${n} days` : wd;
  return h('p', { class: 'small muted next-session' }, `Next session: ${label}, ${ns.time}, ${ns.area}, ${ns.minutes} min`);
}

// Streak widget: flame lit if there is already study today, number of days in a row and the 7 days of the week.
// Every day has its mark (✓ study, – rest, empty) and the accessible label: colour is not the only signal.
const SETTIMANA = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SIGLE = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const STATI = { studio: ['study', '✓'], riposo: ['rest', '–'], vuoto: ['no study', ''] };
function streakWidget(o) {
  const w = o.streakWeek;
  if (!w || !Array.isArray(w.days)) return null;
  const n = Number(o.streak) || 0;
  const on = !!w.todayDone;
  const frase = on ? (n === 1 ? 'You studied today: the streak has started' : 'You studied today: the streak goes on') : n > 0 ? 'Study today to keep the streak' : 'Start a new streak today';
  const days = w.days.slice(0, 7).map((d, i) => {
    const st = STATI[d.state] || STATI.vuoto;
    const num = Number(String(d.date).slice(8, 10)) || '';
    return h('li', { class: `sd ${STATI[d.state] ? d.state : 'vuoto'}${d.today ? ' oggi' : ''}`, 'aria-label': `${SETTIMANA[i]} ${num}${d.today ? ' (today)' : ''}: ${st[0]}`, 'data-state': d.state, ...(d.today ? { 'aria-current': 'date' } : {}) },
      h('span', { class: 'sl', 'aria-hidden': 'true' }, SIGLE[i]), h('span', { class: 'sm', 'aria-hidden': 'true' }, st[1]));
  });
  return h('section', { class: `streak ${on ? 'on' : 'off'}`, 'aria-label': 'Study day streak', 'data-flame': on ? 'on' : 'off' },
    h('div', { class: 'streak-top' }, icon('fiamma', 'flame'),
      h('div', null, h('span', { class: 'streak-n' }, String(n)), h('span', { class: 'streak-u' }, n === 1 ? 'day streak' : 'days in a row'))),
    h('ul', { class: 'streak-week' }, days),
    h('p', { class: 'small streak-msg' }, frase));
}

// How long a notice has been active: minutes, hours, days.
function sinceText(since) {
  const min = Math.floor((Date.now() - Date.parse(since)) / 60000);
  if (!(min >= 1)) return 'since just now';
  if (min < 60) return `for ${plural(min, 'minute', 'minutes')}`;
  if (min < 1440) return `for ${plural(Math.floor(min / 60), 'hour', 'hours')}`;
  return `for ${plural(Math.floor(min / 1440), 'day', 'days')}`;
}

// Notices of whoever hosts the app: text only, no way to hide them (they disappear when the file no longer has them).
function noticesBox(list) {
  if (!list || !list.length) return null;
  return h('section', { class: 'card notices', 'aria-label': 'Notices' },
    h('ul', null, list.map((n) => h('li', null, icon('lacuna'),
      h('div', null, h('p', null, n.text), h('time', { class: 'small', datetime: n.since }, sinceText(n.since)))))));
}

// How much is needed from now to Sunday for the goal (nothing once the goal is reached).
function weekPaceLine(p) {
  if (!p) return null;
  return h('p', { class: 'small', 'data-week-pace': '' }, p.days
    ? `For the goal: ${hours(p.perDay)} ${p.days === 1 ? 'on the day left' : `a day over the ${p.days} days left`}`
    : `Goal out of reach this week: ${hours(p.missing)} missing`);
}

// Today: one thing only. First the gaps to review, then the step of today's area, below the other areas.
async function pageOggi(main) {
  const o = await api('/api/overview');
  await readSync();
  setBadge(o.gapsTotal);
  const by = Object.fromEntries(o.areas.map((a) => [a.area, a]));
  main.append(h('p', { class: 'overline' }, longDate(o.date)), h('h1', null, 'Today'));
  const notices = noticesBox(o.notices);
  if (notices) main.append(notices);
  if (o.week) {
    const wm = Number(o.week.minutes) || 0;
    const sw = streakWidget(o);
    if (sw) main.append(sw);
    main.append(h('div', { class: 'weekline', role: 'group', 'aria-label': 'Your week' },
      h('div', { class: 'small' }, h('strong', null, 'This week: '), `${wm ? hours(wm) : '0 h'} of ${hours(o.week.goalMinutes)}`),
      bar(wm, o.week.goalMinutes),
      weekPaceLine(o.weekPace),
      lastSessionLine(o.lastSession, o.areas), dataAgeLine(o.dataAge)));
  }
  if (!o.areas.length) { main.append(empty('programma', 'No program yet', 'The tutor creates it at the first session.'), tutorLine(o.session), h('a', { class: 'more-link', href: '#/come-funziona' }, 'How Studio works', icon('avanti'))); return; }
  if (o.gapsTotal) {
    main.append(h('section', { class: 'card review', 'aria-label': 'To review' },
      h('div', { class: 'head' }, icon('lacuna'), `Review first: ${plural(o.gapsTotal, 'open gap', 'open gaps')}`),
      h('ul', null, o.firstGaps.map((g) => h('li', null, g.text, h('span', { class: 'small' }, ` · ${g.title}`)))),
      h('a', { class: 'gaplink', href: '#/ripasso' }, o.gapsTotal > o.firstGaps.length ? 'See all' : 'Open the review', icon('avanti'))));
  }
  const dueCard = cardsDue(o.schedeDaRileggere);
  if (dueCard) main.append(dueCard);
  const f = o.focus && by[o.focus.area];
  if (f && f.next) {
    const idle = dayDiff(f.last, o.date);
    const label = () => (o.focus.reason === 'calendario' ? [icon('calendario'), `In today’s calendar · ${o.focus.time} · ${o.focus.minutes} min`]
      : [icon('oggi'), !f.last ? 'Suggested: not started yet' : idle > 1 ? `Suggested: idle for ${idle} days` : idle === 1 ? 'Suggested: idle since yesterday' : 'Suggested']);
    const open = o.focus.open || [];
    const card = h('section', { class: 'card hero', 'aria-label': 'To study today' });
    const draw = () => {
      // on the phone the first «On the phone» step, even if another comes first in the program
      const hit = onPhone() ? open.find((x) => x.place === 'telefono') : null;
      const n = hit && !(hit.part === f.next.part && hit.week === f.next.week && hit.index === f.next.index) ? hit : f.next;
      const partTitle = n === f.next ? f.part.title : n.partTitle;
      card.replaceChildren(...[
        h('div', { class: 'label' }, label()),
        h('h2', null, h('a', { href: areaHref(f.area) }, f.title)),
        h('div', { class: 'where' }, `Part ${n.part}${partTitle ? ` · ${partTitle}` : ''} · week ${n.week}`),
        open.some((x) => x.place) ? placeSwitch(onPhone(), (v) => { draw(); card.querySelector(`[data-place=${v}]`).focus(); }) : null,
        h('p', { class: 'step' }, n.text),
        placeLine(n),
        n.time ? h('p', { class: 'where time' }, icon('tempo'), n.time) : null,
        todayLine(o.focus, o.todayMinutes),
        o.missedYesterday ? h('p', { class: 'small missed' }, `Yesterday: ${areaName(o.missedYesterday.area, Object.fromEntries(o.areas.map((x) => [x.area, x.title])))}, ${o.missedYesterday.minutes} min not done`) : null,
        shortBox(f, open),
        stepBody(f.area, f.title, { part: n.part, week: n.week, index: n.index }, n, o.session, () => route()),
        n === f.next ? null : h('div', { class: 'after-step' }, h('p', { class: 'small muted' }, 'Then, the next one in program order:'), h('p', null, f.next.text), placeLine(f.next)),
        h('a', { class: 'more-link', href: areaHref(f.area) }, 'The whole program of the area', icon('avanti')),
      ].filter(Boolean));
    };
    draw();
    main.append(card);
  } else {
    const wait = o.areas.some((x) => x.pending);
    main.append(h('section', { class: 'card hero' }, h('div', { class: 'label' }, icon('fatto'), wait ? 'All done, to be checked' : 'Program completed'),
      h('p', { class: 'muted' }, wait ? 'You have marked all the steps: the tutor checks them at the next session.' : 'All the steps are done. The tutor can add a new part.'), tutorLine(o.session)));
  }
  const nsl = nextSessionLine(o.nextSession, o.date);
  if (nsl) main.append(nsl);
  for (const v of o.verifyDue || []) {
    const { btn, holder } = tutorBtn(o.session, `Study, ${v.title}, part ${v.part}: final test.${v.verification ? ` ${v.verification}` : ''}\nI am asking for the final test of the part.`);
    main.append(h('section', { class: 'card verify', 'aria-label': 'Final test' },
      h('div', { class: 'head' }, icon('fatto'), `Part ${v.part} ready for the final test · ${v.title}`),
      v.verification ? h('p', { class: 'small' }, v.verification) : null,
      btn ? h('div', { class: 'actions' }, btn) : null, holder));
  }
  const fr = firstRun();
  if (fr) (notices || main.querySelector('h1')).after(fr);
  const later = o.later.map((l) => by[l.area]).filter(Boolean);
  if (later.length) main.append(h('h2', null, 'Later today'), areaRows(later, Object.fromEntries(o.later.map((l) => [l.area, `${l.time} · ${l.minutes} min`]))));
  const rest = o.areas.filter((a) => (!f || a.area !== f.area) && !later.includes(a));
  if (rest.length) main.append(h('h2', null, f ? 'The other areas' : 'Areas'), areaRows(rest));
}

async function pageProgramma(main) {
  const o = await api('/api/overview');
  setBadge(o.gapsTotal);
  main.append(h('h1', null, 'Program'));
  if (!o.areas.length) main.append(empty('programma', 'No program yet', 'The tutor creates it at the first session.'));
  for (const a of o.areas) {
    main.append(h('a', { class: 'card area', href: areaHref(a.area) },
      h('div', { class: 'top' }, h('span', { class: 'title' }, a.title), h('span', { class: 'count' }, `${a.done}/${a.total}`)),
      bar(a.done, a.total),
      h('div', { class: 'small muted' }, a.next ? `Part ${a.part.n}${a.part.title ? `: ${a.part.title}` : ''} · week ${a.week}` : a.total ? 'Program completed' : 'No steps'),
      a.next ? h('div', { class: 'next small' }, h('strong', null, 'Next: '), a.next.text) : null,
      a.gaps ? h('div', { class: 'chips' }, chip(plural(a.gaps, 'open gap', 'open gaps'), 'gap')) : null));
  }
}

// The owner's notes and the tutor's cards about the step (read-only); the Obsidian link is there only if the app knows it.
function docsBlock(docs) {
  if (!docs || !docs.length) return null;
  return h('div', { class: 'docs' }, docs.map((d) => h('div', { class: 'doc' },
    h('div', { class: 'small muted' }, d.kind === 'Note' ? 'Note' : 'Card'),
    h('div', { class: 'doc-title' }, d.title),
    d.preview ? h('p', { class: 'small muted doc-prev' }, d.preview) : null,
    obsidianUrl(d.url) ? h('a', { class: 'btn ghost', href: d.url }, 'Open in Obsidian', icon('fuori')) : null)));
}

// A step in the list: it opens in place with a tap (down arrow). The next one is already at the top of the page with
// its actions: here it is a line that leads back there, so the title is not read twice when open.
function stepItem(a, p, w, s, i, isNext) {
  const state = icon(s.done ? 'fatto' : isNext ? 'prossimo' : 'dafare', 'state');
  const label = h('span', { class: 'grow' }, h('span', { class: 'sr' }, s.done ? 'Done: ' : isNext ? 'Now: ' : s.pending ? 'To be checked: ' : 'To do: '), h('span', { class: 'step-text' }, s.text), placeLine(s),
    isNext ? h('span', { class: 'small tag' }, 'Now, at the top of the page') : s.pending && !s.done ? h('span', { class: 'small tag' }, [s.checked ? checkedText(s.checked) : null, typeof s.pending === 'number' ? pendingText(s.pending, s.pendingEffort, s.pendingAge) : null].filter(Boolean).join(' · ')) : null);
  if (isNext) {
    const up = h('button', { class: 'step', type: 'button', 'data-act': 'adesso' }, state, label, icon('su', 'chev'));
    up.addEventListener('click', () => { const top = document.getElementById('adesso'); if (top) { top.scrollIntoView({ block: 'start' }); top.focus({ preventScroll: true }); } });
    return h('li', { class: 'next' }, up);
  }
  const id = `passo-${p.n}-${w.n}-${i}`;
  const panel = h('div', { class: 'step-panel', id, hidden: '' },
    s.time ? h('p', { class: 'where time' }, icon('tempo'), s.time) : null,
    stepBody(a.area, a.title, { part: p.n, week: w.n, index: i }, s, a.session, () => route()));
  const btn = h('button', { class: 'step', type: 'button', 'aria-expanded': 'false', 'aria-controls': id }, state, label, icon('giu', 'chev'));
  btn.addEventListener('click', () => {
    const openNow = btn.getAttribute('aria-expanded') !== 'true';
    btn.setAttribute('aria-expanded', String(openNow)); panel.hidden = !openNow;
  });
  return h('li', { class: s.done ? 'done' : '' }, btn, panel);
}

// Area: at the top the next step with its actions and how much is left; below the program in its order, with only
// the current part and week open. The other parts are one line and open with a tap.
async function pageArea(main, name) {
  const a = await api(`/api/area/${encodeURIComponent(name)}`);
  const nx = a.next;
  main.append(h('a', { class: 'back', href: '#/programma' }, icon('indietro'), 'Program'), h('h1', null, a.title));
  if (nx) {
    const s = a.parts.find((p) => p.n === nx.part).weeks.find((w) => w.n === nx.week).steps[nx.index];
    const pt = a.parts.find((p) => p.n === nx.part);
    main.append(h('section', { class: 'card hero', id: 'adesso', tabindex: '-1', 'aria-label': 'The next step' },
      h('div', { class: 'label' }, icon('prossimo'), 'The next step'),
      h('p', { class: 'step' }, s.text),
      placeLine(s),
      h('p', { class: 'where' }, meta(`Part ${nx.part}${pt.title ? `: ${pt.title}` : ''}`, `week ${nx.week}`, s.time)),
      stepBody(a.area, a.title, { part: nx.part, week: nx.week, index: nx.index }, s, a.session, () => route())));
  } else if (a.total) {
    main.append(h('section', { class: 'card hero', id: 'adesso' }, h('div', { class: 'label' }, icon('fatto'), a.pending ? 'All done, to be checked' : 'Area completed'),
      h('p', { class: 'muted' }, a.pending ? 'You have marked all the steps: the tutor checks them at the next session.' : 'All the steps are done. The tutor can add a new part.')));
  }
  main.append(h('div', { class: 'progress' },
    h('div', { class: 'small' }, h('strong', null, `${a.done} of ${a.total} steps done`), a.done < a.total && a.minutesLeft ? ` · about ${hours(a.minutesLeft)} left` : ''),
    bar(a.done, a.total),
    a.gaps ? h('div', { class: 'chips' }, chip(plural(a.gaps, 'open gap', 'open gaps'), 'gap')) : null));
  const about = [a.intro, ...(a.introMore || [])].filter(Boolean);
  if (about.length) {
    main.append(h('details', { class: 'fold', id: 'obiettivo' }, h('summary', null, h('span', { class: 'grow' }, 'Goal and method'), icon('giu', 'chev')),
      h('div', { class: 'body' }, about.map((l) => h('p', { class: 'small' }, l)))));
  }
  main.append(h('h2', null, 'The program'));
  for (const p of a.parts) {
    const steps = p.weeks.flatMap((w) => w.steps);
    const pdone = steps.filter((s) => s.done).length;
    const pall = steps.length > 0 && pdone === steps.length;
    const pcur = !!nx && nx.part === p.n;
    const weeks = p.weeks.map((w) => {
      const done = w.steps.filter((s) => s.done).length;
      const all = w.steps.length > 0 && done === w.steps.length;
      const current = pcur && nx.week === w.n;
      return h('details', { class: `week${all ? ' done' : ''}`, open: current ? '' : false },
        h('summary', null, icon(all ? 'fatto' : current ? 'prossimo' : 'dafare', 'state'),
          h('span', { class: 'grow' }, `Week ${w.n}${w.title ? `: ${w.title}` : ''}`), h('span', { class: 'count' }, `${done}/${w.steps.length}`), icon('giu', 'chev')),
        h('div', { class: 'body' }, w.notes.map((n) => h('p', { class: 'muted small' }, n)),
          h('ul', { class: 'steps' }, w.steps.map((s, i) => stepItem(a, p, w, s, i, current && nx.index === i)))));
    });
    main.append(h('details', { class: `part${pall ? ' done' : ''}${pcur ? ' current' : ''}`, open: pcur ? '' : false },
      h('summary', null, icon(pall ? 'fatto' : pcur ? 'prossimo' : 'dafare', 'state'),
        h('span', { class: 'grow' }, h('span', { class: 'n' }, `Part ${p.n}${pcur ? ' · in progress' : ''}`), h('span', { class: 'ptitle' }, p.title || `Part ${p.n}`)),
        h('span', { class: 'count' }, `${pdone}/${steps.length}`), icon('giu', 'chev')),
      h('div', { class: 'body' },
        p.objective || p.verification || p.notes.length ? h('div', { class: 'goal' },
          p.objective ? h('p', null, h('strong', null, 'Goal of the part: '), p.objective) : null,
          p.verification ? h('p', null, h('strong', null, 'Final test, with the tutor at the end of the part: '), p.verification) : null,
          p.notes.map((n) => h('p', { class: 'muted' }, n))) : null,
        weeks)));
  }
  if (a.resources && a.resources.length) {
    main.append(h('details', { class: 'fold' }, h('summary', null, h('span', { class: 'grow' }, 'Resources of the area'), icon('giu', 'chev')), h('div', { class: 'body prose' }, listOf(a.resources))));
  }
  const rb = reportBox(a.area, undefined, 'Report a problem in this area');
  main.append(h('div', { class: 'low-actions', id: 'segnala-area' }, rb.open), rb.holder);
}

// The first time: an invitation to read how it works; one tap removes it and it does not come back.
function firstRun() {
  try { if (localStorage.getItem('come-funziona-visto')) return null; } catch { return null; }
  const seen = () => { try { localStorage.setItem('come-funziona-visto', '1'); } catch { /* it stays until it is read */ } };
  const card = h('section', { class: 'card intro-card', id: 'prima-volta' }, h('strong', null, 'First time here?'), h('p', { class: 'small muted' }, 'One minute to understand the app, the tutor and the notes.'),
    h('div', { class: 'actions' }, h('a', { class: 'btn ghost', href: '#/come-funziona' }, 'How it works'),
      h('button', { class: 'btn quiet', type: 'button', onclick: () => { seen(); card.remove(); } }, 'Got it')));
  return card;
}

// How it works: a few lines, each with the button that leads where needed.
async function pageComeFunziona(main) {
  try { localStorage.setItem('come-funziona-visto', '1'); } catch { /* does not matter */ }
  let session = null;
  try { session = (await api('/api/feedback')).session; } catch (e) { if (e.message === 'login') throw e; }
  const sec = (ic, title, text, action) => h('section', { class: 'how' }, h('h2', null, icon(ic), title), h('p', null, text), action || null);
  const go = (href, label) => h('a', { class: 'btn ghost', href }, label, icon('avanti'));
  const t = tutorLine(session);
  main.append(h('a', { class: 'back', href: '#/altro' }, icon('indietro'), 'More'), h('h1', null, 'How it works'),
    h('p', { class: 'lead' }, 'Studio tells you what to do now. The tutor writes the program, the app shows it, your notes are in Obsidian.'),
    sec('oggi', 'Every day', '«Today» picks an area (in the calendar, or the most idle) and shows the next step; on the phone, an «On the phone» one first. Open the resource, study, tap «Done», confirm the minutes and, if you like, say how it was.', go('#/oggi', 'Open Today')),
    sec('lacuna', 'Questions in the step', 'Some «On the phone» steps have questions: with 80% right in the test the step is done, to be confirmed. The wrong ones come back in «Review» after 1, 3, 7 and 21 days, in this browser.'),
    sec('fatto', 'After «Done»', 'The step stays «to be checked»: at the next session the tutor asks you a few questions and closes it. Meanwhile the app proposes the step after it.'),
    sec('tutor', 'The tutor', 'It is the assistant that writes and corrects the program, in a separate session. «Ask the tutor» copies the step and opens the session: paste and write your question.', t),
    sec('nota', 'The notes', '«New note», inside a step, opens Obsidian with the note ready: one per step, in the Studio/Note folder. The tutor reads them but does not change them.'),
    sec('ripasso', 'Review', 'What you do not know yet in a test becomes a gap, that is something to go over again. It stays in «Review» until you go over it and tap «Reviewed». With at least 2 gaps, «Review in turn» shows them one at a time.', go('#/ripasso', 'Open the review')),
    sec('segnala', 'When something is wrong', '«Report a problem» is for an unclear step or a wrong resource: the tutor reads it at the next session and fixes the program. For a question right away there is «Ask the tutor».'),
    sec('programma', 'Program and Progress', '«Program» is the whole path, area by area. «Progress» shows the hours, the sessions and the tests.', go('#/programma', 'Open the program')));
}

function blocks(list) {
  return list.map((b) => {
    const kids = b.parts.map((x) => (x.url ? link(x.text, x.url) : x.text));
    return h(b.kind === 'h' ? 'h3' : b.kind === 'li' ? 'li' : 'p', null, kids);
  });
}
function listOf(bl) {
  const out = []; let ul = null;
  for (const e of blocks(bl)) {
    if (e.tagName === 'LI') { if (!ul) { ul = h('ul'); out.push(ul); } ul.append(e); } else { ul = null; out.push(e); }
  }
  return out;
}

// Tests in the app: the entry check before studying, the test after. The answers arrive only with the grading.
const checkHref = (area, ref, section) => `#/verifica/${encodeURIComponent(area)}/${ref.part}/${ref.week}/${ref.index}/${section}`;
const checkedText = (c) => `Test passed ${c.score}/${c.total} · to be confirmed`;

// Wrong questions, remembered only in the browser: they come back in the review after 1, 3, 7 and 21 days.
const REVIEW_DAYS = [1, 3, 7, 21];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function wrongGet() {
  try { const v = JSON.parse(localStorage.getItem('sbagliate') || '[]'); return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && Array.isArray(x.seen)) : []; } catch { return []; }
}
const wrongSet = (v) => { try { localStorage.setItem('sbagliate', JSON.stringify(v.slice(-100))); } catch { /* without storage they do not come back */ } };
// A wrong one restarts from today; a right one in the review closes the milestone reached, and after the last it leaves.
function wrongSave(area, result, review) {
  let list = wrongGet();
  const old = list.find((x) => x.area === area && x.id === result.id);
  list = list.filter((x) => x !== old);
  if (!result.correct) list.push({ area, id: result.id, date: today(), seen: [] });
  else if (old && review) {
    const reached = REVIEW_DAYS.filter((d) => d <= dayDiff(old.date));
    if (!reached.includes(REVIEW_DAYS[REVIEW_DAYS.length - 1])) list.push({ ...old, seen: reached });
  } else if (old) list.push(old);
  wrongSet(list);
}
const wrongDue = (x) => { const step = REVIEW_DAYS.filter((d) => d <= dayDiff(x.date)).pop(); return !!step && !x.seen.includes(step); };

// A question: options (in random order, so the position suggests nothing) or short answer.
function questionBox(q, label) {
  let value;
  let input = null;
  const verdict = h('div', { class: 'q-verdict', role: 'status' });
  let choices = [];
  if (q.options) {
    const order = q.options.map((text, i) => ({ text, i, k: Math.random() })).sort((a, b) => a.k - b.k);
    choices = order.map((o) => {
      const b = h('button', { class: 'btn ghost choice', type: 'button', 'aria-pressed': 'false' }, o.text);
      b.addEventListener('click', () => { value = o.i; for (const x of choices) x.setAttribute('aria-pressed', String(x === b)); });
      return b;
    });
  } else input = h('input', { type: 'text', maxlength: 100, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': `Answer: ${q.q}`, placeholder: 'Your answer' });
  const el = h('fieldset', { class: 'card question' }, h('legend', { class: 'sr' }, label ? `${label}: ${q.q}` : q.q),
    label ? h('p', { class: 'small muted' }, label) : null, h('p', { class: 'q-text', 'aria-hidden': 'true' }, q.q),
    input || h('div', { class: 'choices' }, choices), verdict);
  return {
    el,
    id: q.id,
    value: () => (input ? input.value.trim() || undefined : value),
    show(r) {
      for (const x of choices) x.disabled = true;
      if (input) input.disabled = true;
      verdict.replaceChildren(...[chip(r.correct ? 'Right' : 'Wrong', r.correct ? 'ok' : 'ko'),
        r.correct ? null : h('p', null, h('strong', null, 'Answer: '), r.solution),
        r.explain ? h('p', { class: 'muted' }, r.explain) : null].filter(Boolean));
    },
  };
}

async function pageVerifica(main, [area = '', part, week, index, section]) {
  const name = decodeURIComponent(area);
  const ref = { part: Number(part), week: Number(week), index: Number(index) };
  const d = await api(`/api/verifica?area=${encodeURIComponent(name)}&part=${ref.part}&week=${ref.week}&index=${ref.index}`);
  const entry = section === 'ingresso' && d.ingresso.length;
  const list = entry ? d.ingresso : d.verifica;
  main.append(h('a', { class: 'back', href: areaHref(name) }, icon('indietro'), d.title), h('h1', null, entry ? 'Entry check' : 'Test'), h('p', { class: 'muted' }, d.text));
  if (d.done || (d.passed && !entry)) {
    main.append(h('section', { class: 'card check-end ok' }, h('p', { class: 'quiz-end' }, d.done ? 'Step already done' : checkedText(d.passed)),
      h('div', { class: 'actions' }, h('a', { class: 'btn', href: '#/oggi' }, 'Back to Today'))));
    return;
  }
  const need = entry ? list.length : Math.ceil((list.length * 4) / 5);
  main.append(h('p', { class: 'small' }, entry ? 'Before studying: if you know them all, you go straight to the test.' : `Answer without rereading. Passed with ${need} right out of ${list.length}.`));
  const boxes = list.map((q, i) => questionBox(q, `Question ${i + 1} of ${list.length}`));
  const summary = h('div');
  const err = h('div', { class: 'error', role: 'alert' });
  const send = h('button', { class: 'btn', type: 'submit' }, 'Check');
  const form = h('form', { class: 'check', novalidate: '' }, boxes.map((b) => b.el), err, h('div', { class: 'main-actions' }, send));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (send.disabled) return;
    const missing = boxes.filter((b) => b.value() === undefined).length;
    if (missing) { err.textContent = `Answer all the questions (${missing} missing)`; return; }
    send.disabled = true; err.textContent = '';
    let r;
    try { r = await api('/api/verifica', { area: name, step: ref, section: entry ? 'ingresso' : 'verifica', answers: boxes.map((b) => ({ id: b.id, a: b.value() })) }); } catch (e) { err.textContent = e.message; send.disabled = false; return; }
    r.results.forEach((x, i) => { boxes[i].show(x); if (!entry) wrongSave(name, x); });
    send.parentElement.remove();
    const toCheck = h('a', { class: 'btn', href: checkHref(name, ref, 'verifica'), 'data-act': 'alla-verifica' }, 'Go to the test', icon('avanti'));
    const back = h('a', { class: 'btn', href: areaHref(name) }, 'Back to the step');
    const [title, note, action] = entry
      ? r.passed ? ['You know them all', 'You can go straight to the test.', toCheck] : [`${r.score} of ${r.total} right`, 'Study the step, then take the test.', back]
      : r.passed ? [`Passed: ${r.score} of ${r.total}`, 'The step is done, to be confirmed with the tutor.', h('a', { class: 'btn', href: '#/oggi' }, 'Back to Today')]
        : [`Not passed: ${r.score} of ${r.total}`, `You need ${need}. The wrong ones come back in the review from tomorrow.`, h('button', { class: 'btn', type: 'button', 'data-act': 'riprova', onclick: () => route() }, 'Try again')];
    const card = h('section', { class: `card check-end ${r.passed ? 'ok' : 'ko'}`, tabindex: '-1', role: 'status' }, h('p', { class: 'quiz-end' }, title), h('p', null, note),
      h('div', { class: 'actions' }, action, !entry && !r.passed ? back : null));
    if (!entry && !r.passed) back.classList.add('ghost');
    summary.append(card);
    card.focus({ preventScroll: true }); card.scrollIntoView({ block: 'start' });
  });
  main.append(summary, form);
}

// In the review: the wrong questions that reached a milestone, one card each.
async function wrongSection(onlyArea) {
  const due = wrongGet().filter((x) => wrongDue(x) && (!onlyArea || x.area === onlyArea));
  if (!due.length) return null;
  const { questions, titles } = await api('/api/domande');
  const items = due.map((x) => questions.find((q) => q.area === x.area && q.id === x.id)).filter(Boolean);
  if (!items.length) return null;
  return h('section', { class: 'wrong', 'aria-label': 'Questions to redo' }, h('h2', null, 'Questions to redo'), items.map((q) => {
    const box = questionBox(q, areaName(q.area, titles));
    const err = h('div', { class: 'error', role: 'alert' });
    const send = h('button', { class: 'btn', type: 'button', 'data-act': 'controlla' }, 'Check');
    send.addEventListener('click', async () => {
      if (send.disabled) return;
      if (box.value() === undefined) { err.textContent = 'Choose or write an answer'; return; }
      send.disabled = true; err.textContent = '';
      try {
        const [r] = (await api('/api/verifica', { area: q.area, section: 'ripasso', answers: [{ id: q.id, a: box.value() }] })).results;
        box.show(r); wrongSave(q.area, r, true); send.parentElement.remove();
      } catch (e) { err.textContent = e.message; send.disabled = false; }
    });
    box.el.append(err, h('div', { class: 'actions' }, send));
    return box.el;
  }));
}

// «Reviewed»: writes a line that the tutor handles; the gap goes at once to «waiting for the tutor». A single send.
function gapCard(g, titles, onSent, onUndo) {
  const card = h('section', { class: 'card entry' },
    h('div', { class: 'top' }, when(g.date), chip(areaName(g.area, titles), 'pri'), g.part ? chip(g.part) : null), h('p', { class: 'what' }, g.text),
    Number.isInteger(g.ageDays) ? h('p', { class: 'small muted age' }, g.ageDays === 0 ? 'open since today' : g.ageDays === 1 ? 'open since yesterday' : `open for ${g.ageDays} days`) : null);
  if (!onSent) {
    card.append(h('div', { class: 'chips' }, chip('Waiting for the tutor', 'ok')));
    if (onUndo) {
      const undo = h('button', { class: 'btn ghost', type: 'button', 'data-act': 'annulla' }, 'Cancel');
      undo.addEventListener('click', async () => {
        if (undo.disabled) return;
        undo.disabled = true;
        try { await api('/api/annulla', { area: g.area, type: 'ripassata', text: g.text }); toast('Undone'); onUndo(); } catch (e) { toast(e.message); undo.disabled = false; }
      });
      card.append(h('div', { class: 'actions' }, undo));
    }
    return card;
  }
  const btn = h('button', { class: 'btn', type: 'button' }, icon('fatto'), 'Reviewed');
  const err = h('div', { class: 'error', role: 'alert' });
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true; err.textContent = '';
    try {
      await api('/api/segnala', { area: g.area, type: 'ripassata', text: g.text });
      onSent();
      toast('Noted: the tutor closes the gap at the next session');
    } catch (e) { err.textContent = e.message; btn.disabled = false; }
  });
  card.append(h('div', { class: 'actions' }, btn), err);
  return card;
}

// «To strengthen»: the areas where the tests leave more gaps; the button opens the review of that area only.
function weakSection(weak, titles) {
  if (!weak.length) return null;
  const sec = h('section', { class: 'weak', 'aria-label': 'To strengthen' }, h('h2', null, 'To strengthen'),
    h('p', { class: 'small muted' }, 'The areas where the tests leave more gaps; those still open count double.'));
  for (const w of weak) {
    sec.append(h('div', { class: 'weakrow' },
      h('div', { class: 'grow' }, h('strong', null, areaName(w.area, titles)), h('span', { class: 'small muted' }, ` ${plural(w.total, 'gap', 'gaps')}, ${w.open} open`)),
      h('a', { class: 'btn ghost', 'data-act': 'rinforza', href: `#/ripasso?area=${encodeURIComponent(w.area)}` }, 'Review')));
  }
  return sec;
}

async function pageRipasso(main, onlyArea = '') {
  const data = await api('/api/lacune');
  const { waiting: allWaiting = [], titles } = data;
  const inArea = (g) => !onlyArea || g.area === onlyArea;
  // Working lists: a «Reviewed» moves the gap from `openL` to `waitL`, «Cancel» brings it back (same order as the server).
  let openL = data.gaps.filter(inArea);
  let waitL = allWaiting.filter(inArea);
  const rest = data.gaps.length - openL.length;
  setBadge(data.gaps.length);
  main.append(h('h1', null, onlyArea ? `To review: ${areaName(onlyArea, titles)}` : 'To review'));
  if (onlyArea) main.append(h('a', { class: 'btn ghost', 'data-act': 'tutte', href: '#/ripasso' }, 'All areas'));
  else { const ws = weakSection(data.weak || [], titles); if (ws) main.append(ws); }
  const wrong = await wrongSection(onlyArea);
  if (wrong) main.append(wrong);
  if (!openL.length && !waitL.length) { if (!wrong) main.append(empty('fatto', 'No open gaps', 'When a test leaves something to go over again, you find it here.')); return; }
  main.append(h('p', { class: 'muted' }, 'Things to go over again that came out of the tests, oldest first. Once you have gone over one, tap «Reviewed».'));
  // Area filter: only if the open gaps are in at least 2 areas; it applies to the page, writes nothing.
  const areas = onlyArea ? [] : [...new Set(data.gaps.map((g) => g.area))];
  let sel = '';
  const bar = h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter by area' });
  const wait = h('div', { class: 'waiting' });
  const open = h('div', { class: 'open' });
  const wtitle = h('h2', { hidden: '' }, 'Waiting for the tutor');
  const same = (g, x) => g.area === x.area && g.text === x.text && g.date === x.date;
  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  let draw = () => {
    open.replaceChildren(); wait.replaceChildren();
    for (const g of openL) if (!sel || g.area === sel) {
      const card = gapCard(g, titles, () => { waitL.push(g); openL = openL.filter((x) => !same(x, g)); draw(); toast('Noted: the tutor closes the gap at the next session'); });
      open.append(card);
    }
    for (const g of waitL) if (!sel || g.area === sel) {
      wait.append(gapCard(g, titles, null, () => { openL.push(g); openL.sort(byDate); waitL = waitL.filter((x) => !same(x, g)); draw(); }));
    }
    wtitle.hidden = !wait.children.length;
    setBadge(openL.length + rest);
    for (const b of bar.children) b.setAttribute('aria-pressed', String((b.dataset.area || '') === sel));
  };
  if (areas.length >= 2) {
    for (const a of ['', ...areas]) {
      const b = h('button', { class: 'btn ghost filter', type: 'button', 'data-area': a, 'aria-pressed': 'false' }, a ? areaName(a, titles) : 'All');
      b.addEventListener('click', () => { sel = a; draw(); });
      bar.append(b);
    }
    main.append(bar);
  }
  // «Review in turn»: one gap at a time, oldest first; «Reviewed» uses the same handler and the same request.
  const turn = h('div', { class: 'turn', hidden: '' });
  const startBtn = h('button', { class: 'btn ghost', type: 'button', 'data-act': 'turno' }, icon('ripasso'), 'Review in turn');
  const body = h('div', { class: 'ripbody' }, open, wtitle, wait);
  const updateStart = () => { startBtn.hidden = openL.filter((g) => !sel || g.area === sel).length < 2; };
  const endTurn = () => { turn.hidden = true; turn.replaceChildren(); body.hidden = false; bar.hidden = false; startBtn.parentElement.hidden = false; draw(); updateStart(); };
  startBtn.addEventListener('click', () => {
    const queue = openL.filter((g) => !sel || g.area === sel).sort(byDate);
    const total = queue.length;
    let done = 0;
    body.hidden = true; bar.hidden = true; startBtn.parentElement.hidden = true; turn.hidden = false;
    const show = () => {
      turn.replaceChildren();
      if (!queue.length) {
        turn.append(h('div', { class: 'card summary', role: 'status' }, h('p', { class: 'what' }, `Reviewed ${done} of ${total}`)),
          h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', 'data-act': 'fine' }, 'Finish')));
        turn.querySelector('[data-act="fine"]').addEventListener('click', endTurn);
        return;
      }
      const g = queue[0];
      const card = gapCard(g, titles, () => {
        done++; queue.shift(); waitL.push(g); openL = openL.filter((x) => !same(x, g)); setBadge(openL.length + rest); show();
      });
      const dopo = h('button', { class: 'btn ghost', type: 'button', 'data-act': 'dopo' }, 'Later');
      dopo.addEventListener('click', () => { queue.push(queue.shift()); show(); });
      const esci = h('button', { class: 'btn ghost', type: 'button', 'data-act': 'esci' }, 'Exit');
      esci.addEventListener('click', endTurn);
      card.querySelector('.actions').append(dopo, esci);
      turn.append(h('p', { class: 'small muted', role: 'status' }, `Gap ${done + 1} of ${total}`), card);
    };
    show();
  });
  main.append(h('div', { class: 'turnstart' }, startBtn), turn, body);
  const baseDraw = draw;
  draw = () => { baseDraw(); updateStart(); };
  draw();
}

const DIFF = { Easy: 'Easy', Medium: 'Medium', Hard: 'Hard' };
const diffChip = (d) => (d ? chip(DIFF[d] || d, d === 'Easy' ? 'ok' : d === 'Medium' ? 'warn' : 'ko') : null);
const rangeLabel = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${+m[3]} ${MESI[m[2] - 1] || ''}` : String(iso || ''); };
function updatedLine(ts) {
  const d = typeof ts === 'number' && Number.isFinite(ts) ? new Date(ts * 1000) : null;
  if (!d || Number.isNaN(d.getTime())) return 'No data yet: the leetcode.json file is missing or cannot be read.';
  const p2 = (n) => String(n).padStart(2, '0');
  return `Updated ${d.getDate()} ${MESI[d.getMonth()]} ${d.getFullYear()}, ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}


// Filling of a bar: through the CSSOM, inline style attributes are forbidden by the CSP.
function fillSpan(pct) { const s = h('span'); s.style.width = `${pct}%`; return s; }
// Hours and minutes: 90 -> «1 h 30», 45 -> «45 min».
function hours(min) {
  const m = Math.max(0, Math.round(Number(min) || 0));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ''}`;
}
// LeetCode exercises per week (same order as s.weeks, the oldest first in the data).
function leetcodeWeeks(main, s) {
  const counts = s.leetcode || [];
  const max = Math.max(1, ...counts);
  const total = counts.reduce((a, b) => a + b, 0);
  main.append(h('h2', null, 'LeetCode, exercises per week'), h('p', { class: 'small muted' }, updatedLine(s.updated)));
  const card = h('section', { class: 'card weeks lc', 'aria-label': 'LeetCode exercises per week' });
  s.weeks.forEach((w, i) => {
    card.append(h('div', { class: 'wrow' }, h('span', { class: 'wl' }, rangeLabel(w.start)),
      h('div', { class: 'bar', 'aria-hidden': 'true' }, fillSpan(Math.round((100 * (counts[i] || 0)) / max))), h('span', { class: 'count' }, String(counts[i] || 0))));
  });
  main.append(card, h('p', { class: 'small muted' }, total ? `${plural(total, 'exercise', 'exercises')} in the last 8 weeks.` : 'No exercises in the last 8 weeks.'),
    h('a', { class: 'btn ghost', href: '#/leetcode' }, icon('codice'), 'Open LeetCode'));
}

// Day map: 12 weeks (columns, oldest on the left) × 7 days (rows, Monday-Sunday), 4 levels.
function dayMap(main, s) {
  const GG = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], KEY = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'];
  const day = (iso) => new Date(`${iso}T00:00:00Z`);
  const add = (iso, n) => { const t = day(iso); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const days = s.days || {}, rest = s.restDays || [];
  const first = add(s.weeks[s.weeks.length - 1].start, -77);
  const level = (m) => (m <= 0 ? 0 : m < 30 ? 1 : m < 60 ? 2 : m < 90 ? 3 : 4);
  const grid = h('div', { class: 'daymap', role: 'list', 'aria-label': 'Minutes per day, last 12 weeks' });
  for (let w = 0; w < 12; w++) for (let d = 0; d < 7; d++) {
    const iso = add(first, w * 7 + d);
    if (iso > s.today) { grid.append(h('span', { class: 'dm none', 'aria-hidden': 'true' })); continue; }
    const m = days[iso] || 0, t = day(iso);
    const isRest = rest.includes(KEY[d]);
    const label = `${GG[d]} ${t.getUTCDate()} ${MESI[t.getUTCMonth()]}: ${m} min${isRest ? ', rest' : ''}`;
    grid.append(h('span', { class: `dm l${level(m)}${isRest ? ' rest' : ''}`, role: 'listitem', 'aria-label': label, title: label }));
  }
  main.append(h('h2', null, 'Days studied'), h('div', { class: 'card' }, grid,
    h('p', { class: 'small muted' }, 'One column per week, Monday at the top; darker = more minutes; the dashed border is a rest day.')));
}

// «Last week»: the numbers of /api/riassunto in one line; without data (or if the summary cannot be read) no card.
function lastWeekCard(r) {
  if (!r || !(r.minutes || r.sessions || r.partsClosed || r.pendingMinutes)) return null;
  const parts = [`${hours(r.minutes)} of ${hours(r.goalMinutes)}`, plural(r.sessions, 'session', 'sessions'), `${plural(r.partsClosed, 'part closed', 'parts closed')}`];
  if (r.pendingMinutes) parts.push(`${hours(r.pendingMinutes)} to be checked`);
  parts.push(`${plural(r.gapsOpen, 'open gap', 'open gaps')}`);
  return h('section', { class: 'card lastweek' }, h('p', { class: 'overline' }, 'Last week'), h('p', { class: 'small lastweek-line' }, parts.join(' · ')));
}

// «Records»: longest streak and best week (from /api/stats `records`); without data no card.
function shortDay(iso) { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? [+m[2], MESI[m[1] - 1]] : ['', '']; }
function recordsCard(r) {
  if (!r || !r.streak || !r.bestWeek) return null;
  const a = shortDay(r.streak.from), b = shortDay(r.streak.to), w = shortDay(r.bestWeek.start);
  const range = a[1] === b[1] ? `from ${a[0]} to ${b[0]} ${b[1]}` : `from ${a[0]} ${a[1]} to ${b[0]} ${b[1]}`;
  return h('section', { class: 'card records' }, h('p', { class: 'overline' }, 'Records'),
    h('p', { class: 'small record-streak' }, `Longest streak: ${plural(r.streak.days, 'day', 'days')} (${range})`),
    h('p', { class: 'small record-week' }, `Best week: ${hours(r.bestWeek.minutes)} (week of ${w[0]} ${w[1]})`));
}

// «Hours per area»: last 4 weeks, minutes done against those of the current calendar. Not shown with fewer than 2 areas.
function areaLoadCard(s) {
  const list = (s.areaLoad || []).filter((e) => e.done > 0 || e.planned > 0);
  if (list.length < 2) return null;
  const withPlan = list.some((e) => e.planned > 0);
  const card = h('section', { class: 'card area-load' }, h('h2', null, 'Hours per area'),
    h('p', { class: 'small muted' }, withPlan ? 'Last 4 weeks, compared with the current calendar.' : 'Last 4 weeks.'));
  for (const e of list) {
    const ar = (s.areas || []).find((x) => x.area === e.area);
    const name = ar ? ar.title : e.area;
    const text = e.planned > 0 ? `${hours(e.done)} done of ${hours(e.planned)} planned` : `${hours(e.done)} done`;
    const b = e.planned > 0 ? bar(Math.min(e.done, e.planned), e.planned) : null;
    if (b) b.setAttribute('aria-label', `${name}: ${text}`);
    card.append(h('div', { class: 'load-row' }, h('div', { class: 'title' }, name), b,
      h('div', { class: 'chips' }, chip(text), e.planned > 0 && e.done < e.planned / 2 ? chip('behind', 'gap') : null)));
  }
  return card;
}
async function pageStatistiche(main) {
  const [s, rias] = await Promise.all([api('/api/stats'), api('/api/riassunto').catch((e) => { if (e.message === 'login') throw e; return null; })]);
  const lw = lastWeekCard(rias);
  if (lw) main.append(lw);
  const goal = s.goalMinutes;
  const cur = s.weeks[s.weeks.length - 1];
  const pct = Math.min(100, Math.round((100 * cur.minutes) / goal));
  main.append(h('section', { class: 'card stat-hero' }, h('p', { class: 'overline' }, 'This week'),
    h('p', { class: 'big' }, hours(cur.minutes), h('span', { class: 'muted' }, ` of ${hours(goal)}`)),
    h('div', { class: `bar goalbar${cur.minutes >= goal ? ' reached' : ''}`, role: 'progressbar', 'aria-label': 'Hours of the week', 'aria-valuemin': 0, 'aria-valuemax': goal, 'aria-valuenow': Math.min(cur.minutes, goal) }, fillSpan(pct)),
    h('p', { class: 'small muted' }, cur.minutes >= goal ? 'Goal reached.' : `${hours(goal - cur.minutes)} to go to the goal.`)));
  if (!s.weeks.some((w) => w.minutes) && !s.areas.some((x) => x.sessions)) main.append(empty('andamento', 'No hours recorded yet', 'The tutor writes the minutes of each session in progressi.md.'));
  const rc = recordsCard(s.records);
  if (rc) main.append(rc);
  main.append(h('h2', null, 'Hours per week'));
  const wk = h('div', { class: 'card weeks' });
  for (const w of [...s.weeks].reverse()) {
    const p = Math.min(100, Math.round((100 * w.minutes) / goal));
    const lbl = w === cur ? 'This' : when(w.start);
    wk.append(h('div', { class: 'wrow' }, h('span', { class: 'wl' }, lbl),
      h('div', { class: `bar${w.minutes >= goal ? ' reached' : ''}`, role: 'img', 'aria-label': `Week from ${w.start}: ${hours(w.minutes)} of ${hours(goal)}` }, fillSpan(p)),
      h('span', { class: 'count' }, hours(w.minutes))));
  }
  main.append(wk);
  const alc = areaLoadCard(s);
  if (alc) main.append(alc);
  dayMap(main, s);
  if (s.verifiche && s.verifiche.length) {
    main.append(h('h2', null, 'Tests'));
    const vc = h('div', { class: 'card verifiche-stat' });
    for (const v of s.verifiche) {
      const ar = s.areas.find((x) => x.area === v.area);
      vc.append(h('div', { class: 'vrow' }, h('div', { class: 'title' }, ar ? ar.title : v.area),
        h('div', { class: 'chips' }, chip(`passed ${v.passed} of ${v.total}`, v.passed === v.total ? 'ok' : '')),
        v.lastDate ? h('p', { class: 'small muted' }, `Last: ${when(v.lastDate)}${v.lastOutcome ? ` · ${v.lastOutcome}` : ''}`) : null));
    }
    main.append(vc);
  }
  main.append(h('h2', null, 'By area'));
  const list = h('div', { class: 'list' });
  for (const a of s.areas) {
    list.append(h('a', { class: 'row', href: areaHref(a.area) }, h('div', { class: 'grow' },
      h('div', { class: 'title' }, a.title),
      bar(a.done, a.total),
      h('div', { class: 'chips' }, chip(`${a.done}/${a.total} steps`), chip(hours(a.minutes) + ' in total'), chip(a.weekMinutes ? `${hours(a.weekMinutes)} this week` : 'idle this week', a.weekMinutes ? 'pri' : 'gap'),
        a.verifiche ? chip(`${a.superate}/${a.verifiche} tests passed`, a.superate === a.verifiche ? 'ok' : '') : null),
      a.compared >= 3 && a.ratio != null ? h('p', { class: 'small muted timeratio' }, `Actual / estimated time: ${a.ratio >= 1 ? '+' : ''}${Math.round((a.ratio - 1) * 100)}% (over ${a.compared} steps)`) : null,
      a.done < a.total ? h('p', { class: 'small muted forecast' }, a.weeksLeft == null ? 'Pace too low to estimate.' : `At the pace of the last 4 weeks: about ${plural(a.weeksLeft, 'week', 'weeks')} to the end.`) : null),
      icon('avanti', 'chev')));
  }
  if (!s.areas.length) main.append(empty('programma', 'No areas', 'The areas appear when the tutor writes the program.'));
  else main.append(list);
  if (s.areas.some((x) => x.done < x.total)) main.append(h('p', { class: 'small muted' }, 'Estimate: average minutes per week over the last 4 weeks; steps without an estimated time count 30 minutes.'));
  main.append(h('p', { class: 'small muted' }, `In total: ${s.totals.done} of ${s.totals.total} steps, ${s.totals.superate} of ${s.totals.verifiche} tests passed, ${hours(s.totals.minutes)} of study.`));
  leetcodeWeeks(main, s);
}

async function pageLeetcode(main) {
  const d = await api('/api/leetcode');
  main.append(h('a', { class: 'back', href: '#/altro' }, icon('indietro'), 'More'), h('h1', null, 'LeetCode'), h('p', { class: 'small muted' }, updatedLine(d.updated)));
  if (d.steps.length) {
    main.append(h('h2', null, 'From the program'));
    for (const e of d.steps) {
      main.append(h('section', { class: 'card entry' }, h('div', { class: 'top' }, icon(e.done ? 'fatto' : 'dafare', 'state'), chip(e.done ? 'Done' : 'To do', e.done ? 'ok' : ''), diffChip(e.difficulty)),
        h('p', { class: 'what' }, e.title), extBtn('Open the problem', e.url, 'ghost')));
    }
  }
  main.append(h('h2', null, 'Exercises done'));
  if (!d.solved.length) main.append(empty('codice', 'No exercises yet', 'The accepted submissions of your profile appear here.'));
  for (const e of d.solved) {
    main.append(h('section', { class: 'card entry' }, h('div', { class: 'top' }, when(e.date), diffChip(e.difficulty)), h('p', { class: 'what' }, link(e.title, e.url))));
  }
}

async function pageAndamento(main, tab) {
  const t = tab === 'verifiche' || tab === 'statistiche' ? tab : 'sessioni';
  main.append(h('h1', null, 'Progress'), h('nav', { class: 'seg', 'aria-label': 'What to look at' },
    h('a', { href: '#/andamento/sessioni', 'aria-current': t === 'sessioni' ? 'page' : false }, 'Sessions'),
    h('a', { href: '#/andamento/verifiche', 'aria-current': t === 'verifiche' ? 'page' : false }, 'Tests'),
    h('a', { href: '#/andamento/statistiche', 'aria-current': t === 'statistiche' ? 'page' : false }, 'Statistics')));
  if (t === 'statistiche') return pageStatistiche(main);
  if (t === 'sessioni') {
    const { rows, titles } = await api('/api/progress');
    if (!rows.length) main.append(empty('andamento', 'No sessions recorded', 'The tutor writes a line after each session.'));
    for (const r of rows) {
      if (r.raw) { main.append(h('section', { class: 'card entry' }, r.raw)); continue; }
      const [oc, op] = outcome(r.outcome);
      const lac = r.gaps && !/^(nessuna|niente|-|no)$/i.test(r.gaps.trim()) ? r.gaps : '';
      main.append(h('section', { class: 'card entry' }, h('div', { class: 'top' }, when(r.date), chip(areaName(r.area, titles), 'pri'), oc),
        h('p', { class: 'what' }, r.step), op, lac ? h('p', { class: 'what small muted' }, `Gaps: ${lac}`) : null));
    }
    return;
  }
  const { rows, titles } = await api('/api/verifiche');
  if (!rows.length) main.append(empty('andamento', 'No tests recorded', 'The end-of-session and end-of-part tests appear here.'));
  for (const area of [...new Set(rows.map((r) => r.area))]) {
    main.append(h('h2', null, areaName(area, titles)));
    for (const r of rows.filter((x) => x.area === area)) {
      const openGaps = r.gaps.filter((g) => g.open).length;
      const [oc, op] = outcome(r.outcome);
      main.append(h('section', { class: `card entry${r.kind === 'fine' ? ' fine' : ''}` },
        h('div', { class: 'top' }, when(r.date), chip(r.kind === 'fine' ? 'End of part' : 'Session', r.kind === 'fine' ? 'pri' : ''), r.part ? chip(r.part) : null, oc),
        op, r.questions.length ? h('ul', null, r.questions.map((q) => h('li', null, q))) : null,
        r.gaps.length ? h('div', { class: 'chips gaps' }, chip(`Gaps: ${openGaps} open of ${r.gaps.length}`, openGaps ? 'gap' : 'ok')) : null));
    }
  }
}

async function pageRisorse(main) {
  const { areas } = await api('/api/resources');
  main.append(h('a', { class: 'back', href: '#/altro' }, icon('indietro'), 'More'), h('h1', null, 'Resources'));
  if (!areas.length) main.append(empty('libro', 'No resources yet', 'The tutor picks them when building the program.'));
  for (const a of areas) main.append(h('h2', null, a.title), h('section', { class: 'card prose' }, a.blocks.length ? listOf(a.blocks) : h('p', { class: 'muted' }, 'Empty')));
}

// «for N days» for the wait on the tutor; with a null age (invalid date) nothing.
const ageText = (n) => (Number.isInteger(n) ? (n === 0 ? 'since today' : n === 1 ? 'since yesterday' : `for ${n} days`) : '');
const ageSuffix = (n) => (Number.isInteger(n) ? ` · ${ageText(n)}` : '');
const pendingText = (min, effort, age) => `To be checked with the tutor · ${min} min${effort ? ` · ${EFFORT[effort] || effort}` : ''}${ageSuffix(age)}`;
const STALE_DAYS = 7;

const TOGLIBILI = ['manca', 'rifare', 'risorsa', 'altro'];
// «Remove»: confirmation in the same place, then removes the line from the file (if the tutor has already removed it the answer is `gone`).
function togliRow(r) {
  const box = h('div', { class: 'row-btn togli' });
  const start = () => {
    const ask = h('button', { class: 'btn ghost', type: 'button', 'data-act': 'togli' }, 'Remove');
    ask.onclick = () => {
      const yes = h('button', { class: 'btn', type: 'button', 'data-act': 'togli-si' }, 'Yes, remove');
      const no = h('button', { class: 'btn ghost', type: 'button', 'data-act': 'togli-no', onclick: start }, 'Cancel');
      yes.onclick = async () => {
        yes.disabled = true; no.disabled = true;
        try { await api('/api/annulla', { area: r.area, type: r.type, text: r.text }); toast('Report removed'); route(); } catch (e) { if (e.message !== 'login') toast(e.message); yes.disabled = false; no.disabled = false; }
      };
      box.replaceChildren(h('span', { class: 'small' }, 'Remove it from the tutor’s file?'), yes, no);
    };
    box.replaceChildren(ask);
  };
  start();
  return box;
}

async function pageFeedback(main) {
  const { blocks: bl, open, titles, session } = await api('/api/feedback');
  main.append(h('a', { class: 'back', href: '#/altro' }, icon('indietro'), 'More'), h('h1', null, 'Reports'));
  const oldest = open.reduce((m, r) => (Number.isInteger(r.ageDays) && r.ageDays > m ? r.ageDays : m), -1);
  if (oldest >= STALE_DAYS) main.append(h('p', { class: 'error', role: 'alert', id: 'attesa-avviso' }, `The tutor has not handled a report for ${oldest} days`));
  main.append(h('h2', null, 'Open'));
  if (!open.length) main.append(h('p', { class: 'muted' }, 'No open reports.'));
  for (const r of open) {
    main.append(h('section', { class: 'card entry' }, r.raw ? r.raw : [
      h('div', { class: 'top' }, when(r.date), chip(areaName(r.area, titles), 'pri'), chip((TIPI_VISTA.find(([v]) => v === r.type) || [0, r.type])[1])), h('p', { class: 'what' }, r.text),
      ageText(r.ageDays) ? h('p', { class: 'small muted age' }, ageText(r.ageDays)) : null,
      TOGLIBILI.includes(r.type) ? togliRow(r) : null]));
  }
  main.append(h('h2', null, 'What the tutor changed'));
  main.append(bl.length ? h('section', { class: 'card prose' }, listOf(bl)) : h('p', { class: 'muted' }, 'Nothing yet.'));
  const t = tutorLine(session);
  if (t) main.append(h('h2', null, 'Talk to the tutor'), h('section', { class: 'card' }, t));
}

const GIORNO = { lun: 'Monday', mar: 'Tuesday', mer: 'Wednesday', gio: 'Thursday', ven: 'Friday', sab: 'Saturday', dom: 'Sunday' };
// Search: read-only. The text of the results is always textContent; the Obsidian links arrive already filtered by the server.
async function pageCerca(main, q) {
  main.append(h('a', { class: 'back', href: '#/altro' }, icon('indietro'), 'More'), h('h1', null, 'Search'));
  const input = h('input', { type: 'search', id: 'cerca', maxlength: 80, 'aria-label': 'Search', placeholder: 'Search for a concept', autocomplete: 'off', value: q });
  const out = h('div', { id: 'risultati', 'aria-live': 'polite' });
  main.append(h('form', { class: 'search', role: 'search', onsubmit: (e) => e.preventDefault() }, input), out);
  const group = (title, items) => (items.length ? h('section', { class: 'card group' }, h('h2', null, `${title} (${items.length})`), h('div', { class: 'list' }, items)) : null);
  const row = (href, title, sub, extra) => h('a', { class: 'row', href }, h('span', { class: 'grow' }, h('span', { class: 'title' }, title), sub ? h('span', { class: 'small muted sub' }, sub) : null, extra || null), icon('avanti', 'chev'));
  let tick = 0, timer = null;
  async function run() {
    const my = ++tick;
    const v = input.value.trim();
    if (v.length < 2) { out.replaceChildren(h('p', { class: 'small muted' }, 'Write at least 2 characters.')); return; }
    let r;
    try { r = await api(`/api/cerca?q=${encodeURIComponent(v)}`); } catch (e) { if (my === tick && e.message !== 'login') out.replaceChildren(h('p', { class: 'error', role: 'alert' }, e.message)); return; }
    if (my !== tick) return;
    const titles = Object.fromEntries(r.passi.map((p) => [p.area, p.title]));
    const blocks = [
      group('Steps', r.passi.map((p) => row(areaHref(p.area), p.text, `${p.title} · Part ${p.part}, week ${p.week}${p.done ? ' · done' : ''}`, placeLine(p)))),
      group('Open gaps', r.lacune.map((g) => row('#/ripasso', g.text, areaName(g.area, titles)))),
      group('Notes', r.note.map(docRow)),
      group('Cards', r.schede.map(docRow)),
      group('Sessions', (r.sessioni || []).map((x) => row('#/andamento/sessioni', x.step || x.area, `${x.date} · ${areaName(x.area, titles)}${x.outcome ? ` · ${x.outcome}` : ''}`))),
      group('Tests', (r.verifiche || []).map((x) => row('#/andamento/verifiche', `${x.label}: ${x.text}`, `${x.date} · ${areaName(x.area, titles)}${x.part ? ` · ${x.part}` : ''}`))),
    ].filter(Boolean);
    out.replaceChildren(...(blocks.length ? blocks : [empty('cerca', 'No results', 'Try another word.')]));
  }
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { const v = input.value.trim(); history.replaceState(null, '', v ? `#/cerca?q=${encodeURIComponent(v)}` : '#/cerca'); run(); }, 200);
  });
  await run();
}

async function pageObiettivi(main) {
  const { blocks: bl } = await api('/api/obiettivi');
  main.append(h('a', { class: 'back', href: '#/altro' }, icon('indietro'), 'More'), h('h1', null, 'Goals'));
  main.append(bl.length ? h('section', { class: 'card prose' }, listOf(bl))
    : empty('obiettivi', 'No goals yet', 'The tutor writes here why you study: the goals, the areas, the time available and the study days.'));
}

async function pageScheda(main, name) {
  main.append(h('a', { class: 'back', href: '#/schede' }, icon('indietro'), 'Cards'));
  let c;
  try { c = await api(`/api/schede/${encodeURIComponent(name)}`); } catch (e) {
    if (e.message === 'login') throw e;
    main.append(h('h1', null, 'Card'), empty('libro', 'Card not found', 'This card is no longer there: go back to the list of cards.'));
    return;
  }
  main.append(h('h1', null, c.title), h('p', { class: 'small muted' }, `${rangeLabel(c.date)} · ${c.area} · ${c.step}`));
  if (c.tooBig) { main.append(empty('libro', 'Card too large', 'The file is over 1 MB: the app does not read it. Open it with another program.')); return; }
  if (!c.blocks.length) { main.append(empty('libro', 'Empty card', 'This card has no text yet.')); return; }
  const prose = () => h('section', { class: 'card prose' }, listOf(c.blocks));
  const qs = Array.isArray(c.questions) ? c.questions.filter((q) => typeof q === 'string' && q) : [];
  if (!qs.length) { main.append(prose()); return; }
  // «Test yourself»: the questions one at a time, the whole card only after «Show the answer».
  const slot = h('div', { class: 'quiz-slot' });
  const start = h('button', { class: 'btn', type: 'button', 'data-act': 'prova' }, 'Test yourself');
  const show = () => { slot.replaceChildren(prose()); start.hidden = false; };
  let i = 0, known = 0, shown = false;
  const next = (ok) => {
    if (!shown) return;
    if (ok) { known += 1; if (Number.isInteger(c.milestone)) readSet({ name: c.name, milestone: c.milestone }); }
    i += 1; shown = false; draw();
  };
  const draw = () => {
    start.hidden = true;
    if (i >= qs.length) {
      slot.replaceChildren(h('section', { class: 'card quiz', 'aria-live': 'polite' },
        h('p', { class: 'quiz-end' }, `Finished: you knew ${known} of ${qs.length}`),
        h('div', { class: 'row-btn' }, h('button', { class: 'btn', type: 'button', 'data-act': 'esci-prova', onclick: show }, 'Back to the card'))));
      return;
    }
    const card = h('section', { class: 'card quiz', 'aria-label': 'Test yourself' },
      h('p', { class: 'small muted' }, `Question ${i + 1} of ${qs.length}`),
      h('p', { class: 'quiz-q' }, qs[i]));
    if (!shown) {
      card.append(h('div', { class: 'row-btn' },
        h('button', { class: 'btn', type: 'button', 'data-act': 'mostra', onclick: () => { shown = true; draw(); } }, 'Show the answer'),
        h('button', { class: 'btn ghost', type: 'button', 'data-act': 'esci-prova', onclick: show }, 'Exit')));
    } else {
      card.append(h('div', { class: 'quiz-answer prose' }, listOf(c.blocks)),
        h('div', { class: 'row-btn' },
          h('button', { class: 'btn', type: 'button', 'data-act': 'sapevo', onclick: () => next(true) }, 'I knew it'),
          h('button', { class: 'btn ghost', type: 'button', 'data-act': 'rivedere', onclick: () => next(false) }, 'Go over again')));
    }
    slot.replaceChildren(card);
  };
  start.addEventListener('click', () => { if (start.hidden) return; i = 0; known = 0; shown = false; draw(); });
  main.append(h('div', { class: 'row-btn' }, start), slot);
  show();
}

async function pageSchede(main) {
  const { schede } = await api('/api/schede');
  main.append(h('a', { class: 'back', href: '#/altro' }, icon('indietro'), 'More'), h('h1', null, 'Cards'));
  if (!schede.length) { main.append(empty('libro', 'No cards yet', 'The tutor writes a review card at the end of a session: you find it here.')); return; }
  const areas = [...new Set(schede.map((c) => c.area))].sort((a, b) => a.localeCompare(b, 'en'));
  let sel = '';
  const bar = h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter by area' });
  const list = h('div', { class: 'list-schede' });
  const draw = () => {
    list.replaceChildren(...schede.filter((c) => !sel || c.area === sel).map((c) => h('section', { class: 'card scheda' },
      h('div', { class: 'top' }, h('span', { class: 'small muted' }, rangeLabel(c.date)), chip(c.area, 'pri')),
      h('p', { class: 'small muted' }, c.step), docRow(c))));
    for (const b of bar.children) b.setAttribute('aria-pressed', String((b.dataset.area || '') === sel));
  };
  if (areas.length >= 2) {
    for (const a of ['', ...areas]) {
      const b = h('button', { class: 'btn ghost filter', type: 'button', 'data-area': a, 'aria-pressed': 'false' }, a || 'All');
      b.addEventListener('click', () => { sel = a; draw(); });
      bar.append(b);
    }
    main.append(bar);
  }
  main.append(list);
  draw();
}

async function pageCalendario(main, wRaw) {
  const w = /^[+-]?\d{1,3}$/.test(wRaw || '') ? Math.max(-12, Math.min(1, Number(wRaw))) : 0;
  const { days, weekPlanned, weekDone, goalMinutes } = await api(w ? `/api/calendario?w=${w}` : '/api/calendario');
  main.append(h('a', { class: 'back', href: '#/altro' }, icon('indietro'), 'More'), h('h1', null, 'Calendar'));
  const dm = (iso) => { const p = iso.split('-'); return [Number(p[2]), MESI[Number(p[1]) - 1] || '']; };
  const [a, b] = [dm(days[0].date), dm(days[6].date)];
  const range = a[1] === b[1] ? `${a[0]}–${b[0]} ${b[1]}` : `${a[0]} ${a[1]} – ${b[0]} ${b[1]}`;
  const wk = (n) => (n ? `#/calendario?w=${n}` : '#/calendario');
  const arrow = (n, ok, label, ic) => (ok
    ? h('a', { class: 'btn ghost cal-arrow', href: wk(n), 'aria-label': label, 'data-w': n }, icon(ic))
    : h('span', { class: 'btn ghost cal-arrow', role: 'link', 'aria-disabled': 'true', 'aria-label': label }, icon(ic)));
  main.append(h('nav', { class: 'cal-nav', 'aria-label': 'Weeks' }, arrow(w - 1, w > -12, 'Previous week', 'indietro'), h('span', { class: 'cal-range', 'aria-live': 'polite' }, range), arrow(w + 1, w < 1, 'Next week', 'avanti')));
  if (w) main.append(h('a', { class: 'more-link cal-now', href: '#/calendario' }, 'Back to this week'));
  const short = goalMinutes - weekPlanned;
  main.append(h('section', { class: 'card cal-week' },
    w > 0 ? h('p', { class: 'cal-week-line' }, weekPlanned ? `Week: ${weekPlanned} min planned` : 'Week: nothing in the calendar')
      : weekPlanned ? [h('p', { class: 'cal-week-line' }, `Week: ${weekDone} of ${weekPlanned} min planned`), bar(weekDone, weekPlanned)] : h('p', { class: 'cal-week-line' }, `Week: ${weekDone} min done`),
    h('p', { class: 'small muted' }, `Goal: ${goalMinutes} min`),
    weekPlanned && short > 0 ? h('p', { class: 'small cal-short' }, `The calendar plans ${short} min less than the goal`) : null));
  for (const d of days) {
    const dd = d.date.split('-');
    const head = h('div', { class: 'top' }, h('h2', null, `${GIORNO[d.day] || d.day} ${Number(dd[2])} ${MESI[Number(dd[1]) - 1] || ''}`), d.today ? chip('Today', 'pri') : null);
    const body = d.items.length
      ? [h('ul', { class: 'cal-items' }, d.items.map((e) => h('li', null, h('span', { class: 'cal-time' }, e.time), h('span', { class: 'grow' }, e.area ? h('a', { href: `#/area/${encodeURIComponent(e.area)}` }, e.title) : e.title), h('span', { class: 'muted' }, `${e.minutes} min`)))),
        h('p', { class: 'small muted' }, `${d.done} min done of ${d.planned} planned`)]
      : [h('p', { class: 'muted' }, 'Rest'), d.done ? h('p', { class: 'small muted' }, `${d.done} min done`) : null];
    main.append(h('section', { class: `card cal-day${d.today ? ' is-today' : ''}`, 'data-date': d.date, 'aria-current': d.today ? 'date' : false }, head, body));
  }
}

async function pageAltro(main) {
  const f = await api('/api/feedback');
  const item = (href, ic, title, sub) => h('a', { class: 'row', href }, icon(ic), h('span', { class: 'grow' }, h('span', { class: 'title' }, title), h('span', { class: 'small muted sub' }, sub)), icon('avanti', 'chev'));
  const t = tutorLine(f.session);
  main.append(h('h1', null, 'More'), h('div', { class: 'list' },
    item('#/come-funziona', 'aiuto', 'How it works', 'App, tutor, notes and review in one minute'),
    item('#/cerca', 'cerca', 'Search', 'Steps, gaps, notes, cards and history'),
    item('#/calendario', 'calendario', 'Calendar', 'The study week and the minutes done'),
    item('#/schede', 'libro', 'Cards', 'The review cards written by the tutor'),
    item('#/obiettivi', 'obiettivi', 'Goals', 'Why you study and how much time you have'),
    item('#/leetcode', 'codice', 'LeetCode', 'Exercises done and steps of the program'),
    item('#/risorse', 'libro', 'Resources', 'The sources chosen for each area'),
    item('#/feedback', 'segnala', 'Reports', f.open.length ? `${f.open.length} open` : 'What you reported and what the tutor changed')),
    t ? h('section', { class: 'card' }, t) : null,
    h('div', { class: 'list' }, h('button', { class: 'row', type: 'button', id: 'esci', onclick: async () => { try { await api('/api/logout', {}); } catch { /* out anyway */ } showLogin(); } },
      icon('esci'), h('span', { class: 'grow title' }, 'Log out'))));
}

function showLogin() {
  $('#nav').hidden = true;
  const err = h('div', { class: 'error', role: 'alert' });
  const u = h('input', { id: 'user', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' });
  const p = h('input', { id: 'password', type: 'password', autocomplete: 'current-password' });
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Log in');
  const form = h('form', { class: 'card login' }, h('img', { class: 'logo', src: '/icon.svg', alt: '', width: 56, height: 56 }), h('h1', null, 'Studio'),
    h('label', { for: 'user' }, 'User'), u, h('label', { for: 'password' }, 'Password'), p, err, btn);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (btn.disabled) return;
    btn.disabled = true; err.textContent = '';
    try { await api('/api/login', { user: u.value, password: p.value }); route(); } catch (e) { err.textContent = e.message; btn.disabled = false; }
  });
  $('#main').replaceChildren(form);
}

// Menu: at most five entries, icon plus label. Secondary pages are under «More».
const TABS = [['oggi', 'Today'], ['programma', 'Program'], ['ripasso', 'Review'], ['andamento', 'Progress'], ['altro', 'More']];
const TAB_OF = { oggi: 'oggi', programma: 'programma', area: 'programma', verifica: 'programma', ripasso: 'ripasso', andamento: 'andamento', altro: 'altro', risorse: 'altro', leetcode: 'altro', calendario: 'altro', schede: 'altro', obiettivi: 'altro', feedback: 'altro', cerca: 'altro', 'come-funziona': 'altro' };
const ALIAS = { progressi: 'andamento/sessioni', verifiche: 'andamento/verifiche' };
let badge = null;
function buildNav() {
  const nav = $('#nav');
  if (!nav.childElementCount) {
    for (const [page, label] of TABS) nav.append(h('a', { href: `#/${page}`, 'data-page': page }, h('span', { class: 'pill' }, icon(page)), h('span', { class: 'lbl' }, label), page === 'ripasso' ? h('span', { class: 'badge', hidden: '' }) : null));
  }
  nav.hidden = false;
}
function setBadge(n) {
  badge = n;
  const b = document.querySelector('#nav .badge');
  if (!b) return;
  b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n || '');
  b.parentElement.setAttribute('aria-label', n ? `Review, ${plural(n, 'open gap', 'open gaps')}` : 'Review');
}

let seq = 0;
let current = null;
const trail = [];
const scrollAt = new Map();
let drawnAt = 0;
let drawnDay = '';
let drawing = 0;
// quiet: the refresh on return. Same page, same scroll; if it cannot be loaded, the old one stays.
async function route(quiet) {
  drawing++;
  try { await drawPage(quiet === true); } finally { drawing--; }
}
async function drawPage(quiet) {
  const down = apiDown;
  const my = ++seq;
  const hash = location.hash.replace(/^#\/?/, '') || 'oggi';
  if (ALIAS[hash]) { location.replace(`#/${ALIAS[hash]}`); return; }
  if (!quiet && current !== null) scrollAt.set(current, window.scrollY);
  const [pathPart, query = ''] = hash.split('?');
  const [page, arg] = pathPart.split('/');
  const known = Object.prototype.hasOwnProperty.call(TAB_OF, page) ? page : 'oggi';
  const main = h('div');
  const slow = !quiet && setTimeout(() => { if (my === seq) $('#main').replaceChildren(h('p', { class: 'loading', role: 'status' }, 'Loading…')); }, 400);
  try {
    if (known === 'area') await pageArea(main, decodeURIComponent(arg || ''));
    else if (known === 'programma') await pageProgramma(main);
    else if (known === 'verifica') await pageVerifica(main, pathPart.split('/').slice(1));
    else if (known === 'ripasso') await pageRipasso(main, new URLSearchParams(query).get('area') || '');
    else if (known === 'andamento') await pageAndamento(main, arg);
    else if (known === 'cerca') await pageCerca(main, new URLSearchParams(query).get('q') || '');
    else if (known === 'calendario') await pageCalendario(main, new URLSearchParams(query).get('w'));
    else if (known === 'schede' && arg) await pageScheda(main, decodeURIComponent(arg));
    else if (known === 'schede') await pageSchede(main);
    else if (known === 'obiettivi') await pageObiettivi(main);
    else if (known === 'leetcode') await pageLeetcode(main);
    else if (known === 'risorse') await pageRisorse(main);
    else if (known === 'feedback') await pageFeedback(main);
    else if (known === 'come-funziona') await pageComeFunziona(main);
    else if (known === 'altro') await pageAltro(main);
    else await pageOggi(main);
  } catch (e) {
    clearTimeout(slow);
    if (e.message === 'login' || quiet) return;
    main.replaceChildren(h('p', { class: 'error', role: 'alert' }, e.message), h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => route() }, 'Try again'), h('a', { class: 'btn ghost', href: '#/oggi' }, 'Back to Today')));
  }
  clearTimeout(slow);
  // something may have been typed or opened while the data was loading
  if (my !== seq || (quiet && (apiDown !== down || wouldLose()))) return;
  const y = window.scrollY;
  if (quiet) keepOpen($('#main'), main);
  drawnAt = Date.now();
  drawnDay = today();
  buildNav();
  setBadge(badge);
  for (const a of document.querySelectorAll('#nav a')) {
    if (a.dataset.page === TAB_OF[known]) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  $('#main').replaceChildren(main);
  const head = main.querySelector('h1');
  document.title = head && known !== 'oggi' ? `${head.textContent} · Studio` : 'Studio';
  if (quiet) { window.scrollTo(0, y); return; }
  // «back» returns to where you were on the page; a new page starts at the top
  if (trail.length > 1 && trail[trail.length - 2] === hash) { trail.pop(); window.scrollTo(0, scrollAt.get(hash) || 0); } else { if (trail[trail.length - 1] !== hash) trail.push(hash); window.scrollTo(0, 0); }
  current = hash;
  if (badge === null) api('/api/lacune').then((r) => setBadge(r.gaps.length)).catch(() => {});
}
window.addEventListener('hashchange', () => route());

// The app left open or in the background: on return the page is drawn again if it may be old (another day, or more
// than ten minutes), unless that would lose something typed or a test or review in progress.
const STALE_PAGE = 10 * 60 * 1000;
function wouldLose() {
  const search = $('#cerca');
  return !!(document.querySelector('form.login, form.report, form.check, .quiz, .turn:not([hidden]), .copy-failed, .question [aria-pressed=true]')
    || (search && search.value.trim())
    || [...document.querySelectorAll('.question input')].some((i) => i.value)
    || [...document.querySelectorAll('.q-verdict')].some((v) => v.childElementCount));
}
// What was opened or chosen on the old page is opened and chosen on the new one too.
function keepOpen(old, main) {
  const folds = main.querySelectorAll('details');
  old.querySelectorAll('details').forEach((d, i) => { if (d.open && folds[i]) folds[i].open = true; });
  for (const b of old.querySelectorAll('button[aria-controls][aria-expanded=true], .filters [aria-pressed=true]')) {
    const sel = b.dataset.area === undefined ? `[aria-controls="${b.getAttribute('aria-controls')}"]` : `.filters [data-area="${CSS.escape(b.dataset.area)}"]`;
    const twin = main.querySelector(sel);
    if (twin) twin.click();
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || drawing || wouldLose()) return;
  if (today() !== drawnDay || Date.now() - drawnAt > STALE_PAGE) route(true);
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
route();
