// How many people open the app, counted on our side.
//
// The app asks for /reader/anime.json and /reader/catalog.json when it starts, so
// either one, from the app, is a launch. Nothing is counted inside the app and
// nothing needs a new build.
//
// What this is not: installs, downloads, or people. Two phones on one WiFi share
// a public address and count as one source; a phone on a rotating mobile IP can
// count as two. It is a floor, and it is honest about being one.
//
// Privacy: the only per-source thing kept is a salted hash of the address, in a
// per-day set that expires. The raw address is never written and no browsing
// trail is kept. User agents are kept as counts, because that is what tells an
// Android 16 phone from an Android 13 one without naming anybody.

import { createHash } from 'node:crypto';

const DAYS_KEPT = 400;

// A launch asks for anime.json and catalog.json about a second apart, so a source
// counts once per minute: shorter would split one slow launch in two, longer
// would swallow a real reopen (and the files are cached for five minutes anyway).
const LAUNCH_WINDOW_SECONDS = 60;

// A Cairo day, because that is the day Kin lives in. en-CA formats as YYYY-MM-DD.
const cairoDay = (date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(date);

// Who is asking. The app's own calls carry KINAnime/…; its image and PDF fetches
// go through the phone's native client and carry Dalvik/…; anything else that is
// a browser is not the app, and is counted as activity but never as a launch.
export function clientClassOf(ua) {
  const said = String(ua || '');
  if (/^KINAnime\//i.test(said)) return 'app';
  if (/^Dalvik\//i.test(said)) return 'app-native';
  if (/Mozilla\/|AppleWebKit\/|Chrome\//i.test(said)) return 'browser';
  return 'other';
}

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

  // Diagnostics the app posts on every play attempt. A ring, not a log: the
  // newest 3000 lines, so a phone in a bad mood cannot fill the store.
  const DIAG_KEY = 'kinbot:diag';
  const DIAG_MAX = 500;
  // Misses are a queue to read, not a log to keep: the newest 200 are enough to
  // act on, and the oldest fall off on their own.
  const MISS_KEY = 'kinbot:miss';
  const MISS_MAX = 200;
  async function commandJson(args) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!res.ok) throw new Error(`metrics ${res.status}`);
    const body = await res.json();
    return body.result;
  }

  const sourceOf = (ip) =>
    createHash('sha256').update(`${secret}:${String(ip || '')}`).digest('hex').slice(0, 16);

  const k = {
    launches: (day) => `kinbot:launches:${day}`,
    launchSources: (day) => `kinbot:launchsrc:${day}`,
    allSources: (day) => `kinbot:allsrc:${day}`,
    requests: (day) => `kinbot:reqs:${day}`,
    uaActivity: (day) => `kinbot:uas:${day}`,
    uaLaunches: (day) => `kinbot:ual:${day}`,
    mark: (day, source) => `kinbot:launchmark:${day}:${source}`,
  };

  const cleanUa = (ua) => String(ua || '-').slice(0, 90).replace(/[\r\n]/g, ' ') || '-';
  const member = (ua) => encodeURIComponent(cleanUa(ua));

  return {
    // Never throws: a diagnostic that breaks the caller is worse than no diagnostic.
    sourceHash(ip) {
      try {
        return sourceOf(ip);
      } catch {
        return '';
      }
    },
    async diagPush(line) {
      if (!enabled) return false;
      try {
        await commandJson(['LPUSH', DIAG_KEY, String(line).slice(0, 4000)]);
        await commandJson(['LTRIM', DIAG_KEY, 0, DIAG_MAX - 1]);
        return true;
      } catch {
        return false;
      }
    },
    async diagList(count = 50) {
      if (!enabled) return [];
      try {
        const rows = await commandJson(['LRANGE', DIAG_KEY, 0, Math.max(0, count - 1)]);
        return Array.isArray(rows) ? rows : [];
      } catch {
        return [];
      }
    },
    // A title someone typed that the catalogue did not have, so "I will tell the
    // app maker Kin" is a thing the system actually does. One short line per
    // miss, capped, and nothing else: no address, no user agent, no free text.
    async missPush(line) {
      if (!enabled) return false;
      try {
        await commandJson(['LPUSH', MISS_KEY, String(line).slice(0, 300)]);
        await commandJson(['LTRIM', MISS_KEY, 0, MISS_MAX - 1]);
        return true;
      } catch {
        return false;
      }
    },
    async missList(count = 100) {
      if (!enabled) return [];
      try {
        const rows = await commandJson(['LRANGE', MISS_KEY, 0, Math.max(0, count - 1)]);
        return Array.isArray(rows) ? rows : [];
      } catch {
        return [];
      }
    },
    // The payloads already stored came from phones whose owners never agreed to
    // send them, so they are deleted rather than kept. Idempotent, and it runs
    // on every boot because nothing writes that key any more.
    async diagPurge() {
      if (!enabled) return false;
      try {
        await commandJson(['DEL', DIAG_KEY]);
        return true;
      } catch {
        return false;
      }
    },
    enabled,

    // One request, whatever it asked for. A launch is decided here, not by the
    // caller, so a new route cannot forget to count.
    async record({ ip, ua = '', path = '', now = new Date() } = {}) {
      if (!enabled) return;
      const day = cairoDay(now);
      const source = sourceOf(ip);
      const json = path === '/reader/anime.json' || path === '/reader/catalog.json' || path.endsWith('/episodes.json');
      await command(`incr/${k.requests(day)}`);
      if (!json) return; // images and chapters are volume, not identity
      await command(`zincrby/${k.allSources(day)}/1/${source}`);
      await command(`zincrby/${k.uaActivity(day)}/1/${member(ua)}`);
      // Any client asking for a startup file is a launch, whatever its user
      // agent: an older build may not use the app's own HTTP layer, and a client
      // that is silently uncounted is worse than one counted in the wrong column.
      // The class travels with the count, so a browser is visible as a browser.
      const launchable = path === '/reader/anime.json' || path === '/reader/catalog.json';
      if (!launchable) return;
      const first = await command(`set/${k.mark(day, source)}/1/ex/${LAUNCH_WINDOW_SECONDS}/nx`);
      if (first !== 'OK') return;
      const total = await command(`incr/${k.launches(day)}`);
      await command(`zincrby/${k.launchSources(day)}/1/${source}`);
      await command(`zincrby/${k.uaLaunches(day)}/1/${member(ua)}`);
      if (Number(total) === 1) {
        for (const key of [
          k.launches(day), k.launchSources(day), k.allSources(day),
          k.requests(day), k.uaActivity(day), k.uaLaunches(day),
        ]) {
          await command(`expire/${key}/${DAYS_KEPT * 24 * 3600}`).catch(() => {});
        }
      }
    },

    async report({ days = 14, now = new Date() } = {}) {
      if (!enabled) return { enabled: false, days: [] };
      const out = [];
      for (let i = 0; i < days; i += 1) {
        const at = new Date(now.getTime() - i * 24 * 3600 * 1000);
        const day = cairoDay(at);
        const [launches, distinct, sources, requests] = await Promise.all([
          command(`get/${k.launches(day)}`).catch(() => null),
          command(`zcard/${k.launchSources(day)}`).catch(() => null),
          command(`zcard/${k.allSources(day)}`).catch(() => null),
          command(`get/${k.requests(day)}`).catch(() => null),
        ]);
        const readPairs = async (key, limit) => {
          const flat = (await command(`zrevrange/${key}/0/${limit - 1}/withscores`).catch(() => null)) || [];
          const rows = [];
          for (let j = 0; j < flat.length; j += 2) {
            rows.push({
              ua: decodeURIComponent(String(flat[j])),
              count: Number(flat[j + 1]),
              class: clientClassOf(decodeURIComponent(String(flat[j]))),
            });
          }
          return rows;
        };
        out.push({
          day,
          launches: Number(launches || 0),
          distinctLaunchSources: Number(distinct || 0),
          sources: Number(sources || 0),
          requests: Number(requests || 0),
          launchesByUserAgent: await readPairs(k.uaLaunches(day), 10),
          activityByUserAgent: await readPairs(k.uaActivity(day), 10),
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
