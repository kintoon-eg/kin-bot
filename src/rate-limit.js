// Hard per-user limits. A fifty-person group must not be able to turn the bot
// into a spam cannon, because that is what gets a linked number banned fastest.

export function createRateLimiter({ windowMs, max, dailyMax, now = () => Date.now() }) {
  const recent = new Map(); // id -> timestamps inside the window
  const daily = new Map(); // id -> { day, count }
  const notified = new Map(); // id -> timestamp of the last "you are limited" reply

  function dayKey(ts) {
    return new Date(ts).toISOString().slice(0, 10);
  }

  function take(id) {
    const ts = now();
    const hits = (recent.get(id) || []).filter((t) => ts - t < windowMs);
    const day = daily.get(id);
    const today = day && day.day === dayKey(ts) ? day.count : 0;

    if (hits.length >= max) {
      recent.set(id, hits);
      return { allowed: false, reason: 'window', retryAfterMs: windowMs - (ts - hits[0]) };
    }
    if (today >= dailyMax) {
      recent.set(id, hits);
      return { allowed: false, reason: 'daily' };
    }

    hits.push(ts);
    recent.set(id, hits);
    daily.set(id, { day: dayKey(ts), count: today + 1 });
    return { allowed: true };
  }

  // Only tell a user they are limited once every few minutes, so the reply
  // itself does not become the spam.
  function shouldNotify(id, cooldownMs = 5 * 60 * 1000) {
    const ts = now();
    const last = notified.has(id) ? notified.get(id) : Number.NEGATIVE_INFINITY;
    if (ts - last < cooldownMs) return false;
    notified.set(id, ts);
    return true;
  }

  return { take, shouldNotify };
}
