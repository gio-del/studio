'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const MAX_FAILS = 5;
const FAIL_WINDOW_MS = 15 * 60 * 1000;

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}


// Sessions in memory, saved (only an HMAC of the token, keyed with the credentials) in STATE_DIR/sessions.json if there is a stateDir;
// failed attempts stay in memory and are counted together (behind the proxy the IP is always the same).
function createAuth({ user, password, now = Date.now, stateDir }) {
  const sessions = new Map(); // token hash -> expiry
  const file = stateDir && path.join(stateDir, 'sessions.json');
  let fails = [];
  // Changing the user or the password changes the key: no saved session matches any more.
  const key = JSON.stringify([user, password]);
  const hashToken = (t) => crypto.createHmac('sha256', key).update(String(t)).digest('hex');

  function save() {
    if (!file) return;
    try {
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(sessions)) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (e) {
      console.warn(`sessions.json not saved: ${e.message}`);
    }
  }

  function prune() {
    let changed = false;
    for (const [h, exp] of sessions) if (exp < now()) { sessions.delete(h); changed = true; }
    return changed;
  }

  if (file) {
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('invalid format');
      for (const [h, exp] of Object.entries(v)) if (/^[0-9a-f]{64}$/.test(h) && Number.isFinite(exp)) sessions.set(h, exp);
      if (prune()) save();
    } catch (e) {
      if (e.code !== 'ENOENT') console.warn(`unreadable sessions.json (${e.message}): starting with no sessions`);
    }
  }

  return {
    login(u, p) {
      fails = fails.filter((t) => now() - t < FAIL_WINDOW_MS);
      if (fails.length >= MAX_FAILS) return { error: 'troppi' };
      const ok = safeEqual(u, user) & safeEqual(p, password); // eslint-disable-line no-bitwise
      if (!ok) { fails.push(now()); return { error: 'credenziali' }; }
      const token = crypto.randomBytes(32).toString('hex');
      prune();
      sessions.set(hashToken(token), now() + SESSION_TTL_MS);
      save();
      return { token };
    },
    valid(token) {
      if (!token) return false;
      const h = hashToken(token);
      const exp = sessions.get(h);
      if (!exp) return false;
      if (exp < now()) { sessions.delete(h); save(); return false; }
      return true;
    },
    logout(token) {
      if (token && sessions.delete(hashToken(token))) save();
    },
    maxAge: SESSION_TTL_MS / 1000,
  };
}

module.exports = { createAuth };
