// How many people open the app, counted on our side.
//
// The app fetches /reader/anime.json on every launch, so that request is the
// open. Nothing is counted inside the app and nothing needs a new build.
//
// What this is not: installs, downloads, or people. It is opens that reached the
// server, and it says nothing about anyone who opened the app and was served from
// cache. A person on a rotating mobile IP can count twice; two people behind one
// router count once.
//
// Privacy: the only per-source thing kept is a salted hash of the address, in a
// per-day set that expires, and it exists solely to count distinct opens. The raw
// address is never written and no browsing trail is kept.

import { createHash } from 'node:crypto';

const DAYS_KEPT = 400;

// A Cairo day, because that is the day Kin lives in. en-CA formats as YYYY-MM-DD.
const cairoDay = (date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(date);

export function createOpenMetrics({ url, token, salt = '', logger = console } = {}) {
  const enabled = Boolean(url && token);
  const secret = String(salt || '');

  async function command(path) {
    const res = await fetch(`${url}/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`metrics ${res.status}`);
    const body = await res.json();
    return body.result;
  }

  const sourceOf = (ip) =>
    createHash('sha256').update(`${secret}:${String(ip || '')}`).digest('hex').slice(0, 16);

  const opensKey = (day) => `kinbot:opens:${day}`;
  const sourcesKey = (day) => `kinbot:opensrc:${day}`;
  const requestsKey = (day) => `kinbot:reqs:${day}`;

  return {
    enabled,
    // One open: the total, and the hashed source so distinct can be counted and
    // the busiest source's share can be seen.
    async recordOpen({ ip, now = new Date() } = {}) {
      if (!enabled) return;
      const day = cairoDay(now);
      const total = await command(`incr/${opensKey(day)}`);
      await command(`zincrby/${sourcesKey(day)}/1/${sourceOf(ip)}`);
      // Only the first write of the day pays for the expiry.
      if (Number(total) === 1) {
        await command(`expire/${opensKey(day)}/${DAYS_KEPT * 24 * 3600}`);
        await command(`expire/${sourcesKey(day)}/${DAYS_KEPT * 24 * 3600}`);
      }
    },

    // Any other JSON read: a request, not an open. Cheap, one counter.
    async recordRequest({ now = new Date() } = {}) {
      if (!enabled) return;
      await command(`incr/${requestsKey(cairoDay(now))}`);
    },

    async report({ days = 14, now = new Date() } = {}) {
      if (!enabled) return { enabled: false, days: [] };
      const out = [];
      for (let i = 0; i < days; i += 1) {
        const at = new Date(now.getTime() - i * 24 * 3600 * 1000);
        const day = cairoDay(at);
        const [opens, distinct, requests] = await Promise.all([
          command(`get/${opensKey(day)}`).catch(() => null),
          command(`zcard/${sourcesKey(day)}`).catch(() => null),
          command(`get/${requestsKey(day)}`).catch(() => null),
        ]);
        const top = await command(`zrevrange/${sourcesKey(day)}/0/0/withscores`).catch(() => null);
        const topScore = Array.isArray(top) && top.length ? Number(top[1]) : 0;
        const total = Number(opens || 0);
        out.push({
          day,
          opens: total,
          distinct: Number(distinct || 0),
          requests: Number(requests || 0),
          busiestSourceShare: total > 0 ? Number((topScore / total).toFixed(3)) : 0,
        });
      }
      return { enabled: true, timezone: 'Africa/Cairo', days: out };
    },
  };
}

// The client address as the platform sees it. Render terminates TLS and sets
// x-forwarded-for, so the first entry is the caller.
export function clientIpOf(req) {
  const forwarded = String(req?.headers?.['x-forwarded-for'] || '');
  const first = forwarded.split(',')[0].trim();
  if (first) return first;
  return String(req?.socket?.remoteAddress || '');
}
