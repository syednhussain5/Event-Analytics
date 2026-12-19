const db = require('../config/database');
const analytics = require('../services/analyticsService');
const { mlGet } = require('../services/mlClient');

// Confirms the event belongs to the logged-in organizer.
async function ownsEvent(eventId, organizerId) {
  const { rows } = await db.query('SELECT id, title FROM events WHERE id = $1 AND organizer_id = $2', [eventId, organizerId]);
  return rows[0] || null;
}

exports.getHealth = async (req, res) => {
  try {
    const health = await analytics.getEventHealth(req.user.id);
    res.json(health);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

exports.getAlerts = async (req, res) => {
  try {
    const health = await analytics.getEventHealth(req.user.id);
    res.json({ alerts: analytics.buildAlerts(health) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

// View -> registration funnel plus daily registrations for one event.
exports.getFunnel = async (req, res) => {
  try {
    const event = await ownsEvent(req.params.id, req.user.id);
    if (!event) return res.status(404).json({ error: 'Event not found or unauthorized' });

    const { rows: [f] } = await db.query(
      `SELECT
         (SELECT COUNT(*) FROM activity_logs WHERE event_id = $1 AND action_type = 'view')::int AS views,
         (SELECT COUNT(*) FROM participants WHERE event_id = $1)::int AS registrations`,
      [req.params.id]
    );
    const { rows: daily } = await db.query(
      `SELECT TO_CHAR(DATE(registered_at), 'YYYY-MM-DD') AS date, COUNT(*)::int AS registrations
       FROM participants WHERE event_id = $1
       GROUP BY DATE(registered_at) ORDER BY 1`,
      [req.params.id]
    );
    res.json({
      eventId: Number(req.params.id),
      stages: [
        { stage: 'Views', value: f.views },
        { stage: 'Registrations', value: f.registrations },
      ],
      conversionRate: f.views ? analytics.round((f.registrations / f.views) * 100) : 0,
      dailyRegistrations: daily,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

// Participant list as a CSV download.
exports.exportParticipants = async (req, res) => {
  try {
    const event = await ownsEvent(req.params.id, req.user.id);
    if (!event) return res.status(404).json({ error: 'Event not found or unauthorized' });

    const { rows } = await db.query(
      'SELECT name, email, age, registered_at FROM participants WHERE event_id = $1 ORDER BY registered_at',
      [req.params.id]
    );
    const escape = (v) => {
      const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
      // Quote fields and neutralise spreadsheet formulas (CSV injection)
      const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csv = ['name,email,age,registered_at', ...rows.map((r) => [r.name, r.email, r.age, r.registered_at].map(escape).join(','))].join('\n');
    const filename = `${event.title.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}_participants.csv`;
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

// ML registration forecast, proxied through the backend for auth.
exports.getForecast = async (req, res) => {
  try {
    const event = await ownsEvent(req.params.id, req.user.id);
    if (!event) return res.status(404).json({ error: 'Event not found or unauthorized' });
    res.json(await mlGet(`/forecast/${req.params.id}`, 8000));
  } catch (error) {
    console.error(error.message);
    res.status(502).json({ error: 'ML service unavailable' });
  }
};

// Existing ML recommendations for the logged-in organizer (no organizer id in the URL).
exports.getRecommendations = async (req, res) => {
  try {
    res.json(await mlGet(`/recommendations/${req.user.id}`, 8000));
  } catch (error) {
    console.error(error.message);
    res.status(502).json({ error: 'ML service unavailable' });
  }
};

exports.getAnomalies = async (req, res) => {
  try {
    res.json(await mlGet(`/anomalies/${req.user.id}`, 8000));
  } catch (error) {
    console.error(error.message);
    res.status(502).json({ error: 'ML service unavailable' });
  }
};
