// Lightweight, explainable intent detection for organizer "situations".
// Keyword scoring keeps it fast, free and testable; the LLM handles nuance later.

const INTENTS = {
  draft: ['write ', 'draft', 'compose', 'rewrite', 'create a post', 'make a post', 'prepare a message', 'prepare an email'],
  low_registrations: ['low registration', 'registrations are low', 'not many', 'few people', 'nobody', 'no one', 'sign up', 'signup', 'signups', 'not registering', 'low turnout', 'poor response', 'less people', 'fewer people', 'not enough people', 'empty', 'registrations low', 'low response', 'boost registration', 'more registrations', 'increase registration'],
  low_conversion: ['views but', 'viewing but', 'not converting', 'conversion', 'drop off', 'drop-off', 'see it but', 'open it but', 'visit but'],
  promotion: ['promote', 'promotion', 'marketing', 'advertis', 'spread the word', 'publicity', 'social media', 'instagram', 'linkedin', 'whatsapp', 'visibility', 'get the word out', 'reach more'],
  scheduling: ['when should', 'best day', 'best time', 'schedule', 'what date', 'which date', 'timing', 'reschedule', 'weekend', 'weekday', 'what time', 'which day'],
  audience: ['audience', 'demographic', 'target', 'who attends', 'who should', 'age group', 'students', 'professionals'],
  new_event: ['new event', 'plan an event', 'next event', 'planning an event', 'organize', 'organise', 'event idea', 'what kind of event', 'what category', 'host an event', 'start an event'],
  crisis: ['cancel', 'postpone', 'speaker', 'dropped out', 'backed out', 'rain', 'weather', 'venue', 'emergency', 'last minute', 'last-minute', 'went wrong', 'not available', 'sponsor pulled', 'power cut', 'technical issue'],
  capacity: ['too many', 'overbook', 'capacity', 'waitlist', 'wait list', 'sold out', 'seat limit', 'more people than', 'over capacity', 'running out of seats'],
  performance: ['how am i doing', 'performance', 'summary', 'overview', 'compare', 'best event', 'worst event', 'report', 'stats', 'how did', 'how are my events', 'analy', 'trend', 'insight'],
  no_show: ['no-show', 'no show', "didn't show", 'didnt show', 'attendance', 'turn up', "didn't come", 'not attend', 'drop out on the day', 'show up'],
};

// Patterns catch phrasings keyword lists miss ("registrations are really low").
const PATTERNS = {
  low_registrations: [/\b(only|just)\s+\d+\s+(people|person|registrations?|sign-?ups?|attendees|participants)\b/, /\b(hardly|barely)\s+(any(one|body)?|people)\b/, /\b(registration|signup|sign-up|sign up|turnout|attendee|participant|people|response)s?\b[^.?!]{0,60}\b(low|less|few|poor|down|slow|bad|dropping|not enough)\b/, /\b(low|few|poor|slow|less)\b[^.?!]{0,20}\b(registration|signup|turnout|response)s?\b/, /\bno(body| one)\b[^.?!]{0,20}\b(register|sign|join|com)/],
  low_conversion: [/\b(view|open|visit|see|click)\w*\b[^.?!]{0,40}\bbut\b[^.?!]{0,40}\b(not|don'?t|nobody|no one|few)\b/],
  scheduling: [/\bwhen\b[^.?!]{0,30}\b(hold|host|run|schedule|conduct|organi[sz]e)\b/],
  crisis: [/\b(dropped|backed|pulled)\s+out\b/, /\bcan'?t (make it|come|attend)\b/],
};

const LABELS = {
  low_registrations: 'Low registrations',
  low_conversion: 'Views not converting',
  promotion: 'Promotion & reach',
  scheduling: 'Scheduling',
  audience: 'Audience targeting',
  new_event: 'Planning a new event',
  crisis: 'Something went wrong',
  capacity: 'Capacity & demand',
  performance: 'Performance review',
  no_show: 'No-shows & attendance',
  draft: 'Writing a message',
  general: 'General question',
};

function detectIntent(message) {
  const text = ` ${String(message || '').toLowerCase()} `;
  const scores = {};
  for (const [intent, keywords] of Object.entries(INTENTS)) {
    // Multi-word phrases are stronger evidence than single words
    let score = keywords.reduce((s, k) => (text.includes(k) ? s + (k.includes(' ') ? 2 : 1) : s), 0);
    // "views but no sign-ups" is more specific than "low sign-ups", so it weighs more
    score += (PATTERNS[intent] || []).filter((re) => re.test(text)).length * (intent === 'low_conversion' ? 5 : 3);
    // Writing requests win: "write a post to promote X" is a draft, not advice.
    if (score > 0) scores[intent] = intent === 'draft' ? score + 3 : score;
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const intent = ranked.length ? ranked[0][0] : 'general';
  return {
    intent,
    label: LABELS[intent],
    secondary: ranked.slice(1, 3).map(([i]) => i),
    scores,
  };
}

const STOP = new Set(['the', 'and', 'for', 'with', 'event', 'events', 'my', 'our', 'your', 'a', 'an', 'of', 'to', 'in', 'on', 'at', 'is', 'it', 'me', 'we', 'us', 'am', 'be', 'do', 'go', 'so', 'up', 'or', 'by', 'as', 'if', 'no', 'are', 'was', 'how', 'what', 'why', 'can', 'this', 'that', 'write', 'post', 'about', '2024', '2025', '2026', '2027']);
const tokens = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((t) => t.length >= 2 && !STOP.has(t));

/**
 * Finds which of the organizer's events the message is about.
 * Order: explicit eventId from the UI > exact title > word overlap > "next/upcoming event".
 */
function findMentionedEvent(message, events, explicitId) {
  if (explicitId) {
    const byId = events.find((e) => String(e.id) === String(explicitId));
    if (byId) return { event: byId, matchedBy: 'selected_in_ui' };
  }
  const text = String(message || '').toLowerCase();
  const exact = events.find((e) => e.title && text.includes(e.title.toLowerCase()));
  if (exact) return { event: exact, matchedBy: 'title' };

  const msgTokens = new Set(tokens(message));
  let best = null;
  for (const e of events) {
    const t = tokens(e.title);
    if (!t.length) continue;
    const overlap = t.filter((w) => msgTokens.has(w)).length;
    const ratio = overlap / t.length;
    if ((overlap >= 2 || ratio >= 0.6) && (!best || ratio > best.ratio)) best = { event: e, ratio };
  }
  if (best) return { event: best.event, matchedBy: 'keywords' };

  // One distinctive word ("the hackathon", "the AI workshop") that matches
  // exactly one upcoming event is enough.
  const now = new Date();
  const upcomingEvents = events.filter((e) => new Date(e.start_date) > now);
  const hits = upcomingEvents.filter((e) => tokens(e.title).some((w) => msgTokens.has(w)));
  if (hits.length === 1) return { event: hits[0], matchedBy: 'keywords' };
  if (hits.length > 1) {
    const scored = hits.map((e) => ({ e, n: tokens(e.title).filter((w) => msgTokens.has(w)).length })).sort((a, b) => b.n - a.n);
    if (scored[0].n > scored[1].n) return { event: scored[0].e, matchedBy: 'keywords' };
  }

  if (/\b(next|upcoming|coming)\b/.test(text)) {
    const next = events.filter((e) => new Date(e.start_date) > now).sort((a, b) => new Date(a.start_date) - new Date(b.start_date))[0];
    if (next) return { event: next, matchedBy: 'next_upcoming' };
  }
  return { event: null, matchedBy: null };
}

module.exports = { detectIntent, findMentionedEvent, LABELS };
