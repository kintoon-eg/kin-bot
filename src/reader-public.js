// The public read API the Android app uses. No token, by Kin's decision, so the
// only thing that keeps it safe is that every path segment is checked and the
// object key is rebuilt from the catalogue, never from the URL.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat as statFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { READER_CATALOG, parseChapterPath } from './reader.js';

// Anime is not stored as chapters, so its two JSON files live in the repo and are
// served exactly as they are written: one entry in anime.json plus one episodes
// file per work is all a second anime needs.
const ANIME_INDEX = new URL('../assets/anime/anime.json', import.meta.url);
const animeEpisodesFile = (id) => new URL(`../assets/anime/${id}/episodes.json`, import.meta.url);

async function isAnimeId(id) {
  const index = await readJsonFile(ANIME_INDEX);
  if (!index) return false;
  try {
    const list = JSON.parse(index);
    return Array.isArray(list) && list.some((entry) => entry.id === id);
  } catch {
    return false;
  }
}

async function readJsonFile(url) {
  try {
    const text = await readFile(url, 'utf8');
    JSON.parse(text); // never serve a file that is not valid JSON
    return text;
  } catch {
    return null;
  }
}

const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';
const CACHE_SHORT = 'public, max-age=300';
// Byte-exact on purpose: this is what the app compares against its own version.
const UPDATE_MANIFEST = '{"versionCode":72,"versionName":"1.2.58","url":"https://kin-bot-3tv9.onrender.com/reader/KIN-Anime-1.2.58.apk","size":37406366,"notes":"تحديث: لونا المساعدة الصوتية، وتحديث داخل التطبيق بضغطة واحدة"}';
const WORK_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NOT_FOUND = JSON.stringify({ ok: false, error: 'not found' });
const CATALOG_TTL_MS = 60_000;
// The catalogue is the first thing the app asks for, so its answer is kept for a
// minute in memory: the first byte after a wake-up must not wait on the bucket.
const catalogCache = { body: null, at: 0 };

const workOrNull = (id) => (WORK_ID.test(String(id || '')) ? READER_CATALOG.find((work) => work.id === id) || null : null);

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

const etagFor = (workId, chapter, bytes) => `"${workId}-${chapter}-${bytes}"`;

// The app may be a WebView, and a WebView fetch is subject to CORS, so every
// public response carries the permissive header. Nothing here is private: the
// whole namespace is public by design.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' };

function sendJson(res, status, body, cache = 'no-store') {
  res.writeHead(status, {
    ...CORS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cache,
    'Content-Length': String(Buffer.byteLength(body)),
  });
  res.end(body);
}

function sendPdf(res, { req, buffer, workId, chapter }) {
  const total = buffer.length;
  const headers = {
    ...CORS,
    'Content-Type': 'application/pdf',
    'Cache-Control': CACHE_IMMUTABLE,
    'Accept-Ranges': 'bytes',
    ETag: etagFor(workId, chapter, total),
  };
  const range = String(req.headers.range || '').match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
    if (!Number.isFinite(start) || start > end || start >= total) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${total}` });
      res.end();
      return { status: 416, bytes: 0 };
    }
    const slice = buffer.subarray(start, end + 1);
    res.writeHead(206, {
      ...headers,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(slice.length),
    });
    res.end(req.method === 'HEAD' ? undefined : slice);
    return { status: 206, bytes: slice.length };
  }
  res.writeHead(200, { ...headers, 'Content-Length': String(total) });
  res.end(req.method === 'HEAD' ? undefined : buffer);
  return { status: 200, bytes: total };
}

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

  const missing = () => {
    res.writeHead(404, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(NOT_FOUND);
    return true;
  };

  // The anime index, served from the repo file rather than generated.
  if (pathname === '/reader/anime.json') {
    const body = await readJsonFile(ANIME_INDEX);
    if (!body) return missing();
    // The app must not run on a stale catalogue: a cached copy without the new
    // playback fields is exactly what makes a marked row fail. No-store, plus an
    // ETag so a revalidation is cheap when the file has not changed.
    const etag = `"anime-${body.length}-${createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;
    if (String(req.headers['if-none-match'] || '') === etag) {
      res.writeHead(304, { ...CORS, ETag: etag, 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    res.writeHead(200, {
      ...CORS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ETag: etag,
      'Content-Length': String(Buffer.byteLength(body)),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  }

  if (pathname === '/reader/catalog.json') {
    const now = Date.now();
    if (!catalogCache.body || now - catalogCache.at > CATALOG_TTL_MS) {
      const works = [];
      for (const work of READER_CATALOG) {
        const numbers = await store.listChapters({ workId: work.id, declared: (work.chapters || []).map((c) => c.n) });
        works.push(catalogEntry({ work, base, episodesCount: numbers.length }));
      }
      catalogCache.body = JSON.stringify(works);
      catalogCache.at = now;
    }
    sendJson(res, 200, catalogCache.body, CACHE_SHORT);
    return true;
  }

  // The in-app updater: a fixed manifest the app polls, and the APK it names.
  // Both are literal: the version string and the byte count in the manifest are
  // the ones baked into the build, so a mismatch here would be worse than a 404.
  if (pathname === '/reader/update.json') {
    res.writeHead(200, {
      ...CORS,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Content-Length': String(Buffer.byteLength(UPDATE_MANIFEST)),
    });
    res.end(req.method === 'HEAD' ? undefined : UPDATE_MANIFEST);
    return true;
  }
  const apkName = /^\/reader\/(KIN-Anime-[\d.]+\.apk)$/.exec(pathname)?.[1];
  if (apkName) {
    // Streamed, never buffered: 20MB read into memory killed the instance and
    // took the whole service down with it, which is worse than a slow download.
    const file = new URL(`../assets/update/${apkName}`, import.meta.url);
    let size = 0;
    try {
      size = (await statFile(file)).size;
    } catch {
      size = 0;
    }
    if (!size) return missing();
    const asked = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    let start = 0;
    let end = size - 1;
    if (asked) {
      start = asked[1] ? Number(asked[1]) : 0;
      end = asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
        res.writeHead(416, { ...CORS, 'Content-Range': `bytes */${size}` });
        res.end();
        return true;
      }
    }
    const headers = {
      ...CORS,
      'Content-Type': 'application/vnd.android.package-archive',
      'Accept-Ranges': 'bytes',
      'Cache-Control': CACHE_IMMUTABLE,
      'Content-Length': String(end - start + 1),
    };
    if (asked) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(asked ? 206 : 200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    const stream = createReadStream(fileURLToPath(file), { start, end });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
    console.log(`reader: apk streamed ${start}-${end}/${size}`);
    return true;
  }

  const rest = pathname.slice('/reader/'.length);
  const parts = rest.split('/');
  if (parts.length !== 2) return missing();
  // Mirrored posters for titles the app does not bundle. Served from the repo
  // so a phone never waits on a third-party CDN for a row to draw.
  if (parts[0] === 'posters' && /^[a-z0-9][a-z0-9-]*\.webp$/.test(parts[1])) {
    const file = new URL(`../assets/anime/posters/${parts[1]}`, import.meta.url);
    let poster = null;
    try {
      poster = await readFile(file);
    } catch {
      poster = null;
    }
    if (!poster?.length) return missing();
    res.writeHead(200, {
      ...CORS,
      'Content-Type': 'image/webp',
      'Cache-Control': CACHE_IMMUTABLE,
      'Content-Length': String(poster.length),
    });
    res.end(req.method === 'HEAD' ? undefined : poster);
    return true;
  }


  const work = workOrNull(parts[0]);
  if (!work) return missing();

  if (parts[1] === 'cover.jpg') {
    const poster = await store.getPoster({ workId: work.id }).catch(() => null);
    if (!poster?.buffer?.length) return missing();
    res.writeHead(200, {
      ...CORS,
      'Content-Type': poster.contentType || 'image/jpeg',
      'Cache-Control': CACHE_IMMUTABLE,
      'Content-Length': String(poster.buffer.length),
    });
    res.end(req.method === 'HEAD' ? undefined : poster.buffer);
    return true;
  }

  if (parts[1] === 'episodes.json') {
    const numbers = await store.listChapters({ workId: work.id, declared: (work.chapters || []).map((c) => c.n) });
    sendJson(res, 200, JSON.stringify(episodesList({ work, base, numbers })), CACHE_SHORT);
    return true;
  }

  const asked = parseChapterPath(pathname);
  if (!asked || asked.workId !== work.id) return missing();
  if (!(work.chapters || []).some((chapter) => chapter.n === asked.chapter)) return missing();
  let stored = null;
  try {
    stored = await store.getChapter({ workId: asked.workId, chapter: asked.chapter });
  } catch {
    stored = null;
  }
  if (!stored?.buffer?.length) return missing();
  const sent = sendPdf(res, { req, buffer: stored.buffer, workId: work.id, chapter: asked.chapter });
  console.log(
    `reader: public ${sent.status} work=${work.id} chapter=${asked.chapter} bytes=${sent.bytes}`,
  );
  return true;
}
