// The public read API the Android app uses. No token, by Kin's decision, so the
// only thing that keeps it safe is that every path segment is checked and the
// object key is rebuilt from the catalogue, never from the URL.

import { READER_CATALOG, parseChapterPath } from './reader.js';

const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';
const CACHE_SHORT = 'public, max-age=300';
const WORK_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NOT_FOUND = JSON.stringify({ ok: false, error: 'not found' });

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

function sendJson(res, status, body, cache = 'no-store') {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cache,
    'Content-Length': String(Buffer.byteLength(body)),
  });
  res.end(body);
}

function sendPdf(res, { req, buffer, workId, chapter }) {
  const total = buffer.length;
  const headers = {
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
export async function handleReaderPublic({ req, res, url, store, base }) {
  const pathname = url.pathname;
  if (pathname !== '/reader/catalog.json' && !pathname.startsWith('/reader/')) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'method not allowed' }));
    return true;
  }
  const missing = () => {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(NOT_FOUND);
    return true;
  };

  if (pathname === '/reader/catalog.json') {
    const works = [];
    for (const work of READER_CATALOG) {
      const numbers = await store.listChapters({ workId: work.id, declared: (work.chapters || []).map((c) => c.n) });
      works.push(catalogEntry({ work, base, episodesCount: numbers.length }));
    }
    sendJson(res, 200, JSON.stringify(works), CACHE_SHORT);
    return true;
  }

  const rest = pathname.slice('/reader/'.length);
  const parts = rest.split('/');
  if (parts.length !== 2) return missing();
  const work = workOrNull(parts[0]);
  if (!work) return missing();

  if (parts[1] === 'cover.jpg') {
    const poster = await store.getPoster({ workId: work.id }).catch(() => null);
    if (!poster?.buffer?.length) return missing();
    res.writeHead(200, {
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
