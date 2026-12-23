'use strict';
// Notices of whoever hosts the app (STUDIO_NOTICES_FILE): a JSON {"notices":[{id,text,since}]}, untrusted data.
const fs = require('node:fs');

const MAX_NOTICES = 5;
const MAX_TEXT = 300;
const MAX_ID = 100;
const MAX_FILE = 64 * 1024;
const TTL = 5000;

// `since` is an existing UTC instant to the minute: AAAA-MM-GGTHH:MMZ.
function validSince(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(s)) return false;
  const t = Date.parse(s);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 16) === s.slice(0, 16);
}

// Invalid entries are discarded, those past the fifth ignored, long text truncated.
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

// Read with a short cache; file missing, unreadable, not regular or too large: no notice.
function createNotices(file, now) {
  let cache = null;
  return () => {
    if (!file) return [];
    const t = now();
    if (cache && t >= cache.at && t - cache.at < TTL) return cache.list;
    let list = [];
    try {
      const st = fs.statSync(file); // before opening: a FIFO would block the server
      if (st.isFile() && st.size <= MAX_FILE) list = parseNotices(fs.readFileSync(file, 'utf8'));
    } catch { /* no notice */ }
    cache = { at: t, list };
    return list;
  };
}

module.exports = { createNotices };
