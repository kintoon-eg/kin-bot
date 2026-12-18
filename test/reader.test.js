import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  READER_CATALOG,
  chapterOf,
  chapterRange,
  parseChapterPath,
  createS3ChapterStore,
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
    // A credit line may be empty while it is being asked for, but it must exist
    // as a field: an unknown credit is left out of the caption, never invented.
    assert.equal(typeof work.credit, 'string', `${work.id} needs a credit field`);
    for (const chapter of work.chapters) assert.ok(Number.isInteger(chapter.n) && chapter.n > 0);
  }
});

// A fake S3: the calls the store makes and the objects it holds, so the signing
// and the four methods are tested without a network or an account.
function fakeS3({ objects = new Map() } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const u = new URL(String(url));
    const path = decodeURIComponent(u.pathname.replace(/^\//, ''));
    const method = init.method || 'GET';
    if (u.searchParams.get('list-type') === '2') {
      const keys = [...objects.keys()].sort();
      const xml = `<?xml version="1.0"?><ListBucketResult>${keys
        .map(
          (key) =>
            `<Contents><Key>${key}</Key><LastModified>2026-12-16T01:00:00.000Z</LastModified><ETag>"x"</ETag><Size>${objects.get(key).length}</Size></Contents>`,
        )
        .join('')}</ListBucketResult>`;
      return { ok: true, status: 200, text: async () => xml };
    }
    if (method === 'PUT') {
      objects.set(path, Buffer.from(init.body));
      return { ok: true, status: 200, text: async () => '' };
    }
    const body = objects.get(path);
    if (!body) {
      return {
        ok: false,
        status: 404,
        text: async () => '',
        arrayBuffer: async () => new ArrayBuffer(0),
        headers: { get: () => null },
      };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: (name) => (String(name).toLowerCase() === 'content-length' ? String(body.length) : null) },
      text: async () => body.toString('utf8'),
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length),
    };
  };
  return { calls, objects, fetchImpl };
}

const s3Env = {
  B2_KEY_ID: 'key-id',
  B2_APP_KEY: 'app-key',
  B2_BUCKET: 'kinbot-chapters',
};
const fixedNow = () => new Date('2026-12-16T01:15:00Z');

test('the bucket store signs every request with SigV4, path-style, region auto', async () => {
  const fake = fakeS3();
  const store = createS3ChapterStore({ env: s3Env, fetchImpl: fake.fetchImpl, now: fixedNow });
  const buffer = Buffer.from('%PDF-1.4 hello');
  const out = await store.putChapter({
    workId: 'greatest-estate',
    chapter: 3,
    buffer,
    fileName: 'المهندس الأعظم - الفصل 3.pdf',
  });
  assert.equal(out.bytes, buffer.length);
  assert.equal(out.chunks, 1);
  const first = fake.calls[0];
  assert.equal(first.init.method, 'PUT');
  assert.equal(first.url, 'https://s3.filebase.io/kinbot-chapters/kinbot/reader/greatest-estate/3.pdf');
  assert.equal(first.init.headers['x-amz-date'], '20261216T011500Z');
  assert.equal(first.init.headers['x-amz-content-sha256'], createHash('sha256').update(buffer).digest('hex'));
  assert.match(
    first.init.headers.Authorization,
    /^AWS4-HMAC-SHA256 Credential=key-id\/20261216\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
  );
  assert.ok(fake.objects.has('kinbot-chapters/kinbot/reader/greatest-estate/3.pdf'));
  assert.equal(
    fake.objects.get('kinbot-chapters/kinbot/reader/greatest-estate/3.pdf.name').toString('utf8'),
    'المهندس الأعظم - الفصل 3.pdf',
  );
});

test('the bucket store reads a chapter back with its stored name', async () => {
  const fake = fakeS3();
  const store = createS3ChapterStore({ env: s3Env, fetchImpl: fake.fetchImpl, now: fixedNow });
  const buffer = Buffer.from('%PDF-1.4 pages');
  await store.putChapter({ workId: 'greatest-estate', chapter: 1, buffer, fileName: 'الفصل 1.pdf' });
  const got = await store.getChapter({ workId: 'greatest-estate', chapter: 1 });
  assert.deepEqual(Buffer.from(got.buffer), buffer);
  assert.equal(got.fileName, 'الفصل 1.pdf');
  assert.equal(await store.hasChapter({ workId: 'greatest-estate', chapter: 1 }), true);
});

test('a chapter that was never loaded is null, not an error', async () => {
  const fake = fakeS3();
  const store = createS3ChapterStore({ env: s3Env, fetchImpl: fake.fetchImpl, now: fixedNow });
  assert.equal(await store.getChapter({ workId: 'greatest-estate', chapter: 9 }), null);
  assert.equal(await store.hasChapter({ workId: 'greatest-estate', chapter: 9 }), false);
  assert.equal(await store.describeChapter({ workId: 'greatest-estate', chapter: 9 }), null);
});

test('the bucket store describes a chapter from its size, and counts what it holds', async () => {
  const fake = fakeS3();
  const store = createS3ChapterStore({ env: s3Env, fetchImpl: fake.fetchImpl, now: fixedNow });
  await store.putChapter({ workId: 'greatest-estate', chapter: 4, buffer: Buffer.from('pdf-bytes') });
  await store.putChapter({ workId: 'greatest-estate', chapter: 5, buffer: Buffer.from('pdf-bytes-two') });
  assert.equal((await store.describeChapter({ workId: 'greatest-estate', chapter: 4 })).bytes, 9);
  const stats = await store.stats();
  assert.equal(stats.countedFrom, 'bucket');
  assert.equal(stats.chapters, 2);
  assert.equal(stats.bytes, 9 + 13);
});

test('the store is chosen by READER_STORE, and a half-configured bucket falls back to kv', async () => {
  const kv = fakeKv();
  const fromKv = createChapterStoreFromEnv({ kv, env: {} });
  assert.equal(fromKv.kind, 'kv');
  assert.equal((await fromKv.stats()).countedFrom, 'catalogue');
  await fromKv.putChapter({ workId: 'greatest-estate', chapter: 1, buffer: Buffer.from('pdf') });
  assert.equal(Buffer.from((await fromKv.getChapter({ workId: 'greatest-estate', chapter: 1 })).buffer).toString(), 'pdf');

  const fake = fakeS3();
  for (const name of ['s3', 'b2']) {
    const store = createChapterStoreFromEnv({
      kv,
      env: { ...s3Env, READER_STORE: name },
      fetchImpl: fake.fetchImpl,
    });
    assert.equal(store.kind, 's3', name);
  }
  const live = createChapterStoreFromEnv({ kv, env: { ...s3Env, READER_STORE: 's3' }, fetchImpl: fake.fetchImpl });
  await live.putChapter({ workId: 'greatest-estate', chapter: 1, buffer: Buffer.from('pdf') });
  assert.ok(fake.objects.has('kinbot-chapters/kinbot/reader/greatest-estate/1.pdf'));

  assert.equal(createChapterStoreFromEnv({ kv, env: { READER_STORE: 's3', B2_KEY_ID: 'x' } }).kind, 'kv');
  assert.equal(createChapterStoreFromEnv({ kv, env: { READER_STORE: 's3' } }).kind, 'kv');
  assert.equal(createChapterStoreFromEnv({ kv, env: { READER_STORE: 'wat' } }).kind, 'kv');
  assert.throws(() => createS3ChapterStore({ env: { B2_KEY_ID: 'x' }, fetchImpl: fake.fetchImpl }), /B2_BUCKET/);
});

test('a cover goes into the same store and comes back out', async () => {
  const kv = fakeKv();
  const store = createKvChapterStore({ kv });
  assert.equal(await store.getPoster({ workId: 'greatest-estate' }), null);
  await store.putPoster({ workId: 'greatest-estate', buffer: Buffer.from('jpeg-bytes'), contentType: 'image/jpeg' });
  const got = await store.getPoster({ workId: 'greatest-estate' });
  assert.equal(Buffer.from(got.buffer).toString('utf8'), 'jpeg-bytes');
  assert.equal(got.contentType, 'image/jpeg');

  const fake = fakeS3();
  const bucket = createS3ChapterStore({ env: s3Env, fetchImpl: fake.fetchImpl, now: fixedNow });
  await bucket.putPoster({ workId: 'greatest-estate', buffer: Buffer.from('jpeg-bytes') });
  assert.ok(fake.objects.has('kinbot-chapters/kinbot/reader/greatest-estate/poster.jpg'));
  assert.equal(Buffer.from((await bucket.getPoster({ workId: 'greatest-estate' })).buffer).toString('utf8'), 'jpeg-bytes');
  assert.equal(await bucket.getPoster({ workId: 'other-work' }), null);
});

test('every work carries what a pick needs: cover, description, credit, chapters', () => {
  for (const work of READER_CATALOG) {
    assert.ok(work.id && work.ar && typeof work.credit === 'string', work.id);
    assert.equal(work.poster, 'poster.jpg', work.id);
    assert.ok(String(work.description || '').trim().length > 20, work.id);
    assert.ok(work.chapters.length > 0, work.id);
  }
});

test('the public path parses to a catalogue id and a number, and nothing else', () => {
  assert.deepEqual(parseChapterPath('/reader/greatest-estate/100.pdf'), { workId: 'greatest-estate', chapter: 100 });
  assert.deepEqual(parseChapterPath('/reader/metropolitan-supremacy/7.pdf'), { workId: 'metropolitan-supremacy', chapter: 7 });
  // Nothing that could walk out of the prefix, and nothing that is not a chapter.
  assert.equal(parseChapterPath('/reader/../../etc/passwd'), null);
  assert.equal(parseChapterPath('/reader/greatest-estate/../../secret.pdf'), null);
  assert.equal(parseChapterPath('/reader/greatest-estate%2F..%2Fx/1.pdf'), null);
  assert.equal(parseChapterPath('/reader/greatest-estate/0.pdf'), null);
  assert.equal(parseChapterPath('/reader/greatest-estate/-1.pdf'), null);
  assert.equal(parseChapterPath('/reader/greatest-estate/1e3.pdf'), null);
  assert.equal(parseChapterPath('/reader/greatest-estate/1.pdf/extra'), null);
  assert.equal(parseChapterPath('/reader//1.pdf'), null);
  assert.equal(parseChapterPath('/readerx/greatest-estate/1.pdf'), null);
  assert.equal(parseChapterPath('/health'), null);
});

test('the public catalog and episodes come from the catalogue and the store', async () => {
  const { catalogEntry, episodesList } = await import('../src/reader-public.js');
  const work = READER_CATALOG[0];
  const entry = catalogEntry({ work, base: 'https://example.test', episodesCount: 202 });
  assert.equal(entry.id, 'greatest-estate');
  assert.equal(entry.title_ar, 'المهندس الأعظم');
  assert.ok(entry.genres.includes('مانهوا'));
  assert.equal(entry.episodes_count, 202);
  assert.equal(entry.status, 'مكتمل');
  assert.equal(entry.image, 'https://example.test/reader/greatest-estate/cover.jpg');
  assert.equal(entry.episodes, 'https://example.test/reader/greatest-estate/episodes.json');
  const episodes = episodesList({ work, base: 'https://example.test', numbers: [1, 2] });
  assert.deepEqual(episodes[0], {
    number: 1,
    title: 'الفصل 1',
    url_ep: 'https://example.test/reader/greatest-estate/1.pdf',
  });
});

test('the key-value store lists only the chapters it really holds', async () => {
  const kv = fakeKv();
  const store = createKvChapterStore({ kv });
  await store.putChapter({ workId: 'greatest-estate', chapter: 2, buffer: Buffer.from('x') });
  await store.putChapter({ workId: 'greatest-estate', chapter: 5, buffer: Buffer.from('x') });
  assert.deepEqual(await store.listChapters({ workId: 'greatest-estate', declared: [1, 2, 3, 4, 5] }), [2, 5]);
});

test('the anime index is an array, and the bundled files keep their shape', async () => {
  const { readFile } = await import('node:fs/promises');
  const index = JSON.parse(await readFile(new URL('../assets/anime/anime.json', import.meta.url), 'utf8'));
  assert.equal(Array.isArray(index), true);
  // The app's bundled titles come from its own catalogue; this file is the
  // remote one, and every entry must carry the frozen twelve keys.
  for (const entry of index) {
    assert.deepEqual(Object.keys(entry).sort(), [
      'episodes', 'episodes_count', 'genres', 'id', 'image', 'playback', 'release_year',
      'season', 'status', 'story', 'title', 'title_ar',
    ]);
    assert.match(entry.id, /^[a-z0-9][a-z0-9-]{0,63}$/);
    assert.ok(entry.image.startsWith('https://'), entry.id);
  }
  const episodes = JSON.parse(
    await readFile(new URL('../assets/anime/shiotaiou-no-satou-san/episodes.json', import.meta.url), 'utf8'),
  );
  assert.equal(episodes.length, 11);
  assert.deepEqual(Object.keys(episodes[0]), ['number', 'title', 'url_ep']);
  assert.equal(episodes[0].title, 'الحلقة 1 - ساتو-سان البارد');
  const poster = await readFile(new URL('../assets/anime/shiotaiou-no-satou-san/poster.jpg', import.meta.url));
  assert.ok(poster.length > 10000);
  assert.equal(poster[0], 0xff);
  assert.equal(poster[1], 0xd8);
});

test('a launch counts once, a browser never counts as one, and no address is written', async () => {
  const { createOpenMetrics, clientClassOf, clientIpOf } = await import('../src/metrics.js');
  assert.equal(clientClassOf('KINAnime/1.2.49 (Android)'), 'app');
  assert.equal(clientClassOf('Dalvik/2.1.0 (Linux; U; Android 16; SM-A075F Build/x)'), 'app-native');
  assert.equal(clientClassOf('Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36'), 'browser');
  assert.equal(clientClassOf(''), 'other');

  const off = createOpenMetrics({ url: '', token: '' });
  assert.equal(off.enabled, false);
  assert.deepEqual(await off.report(), { enabled: false, days: [] });
  await off.record({ ip: '1.2.3.4', ua: 'KINAnime/1.2.49', path: '/reader/anime.json' }); // a no-op

  const writes = [];
  let firstLaunch = 'OK';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const path = String(url).replace('https://kv.test/', '');
    writes.push(path);
    return { ok: true, json: async () => ({ result: path.startsWith('set/') ? firstLaunch : 1 }) };
  };
  try {
    const on = createOpenMetrics({ url: 'https://kv.test', token: 't', salt: 'pepper' });
    const at = new Date('2026-12-18T22:30:00Z'); // 00:30 Cairo on the 19th
    await on.record({ ip: '203.0.113.9', ua: 'KINAnime/1.2.49 (Android)', path: '/reader/anime.json', now: at });
    assert.ok(writes[0].startsWith('incr/kinbot:reqs:2026-12-19'), writes[0]);
    assert.ok(writes.some((w) => w.startsWith('set/kinbot:launchmark:2026-12-19:')));
    assert.ok(writes.some((w) => w.endsWith('/ex/60/nx')));
    assert.ok(writes.some((w) => w.startsWith('incr/kinbot:launches:2026-12-19')));
    assert.ok(writes.some((w) => w.startsWith('zincrby/kinbot:ual:2026-12-19/1/KINAnime')));
    assert.ok(!writes.some((w) => w.includes('203.0.113.9')), 'the address is never written');

    // The same launch asking for the second startup file is not a second launch.
    writes.length = 0;
    firstLaunch = null;
    await on.record({ ip: '203.0.113.9', ua: 'KINAnime/1.2.49 (Android)', path: '/reader/catalog.json', now: at });
    assert.ok(!writes.some((w) => w.startsWith('incr/kinbot:launches:')), 'no second launch in the window');
    assert.ok(writes.some((w) => w.startsWith('zincrby/kinbot:allsrc:')), 'still counted as a source');

    // A browser on a startup path is counted, but labelled as a browser, because
    // an older build may fetch through a web layer and must not look silent.
    writes.length = 0;
    firstLaunch = 'OK';
    await on.record({ ip: '198.51.100.4', ua: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36', path: '/reader/catalog.json', now: at });
    assert.ok(writes.some((w) => w.startsWith('incr/kinbot:launches:')), 'a browser launch is still a launch');
    assert.ok(
      writes.some((w) => w.startsWith('zincrby/kinbot:ual:') && w.includes('Mozilla')),
      'and it is labelled with its own user agent',
    );

    // An image fetch is volume only.
    writes.length = 0;
    await on.record({ ip: '198.51.100.4', ua: 'Dalvik/2.1.0', path: '/reader/greatest-estate/1.pdf', now: at });
    assert.deepEqual(writes.filter((w) => !w.startsWith('incr/kinbot:reqs:')), []);
  } finally {
    globalThis.fetch = realFetch;
  }

  assert.equal(clientIpOf({ headers: { 'x-forwarded-for': '198.51.100.7, 10.0.0.1' } }), '198.51.100.7');
});
