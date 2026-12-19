// Builds the "situation snapshot": a compact, factual JSON view of the
// organizer's data that grounds every assistant answer (retrieval step of RAG).
const db = require('../../config/database');
const analytics = require('../analyticsService');
const { mlGetSafe } = require('../mlClient');
const { detectIntent, findMentionedEvent } = require('./intent');

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const slotOf = (d) => {
  const h = new Date(d).getHours();
  if (h >= 6 && h < 12) return 'Morning';
  if (h >= 12 && h < 17) return 'Afternoon';
  if (h >= 17 && h < 21) return 'Evening';
  return 'Night';
};

// Average registrations grouped by a key, ignoring groups with no events.
function groupAverage(events, keyFn) {
  const groups = {};
  for (const e of events) {
    const k = keyFn(e);
    groups[k] = groups[k] || { events: 0, registrations: 0, views: 0 };
    groups[k].events += 1;
    groups[k].registrations += e.registrations;
    groups[k].views += e.views;
  }
  return Object.entries(groups)
    .map(([key, g]) => ({
      key,
      events: g.events,
      avgRegistrations: analytics.round(g.registrations / g.events),
      avgViews: analytics.round(g.views / g.events),
      conversionRate: g.views ? analytics.round((g.registrations / g.views) * 100) : 0,
    }))
    .sort((a, b) => b.avgRegistrations - a.avgRegistrations);
}

async function getAgeGroups(organizerId, eventId) {
  const { rows } = await db.query(
    `SELECT CASE WHEN p.age IS NULL THEN 'Unknown'
                 WHEN p.age < 20 THEN 'Under 20'
                 WHEN p.age <= 25 THEN '20-25'
                 WHEN p.age <= 30 THEN '26-30'
                 ELSE 'Over 30' END AS age_group,
            COUNT(*)::int AS count
     FROM participants p JOIN events e ON e.id = p.event_id
     WHERE e.organizer_id = $1 AND ($2::int IS NULL OR e.id = $2)
     GROUP BY age_group ORDER BY count DESC`,
    [organizerId, eventId || null]
  );
  return rows;
}

// Past participants of the same category: a warm audience to invite again.
async function getReachablePastParticipants(organizerId, category, excludeEventId) {
  const { rows: [r] } = await db.query(
    `SELECT COUNT(DISTINCT LOWER(p.email))::int AS count
     FROM participants p JOIN events e ON e.id = p.event_id
     WHERE e.organizer_id = $1 AND e.start_date < NOW()
       AND ($2::text IS NULL OR e.category = $2) AND e.id <> $3
       AND LOWER(p.email) NOT IN (SELECT LOWER(email) FROM participants WHERE event_id = $3)`,
    [organizerId, category || null, excludeEventId || 0]
  );
  return r.count;
}

async function getRegistrationTrend(organizerId) {
  const { rows: [r] } = await db.query(
    `SELECT COUNT(*) FILTER (WHERE p.registered_at > NOW() - INTERVAL '30 days')::int AS last_30d,
            COUNT(*) FILTER (WHERE p.registered_at <= NOW() - INTERVAL '30 days'
                               AND p.registered_at > NOW() - INTERVAL '60 days')::int AS prev_30d
     FROM participants p JOIN events e ON e.id = p.event_id WHERE e.organizer_id = $1`,
    [organizerId]
  );
  return r;
}

function summariseMl(recs) {
  if (!recs) return null;
  const out = {};
  for (const [k, v] of Object.entries(recs)) {
    if (v && v.recommendation) out[k] = { recommendation: v.recommendation, details: v.details, confidence: v.confidence };
  }
  return out;
}

const pick = (e) => e && ({
  id: e.id, title: e.title, category: e.category,
  date: new Date(e.start_date).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }),
  daysLeft: e.daysLeft, views: e.views, registrations: e.registrations,
  conversionRate: e.conversionRate, projectedRegistrations: e.projectedRegistrations,
  target: e.target, healthScore: e.score, status: e.status, bottleneck: e.bottleneck,
});

/**
 * @returns {{intent, focus, snapshot, raw}} snapshot is sent to the LLM; raw is used by the playbook.
 */
async function buildContext({ organizerId, organizerName, message, eventId, previousEventId, intent: routedIntent }) {
  const now = new Date();
  const events = await analytics.getOrganizerEvents(organizerId);
  const baselines = analytics.computeBaselines(events, now);
  const scored = events.map((e) => ({ ...analytics.scoreEvent(e, baselines, now), description: e.description, created_at: e.created_at, avg_age: e.avg_age }));
  const health = { baselines, events: scored };
  const alerts = analytics.buildAlerts(health);

  const intent = routedIntent || detectIntent(message);
  const mention = findMentionedEvent(message, scored, eventId);

  // If the situation is about one event but none was named, focus on the
  // upcoming event that needs help most (lowest health score).
  let focus = mention.event;
  let focusReason = mention.matchedBy;
  // Follow-ups like "write a reminder for this event" refer to the event the
  // conversation was already about (short-term conversational memory).
  if (!focus && previousEventId && /\b(this|that|the same|same)\s+event\b|\b(it|its)\b/i.test(message)) {
    focus = scored.find((e) => e.id === previousEventId) || null;
    if (focus) focusReason = 'conversation';
  }
  // "my next event" while planning means a new event, not the next existing one
  if (focusReason === 'next_upcoming' && ['scheduling', 'new_event', 'performance', 'general'].includes(intent.intent)) {
    focus = null;
    focusReason = null;
  }
  const eventIntents = ['draft', 'low_registrations', 'low_conversion', 'promotion', 'crisis', 'capacity', 'no_show'];
  // For emergencies and day-of issues the soonest event is the likely one.
  if (!focus && eventIntents.includes(intent.intent)) {
    const upcomingEvents = scored.filter((e) => e.upcoming);
    const useNext = ['crisis', 'no_show', 'capacity'].includes(intent.intent);
    const candidate = useNext
      ? [...upcomingEvents].sort((a, b) => a.daysLeft - b.daysLeft)[0]
      : [...upcomingEvents].sort((a, b) => a.score - b.score)[0];
    if (candidate) {
      focus = candidate;
      focusReason = useNext ? 'next_upcoming' : 'weakest_upcoming';
    }
  }

  const past = scored.filter((e) => !e.upcoming);
  const upcoming = scored.filter((e) => e.upcoming).sort((a, b) => a.daysLeft - b.daysLeft);
  const byDay = groupAverage(past.length ? past : scored, (e) => DAYS[new Date(e.start_date).getDay()]);
  const bySlot = groupAverage(past.length ? past : scored, (e) => slotOf(e.start_date));
  const byCategory = groupAverage(past.length ? past : scored, (e) => e.category || 'General');
  const byLeadTime = groupAverage(past.length ? past : scored, (e) =>
    (new Date(e.start_date) - new Date(e.created_at)) / 864e5 >= 21 ? 'Published 3+ weeks ahead' : 'Published under 3 weeks ahead');

  const [mlRecs, ageGroups, focusAges, reachable, trend, forecast] = await Promise.all([
    mlGetSafe(`/recommendations/${organizerId}`, 3000),
    getAgeGroups(organizerId),
    focus ? getAgeGroups(organizerId, focus.id) : Promise.resolve(null),
    focus ? getReachablePastParticipants(organizerId, focus.category, focus.id) : getReachablePastParticipants(organizerId, null, 0),
    getRegistrationTrend(organizerId),
    focus && focus.upcoming ? mlGetSafe(`/forecast/${focus.id}`, 3000) : Promise.resolve(null),
  ]);

  const raw = {
    now, organizerName, message, intent, focus, focusReason, baselines, alerts,
    past, upcoming, byDay, bySlot, byCategory, byLeadTime,
    ageGroups, focusAges, reachablePastParticipants: reachable, trend, forecast,
    ml: summariseMl(mlRecs), mlAvailable: Boolean(mlRecs),
    totals: {
      events: scored.length,
      upcoming: upcoming.length,
      past: past.length,
      registrations: scored.reduce((s, e) => s + e.registrations, 0),
      views: scored.reduce((s, e) => s + e.views, 0),
    },
  };

  const snapshot = {
    today: now.toISOString().slice(0, 10),
    organizer: organizerName,
    detectedSituation: intent.label,
    totals: raw.totals,
    yourBaselines: baselines,
    registrationTrend: { last30Days: trend.last_30d, previous30Days: trend.prev_30d },
    focusEvent: focus ? {
      ...pick(focus),
      whyThisEvent: focusReason,
      descriptionLength: (focus.description || '').length,
      description: (focus.description || '').slice(0, 400),
      ageGroups: focusAges,
      forecast: forecast && !forecast.error ? {
        predictedFinal: forecast.predicted_final, low: forecast.interval?.low, high: forecast.interval?.high, method: forecast.method,
      } : null,
    } : null,
    pastParticipantsYouCanReinvite: reachable,
    upcomingEvents: upcoming.slice(0, 6).map(pick),
    bestPastEvents: [...past].sort((a, b) => b.registrations - a.registrations).slice(0, 3).map(pick),
    weakestPastEvents: [...past].sort((a, b) => a.registrations - b.registrations).slice(0, 3).map(pick),
    performanceByDay: byDay,
    performanceByTimeSlot: bySlot,
    performanceByCategory: byCategory,
    performanceByLeadTime: byLeadTime,
    audienceAgeGroups: ageGroups,
    mlRecommendations: raw.ml,
    activeAlerts: alerts.slice(0, 5).map((a) => a.title + ' - ' + a.message),
  };

  return { intent, focus, focusReason, snapshot, raw };
}

module.exports = { buildContext, groupAverage, slotOf, DAYS };
