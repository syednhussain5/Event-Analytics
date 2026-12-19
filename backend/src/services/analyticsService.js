// Shared, read-only analytics used by the Insights API and the AI assistant.
// It only runs SELECT queries against the existing schema, so the core
// event/auth/analytics features are untouched.
const db = require('../config/database');

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TARGET = 20; // registrations target used when an organizer has no history yet

const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/**
 * Loads every event of an organizer with its funnel numbers in a single query.
 */
async function getOrganizerEvents(organizerId) {
  const { rows } = await db.query(
    `SELECT e.id, e.title, e.description, e.category, e.start_date, e.end_date,
            e.location, e.created_at,
            COALESCE(p.registrations, 0)::int AS registrations,
            COALESCE(a.views, 0)::int AS views,
            COALESCE(a.unique_viewers, 0)::int AS unique_viewers,
            COALESCE(p.regs_last_7d, 0)::int AS regs_last_7d,
            p.avg_age
     FROM events e
     LEFT JOIN (
       SELECT event_id, COUNT(*) AS registrations,
              COUNT(*) FILTER (WHERE registered_at > NOW() - INTERVAL '7 days') AS regs_last_7d,
              ROUND(AVG(age)::numeric, 1)::float AS avg_age
       FROM participants GROUP BY event_id
     ) p ON p.event_id = e.id
     LEFT JOIN (
       SELECT event_id, COUNT(*) FILTER (WHERE action_type = 'view') AS views,
              COUNT(DISTINCT user_id) FILTER (WHERE action_type = 'view') AS unique_viewers
       FROM activity_logs GROUP BY event_id
     ) a ON a.event_id = e.id
     WHERE e.organizer_id = $1
     ORDER BY e.start_date ASC`,
    [organizerId]
  );
  return rows;
}

/**
 * Baselines from the organizer's own history, used to judge every event
 * against "what normal looks like for you" instead of a fixed number.
 */
function computeBaselines(events, now = new Date()) {
  const past = events.filter((e) => new Date(e.start_date) < now);
  const pool = past.length >= 2 ? past : events;
  const n = pool.length || 1;
  const totalViews = pool.reduce((s, e) => s + e.views, 0);
  const totalRegs = pool.reduce((s, e) => s + e.registrations, 0);
  return {
    basedOn: past.length >= 2 ? 'past_events' : 'all_events',
    eventsConsidered: pool.length,
    avgRegistrations: pool.length ? round(totalRegs / n) : DEFAULT_TARGET,
    avgViews: pool.length ? round(totalViews / n) : 0,
    avgConversion: totalViews ? round((totalRegs / totalViews) * 100) : 0,
  };
}

/**
 * Event Health Score (0-100). Three explainable parts:
 *   Reach (40)      - views compared with the organizer's average views
 *   Conversion (30) - view->registration rate compared with the organizer's average
 *   Momentum (30)   - projected final registrations compared with the target
 * Each ratio is capped at 1.5x so one great number can't hide a weak one.
 */
function scoreEvent(event, baselines, now = new Date()) {
  const start = new Date(event.start_date);
  const created = new Date(event.created_at);
  const upcoming = start > now;
  const daysLeft = upcoming ? Math.ceil((start - now) / DAY_MS) : 0;
  const daysLive = Math.max(1, (Math.min(now, start) - created) / DAY_MS);

  const conversion = event.views ? (event.registrations / event.views) * 100 : 0;
  const velocity = event.registrations / daysLive; // registrations per day so far
  const recentVelocity = event.regs_last_7d / 7;
  const pace = upcoming ? Math.max(velocity, recentVelocity) : 0;
  const projected = upcoming ? Math.round(event.registrations + pace * daysLeft) : event.registrations;
  const target = Math.max(5, Math.round(baselines.avgRegistrations || DEFAULT_TARGET));

  const ratio = (value, base) => (base > 0 ? clamp(value / base, 0, 1.5) / 1.5 : value > 0 ? 1 : 0);
  // An event that went live 3 days ago shouldn't be judged against a finished
  // event's lifetime views: scale the expectation by how far along it is.
  const totalWindow = Math.max(1, (start - created) / DAY_MS);
  const progress = upcoming ? clamp(daysLive / totalWindow, 0.15, 1) : 1;
  const reach = ratio(event.views, baselines.avgViews * progress) * 40;
  // Under 10 views a conversion rate is noise (1 sign-up = 10%+), so score it as neutral
  const MIN_VIEWS_FOR_CONVERSION = 10;
  const conv = event.views < MIN_VIEWS_FOR_CONVERSION ? 15 : ratio(conversion, Math.max(baselines.avgConversion, 5)) * 30;
  const momentum = ratio(projected, target) * 30;
  const score = Math.round(reach + conv + momentum);

  let status = 'healthy';
  if (score < 45) status = 'at_risk';
  else if (score < 70) status = 'needs_attention';

  // Main bottleneck. Registrations = views x conversion, so momentum is a
  // consequence of the other two: blame reach or conversion first, and only
  // call it a momentum problem when both of those look fine.
  const parts = { reach: reach / 40 };
  if (event.views >= MIN_VIEWS_FOR_CONVERSION) parts.conversion = conv / 30;
  const [weakest, weakestValue] = Object.entries(parts).sort((a, b) => a[1] - b[1])[0];
  const bottleneck = weakestValue < 0.6 ? weakest : 'momentum';

  return {
    id: event.id,
    title: event.title,
    category: event.category,
    start_date: event.start_date,
    location: event.location,
    upcoming,
    daysLeft,
    views: event.views,
    registrations: event.registrations,
    conversionRate: round(conversion),
    registrationsPerDay: round(pace || velocity, 2),
    progress: Math.round(progress * 100),
    projectedRegistrations: projected,
    target,
    score,
    status,
    bottleneck,
    breakdown: { reach: Math.round(reach), conversion: Math.round(conv), momentum: Math.round(momentum) },
  };
}

async function getEventHealth(organizerId, now = new Date()) {
  const events = await getOrganizerEvents(organizerId);
  const baselines = computeBaselines(events, now);
  const scored = events.map((e) => scoreEvent(e, baselines, now));
  return { baselines, events: scored };
}

/**
 * Smart alerts: situations an organizer should act on now.
 */
function buildAlerts(health) {
  const alerts = [];
  for (const e of health.events) {
    if (!e.upcoming) continue;
    if (e.views === 0) {
      alerts.push({
        severity: 'high', type: 'no_reach', eventId: e.id,
        title: `"${e.title}" has no views yet`,
        message: `It starts in ${e.daysLeft} day(s) and nobody has opened it. Share the event link before anything else.`,
      });
    } else if (e.status === 'at_risk' && e.daysLeft <= 14) {
      alerts.push({
        severity: 'high', type: 'at_risk', eventId: e.id,
        title: `"${e.title}" is at risk`,
        message: `Projected ${e.projectedRegistrations} registrations vs your usual ${e.target}, ${e.daysLeft} day(s) left. Main issue: ${e.bottleneck}.`,
      });
    } else if (e.views >= 20 && e.conversionRate < health.baselines.avgConversion / 2) {
      alerts.push({
        severity: 'medium', type: 'low_conversion', eventId: e.id,
        title: `People view "${e.title}" but don't register`,
        message: `Conversion is ${e.conversionRate}% vs your average ${health.baselines.avgConversion}%. Review the description and registration steps.`,
      });
    } else if (e.status === 'needs_attention' && e.daysLeft <= 7) {
      alerts.push({
        severity: 'medium', type: 'final_week', eventId: e.id,
        title: `Final week for "${e.title}"`,
        message: `Projected ${e.projectedRegistrations}/${e.target}. A reminder or last-call push now has the most effect.`,
      });
    }
  }

  // Scheduling clashes: two of the organizer's upcoming events within 2 days
  const upcoming = health.events.filter((e) => e.upcoming).sort((a, b) => new Date(a.start_date) - new Date(b.start_date));
  for (let i = 1; i < upcoming.length; i++) {
    const gap = Math.abs(new Date(upcoming[i].start_date) - new Date(upcoming[i - 1].start_date)) / DAY_MS;
    if (gap < 2) {
      alerts.push({
        severity: 'low', type: 'clash', eventId: upcoming[i].id,
        title: 'Events close together',
        message: `"${upcoming[i - 1].title}" and "${upcoming[i].title}" are less than 2 days apart and may compete for the same audience.`,
      });
    }
  }
  const order = { high: 0, medium: 1, low: 2 };
  return alerts.sort((a, b) => order[a.severity] - order[b.severity]);
}

module.exports = {
  getOrganizerEvents,
  computeBaselines,
  scoreEvent,
  getEventHealth,
  buildAlerts,
  round,
};
