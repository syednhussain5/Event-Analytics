// Minimal in-memory rate limiter (per user, sliding window). No extra dependency.
// For multiple backend instances, swap the Map for Redis.
function rateLimit({ windowMs = 60_000, max = 20, keyFn = (req) => req.user?.id || req.ip } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const key = keyFn(req);
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      const retryAfter = Math.ceil((windowMs - (now - recent[0])) / 1000);
      res.setHeader('Retry-After', retryAfter);
      return res.status(429).json({ error: `Too many requests. Try again in ${retryAfter}s.` });
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

module.exports = rateLimit;
