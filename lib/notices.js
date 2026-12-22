'use strict';
// Avvisi di chi ospita l'app (STUDIO_NOTICES_FILE): un JSON {"notices":[{id,text,since}]}, dato non fidato.
const fs = require('node:fs');

const MAX_NOTICES = 5;
const MAX_TEXT = 300;
const MAX_ID = 100;
const MAX_FILE = 64 * 1024;
const TTL = 5000;

// `since` è un istante UTC esistente al minuto: AAAA-MM-GGTHH:MMZ.
function validSince(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(s)) return false;
  const t = Date.parse(s);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 16) === s.slice(0, 16);
}

// Voci non valide scartate, oltre la quinta ignorate, testo lungo tagliato.
function parseNotices(raw) {
  let list;
  try { list = JSON.parse(raw).notices; } catch { return []; }
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const n of list) {
    if (out.length === MAX_NOTICES) break;
    if (!n || typeof n.id !== 'string' || !n.id || n.id.length > MAX_ID || typeof n.text !== 'string' || !validSince(n.since)) continue;
    const chars = Array.from(n.text.trim());
    if (!chars.length) continue;
    out.push({ id: n.id, text: chars.length > MAX_TEXT ? `${chars.slice(0, MAX_TEXT - 1).join('')}…` : chars.join(''), since: n.since });
  }
  return out;
}

// Lettura con cache breve; file assente, illeggibile, non normale o troppo grande: nessun avviso.
function createNotices(file, now) {
  let cache = null;
  return () => {
    if (!file) return [];
    const t = now();
    if (cache && t >= cache.at && t - cache.at < TTL) return cache.list;
    let list = [];
    try {
      const st = fs.statSync(file); // prima di aprire: una FIFO bloccherebbe il server
      if (st.isFile() && st.size <= MAX_FILE) list = parseNotices(fs.readFileSync(file, 'utf8'));
    } catch { /* nessun avviso */ }
    cache = { at: t, list };
    return list;
  };
}

module.exports = { createNotices };
