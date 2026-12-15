import { createHash } from 'node:crypto';

// The chapter reader: a catalogue of works, their chapters, and where each
// person stopped.
//
// Nothing is loaded here. A work only enters READER_CATALOG when its creator's
// permission is on file, and the pages themselves live outside the repo (the
// repo is public) in a store behind the interface below, so the pilot can run
// on the bot's own key-value store tonight and move to R2 or B2 later without
// the reader changing.
//
// A chapter is one PDF, because a 60-page chapter as images is 60 WhatsApp
// messages and a minute of uploading; the PDF is one message and reads fine.

// {n: from} .. {n: to}
export const chapterRange = (from, to) =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => ({ n: from + i }));

export const READER_CATALOG = [
  {
    id: 'greatest-estate',
    ar: 'المهندس الأعظم',
    title: 'The Greatest Estate Designer',
    credit: 'الترجمة: MangaMaster33 / MangaOnyx',
    // Chapters are declared here; the pages live in the store, never in the repo.
    // One range, so chapter 104 is a single number and not a hundred lines.
    chapters: chapterRange(1, 130),
  },
];

// The store interface, deliberately tiny:
//   putChapter({ workId, chapter, buffer, fileName }) -> { bytes, chunks }
//   getChapter({ workId, chapter })                   -> { buffer, fileName }
//   hasChapter({ workId, chapter })                   -> boolean
//   describeChapter({ workId, chapter })              -> { bytes, chunks } | null
//   stats()                                           -> { chapters, bytes, countedFrom }
// Anything with those methods works: the key-value pilot now, an S3 bucket later.

const b64 = (buffer) => Buffer.from(buffer).toString('base64');
const unb64 = (text) => Buffer.from(text, 'base64');

export function createKvChapterStore({ kv, chunkBytes = 400_000, prefix = 'kinbot:reader' } = {}) {
  const base = (workId, chapter) => `${prefix}:${workId}:${chapter}`;
  return {
    kind: 'kv',
    async putChapter({ workId, chapter, buffer, fileName = '' }) {
      if (!buffer?.length) throw new Error('empty chapter');
      const data = b64(buffer);
      const chunks = [];
      for (let i = 0; i < data.length; i += chunkBytes) chunks.push(data.slice(i, i + chunkBytes));
      for (let i = 0; i < chunks.length; i += 1) {
        await kv.setValue(`${base(workId, chapter)}:${i}`, chunks[i]);
      }
      const manifest = { chunks: chunks.length, bytes: buffer.length, fileName };
      await kv.setValue(`${base(workId, chapter)}:manifest`, JSON.stringify(manifest));
      return { bytes: buffer.length, chunks: chunks.length };
    },

    async getChapter({ workId, chapter }) {
      const raw = await kv.getValue(`${base(workId, chapter)}:manifest`);
      if (!raw) return null;
      const manifest = JSON.parse(raw);
      const parts = [];
      for (let i = 0; i < manifest.chunks; i += 1) {
        const part = await kv.getValue(`${base(workId, chapter)}:${i}`);
        if (!part) return null; // a half-written chapter is not a chapter
        parts.push(part);
      }
      return { buffer: unb64(parts.join('')), fileName: manifest.fileName || `${workId}-${chapter}.pdf` };
    },

    async hasChapter({ workId, chapter }) {
      return Boolean(await kv.getValue(`${base(workId, chapter)}:manifest`));
    },

    async describeChapter({ workId, chapter }) {
      const raw = await kv.getValue(`${base(workId, chapter)}:manifest`);
      if (!raw) return null;
      const manifest = JSON.parse(raw);
      return { bytes: manifest.bytes || 0, chunks: manifest.chunks || 0 };
    },

    async stats() {
      // The key-value pilot cannot list its keys cheaply, so this counts what the
      // catalogue lists, not what the store holds. countedFrom says so, because a
      // count that is really a declaration must not pass for a measurement.
      return {
        chapters: READER_CATALOG.reduce((sum, work) => sum + (work.chapters?.length || 0), 0),
        countedFrom: 'catalogue',
      };
    },
  };
}

export function workById(id) {
  return READER_CATALOG.find((work) => work.id === id) || null;
}

export function chapterOf(work, number) {
  return (work?.chapters || []).find((chapter) => chapter.n === Number(number)) || null;
}

export function nextChapter(work, number) {
  return (work?.chapters || []).find((chapter) => chapter.n > Number(number)) || null;
}

export function previousChapter(work, number) {
  const earlier = (work?.chapters || []).filter((chapter) => chapter.n < Number(number));
  return earlier.length ? earlier[earlier.length - 1] : null;
}

// Where a person stopped, per work, in the same store as everything else.
export const progressKey = (userId, workId) => `kinbot:read:${userId}:${workId}`;

export async function readProgress({ kv, userId, workId }) {
  const raw = await kv.getValue(progressKey(userId, workId)).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function writeProgress({ kv, userId, workId, chapter }) {
  await kv.setValue(progressKey(userId, workId), JSON.stringify({ workId, chapter, at: Date.now() }));
}

// ---------------------------------------------------------------------------
// The bucket store: Backblaze B2 through its own API, so the bot needs no new
// dependency. Only the four methods above are implemented, which is what lets
// the reader stop caring where the pages live.
//
// A chapter is one object, kinbot/reader/<workId>/<chapter>.pdf. Its Arabic
// file name cannot ride in B2 file info (that is ASCII only), so it is a small
// sidecar object beside it, <chapter>.pdf.name.

const B2_AUTH_URL = 'https://api.backblazeb2.com';
const sha1Hex = (buffer) => createHash('sha1').update(buffer).digest('hex');
const urlKey = (key) => key.split('/').map(encodeURIComponent).join('/');

export function createB2ChapterStore({
  env = process.env,
  fetchImpl = globalThis.fetch,
  prefix = 'kinbot/reader',
  keyId = String(env.B2_KEY_ID || '').trim(),
  appKey = String(env.B2_APP_KEY || '').trim(),
  bucketName = String(env.B2_BUCKET || '').trim(),
  bucketId = String(env.B2_BUCKET_ID || '').trim(),
} = {}) {
  if (!keyId || !appKey || !bucketName) {
    throw new Error('READER_STORE=b2 needs B2_KEY_ID, B2_APP_KEY and B2_BUCKET');
  }
  let auth = null;
  const objectKey = (workId, chapter) => `${prefix}/${workId}/${chapter}.pdf`;

  async function authorise(force = false) {
    if (auth && !force) return auth;
    const res = await fetchImpl(`${B2_AUTH_URL}/b2_authorize_account`, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${appKey}`).toString('base64')}`,
      },
    });
    if (!res.ok) throw new Error(`b2 authorize failed (${res.status})`);
    const body = await res.json();
    const allowed = body.allowed || {};
    const id = bucketId || allowed.bucketId || '';
    if (!id) throw new Error('b2 bucket id unknown: set B2_BUCKET_ID');
    auth = {
      token: body.authorizationToken,
      apiUrl: body.apiUrl,
      downloadUrl: body.downloadUrl,
      bucketId: id,
      bucketName: allowed.bucketName || bucketName,
    };
    return auth;
  }

  // Every call carries the account token, and a 401 means it expired: authorise
  // once more and repeat the same request, exactly once.
  async function signed(urlFor, initFor) {
    let a = await authorise();
    let res = await fetchImpl(urlFor(a), initFor(a));
    if (res.status === 401) {
      a = await authorise(true);
      res = await fetchImpl(urlFor(a), initFor(a));
    }
    return { res, auth: a };
  }

  async function upload(key, body, contentType) {
    const { res } = await signed(
      (a) => `${a.apiUrl}/b2_get_upload_url?bucketId=${encodeURIComponent(a.bucketId)}`,
      (a) => ({ headers: { Authorization: a.token } }),
    );
    if (!res.ok) throw new Error(`b2 upload url failed (${res.status})`);
    const { uploadUrl, authorizationToken } = await res.json();
    const put = await fetchImpl(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: authorizationToken,
        'X-Bz-File-Name': urlKey(key),
        'Content-Type': contentType,
        'Content-Length': String(body.length),
        'X-Bz-Content-Sha1': sha1Hex(body),
      },
      body,
    });
    if (!put.ok) throw new Error(`b2 upload failed (${put.status})`);
    return put.json().catch(() => ({}));
  }

  async function download(key, init = {}) {
    return signed(
      (a) => `${a.downloadUrl}/file/${encodeURIComponent(a.bucketName)}/${urlKey(key)}`,
      (a) => ({ ...init, headers: { Authorization: a.token, ...(init.headers || {}) } }),
    );
  }

  async function readName(workId, chapter) {
    try {
      const { res } = await download(`${objectKey(workId, chapter)}.name`);
      if (!res.ok) return '';
      return (await res.text()).trim();
    } catch {
      return '';
    }
  }

  return {
    kind: 'b2',
    async putChapter({ workId, chapter, buffer, fileName = '' }) {
      if (!buffer?.length) throw new Error('empty chapter');
      await upload(objectKey(workId, chapter), buffer, 'application/pdf');
      if (fileName) {
        await upload(
          `${objectKey(workId, chapter)}.name`,
          Buffer.from(fileName, 'utf8'),
          'text/plain; charset=utf-8',
        );
      }
      return { bytes: buffer.length, chunks: 1 };
    },

    async getChapter({ workId, chapter }) {
      const { res } = await download(objectKey(workId, chapter));
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`b2 download failed (${res.status})`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!buffer.length) return null;
      const fileName = await readName(workId, chapter);
      return { buffer, fileName: fileName || `${workId}-${chapter}.pdf` };
    },

    async hasChapter({ workId, chapter }) {
      const { res } = await download(objectKey(workId, chapter), { headers: { Range: 'bytes=0-0' } });
      return res.status === 200 || res.status === 206;
    },

    async describeChapter({ workId, chapter }) {
      const { res } = await download(objectKey(workId, chapter), { headers: { Range: 'bytes=0-0' } });
      if (res.status !== 200 && res.status !== 206) return null;
      // One byte asked for, the total comes back in Content-Range: bytes 0-0/8664287.
      const range = String(res.headers?.get?.('content-range') || '');
      const total = Number(range.split('/')[1] || 0);
      return { bytes: total > 0 ? total : null, chunks: 1 };
    },

    async stats() {
      const { res } = await signed(
        (a) => `${a.apiUrl}/b2_list_file_names`,
        (a) => ({
          method: 'POST',
          headers: { Authorization: a.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ bucketId: a.bucketId, prefix: `${prefix}/`, maxFileCount: 1000 }),
        }),
      );
      if (!res.ok) throw new Error(`b2 list failed (${res.status})`);
      const body = await res.json();
      const chapters = (body.files || []).filter((file) => file.fileName.endsWith('.pdf'));
      return {
        chapters: chapters.length,
        bytes: chapters.reduce((sum, f) => sum + (f.contentLength || 0), 0),
        countedFrom: 'bucket',
      };
    },
  };
}

// READER_STORE picks the store: `kv` (the Upstash pilot, the default) or `b2`.
// Nothing else changes, which is the point of the interface above.
export function createChapterStoreFromEnv({ kv, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const wanted = String(env.READER_STORE || 'kv').trim().toLowerCase();
  if (wanted === 'b2') {
    try {
      return createB2ChapterStore({ env, fetchImpl });
    } catch (err) {
      // A missing setting must not take the bot offline: the pilot store still
      // works, so fall back and say so loudly enough to fix it from the log.
      console.error(`reader: b2 misconfigured (${err.message}); falling back to kv`);
      return createKvChapterStore({ kv });
    }
  }
  if (wanted !== 'kv') console.error(`reader: unknown READER_STORE=${wanted}; using kv`);
  return createKvChapterStore({ kv });
}
