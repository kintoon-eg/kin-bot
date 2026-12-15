import test from 'node:test';
import assert from 'node:assert/strict';
import {
  READER_CATALOG,
  chapterOf,
  chapterRange,
  createB2ChapterStore,
  createChapterStoreFromEnv,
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

// A fake B2: the three calls the store makes, and a map of the objects it holds,
// so the store's behaviour is tested without a network or an account.
function fakeB2({ objects = new Map() } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url) === 'https://api.backblazeb2.com/b2_authorize_account') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          authorizationToken: 'account-token',
          apiUrl: 'https://api001.backblazeb2.com',
          downloadUrl: 'https://f001.backblazeb2.com',
          allowed: { bucketId: 'bucket-id', bucketName: 'kinbot' },
        }),
      };
    }
    if (String(url).includes('/b2_get_upload_url')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ uploadUrl: 'https://pod.backblazeb2.com/up', authorizationToken: 'upload-token' }),
      };
    }
    if (String(url) === 'https://pod.backblazeb2.com/up') {
      const key = decodeURIComponent(init.headers['X-Bz-File-Name']);
      objects.set(key, Buffer.from(init.body));
      return { ok: true, status: 200, json: async () => ({ fileName: key }) };
    }
    if (String(url).includes('/b2_list_file_names')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          files: [...objects.keys()].map((name) => ({ fileName: name, contentLength: objects.get(name).length })),
        }),
      };
    }
    if (String(url).startsWith('https://f001.backblazeb2.com/file/kinbot/')) {
      const key = decodeURIComponent(String(url).split('/file/kinbot/')[1]);
      const body = objects.get(key);
      if (!body) {
        return { ok: false, status: 404, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
      }
      return {
        ok: true,
        status: 200,
        text: async () => body.toString('utf8'),
        arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length),
      };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { calls, objects, fetchImpl };
}

const b2Env = {
  B2_KEY_ID: 'key-id',
  B2_APP_KEY: 'app-key',
  B2_BUCKET: 'kinbot',
};

test('the catalogue runs to 130 chapters, and extending it is one number', () => {
  const work = READER_CATALOG.find((candidate) => candidate.id === 'greatest-estate');
  assert.equal(work.chapters.length, 130);
  assert.equal(chapterOf(work, 130).n, 130);
  assert.equal(chapterOf(work, 131), null);
  assert.equal(nextChapter(work, 129).n, 130);
  assert.deepEqual(chapterRange(1, 3), [{ n: 1 }, { n: 2 }, { n: 3 }]);
});

test('the key-value store describes a chapter without downloading it', async () => {
  const kv = fakeKv();
  const store = createKvChapterStore({ kv });
  assert.equal(await store.describeChapter({ workId: 'greatest-estate', chapter: 1 }), null);
  await store.putChapter({ workId: 'greatest-estate', chapter: 1, buffer: Buffer.from('x'.repeat(500)), fileName: 'a.pdf' });
  const described = await store.describeChapter({ workId: 'greatest-estate', chapter: 1 });
  assert.equal(described.bytes, 500);
  assert.equal(described.chunks, 1);
});

test('the bucket store reads a chapter size from Content-Range', async () => {
  const fake = fakeB2();
  const store = createB2ChapterStore({ env: b2Env, fetchImpl: fake.fetchImpl });
  await store.putChapter({ workId: 'greatest-estate', chapter: 4, buffer: Buffer.from('pdf-bytes') });
  const described = await store.describeChapter({ workId: 'greatest-estate', chapter: 4 });
  assert.equal(described.chunks, 1);
  assert.equal(await store.describeChapter({ workId: 'greatest-estate', chapter: 5 }), null);
});

test('the bucket store puts a chapter as one object plus its Arabic name beside it', async () => {
  const fake = fakeB2();
  const store = createB2ChapterStore({ env: b2Env, fetchImpl: fake.fetchImpl });
  const buffer = Buffer.from('%PDF-1.4 hello');
  const out = await store.putChapter({
    workId: 'greatest-estate',
    chapter: 3,
    buffer,
    fileName: 'المهندس الأعظم - الفصل 3.pdf',
  });
  assert.equal(out.bytes, buffer.length);
  assert.ok(fake.objects.has('kinbot/reader/greatest-estate/3.pdf'));
  assert.ok(fake.objects.has('kinbot/reader/greatest-estate/3.pdf.name'));
  assert.equal(
    fake.objects.get('kinbot/reader/greatest-estate/3.pdf.name').toString('utf8'),
    'المهندس الأعظم - الفصل 3.pdf',
  );
  const upload = fake.calls.find((call) => call.url === 'https://pod.backblazeb2.com/up');
  assert.equal(upload.init.headers['Content-Type'], 'application/pdf');
  assert.equal(upload.init.headers['Content-Length'], String(buffer.length));
  assert.match(upload.init.headers['X-Bz-Content-Sha1'], /^[0-9a-f]{40}$/);
  assert.equal(upload.init.headers['X-Bz-File-Name'], 'kinbot/reader/greatest-estate/3.pdf');
});

test('the bucket store reads a chapter back with its stored name', async () => {
  const fake = fakeB2();
  const store = createB2ChapterStore({ env: b2Env, fetchImpl: fake.fetchImpl });
  const buffer = Buffer.from('%PDF-1.4 pages');
  await store.putChapter({ workId: 'greatest-estate', chapter: 1, buffer, fileName: 'الفصل 1.pdf' });
  const got = await store.getChapter({ workId: 'greatest-estate', chapter: 1 });
  assert.deepEqual(Buffer.from(got.buffer), buffer);
  assert.equal(got.fileName, 'الفصل 1.pdf');
  assert.equal(await store.hasChapter({ workId: 'greatest-estate', chapter: 1 }), true);
});

test('a chapter that was never loaded is null, not an error', async () => {
  const fake = fakeB2();
  const store = createB2ChapterStore({ env: b2Env, fetchImpl: fake.fetchImpl });
  assert.equal(await store.getChapter({ workId: 'greatest-estate', chapter: 9 }), null);
  assert.equal(await store.hasChapter({ workId: 'greatest-estate', chapter: 9 }), false);
});

test('an expired token is renewed once and the same request repeated', async () => {
  const fake = fakeB2();
  const base = fake.fetchImpl;
  let seen = 0;
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith('https://f001.backblazeb2.com/file/')) {
      seen += 1;
      if (seen === 1) return { ok: false, status: 401, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
    }
    return base(url, init);
  };
  const store = createB2ChapterStore({ env: b2Env, fetchImpl });
  await store.putChapter({ workId: 'greatest-estate', chapter: 2, buffer: Buffer.from('pdf') });
  const got = await store.getChapter({ workId: 'greatest-estate', chapter: 2 });
  assert.equal(Buffer.from(got.buffer).toString('utf8'), 'pdf');
  const auths = fake.calls.filter((call) => call.url === 'https://api.backblazeb2.com/b2_authorize_account');
  assert.equal(auths.length, 2);
});

test('the store is chosen by READER_STORE, and b2 needs its three settings', async () => {
  const kv = fakeKv();
  const fromKv = createChapterStoreFromEnv({ kv, env: {} });
  assert.equal((await fromKv.stats()).countedFrom, 'catalogue');
  await fromKv.putChapter({ workId: 'greatest-estate', chapter: 1, buffer: Buffer.from('pdf') });
  assert.equal(Buffer.from((await fromKv.getChapter({ workId: 'greatest-estate', chapter: 1 })).buffer).toString(), 'pdf');

  const fake = fakeB2();
  const fromB2 = createChapterStoreFromEnv({ kv, env: { ...b2Env, READER_STORE: 'b2' }, fetchImpl: fake.fetchImpl });
  await fromB2.putChapter({ workId: 'greatest-estate', chapter: 1, buffer: Buffer.from('pdf') });
  assert.ok(fake.objects.has('kinbot/reader/greatest-estate/1.pdf'));
  const stats = await fromB2.stats();
  assert.equal(stats.countedFrom, 'bucket');
  assert.equal(stats.chapters, 1);

  // A half-configured bucket must not take the bot offline.
  const halfB2 = createChapterStoreFromEnv({ kv, env: { READER_STORE: 'b2', B2_KEY_ID: 'x' } });
  assert.equal(halfB2.kind, 'kv');
  assert.equal(createChapterStoreFromEnv({ kv, env: { READER_STORE: 's3' } }).kind, 'kv');
  assert.throws(() => createB2ChapterStore({ env: { B2_KEY_ID: 'x' }, fetchImpl: fake.fetchImpl }), /B2_BUCKET/);
});
