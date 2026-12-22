'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { REVIEW_DAYS } = require('./parser');

const MAX_ENTRIES = 3000;
const NAME_RE = /^\d{4}-\d{2}-\d{2} [^/\u0000-\u001f\u007f]+ - [^/\u0000-\u001f\u007f]+\.md$/;
const KEY_RE = /^riletta:(.+):(\d+)$/;

// La stessa chiave di `readKey` nel browser; null se scheda o traguardo non sono validi.
function readKey(name, milestone) {
  return typeof name === 'string' && name.length <= 255 && NAME_RE.test(name) && REVIEW_DAYS.includes(milestone) ? `riletta:${name}:${milestone}` : null;
}
const validKey = (k) => { const m = typeof k === 'string' && KEY_RE.exec(k); return !!m && readKey(m[1], Number(m[2])) === k; };

// Le schede «Riletta» in STATE_DIR/riletta.json (dalla più vecchia); senza stateDir non c'è niente da salvare.
function createRiletta(stateDir, max = MAX_ENTRIES) {
  if (!stateDir) return null;
  const file = path.join(stateDir, 'riletta.json');
  let keys = new Set();
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(v)) throw new Error('formato non valido');
    keys = new Set(v.filter(validKey).slice(-max));
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`riletta.json illeggibile (${e.message}): si riparte vuoti`);
  }
  return {
    list: () => [...keys],
    add(key) {
      if (keys.has(key)) return;
      const next = [...keys, key].slice(-max);
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, file);
      keys = new Set(next);
    },
  };
}

module.exports = { createRiletta, readKey };
