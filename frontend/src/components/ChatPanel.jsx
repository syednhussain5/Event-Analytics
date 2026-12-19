import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { api, streamChat } from '../api';

const PROVIDER_LABEL = { playbook: 'Rule engine (offline)', groq: 'Groq', openai: 'OpenAI', gemini: 'Gemini', ollama: 'Ollama (local)', openrouter: 'OpenRouter' };

export default function ChatPanel({ eventId, initialQuestion, compact = false }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [status, setStatus] = useState(null);
  const listRef = useRef(null);
  const asked = useRef(false);

  // Load history first, then ask the pre-filled question, so the history
  // response can't overwrite a message that is already streaming.
  useEffect(() => {
    let cancelled = false;
    api('/assistant/suggestions').then((d) => !cancelled && setSuggestions(d.prompts)).catch(() => {});
    api('/assistant/status').then((d) => !cancelled && setStatus(d)).catch(() => {});
    api('/assistant/history')
      .then((rows) => {
        if (cancelled) return;
        const restored = rows.map((r) => ({
          ...r,
          followUps: [],
          verification: r.numbers_checked == null ? null : {
            checked: r.numbers_checked,
            unverified: r.numbers_unverified ? r.numbers_unverified.split(',') : [],
            grounded: !r.numbers_unverified,
          },
        }));
        setMessages((m) => [...restored, ...m]);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled && initialQuestion && !asked.current) {
          asked.current = true;
          send(initialQuestion);
        }
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages]);

  async function send(text) {
    const message = (text ?? input).trim();
    if (!message || busy) return;
    setInput('');
    setError('');
    setBusy(true);
    const pendingId = `pending-${Date.now()}`;
    setMessages((m) => [...m, { id: `u-${Date.now()}`, role: 'user', content: message }, { id: pendingId, role: 'assistant', content: '', pending: true }]);
    const patch = (fn) => setMessages((m) => m.map((x) => (x.id === pendingId ? { ...x, ...fn(x) } : x)));
    try {
      await streamChat({ message, eventId }, {
        meta: (d) => patch(() => ({ meta: d })),
        delta: (d) => patch((x) => ({ content: x.content + d.text })),
        reset: () => patch(() => ({ content: '' })),
        done: (d) => patch(() => ({ id: d.id, content: d.answer, pending: false, provider: d.provider, followUps: d.followUps, latencyMs: d.latencyMs, verification: d.verification, meta: d })),
        error: (d) => { throw new Error(d.error); },
      });
    } catch (e) {
      setError(e.message);
      setMessages((m) => m.filter((x) => x.id !== pendingId || x.content));
    } finally {
      setBusy(false);
    }
  }

  async function rate(id, value) {
    setMessages((m) => m.map((x) => (x.id === id ? { ...x, feedback: value } : x)));
    try { await api(`/assistant/messages/${id}/feedback`, { method: 'POST', body: { value } }); } catch { /* keep UI optimistic */ }
  }

  async function clear() {
    await api('/assistant/history', { method: 'DELETE' });
    setMessages([]);
  }

  const last = messages[messages.length - 1];
  return (
    <div className={compact ? 'chat compact' : 'chat'}>
      <div className="chat-status">
        <span className={status?.llmAvailable ? 'pill live' : 'pill'}>
          {status ? (status.llmAvailable ? `${PROVIDER_LABEL[status.provider] || status.provider} · ${status.model}` : PROVIDER_LABEL.playbook) : 'Connecting'}
        </span>
        {messages.length > 0 && <button className="link-btn" onClick={clear}>Clear conversation</button>}
      </div>

      <div className="chat-list" ref={listRef}>
        {messages.length === 0 && (
          <div className="chat-empty">
            <h3>Describe what's happening with your events</h3>
            <p>Copilot reads your registrations, views, health scores and forecasts, then suggests what to do next.</p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            {m.role === 'assistant' && m.meta?.focusEvent && (
              <div className="msg-context">
                {m.meta.intentLabel} · about <strong>{m.meta.focusEvent.title}</strong>
              </div>
            )}
            <div className="msg-body">
              {m.role === 'assistant' ? <Markdown>{m.content || '…'}</Markdown> : m.content}
              {m.pending && <span className="cursor" aria-hidden="true" />}
            </div>
            {m.role === 'assistant' && !m.pending && typeof m.id === 'number' && (
              <div className="msg-actions">
                <button className={m.feedback === 1 ? 'fb on' : 'fb'} onClick={() => rate(m.id, 1)} aria-label="Helpful">Helpful</button>
                <button className={m.feedback === -1 ? 'fb on' : 'fb'} onClick={() => rate(m.id, -1)} aria-label="Not helpful">Not helpful</button>
                <button className="fb" onClick={() => navigator.clipboard?.writeText(m.content)}>Copy</button>
                {m.provider && m.provider !== 'playbook' && m.verification && m.verification.checked > 0 && (
                  <span className={m.verification.grounded ? 'verify ok' : 'verify warn'} title="Every number in the answer is checked against your event data">
                    {m.verification.grounded ? `All ${m.verification.checked} numbers match your data` : `Couldn't verify: ${m.verification.unverified.join(', ')}`}
                  </span>
                )}
                {m.provider && <span className="msg-src">{PROVIDER_LABEL[m.provider] || m.provider}{m.latencyMs ? ` · ${(m.latencyMs / 1000).toFixed(1)}s` : ''}</span>}
              </div>
            )}
          </div>
        ))}
      </div>

      {error && <div className="chat-error">{error}</div>}

      <div className="chips">
        {(last?.role === 'assistant' && last.followUps?.length ? last.followUps : suggestions).map((s) => (
          <button key={s} className="chip" onClick={() => send(s)} disabled={busy}>{s}</button>
        ))}
      </div>

      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder={eventId ? 'Ask about this event, e.g. "why are registrations slow?"' : 'e.g. "My hackathon has only 3 sign-ups and it\'s in 2 weeks"'}
          rows={2}
          maxLength={2000}
          aria-label="Message Copilot"
        />
        <button className="btn primary" disabled={busy || !input.trim()}>{busy ? 'Thinking' : 'Send'}</button>
      </form>
    </div>
  );
}
