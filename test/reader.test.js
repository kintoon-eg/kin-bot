import test from 'node:test';
import assert from 'node:assert/strict';
import {
  READER_CATALOG,
  chapterOf,
  createKvChapterStore,
  nextChapter,
  previousChapter,
  readProgress,
  writeProgress,
} from '../src/reader.js';

function fakeKv() {
  const values = new Map();
  return {
    values,
    async getValue(key) {
      return values.has(key) ? values.get(key) : null;
    },
    async setValue(key, value) {
      values.set(key, value);
      return true;
    },
  };
}

const work = {
  id: 'demo',
  ar: 'عمل تجريبي',
  chapters: [{ n: 1 }, { n: 2 }, { n: 5 }],
};

test('a chapter is stored in chunks and comes back byte for byte', async () => {
  const kv = fakeKv();
  const store = createKvChapterStore({ kv, chunkBytes: 1000 });
  const buffer = Buffer.from('x'.repeat(4500));
  const put = await store.putChapter({ workId: 'demo', chapter: 1, buffer, fileName: 'demo-001.pdf' });
  assert.equal(put.bytes, 4500);
  assert.ok(put.chunks >= 5, 'split into chunks the store can take');

  const got = await store.getChapter({ workId: 'demo', chapter: 1 });
  assert.equal(got.buffer.length, 4500);
  assert.deepEqual(got.buffer, buffer);
  assert.equal(got.fileName, 'demo-001.pdf');
  assert.equal(await store.hasChapter({ workId: 'demo', chapter: 1 }), true);
  assert.equal(await store.hasChapter({ workId: 'demo', chapter: 2 }), false);
});

test('a half-written chapter reads as missing, never as a broken file', async () => {
  const kv = fakeKv();
  const store = createKvChapterStore({ kv, chunkBytes: 1000 });
  await store.putChapter({ workId: 'demo', chapter: 1, buffer: Buffer.from('y'.repeat(3000)) });
  // drop one chunk, as a failed write would
  kv.values.delete('kinbot:reader:demo:1:1');
  assert.equal(await store.getChapter({ workId: 'demo', chapter: 1 }), null);
});

test('chapters move forward and back by their own numbers, not by index', () => {
  assert.equal(nextChapter(work, 1).n, 2);
  assert.equal(nextChapter(work, 2).n, 5);
  assert.equal(nextChapter(work, 5), null);
  assert.equal(previousChapter(work, 5).n, 2);
  assert.equal(previousChapter(work, 1), null);
  assert.equal(chapterOf(work, 5).n, 5);
  assert.equal(chapterOf(work, 3), null);
});

test('progress is kept per person and per work', async () => {
  const kv = fakeKv();
  await writeProgress({ kv, userId: 'u1', workId: 'demo', chapter: 2 });
  assert.equal((await readProgress({ kv, userId: 'u1', workId: 'demo' })).chapter, 2);
  assert.equal(await readProgress({ kv, userId: 'u2', workId: 'demo' }), null);
  assert.equal(await readProgress({ kv, userId: 'u1', workId: 'other' }), null);
});

test('every work in the catalogue carries its title, its chapters and its credit', () => {
  for (const work of READER_CATALOG) {
    assert.ok(work.id && work.ar && work.title, work.id);
    assert.ok(Array.isArray(work.chapters) && work.chapters.length, work.id);
    assert.ok(work.credit, `${work.id} needs a credit line`);
    for (const chapter of work.chapters) assert.ok(Number.isInteger(chapter.n) && chapter.n > 0);
  }
});
