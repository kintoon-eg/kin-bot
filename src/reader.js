import { createHash, createHmac } from 'node:crypto';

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
    genres: ['مانهوا', 'فانتازيا'],
    releaseYear: 2024,
    // What a person sees when they pick this work: the cover, then these lines.
    poster: 'poster.jpg',
    description:
      'مهندس فقير بيورث أرض كلها ديون، وبيفضل يبني فيها لحد ما اسمه يبقى في كل حتة.\n' +
      'لو بتحب الكوميديا والبناء من الصفر، ابدأ من الفصل الأول.',
    // Chapters are declared here; the pages live in the store, never in the repo.
    // One range, so chapter 104 is a single number and not a hundred lines.
    // The series is finished at 210; a few numbers live inside their neighbour's
    // file, which is why the store holds 202 objects for 210 chapters.
    complete: true,
    chapters: chapterRange(1, 210),
  },
  {
    id: 'metropolitan-supremacy',
    ar: 'ميتروبوليتان سوبريماسي',
    title: 'Metropolitan Supremacy System',
    // Kin's team has not told us its credit line for this one yet, so the caption
    // leaves the line out rather than inventing one.
    credit: '',
    genres: ['مانهوا', 'أكشن'],
    releaseYear: null,
    poster: 'poster.jpg',
    description:
      'شاب بياخد سيستم غريب بيديله مهام، وكل مهمة بيخلصها بتخليه أقوى وبتقربه من إنه يبقى سيد المدينة.\n' +
      'أكشن ودراما من نفس كاتب المهندس الأعظم.',
    complete: false,
    chapters: chapterRange(1, 180),
  },
];

// The store interface, deliberately tiny:
//   putChapter({ workId, chapter, buffer, fileName }) -> { bytes, chunks }
//   getChapter({ workId, chapter })                   -> { buffer, fileName }
//   hasChapter({ workId, chapter })                   -> boolean
//   describeChapter({ workId, chapter })              -> { bytes, chunks } | null
//   listChapters({ workId, declared })                -> [chapter numbers actually stored]
//   putPoster({ workId, buffer, contentType })        -> { bytes }
//   getPoster({ workId })                             -> { buffer, contentType } | null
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

    async listChapters({ workId, declared = [] }) {
      // The key-value store cannot list its keys cheaply, so this asks about the
      // numbers the catalogue declares and keeps the ones that answer.
      const found = [];
      for (let i = 0; i < declared.length; i += 20) {
        const slice = declared.slice(i, i + 20);
        const done = await Promise.all(
          slice.map(async (n) => ((await this.describeChapter({ workId, chapter: n }).catch(() => null)) ? n : null)),
        );
        for (const n of done) if (n) found.push(n);
      }
      return found.sort((a, b) => a - b);
    },

    async putPoster({ workId, buffer, contentType = 'image/jpeg' }) {
      if (!buffer?.length) throw new Error('empty poster');
      const data = b64(buffer);
      const chunks = [];
      for (let i = 0; i < data.length; i += chunkBytes) chunks.push(data.slice(i, i + chunkBytes));
      for (let i = 0; i < chunks.length; i += 1) await kv.setValue(`${prefix}:${workId}:poster:${i}`, chunks[i]);
      await kv.setValue(
        `${prefix}:${workId}:poster:manifest`,
        JSON.stringify({ chunks: chunks.length, bytes: buffer.length, contentType }),
      );
      return { bytes: buffer.length };
    },

    async getPoster({ workId }) {
      const raw = await kv.getValue(`${prefix}:${workId}:poster:manifest`).catch(() => null);
      if (!raw) return null;
      const manifest = JSON.parse(raw);
      const parts = [];
      for (let i = 0; i < manifest.chunks; i += 1) {
        const part = await kv.getValue(`${prefix}:${workId}:poster:${i}`);
        if (!part) return null;
        parts.push(part);
      }
      return { buffer: unb64(parts.join('')), contentType: manifest.contentType || 'image/jpeg' };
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

// The public read path, /reader/<work>/<chapter>.pdf, parsed here so the route
// has nothing to trust: a work id is a catalogue id and a chapter is a number,
// and anything else is not a path at all. A crafted segment cannot reach the
// store because the key is rebuilt from these two values, never from the URL.
export function parseChapterPath(pathname) {
  const match = String(pathname || '').match(/^\/reader\/([^/]*)\/([^/]*)\.pdf$/);
  if (!match) return null;
  const workId = match[1];
  const chapterText = match[2];
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(workId)) return null;
  if (!/^\d{1,4}$/.test(chapterText)) return null;
  const chapter = Number(chapterText);
  if (!Number.isInteger(chapter) || chapter < 1) return null;
  return { workId, chapter };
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
// The bucket store: any S3-compatible bucket (Filebase today), signed with
// SigV4 by hand so the bot still needs no new dependency. Only the four methods
// above are implemented, which is what lets the reader stop caring where the
// pages live.
//
// A chapter is one object, kinbot/reader/<workId>/<chapter>.pdf. Its Arabic
// file name cannot ride in S3 metadata (that is ASCII only), so it is a small
// sidecar object beside it, <chapter>.pdf.name.

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const urlKey = (key) => key.split('/').map(encodeURIComponent).join('/');
const amzDateOf = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function createS3ChapterStore({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  prefix = 'kinbot/reader',
  accessKey = String(env.B2_KEY_ID || '').trim(),
  secretKey = String(env.B2_APP_KEY || '').trim(),
  bucket = String(env.B2_BUCKET || '').trim(),
  endpoint = String(env.B2_ENDPOINT || 'https://s3.filebase.io').trim().replace(/\/+$/, ''),
  region = String(env.B2_REGION || 'auto').trim() || 'auto',
} = {}) {
  if (!accessKey || !secretKey || !bucket) {
    throw new Error('READER_STORE=s3 needs B2_KEY_ID, B2_APP_KEY and B2_BUCKET');
  }
  const host = new URL(endpoint).host;
  const objectKey = (workId, chapter) => `${prefix}/${workId}/${chapter}.pdf`;

  function signingKey(dateStamp) {
    return hmac(hmac(hmac(hmac(`AWS4${secretKey}`, dateStamp), region), 's3'), 'aws4_request');
  }

  // One signed request. Path-style, so the bucket is the first path segment,
  // which is what Filebase and the other S3 clones expect.
  async function send({ method, key = '', query = '', body = null, headers = {} }) {
    const canonicalUri = `/${bucket}${key ? `/${urlKey(key)}` : ''}`;
    const payloadHash = sha256Hex(body || Buffer.alloc(0));
    const amzDate = amzDateOf(now());
    const dateStamp = amzDate.slice(0, 8);
    const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
    const canonicalRequest = [
      method,
      canonicalUri,
      query,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');
    const scope = `${dateStamp}/${region}/s3/aws4_request`;
    const signature = hmac(
      signingKey(dateStamp),
      ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n'),
    ).toString('hex');
    return fetchImpl(`${endpoint}${canonicalUri}${query ? `?${query}` : ''}`, {
      method,
      headers: {
        ...headers,
        Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
      },
      body: body || undefined,
    });
  }

  const put = (key, body, contentType) =>
    send({ method: 'PUT', key, body, headers: { 'Content-Type': contentType } });

  async function readName(workId, chapter) {
    try {
      const res = await send({ method: 'GET', key: `${objectKey(workId, chapter)}.name` });
      if (!res.ok) return '';
      return (await res.text()).trim();
    } catch {
      return '';
    }
  }

  return {
    kind: 's3',
    async putChapter({ workId, chapter, buffer, fileName = '' }) {
      if (!buffer?.length) throw new Error('empty chapter');
      const written = await put(objectKey(workId, chapter), buffer, 'application/pdf');
      if (!written.ok) throw new Error(`s3 upload failed (${written.status})`);
      if (fileName) {
        const side = await put(
          `${objectKey(workId, chapter)}.name`,
          Buffer.from(fileName, 'utf8'),
          'text/plain; charset=utf-8',
        );
        if (!side.ok) throw new Error(`s3 name upload failed (${side.status})`);
      }
      return { bytes: buffer.length, chunks: 1 };
    },

    async getChapter({ workId, chapter }) {
      const res = await send({ method: 'GET', key: objectKey(workId, chapter) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`s3 download failed (${res.status})`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!buffer.length) return null;
      const fileName = await readName(workId, chapter);
      return { buffer, fileName: fileName || `${workId}-${chapter}.pdf` };
    },

    async hasChapter({ workId, chapter }) {
      const res = await send({ method: 'HEAD', key: objectKey(workId, chapter) });
      return res.ok;
    },

    async describeChapter({ workId, chapter }) {
      const res = await send({ method: 'HEAD', key: objectKey(workId, chapter) });
      if (!res.ok) return null;
      const length = Number(res.headers?.get?.('content-length') || 0);
      return { bytes: length > 0 ? length : null, chunks: 1 };
    },

    async listChapters({ workId }) {
      const query = `list-type=2&max-keys=1000&prefix=${encodeURIComponent(`${prefix}/${workId}/`)}`;
      const res = await send({ method: 'GET', query });
      if (!res.ok) throw new Error(`s3 list failed (${res.status})`);
      const text = await res.text();
      const numbers = [];
      for (const match of text.matchAll(/<Key>([^<]+)<\/Key>/g)) {
        const name = match[1].slice(`${prefix}/${workId}/`.length);
        const hit = name.match(/^(\d+)\.pdf$/);
        if (hit) numbers.push(Number(hit[1]));
      }
      return numbers.sort((a, b) => a - b);
    },

    async putPoster({ workId, buffer, contentType = 'image/jpeg' }) {
      if (!buffer?.length) throw new Error('empty poster');
      const written = await put(`${prefix}/${workId}/poster.jpg`, buffer, contentType);
      if (!written.ok) throw new Error(`s3 poster upload failed (${written.status})`);
      return { bytes: buffer.length };
    },

    async getPoster({ workId }) {
      const res = await send({ method: 'GET', key: `${prefix}/${workId}/poster.jpg` });
      if (!res.ok) return null;
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!buffer.length) return null;
      return { buffer, contentType: 'image/jpeg' };
    },

    async stats() {
      const query = `list-type=2&max-keys=1000&prefix=${encodeURIComponent(`${prefix}/`)}`;
      const res = await send({ method: 'GET', query });
      if (!res.ok) throw new Error(`s3 list failed (${res.status})`);
      const text = await res.text();
      const entries = [...text.matchAll(/<Key>([^<]+)<\/Key>\s*<LastModified>[^<]*<\/LastModified>\s*<ETag>[^<]*<\/ETag>\s*<Size>(\d+)<\/Size>/g)];
      const chapters = entries.filter((match) => match[1].endsWith('.pdf'));
      return {
        chapters: chapters.length,
        bytes: chapters.reduce((sum, match) => sum + Number(match[2]), 0),
        countedFrom: 'bucket',
      };
    },
  };
}

// READER_STORE picks the store: `kv` (the pilot, the default) or `s3` for any
// S3-compatible bucket. `b2` is accepted as another name for the same S3 path,
// because the bucket settings are still called B2_* and an old instruction that
// says READER_STORE=b2 must not land the chapters in a store that is gone.
export function createChapterStoreFromEnv({ kv, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const wanted = String(env.READER_STORE || 'kv').trim().toLowerCase();
  if (wanted === 's3' || wanted === 'b2') {
    try {
      return createS3ChapterStore({ env, fetchImpl });
    } catch (err) {
      // A missing setting must not take the bot offline: the pilot store still
      // works, so fall back and say so loudly enough to fix it from the log.
      console.error(`reader: s3 misconfigured (${err.message}); falling back to kv`);
      return createKvChapterStore({ kv });
    }
  }
  if (wanted !== 'kv') console.error(`reader: unknown READER_STORE=${wanted}; using kv`);
  return createKvChapterStore({ kv });
}
