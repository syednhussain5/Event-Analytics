/**
 * Offline evaluation of the Copilot's understanding layer.
 *   node scripts/evaluate.js            -> scores the dev and test sets (rules only)
 *   node scripts/evaluate.js --llm      -> same, with the LLM router (needs a key in .env)
 *
 * Measures intent accuracy and event-linking accuracy on hand-labelled
 * messages. Rules may be tuned on the DEV set only; the TEST set is scored,
 * never tuned on, so its number is an honest estimate on unseen phrasing.
 * No database or LLM needed (runs in CI).
 */
const fs = require('fs');
const path = require('path');
require('dotenv').config();
const { detectIntent, findMentionedEvent } = require('../src/services/assistant/intent');
const { routeIntent } = require('../src/services/assistant/router');
const USE_LLM = process.argv.includes('--llm'); // needs an LLM key in .env

const day = 864e5;
// The upcoming events from the demo seed
const EVENTS = [
  { id: 1, title: 'Startup Networking Night', start_date: new Date(Date.now() + 5 * day) },
  { id: 2, title: 'Cloud Careers Panel', start_date: new Date(Date.now() + 12 * day) },
  { id: 3, title: 'AI & ML Workshop: Build Your First Chatbot', start_date: new Date(Date.now() + 15 * day) },
  { id: 4, title: 'Python Pair-Programming Meetup', start_date: new Date(Date.now() + 16 * day) },
  { id: 5, title: 'Inter-College Hackathon 2027', start_date: new Date(Date.now() + 30 * day) },
  { id: 6, title: 'Resume Building Workshop', start_date: new Date(Date.now() - 40 * day) },
];

async function score(file) {
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eval', file), 'utf8'));
  let intentOk = 0;
  let eventOk = 0;
  const misses = [];
  const perIntent = {};
  for (const c of cases) {
    const got = USE_LLM ? (await routeIntent(c.message)).intent : detectIntent(c.message).intent;
    const ev = findMentionedEvent(c.message, EVENTS).event;
    const gotEvent = ev ? ev.title : null;
    perIntent[c.intent] = perIntent[c.intent] || { n: 0, ok: 0 };
    perIntent[c.intent].n++;
    if (got === c.intent) { intentOk++; perIntent[c.intent].ok++; }
    // Event linking is scored only where an event is named; for the rest, the
    // pipeline later picks one by rule, so any result is acceptable here.
    const evPass = c.event === null || gotEvent === c.event;
    if (evPass) eventOk++;
    if (got !== c.intent || !evPass) misses.push({ message: c.message, expected: `${c.intent} / ${c.event}`, got: `${got} / ${gotEvent}` });
  }
  return { file, n: cases.length, intentAccuracy: intentOk / cases.length, eventAccuracy: eventOk / cases.length, perIntent, misses };
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;
(async () => {
const results = [await score('golden.dev.json'), await score('golden.test.json')];
console.log(USE_LLM ? 'Mode: rules + LLM router' : 'Mode: rules only (add --llm to use the LLM router)');
for (const r of results) {
  console.log(`\n${r.file}  (${r.n} messages)`);
  console.log(`  intent accuracy:        ${pct(r.intentAccuracy)}`);
  console.log(`  event-linking accuracy: ${pct(r.eventAccuracy)}`);
  for (const m of r.misses) console.log(`  MISS  "${m.message}"\n        expected ${m.expected}, got ${m.got}`);
}
fs.writeFileSync(path.join(__dirname, '..', 'eval', USE_LLM ? 'results.llm.json' : 'results.rules.json'), JSON.stringify({ mode: USE_LLM ? 'rules+llm' : 'rules', results }, null, 2));
// CI guard: the rules-only test score must not fall below today's baseline
if (process.argv.includes('--ci') && !USE_LLM && results[1].intentAccuracy < 0.7) process.exitCode = 1;
})();
