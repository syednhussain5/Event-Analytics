// Thin API client. The JWT from login is kept in localStorage and sent on every call.
const TOKEN_KEY = 'eventflow_token';

export const auth = {
  get token() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set(token) { try { localStorage.setItem(TOKEN_KEY, token); } catch { /* storage unavailable */ } },
  clear() { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem('eventflow_user'); } catch { /* ignore */ } },
};

export async function api(path, { method = 'GET', body, raw = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  const res = await fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401 && !path.startsWith('/auth')) {
    auth.clear();
    window.location.assign('/login');
    throw new Error('Session expired. Log in again.');
  }
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// Downloads a file from an authenticated endpoint (e.g. the participants CSV).
export async function download(path, filename) {
  const res = await api(path, { raw: true });
  if (!res.ok) throw new Error('Download failed');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Streams an assistant answer over Server-Sent Events (fetch + ReadableStream,
 * because EventSource can't send a POST body or an Authorization header).
 */
export async function streamChat({ message, eventId }, handlers) {
  const res = await fetch('/api/assistant/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${auth.token}` },
    body: JSON.stringify({ message, eventId }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Assistant unavailable (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop();
    for (const block of events) {
      const type = block.match(/^event: (.+)$/m)?.[1];
      const data = block.match(/^data: (.+)$/m)?.[1];
      if (!type || !data) continue;
      handlers[type]?.(JSON.parse(data));
    }
  }
}

export const fmt = {
  date: (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
  dateTime: (d) => new Date(d).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }),
  day: (d) => new Date(d).getDate(),
  month: (d) => new Date(d).toLocaleDateString('en-IN', { month: 'short' }),
  weekday: (d) => new Date(d).toLocaleDateString('en-IN', { weekday: 'short' }),
  num: (n) => Number(n || 0).toLocaleString('en-IN'),
};
