// What is left of the public /reader/ namespace. It used to be the read API for
// Kin's Android app: catalogue, episodes, posters, chapter PDFs, the updater
// manifest and the APKs themselves. On 20 December the workspace ran out of its
// free bandwidth and Render suspended the service, and the app downloads were
// the reason. Kin's decision: this service carries WhatsApp messages only, and
// the app ships as a standalone build with its own catalogue and no update
// check. So the content routes are gone and everything under /reader/ now
// answers 410, except two small diagnostic routes that store almost nothing.


const NOT_FOUND = JSON.stringify({ ok: false, error: 'not found' });
// The shape the app parses. Genres always carry the manhwa token, because that
// is the chip the app files the work under.
export function catalogEntry({ work, base, episodesCount }) {
  return {
    id: work.id,
    title: work.title || work.ar,
    title_ar: work.ar,
    genres: work.genres && work.genres.length ? work.genres : ['مانهوا'],
    story: work.description || '',
    episodes_count: episodesCount,
    release_year: work.releaseYear ?? null,
    status: work.complete ? 'مكتمل' : 'بيتنزل',
    image: `${base}/reader/${work.id}/cover.jpg`,
    episodes: `${base}/reader/${work.id}/episodes.json`,
  };
}

export function episodesList({ work, base, numbers }) {
  return numbers.map((number) => ({
    number,
    title: `الفصل ${number}`,
    url_ep: `${base}/reader/${work.id}/${number}.pdf`,
  }));
}

// The app may be a WebView, and a WebView fetch is subject to CORS, so every
// public response carries the permissive header. Nothing here is private: the
// whole namespace is public by design.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' };

// Handles the whole /reader/ namespace and answers true when it did. Anything
// under it that is not one of the four shapes is a 404, never a fallthrough.
// The header value the app ships. It is not a secret and must not be one: an APK
// can be unpacked, so anything inside it is public. It only keeps scanners and
// stray requests off the route; the gate that matters is on the read side.
export const APP_MISS_KEY = 'kin-anime';

export async function handleReaderPublic({ req, res, url, store, base, metrics = null, clientIp = '' }) {
  const pathname = url.pathname;
  if (pathname !== '/reader/catalog.json' && !pathname.startsWith('/reader/')) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...CORS, 'Access-Control-Max-Age': '86400' });
    res.end();
    return true;
  }
  // The app used to post one line per play attempt here. It does not any more:
  // the builds that carry this code are on other people's phones now, and none
  // of those people agreed to send their viewing history to this server. The
  // route still answers exactly what it answered before, so an installed app
  // keeps playing, and it keeps nothing: no store, no log line, no counter.
  if (pathname === '/reader/diag') {
    if (req.method === 'POST') {
      req.resume(); // drain the body and throw it away
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true }));
      return true;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      // Reading is not public: same secret as the metrics route, and a 404 rather
      // than a 401 so the route does not announce that it exists.
      const expected = String(process.env.AI_SELFTEST || '');
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given.length !== expected.length || given !== expected) {
        // Inline, not the shared helper: this branch runs before that helper is
        // defined, and calling it took the whole service down once already.
        res.writeHead(404, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(NOT_FOUND);
        return true;
      }
      const rows = metrics?.diagList ? await metrics.diagList(50).catch(() => []) : [];
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ count: rows.length, entries: rows }));
      return true;
    }
  }
  // The assistant promises "I will go and tell the app maker Kin" when a title is
  // not in the catalogue, so the miss has to land somewhere Kin can read. One
  // short line per miss: the title as typed, when, and which app version. No
  // address, no user agent, no free text, and a capped list.
  //
  // The write side accepts the app's own header, a fixed public string because a
  // secret cannot ship inside an APK, and the self-test secret as well. The read
  // side is the self-test secret only, so the list is not public.
  if (pathname === '/reader/miss') {
    const expected = String(process.env.AI_SELFTEST || '');
    const appKey = String(process.env.APP_MISS_KEY || APP_MISS_KEY);
    if (req.method === 'POST') {
      const given = String(req.headers['x-selftest'] || '');
      const app = String(req.headers['x-kin-app'] || '');
      const allowed = (expected && given.length === expected.length && given === expected) || (appKey && app === appKey);
      if (!allowed) {
        res.writeHead(404, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(NOT_FOUND);
        return true;
      }
      // Any body, any content type, and never a 500: the app must not break
      // because its own reporting route did.
      let raw = '';
      try {
        raw = await new Promise((resolve) => {
          let size = 0;
          const chunks = [];
          req.on('data', (chunk) => {
            size += chunk.length;
            if (size <= 4096) chunks.push(chunk);
          });
          req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
          req.on('error', () => resolve(''));
          setTimeout(() => resolve(Buffer.concat(chunks).toString('utf8')), 2000);
        });
      } catch {
        raw = '';
      }
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch {
        body = null;
      }
      // The title is the only text kept: folded to one line, no control
      // characters, capped. Everything else is dropped.
      const title = String((body && (body.title || body.name)) || '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
      if (title && metrics?.missPush) {
        const at = Number(body?.ts);
        const when = Number.isFinite(at) && at > 0 ? new Date(at).toISOString() : new Date().toISOString();
        const version = String((body && body.version) || '')
          .replace(/[^0-9A-Za-z._-]/g, '')
          .slice(0, 20);
        const line = JSON.stringify({ t: title, ts: when, v: version });
        Promise.resolve(metrics.missPush(line)).catch(() => {});
        console.log(`reader: miss recorded chars=${title.length} v=${version || 'none'}`);
      } else {
        console.log(`reader: miss ignored (no usable title) bytes=${raw.length}`);
      }
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true }));
      return true;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given.length !== expected.length || given !== expected) {
        res.writeHead(404, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(NOT_FOUND);
        return true;
      }
      const rows = metrics?.missList ? await metrics.missList(100).catch(() => []) : [];
      const entries = rows.map((row) => {
        try {
          return JSON.parse(row);
        } catch {
          return { t: String(row).slice(0, 120) };
        }
      });
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ count: entries.length, entries }));
      return true;
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...CORS, Allow: 'GET, HEAD', 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'method not allowed' }));
    return true;
  }
  // Every request is reported, and the counter decides what a launch is, so a
  // route added later cannot forget to count. Never awaited: a response is not
  // held up by a counter.
  if (metrics) {
    Promise.resolve(
      metrics.record({ ip: clientIp, ua: String(req.headers['user-agent'] || ''), path: pathname }),
    ).catch(() => {});
  }

  // One line per request, with the caller's user agent: if the app ever fails
  // again, this is how we tell "the request never arrived" from "it arrived and
  // was answered".
  console.log(
    `reader: public hit ${req.method} ${pathname} ua=${String(req.headers['user-agent'] || '-').slice(0, 70)}`,
  );

  // The app does not live here any more. Its catalogue, its episodes, its
  // posters, its chapter PDFs, its updater manifest and its APKs were all served
  // from this service, and that is what burned the workspace's free bandwidth:
  // one app update is 37 MB and one chapter is several. Kin's decision on
  // 20 December is that this service carries WhatsApp messages only, and the app
  // ships as a standalone build with its own bundled catalogue and no update
  // check. So every content route is gone on purpose, and gone answers 410
  // rather than 404: a client still asking should be told the thing was
  // withdrawn, not that it mistyped the path.
  res.writeHead(410, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ ok: false, error: 'gone: the app is not served from this service' }));
  return true;
}
