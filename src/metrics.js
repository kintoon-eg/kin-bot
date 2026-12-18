// How many people open the app, counted on our side.
//
// The app fetches /reader/anime.json and /reader/catalog.json when it starts, so
// either one is a launch. Nothing is counted inside the app and nothing needs a
// new build.
//
// What this is not: installs, downloads, or people. It counts launches that
// reached the server. Two phones on one WiFi share a public address and count as
// one source; a phone on a rotating mobile IP can count as two. It is a floor.
//
// Privacy: the only per-source thing kept is a salted hash of the address, in a
// per-day set that expires, plus the user agent last seen from it. The raw
// address is never written and no browsing trail is kept.

import { createHash } from 'node:crypto';

const DAYS_KEPT = 400;
// One launch asks for both files a second apart, so a source counts once per
// minute no matter which of them it asks for first.
const LAUNCH_WINDOW_SECONDS = 60;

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

  const k = {
    opens: (day) => `kinbot:opens:${day}`,
    openSources: (day) => `kinbot:opensrc:${day}`,
    allSources: (day) => `kinbot:allsrc:${day}`,
    animeSources: (day) => `kinbot:animesrc:${day}`,
    uaOf: (day) => `kinbot:uasrc:${day}`,
    requests: (day) => `kinbot:reqs:${day}`,
    mark: (day, source) => `kinbot:openmark:${day}:${source}`,
  };

  const cleanUa = (ua) => String(ua || '-').slice(0, 90).replace(/[\r\n]/g, ' ');

  return {
    enabled,

    // A launch. Deduplicated per source for a minute, so anime.json plus
    // catalog.json from the same start is one open, not two.
    async recordLaunch({ ip, ua = '', now = new Date() } = {}) {
      if (!enabled) return;
      const day = cairoDay(now);
      const source = sourceOf(ip);
      const first = await command(
        `set/${k.mark(day, source)}/1/ex/${LAUNCH_WINDOW_SECONDS}/nx`,
      );
      await command(`zincrby/${k.allSources(day)}/1/${source}`);
      await command(`hsetnx/${k.uaOf(day)}/${source}/${encodeURIComponent(cleanUa(ua))}`);
      if (first !== 'OK') return; // same source already counted this minute
      const total = await command(`incr/${k.opens(day)}`);
      await command(`zincrby/${k.openSources(day)}/1/${source}`);
      if (Number(total) === 1) {
        for (const key of [k.opens(day), k.openSources(day), k.allSources(day), k.animeSources(day), k.uaOf(day)]) {
          await command(`expire/${key}/${DAYS_KEPT * 24 * 3600}`).catch(() => {});
        }
      }
    },

    // Any other JSON read. Counted as a request and as a source, never as a launch.
    async recordRead({ ip, ua = '', now = new Date() } = {}) {
      if (!enabled) return;
      const day = cairoDay(now);
      const source = sourceOf(ip);
      await command(`incr/${k.requests(day)}`);
      await command(`zincrby/${k.allSources(day)}/1/${source}`);
      await command(`hsetnx/${k.uaOf(day)}/${source}/${encodeURIComponent(cleanUa(ua))}`);
    },

    // Only a build new enough to ask for anime.json. An older APK never does, and
    // that is worth seeing on its own: it explains a client that looks silent.
    async recordAnimeAsk({ ip, now = new Date() } = {}) {
      if (!enabled) return;
      const day = cairoDay(now);
      await command(`zincrby/${k.animeSources(day)}/1/${sourceOf(ip)}`);
    },

    async report({ days = 14, now = new Date() } = {}) {
      if (!enabled) return { enabled: false, days: [] };
      const out = [];
      for (let i = 0; i < days; i += 1) {
        const at = new Date(now.getTime() - i * 24 * 3600 * 1000);
        const day = cairoDay(at);
        const [opens, distinct, sources, animeSources, requests] = await Promise.all([
          command(`get/${k.opens(day)}`).catch(() => null),
          command(`zcard/${k.openSources(day)}`).catch(() => null),
          command(`zcard/${k.allSources(day)}`).catch(() => null),
          command(`zcard/${k.animeSources(day)}`).catch(() => null),
          command(`get/${k.requests(day)}`).catch(() => null),
        ]);
        const top = (await command(`zrevrange/${k.openSources(day)}/0/9/withscores`).catch(() => null)) || [];
        const topSources = [];
        for (let j = 0; j < top.length; j += 2) {
          const source = String(top[j]);
          const ua = await command(`hget/${k.uaOf(day)}/${source}`).catch(() => null);
          topSources.push({ opens: Number(top[j + 1]), ua: ua ? decodeURIComponent(String(ua)) : '-' });
        }
        const total = Number(opens || 0);
        out.push({
          day,
          opens: total,
          distinctOpenSources: Number(distinct || 0),
          sources: Number(sources || 0),
          sourcesWithoutAnimeJson: Math.max(0, Number(sources || 0) - Number(animeSources || 0)),
          requests: Number(requests || 0),
          topSources,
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
