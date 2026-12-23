#!/usr/bin/env node
// "No attribution to an AI assistant" check on the commits, authors, title and body of a PR.
// Usage: node scripts/attribution.js BASE HEAD   (title and body in PR_TITLE and PR_BODY)
// An assistant's name used as the subject (e.g. "an API key is needed") is not attribution.
'use strict';
const { execFileSync } = require('node:child_process');

// The names are written in pieces: the script itself must not contain what it looks for.
const NAMES = [['cl', 'aude'], ['anthr', 'opic'], ['open', 'ai'], ['chat', 'gpt'], ['co', 'pilot'], ['gem', 'ini'], ['co', 'dex'], ['ai', 'der']]
  .map((p) => p.join(''));
const NAME = `(?:${NAMES.join('|')})`;
const ROBOT = String.fromCodePoint(0x1f916);

const RULES = [
  ['co-author trailer', new RegExp(`^[ \\t>*-]*co-?authored-by:.*(?:${NAME}|@anthr${'opic'}\\.com)`, 'im')],
  ['session trailer', new RegExp(`^[ \\t>*-]*(?:${NAME}|ai)[\\w-]*session[\\w-]*[ \\t]*:`, 'im')],
  ['session link', new RegExp(`https?://\\S*(?:${NAME}|cl${'aude'}\\.ai)\\S*/session\\S*`, 'i')],
  ['attribution sentence', new RegExp(`\\b(?:generated|written|created|assisted|authored|made|built|co-?authored)\\s+(?:with|by)\\s+[\\[*_\`(]*(?:${NAME}|an?\\s+ai\\b|ai\\b)`, 'i')],
  ['robot emoji', new RegExp(ROBOT)],
];

function checkText(where, text) {
  const out = [];
  for (const [rule, re] of RULES) if (re.test(text || '')) out.push(`${where}: ${rule}`);
  return out;
}

// commits: [{id, message, authorName, authorEmail, committerName, committerEmail}]
function check({ commits = [], title = '', body = '' }) {
  const out = [...checkText('PR title', title), ...checkText('PR body', body)];
  const who = new RegExp(NAME, 'i');
  for (const c of commits) {
    const id = String(c.id || '?').slice(0, 10);
    out.push(...checkText(`commit ${id}`, c.message));
    for (const [label, v] of [['author', `${c.authorName} ${c.authorEmail}`], ['committer', `${c.committerName} ${c.committerEmail}`]]) {
      if (who.test(v)) out.push(`commit ${id}: ${label} with an assistant's name or email`);
    }
  }
  return out;
}

function readCommits(base, head) {
  const f = ['%H', '%an', '%ae', '%cn', '%ce', '%B'].join('%x1f') + '%x1e';
  const raw = execFileSync('git', ['log', `--format=${f}`, `${base}..${head}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  return raw.split('\x1e').map((s) => s.replace(/^\n/, '')).filter(Boolean).map((s) => {
    const [id, authorName, authorEmail, committerName, committerEmail, message] = s.split('\x1f');
    return { id, authorName, authorEmail, committerName, committerEmail, message };
  });
}

if (require.main === module) {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) { console.error('usage: attribution.js BASE HEAD'); process.exit(2); }
  const found = check({ commits: readCommits(base, head), title: process.env.PR_TITLE, body: process.env.PR_BODY });
  if (found.length) { console.error('Attribution to an AI assistant found:\n' + found.map((x) => ' - ' + x).join('\n')); process.exit(1); }
  console.log('attribution: ok');
}

module.exports = { check };
