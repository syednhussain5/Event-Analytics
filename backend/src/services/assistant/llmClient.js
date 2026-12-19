// Provider-agnostic LLM client. Every supported provider speaks the
// OpenAI-compatible /chat/completions API, so one implementation covers
// Groq, OpenAI, Gemini, OpenRouter, and local models through Ollama or LM Studio.

const PRESETS = {
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', keyEnv: 'GROQ_API_KEY' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', keyEnv: 'OPENAI_API_KEY' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', keyEnv: 'GEMINI_API_KEY' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-oss-120b', keyEnv: 'OPENROUTER_API_KEY' },
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'llama3.2', keyEnv: null },
};

function resolveConfig(env = process.env) {
  let provider = (env.LLM_PROVIDER || 'auto').toLowerCase();
  if (provider === 'auto') {
    // Pick the first provider that has a key; otherwise try a local Ollama.
    provider = ['groq', 'openai', 'gemini', 'openrouter'].find((p) => env[PRESETS[p].keyEnv]) || (env.LLM_API_KEY ? 'groq' : 'ollama');
  }
  if (provider === 'none' || provider === 'playbook') return { provider: 'none' };
  // Recommended: Groq (free tier, very fast) with openai/gpt-oss-120b.
  const preset = PRESETS[provider] || { baseUrl: env.LLM_BASE_URL, model: env.LLM_MODEL, keyEnv: null };
  return {
    provider,
    baseUrl: (env.LLM_BASE_URL || preset.baseUrl || '').replace(/\/$/, ''),
    model: env.LLM_MODEL || preset.model,
    apiKey: env.LLM_API_KEY || (preset.keyEnv ? env[preset.keyEnv] : '') || '',
    timeoutMs: Number(env.LLM_TIMEOUT_MS || 30000),
    temperature: Number(env.LLM_TEMPERATURE || 0.3),
  };
}

// Cache "is the provider reachable?" so an offline local model doesn't slow every request.
let health = { ok: null, checkedAt: 0 };

async function isAvailable(config = resolveConfig()) {
  if (config.provider === 'none' || !config.baseUrl) return false;
  if (config.provider !== 'ollama' && !config.apiKey) return false;
  if (Date.now() - health.checkedAt < 60_000 && health.ok !== null) return health.ok;
  if (config.provider === 'ollama') {
    try {
      const res = await fetch(`${config.baseUrl}/models`, { signal: AbortSignal.timeout(1500) });
      health = { ok: res.ok, checkedAt: Date.now() };
    } catch {
      health = { ok: false, checkedAt: Date.now() };
    }
    return health.ok;
  }
  return true; // hosted providers: assume up, failures fall back per request
}

function markUnavailable() {
  health = { ok: false, checkedAt: Date.now() };
}

/**
 * Streams a chat completion. Calls onToken(text) for each chunk and resolves
 * with the full text. Throws on HTTP or network errors so callers can fall back.
 */
async function streamChat(messages, { onToken = () => {}, config = resolveConfig(), signal } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  const timeout = AbortSignal.timeout(config.timeoutMs);
  const body = { model: config.model, messages, temperature: config.temperature, stream: true, max_tokens: 2048 };
  // gpt-oss models reason before answering: keep that short (faster, cheaper)
  // and keep the reasoning text out of the stream.
  const extras = /gpt-oss/.test(config.model || '') && config.provider === 'groq'
    ? { reasoning_effort: process.env.LLM_REASONING_EFFORT || 'low', include_reasoning: false }
    : {};
  const send = (payload) => fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  let res = await send({ ...body, ...extras });
  // If a provider rejects an optional setting, retry once with the plain request
  if (res.status === 400 && Object.keys(extras).length) res = await send(body);
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new Error(`LLM ${config.provider} HTTP ${res.status}: ${detail.slice(0, 200)}`);
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const data = trimmed.slice(5).trim();
      if (data === '[DONE]') return full;
      try {
        const token = JSON.parse(data).choices?.[0]?.delta?.content;
        if (token) {
          full += token;
          onToken(token);
        }
      } catch {
        // ignore keep-alive or partial lines
      }
    }
  }
  return full;
}

/** Non-streaming call for short tasks such as classification. */
async function completeChat(messages, { config = resolveConfig(), maxTokens = 300, timeoutMs = 6000 } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  const body = { model: config.model, messages, temperature: 0, max_tokens: maxTokens };
  const extras = /gpt-oss/.test(config.model || '') && config.provider === 'groq' ? { reasoning_effort: 'low', include_reasoning: false } : {};
  const send = (payload) => fetch(`${config.baseUrl}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs) });
  let res = await send({ ...body, ...extras });
  if (res.status === 400 && Object.keys(extras).length) res = await send(body);
  if (!res.ok) throw new Error(`LLM ${config.provider} HTTP ${res.status}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '';
}

module.exports = { resolveConfig, isAvailable, markUnavailable, streamChat, completeChat, PRESETS };
