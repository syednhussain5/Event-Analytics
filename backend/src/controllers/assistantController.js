const db = require('../config/database');
const { buildContext } = require('../services/assistant/contextBuilder');
const playbook = require('../services/assistant/playbook');
const llm = require('../services/assistant/llmClient');
const { buildMessages } = require('../services/assistant/prompt');
const { checkNumbers } = require('../services/assistant/guardrail');
const { routeIntent } = require('../services/assistant/router');

const MAX_MESSAGE_LENGTH = 2000;
const HISTORY_TURNS = 8;

async function getUserName(userId) {
  const { rows } = await db.query('SELECT name FROM users WHERE id = $1', [userId]);
  return rows[0]?.name || 'Organizer';
}

async function recentHistory(userId) {
  const { rows } = await db.query(
    `SELECT role, content, event_id FROM chat_messages WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
    [userId, HISTORY_TURNS]
  );
  return rows.reverse();
}

/**
 * POST /api/assistant/chat  { message, eventId? }
 * Streams Server-Sent Events when the client sends Accept: text/event-stream,
 * otherwise returns one JSON response.
 *
 * Pipeline: detect intent -> retrieve organizer data -> rule engine findings
 *           -> LLM (grounded) or playbook fallback -> store + return.
 */
exports.chat = async (req, res) => {
  const started = Date.now();
  const message = String(req.body?.message || '').trim();
  const eventId = req.body?.eventId || null;
  if (!message) return res.status(400).json({ error: 'Message is required' });
  if (message.length > MAX_MESSAGE_LENGTH) return res.status(400).json({ error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters)` });

  const wantsStream = (req.headers.accept || '').includes('text/event-stream');
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  if (wantsStream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  }

  try {
    const [organizerName, history] = await Promise.all([getUserName(req.user.id), recentHistory(req.user.id)]);
    const previousEventId = [...history].reverse().find((m) => m.event_id)?.event_id || null;
    const intent = await routeIntent(message);
    const ctx = await buildContext({ organizerId: req.user.id, organizerName, message, eventId, previousEventId, intent });
    const findings = playbook.solve(ctx.raw);
    const fallbackText = playbook.toMarkdown(findings, ctx.raw);

    const meta = {
      intent: ctx.intent.intent,
      intentLabel: ctx.intent.label,
      intentRouter: ctx.intent.router || 'rules',
      focusEvent: ctx.focus ? { id: ctx.focus.id, title: ctx.focus.title, healthScore: ctx.focus.score, status: ctx.focus.status } : null,
      followUps: findings.followUps,
      mlAvailable: ctx.raw.mlAvailable,
    };

    const config = llm.resolveConfig();
    let provider = 'playbook';
    let answer = '';
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });

    if (await llm.isAvailable(config)) {
      provider = config.provider;
      if (wantsStream) send('meta', { ...meta, provider, model: config.model });
      try {
        const messages = buildMessages({ message, snapshot: ctx.snapshot, findings, history });
        answer = await llm.streamChat(messages, {
          config,
          signal: controller.signal,
          onToken: (t) => wantsStream && send('delta', { text: t }),
        });
        if (!answer.trim()) throw new Error('Empty LLM response');
      } catch (err) {
        console.warn(`[assistant] LLM failed, using playbook: ${err.message}`);
        if (config.provider === 'ollama') llm.markUnavailable();
        provider = 'playbook';
        answer = fallbackText;
        if (wantsStream) send('reset', { reason: 'llm_unavailable', provider });
        if (wantsStream) send('delta', { text: answer });
      }
    } else {
      answer = fallbackText;
      if (wantsStream) {
        send('meta', { ...meta, provider });
        // Stream the playbook answer in small pieces for the same typing feel.
        for (const piece of answer.match(/[\s\S]{1,40}/g) || []) send('delta', { text: piece });
      }
    }

    // Guardrail: every number in the answer must come from the data it was given
    const verification = checkNumbers(answer, [
      ctx.snapshot, findings.diagnosis.join(' '), findings.actions.join(' '), findings.draft?.body || '',
      message, history.map((m) => m.content).join(' '),
    ]);
    if (!verification.grounded && provider !== 'playbook') {
      const note = `\n\n_Check before using: I couldn't match ${verification.unverified.join(', ')} to your data._`;
      answer += note;
      if (wantsStream) send('delta', { text: note });
    }

    const latency = Date.now() - started;
    const focusId = ctx.focus?.id || null;
    await db.query('INSERT INTO chat_messages (user_id, role, content, intent, event_id) VALUES ($1, $2, $3, $4, $5)',
      [req.user.id, 'user', message, ctx.intent.intent, focusId]);
    const { rows: [saved] } = await db.query(
      `INSERT INTO chat_messages (user_id, role, content, intent, event_id, provider, latency_ms, numbers_checked, numbers_unverified)
       VALUES ($1, 'assistant', $2, $3, $4, $5, $6, $7, $8) RETURNING id, created_at`,
      [req.user.id, answer, ctx.intent.intent, focusId, provider, latency, verification.checked, verification.unverified.join(',')]
    );

    const result = { id: saved.id, answer, provider, latencyMs: latency, verification, ...meta };
    if (wantsStream) {
      send('done', result);
      return res.end();
    }
    return res.json(result);
  } catch (error) {
    console.error(error);
    if (wantsStream) {
      send('error', { error: 'Assistant failed. Please try again.' });
      return res.end();
    }
    return res.status(500).json({ error: 'Server error' });
  }
};

exports.history = async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT m.id, m.role, m.content, m.intent, m.provider, m.feedback, m.created_at,
              m.numbers_checked, m.numbers_unverified,
              m.event_id, e.title AS event_title
       FROM chat_messages m LEFT JOIN events e ON e.id = m.event_id
       WHERE m.user_id = $1 ORDER BY m.created_at ASC, m.id ASC LIMIT 200`,
      [req.user.id]
    );
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

exports.clearHistory = async (req, res) => {
  try {
    await db.query('DELETE FROM chat_messages WHERE user_id = $1', [req.user.id]);
    res.json({ message: 'Conversation cleared' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

// Thumbs up / down on an answer: the start of an evaluation loop.
exports.feedback = async (req, res) => {
  try {
    const value = Number(req.body?.value);
    if (![1, -1].includes(value)) return res.status(400).json({ error: 'value must be 1 or -1' });
    const { rows } = await db.query(
      `UPDATE chat_messages SET feedback = $1 WHERE id = $2 AND user_id = $3 AND role = 'assistant' RETURNING id, feedback`,
      [value, req.params.id, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Message not found' });
    res.json(rows[0]);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

// Situation-aware starter prompts built from the organizer's alerts.
exports.suggestions = async (req, res) => {
  try {
    const { getEventHealth, buildAlerts } = require('../services/analyticsService');
    const health = await getEventHealth(req.user.id);
    const alerts = buildAlerts(health);
    const prompts = [];
    for (const a of alerts.slice(0, 2)) {
      const ev = health.events.find((e) => e.id === a.eventId);
      if (!ev) continue;
      if (a.type === 'no_reach' || a.type === 'at_risk') prompts.push(`Registrations for "${ev.title}" are low. What should I do?`);
      else if (a.type === 'low_conversion') prompts.push(`People view "${ev.title}" but don't register. Why?`);
      else if (a.type === 'final_week') prompts.push(`Write a last-call message for "${ev.title}"`);
    }
    prompts.push('How am I doing overall?', 'When should I schedule my next event?', 'My speaker dropped out. What do I do?');
    res.json({ prompts: [...new Set(prompts)].slice(0, 5) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

// Which model is answering, for the UI badge.
exports.status = async (req, res) => {
  const config = llm.resolveConfig();
  const available = await llm.isAvailable(config);
  res.json({ provider: available ? config.provider : 'playbook', model: available ? config.model : null, llmConfigured: config.provider !== 'none', llmAvailable: available });
};

// Usage and quality stats for the organizer's assistant conversations.
exports.stats = async (req, res) => {
  try {
    const { rows: [s] } = await db.query(
      `SELECT COUNT(*) FILTER (WHERE role = 'user')::int AS questions,
              COUNT(*) FILTER (WHERE feedback = 1)::int AS helpful,
              COUNT(*) FILTER (WHERE feedback = -1)::int AS not_helpful,
              ROUND(AVG(latency_ms) FILTER (WHERE role = 'assistant'))::int AS avg_latency_ms,
              COUNT(*) FILTER (WHERE role = 'assistant' AND provider <> 'playbook' AND numbers_checked IS NOT NULL)::int AS llm_answers,
              COUNT(*) FILTER (WHERE role = 'assistant' AND provider <> 'playbook' AND numbers_checked IS NOT NULL
                               AND COALESCE(numbers_unverified, '') = '')::int AS llm_answers_grounded
       FROM chat_messages WHERE user_id = $1`,
      [req.user.id]
    );
    const { rows: intents } = await db.query(
      `SELECT intent, COUNT(*)::int AS count FROM chat_messages
       WHERE user_id = $1 AND role = 'user' GROUP BY intent ORDER BY count DESC`,
      [req.user.id]
    );
    res.json({ ...s, intents });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};
