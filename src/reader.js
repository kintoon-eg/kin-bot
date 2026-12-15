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

export const READER_CATALOG = [
  {
    id: 'greatest-estate',
    ar: 'المهندس الأعظم',
    title: 'The Greatest Estate Designer',
    credit: 'الترجمة: MangaMaster33 / MangaOnyx',
    // Chapters are declared here; the pages live in the store, never in the repo.
    chapters: [
      { n: 1 },
      { n: 2 },
      { n: 3 },
      { n: 4 },
      { n: 5 },
      { n: 6 },
      { n: 7 },
      { n: 8 },
      { n: 9 },
      { n: 10 },
      { n: 11 },
      { n: 12 },
      { n: 13 },
      { n: 14 },
      { n: 15 },
    ],
  },
];

// The store interface, deliberately tiny:
//   putChapter({ workId, chapter, buffer, fileName }) -> { bytes, chunks }
//   getChapter({ workId, chapter })                   -> { buffer, fileName }
//   hasChapter({ workId, chapter })                   -> boolean
//   stats()                                           -> { chapters, bytes }
// Anything with those methods works: the key-value pilot now, an S3 bucket later.

const b64 = (buffer) => Buffer.from(buffer).toString('base64');
const unb64 = (text) => Buffer.from(text, 'base64');

export function createKvChapterStore({ kv, chunkBytes = 400_000, prefix = 'kinbot:reader' } = {}) {
  const base = (workId, chapter) => `${prefix}:${workId}:${chapter}`;
  return {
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

    async stats() {
      // The pilot only needs a rough count; the catalogue knows what it lists.
      return { chapters: READER_CATALOG.reduce((sum, work) => sum + (work.chapters?.length || 0), 0) };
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
