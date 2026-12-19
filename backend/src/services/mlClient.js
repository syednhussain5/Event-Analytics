// Small client for the Flask ML service. The backend calls it on behalf of the
// logged-in organizer, so the browser never has to pass an organizer_id itself.
const ML_URL = process.env.ML_SERVICE_URL || 'http://localhost:5001';

async function mlGet(path, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${ML_URL}${path}`, { signal: controller.signal });
    if (!res.ok) throw new Error(`ML service responded ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Same as mlGet but returns null instead of throwing, for optional context. */
async function mlGetSafe(path, timeoutMs) {
  try {
    return await mlGet(path, timeoutMs);
  } catch {
    return null;
  }
}

module.exports = { mlGet, mlGetSafe, ML_URL };
