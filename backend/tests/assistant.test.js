// Unit tests for the add-on logic. Run: npm test (no database needed).
const test = require('node:test');
const assert = require('node:assert');
const { detectIntent, findMentionedEvent } = require('../src/services/assistant/intent');
const { computeBaselines, scoreEvent, buildAlerts } = require('../src/services/analyticsService');
const playbook = require('../src/services/assistant/playbook');
const { resolveConfig } = require('../src/services/assistant/llmClient');
const rateLimit = require('../src/middleware/rateLimit');

const DAY = 864e5;
const now = new Date('2026-12-19T12:00:00');
const ev = (o) => ({ id: 1, title: 'Event', category: 'Technology', description: 'x'.repeat(200), views: 100, registrations: 20, regs_last_7d: 5, start_date: new Date(now - 10 * DAY), created_at: new Date(now - 40 * DAY), ...o });

test('detects situations from natural phrasing', () => {
  const cases = {
    'Registrations for my networking night are really low, what should I do?': 'low_registrations',
    'People open the page but nobody signs up': 'low_conversion',
    'My speaker dropped out last minute': 'crisis',
    'When should I hold my next hackathon?': 'scheduling',
    'Write a LinkedIn post for the AI workshop': 'draft',
    'We are over capacity, too many people registered': 'capacity',
    'How am I doing overall?': 'performance',
    'hello': 'general',
  };
  for (const [msg, expected] of Object.entries(cases)) assert.strictEqual(detectIntent(msg).intent, expected, msg);
});

test('links a message to the right event', () => {
  const events = [
    { id: 1, title: 'Inter-College Hackathon 2027', start_date: new Date(Date.now() + 10 * DAY) },
    { id: 2, title: 'AI & ML Workshop: Build Your First Chatbot', start_date: new Date(Date.now() + 5 * DAY) },
    { id: 3, title: 'Resume Building Workshop', start_date: new Date(Date.now() - 50 * DAY) },
  ];
  assert.strictEqual(findMentionedEvent('the hackathon has few signups', events).event.id, 1);
  assert.strictEqual(findMentionedEvent('promote the AI workshop', events).event.id, 2);
  assert.strictEqual(findMentionedEvent('anything', events, 3).matchedBy, 'selected_in_ui');
  assert.strictEqual(findMentionedEvent('what is the weather', events).event, null);
});

test('health score rewards strong events and flags weak ones', () => {
  const past = [ev({ id: 10 }), ev({ id: 11, views: 140, registrations: 30 })];
  const baselines = computeBaselines(past, now);
  assert.strictEqual(baselines.basedOn, 'past_events');
  const strong = scoreEvent(ev({ id: 2, views: 120, registrations: 30, start_date: new Date(+now + 5 * DAY), created_at: new Date(now - 20 * DAY) }), baselines, now);
  const weak = scoreEvent(ev({ id: 3, views: 4, registrations: 0, regs_last_7d: 0, start_date: new Date(+now + 5 * DAY), created_at: new Date(now - 20 * DAY) }), baselines, now);
  assert.ok(strong.score >= 70, `strong score ${strong.score}`);
  assert.strictEqual(weak.status, 'at_risk');
  assert.strictEqual(weak.bottleneck, 'reach');
  assert.ok(strong.score <= 100 && weak.score >= 0);
});

test('alerts surface events with no views and scheduling clashes', () => {
  const health = {
    baselines: { avgConversion: 20 },
    events: [
      { id: 1, title: 'A', upcoming: true, views: 0, daysLeft: 4, status: 'at_risk', start_date: new Date(+now + 4 * DAY) },
      { id: 2, title: 'B', upcoming: true, views: 50, conversionRate: 20, daysLeft: 5, status: 'healthy', start_date: new Date(+now + 4.5 * DAY) },
    ],
  };
  const types = buildAlerts(health).map((a) => a.type);
  assert.ok(types.includes('no_reach'));
  assert.ok(types.includes('clash'));
});

test('playbook diagnoses a conversion problem with real numbers', () => {
  const focus = { title: 'Cloud Panel', category: 'Career', description: 'short', start_date: new Date(+now + 10 * DAY), daysLeft: 10, views: 120, registrations: 5, conversionRate: 4.2, projectedRegistrations: 12, target: 30, score: 40, registrationsPerDay: 0.5 };
  const ctx = { intent: { intent: 'low_registrations' }, focus, baselines: { avgViews: 100, avgConversion: 18 }, byDay: [], bySlot: [], byLeadTime: [], reachablePastParticipants: 12, upcoming: [focus] };
  const out = playbook.solve(ctx);
  const text = playbook.toMarkdown(out, ctx);
  assert.match(text, /conversion/i);
  assert.match(text, /4\.2%/);
  assert.match(text, /only 5 characters/);
  assert.ok(out.followUps.length > 0);
});

test('LLM provider resolution falls back sensibly', () => {
  assert.strictEqual(resolveConfig({ LLM_PROVIDER: 'none' }).provider, 'none');
  assert.strictEqual(resolveConfig({ GROQ_API_KEY: 'k' }).provider, 'groq');
  assert.strictEqual(resolveConfig({}).provider, 'ollama');
  const custom = resolveConfig({ LLM_PROVIDER: 'custom', LLM_BASE_URL: 'http://x/v1/', LLM_MODEL: 'm' });
  assert.strictEqual(custom.baseUrl, 'http://x/v1');
});

test('rate limiter blocks after the limit', () => {
  const limiter = rateLimit({ windowMs: 1000, max: 2 });
  const req = { user: { id: 1 } };
  let status = 200;
  const res = { setHeader() {}, status(c) { status = c; return { json() {} }; } };
  let passed = 0;
  for (let i = 0; i < 3; i++) limiter(req, res, () => passed++);
  assert.strictEqual(passed, 2);
  assert.strictEqual(status, 429);
});

const { checkNumbers } = require('../src/services/assistant/guardrail');

test('guardrail passes grounded numbers and flags invented ones', () => {
  const snapshot = { focusEvent: { registrations: 3, views: 18, conversionRate: 16.7 }, yourBaselines: { avgViews: 171.8 } };
  const good = checkNumbers('It has 3 registrations from 18 views (16.7%), vs your average of 172 views.', [snapshot]);
  assert.strictEqual(good.grounded, true);
  const bad = checkNumbers('It has 3 registrations; similar events get 450 sign-ups and 37.5% conversion.', [snapshot]);
  assert.deepStrictEqual(bad.unverified.sort(), [37.5, 450]);
});

test('guardrail ignores list markers, placeholders and common advice numbers', () => {
  const r = checkNumbers('1. Post 3 weeks before.\n2. Send a reminder 24 hours before to [987 people].', [{}]);
  assert.strictEqual(r.grounded, true);
});
