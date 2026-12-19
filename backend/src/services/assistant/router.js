// Hybrid intent router: rules first (instant, free, deterministic), and the LLM
// only for the messages the rules can't place (they come back as "general").
// On the held-out test set the rules alone reached 70.8% intent accuracy;
// this covers the phrasing the keyword rules never anticipated.
const { detectIntent, LABELS } = require('./intent');
const llm = require('./llmClient');

const CHOICES = Object.keys(LABELS);

const ROUTER_PROMPT = `Classify an event organizer's message into exactly one situation.
Situations:
- low_registrations: too few people signing up
- low_conversion: people view the event page but don't register
- promotion: how to market or spread the word
- scheduling: choosing a date, day or time
- audience: who attends, demographics, targeting
- new_event: planning or choosing a new event
- crisis: something went wrong (speaker, venue, weather, cancellation)
- capacity: too many registrations, waitlists, seat limits
- no_show: attendance on the day, people not turning up
- performance: overall results, summaries, comparisons
- draft: asks you to write a post, email, message or description
- general: greetings or anything else
Reply with only the situation name.`;

async function routeIntent(message, { useLLM = true } = {}) {
  const rules = detectIntent(message);
  if (rules.intent !== 'general' || !useLLM) return { ...rules, router: 'rules' };
  const config = llm.resolveConfig();
  if (!(await llm.isAvailable(config))) return { ...rules, router: 'rules' };
  try {
    const out = (await llm.completeChat([
      { role: 'system', content: ROUTER_PROMPT },
      { role: 'user', content: String(message).slice(0, 500) },
    ], { config, maxTokens: 300 })).trim().toLowerCase();
    const intent = CHOICES.find((c) => out === c || out.includes(c));
    if (!intent || intent === 'general') return { ...rules, router: 'llm' };
    return { intent, label: LABELS[intent], secondary: [], scores: rules.scores, router: 'llm' };
  } catch {
    return { ...rules, router: 'rules' };
  }
}

module.exports = { routeIntent, ROUTER_PROMPT };
