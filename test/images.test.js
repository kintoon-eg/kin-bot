import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { parseCommand } from '../src/commands.js';
import { pickCandidates, searchImages, searchUrl, sniffMime } from '../src/images.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function fakeFetch({ results, images = {}, fail = [] }) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    if (url.startsWith('https://api.openverse.org')) {
      return { ok: true, status: 200, async json() { return { result_count: results.length, results }; } };
    }
    if (fail.includes(url)) return { ok: false, status: 404, async arrayBuffer() { return new ArrayBuffer(0); } };
    const body = images[url];
    if (!body) return { ok: false, status: 404, async arrayBuffer() { return new ArrayBuffer(0); } };
    return { ok: true, status: 200, async arrayBuffer() { return body.buffer.slice(body.byteOffset, body.byteOffset + body.length); } };
  };
  impl.calls = calls;
  return impl;
}

const item = (n, extra = {}) => {
  const extension = extra.extension || 'jpg';
  return {
    url: `https://example.test/${n}.${extension}`,
    thumbnail: `https://example.test/${n}_thumb.jpg`,
    width: 1024,
    height: 768,
    ...extra,
  };
};

test('.صور is a command and keeps the rest of the line as the word', () => {
  assert.deepEqual(parseCommand('.صور قطة'), { type: 'images', query: 'قطة' });
  assert.deepEqual(parseCommand('صور'), { type: 'images', query: '' });
  assert.equal(parseCommand('.صور').type, 'images');
});

test('the query is encoded into the openverse url', () => {
  const url = searchUrl('قطة');
  assert.match(url, /^https:\/\/api\.openverse\.org\/v1\/images\//);
  assert.match(url, /q=%D9%82%D8%B7%D8%A9/);
});

test('only jpeg and png results are kept, without duplicates', () => {
  const picked = pickCandidates([
    item(1),
    item(1),
    item(2, { extension: 'gif' }),
    item(4, { extension: 'webp' }),
    item(3, { extension: 'png' }),
    { url: 'not-a-url', extension: 'jpg' },
  ]);
  assert.deepEqual(picked.map((p) => p.full), ['https://example.test/1.jpg', 'https://example.test/3.png']);
});

test('the type comes from the bytes', () => {
  assert.equal(sniffMime(JPEG), 'image/jpeg');
  assert.equal(sniffMime(PNG), 'image/png');
  assert.equal(sniffMime(Buffer.from('<html>')), null);
});

test('six pictures come back, with the thumbnail used when the original is too big', async () => {
  const big = Buffer.concat([JPEG, Buffer.alloc(4096)]);
  const small = Buffer.concat([JPEG, Buffer.alloc(64)]);
  const results = [1, 2, 3, 4, 5, 6, 7].map((n) => item(n));
  const images = {};
  for (const n of [1, 2, 3, 4, 5, 6]) images[`https://example.test/${n}.jpg`] = small;
  images['https://example.test/1.jpg'] = big;
  images['https://example.test/1_thumb.jpg'] = small;
  const fetchImpl = fakeFetch({ results, images });
  const out = await searchImages({ query: 'قطة', fetchImpl, maxBytes: 1024 });
  assert.equal(out.length, 6);
  assert.equal(out[0].buffer.length, small.length);
  assert.equal(out[0].mimetype, 'image/jpeg');
  assert.ok(fetchImpl.calls.includes('https://example.test/1_thumb.jpg'));
});

test('an html page served as a picture is refused', async () => {
  const results = [item(1)];
  const fetchImpl = fakeFetch({ results, images: { 'https://example.test/1.jpg': Buffer.from('<html>nope</html>') } });
  const out = await searchImages({ query: 'قطة', fetchImpl });
  assert.equal(out.length, 0);
});

function harness(images) {
  const sent = [];
  const responder = {
    async sendText(chatId, body) {
      sent.push({ kind: 'text', body });
    },
    async sendImageBuffer({ buffer, caption }) {
      sent.push({ kind: 'image', bytes: buffer.length, caption });
    },
  };
  const handler = createHandler({
    config: {},
    responder,
    downloader: {},
    limiter: createRateLimiter({ windowMs: 60000, max: 10, dailyMax: 100 }),
    logger: { log() {}, warn() {}, error() {} },
    imageApi: {
      async searchImages({ count }) {
        if (images instanceof Error) throw images;
        return images.slice(0, count);
      },
    },
  });
  return { handler, sent };
}

const dm = (text) => ({
  chatId: '201125649962@s.whatsapp.net',
  senderId: '201125649962@s.whatsapp.net',
  isGroup: false,
  text,
  quoted: null,
  fromMe: false,
  senderName: '',
});

test('.صور sends six pictures with one caption', async () => {
  const six = Array.from({ length: 6 }, () => ({ buffer: Buffer.alloc(100), mimetype: 'image/jpeg' }));
  const { handler, sent } = harness(six);
  await handler(dm('.صور قطة'));
  assert.equal(sent.filter((s) => s.kind === 'image').length, 6);
  assert.equal(sent[0].caption, 'KIN TON — قطة');
  assert.equal(sent[1].caption, undefined);
});

test('.صور with no word explains how to use it', async () => {
  const { handler, sent } = harness([]);
  await handler(dm('.صور'));
  assert.match(sent[0].body, /\.صور قطة/);
});

test('.صور says so when nothing is found', async () => {
  const { handler, sent } = harness([]);
  await handler(dm('.صور كلمةمشموجودة'));
  assert.match(sent[0].body, /مفيش صور/);
});

test('.صور reports a failure instead of going silent', async () => {
  const { handler, sent } = harness(new Error('openverse 500'));
  await handler(dm('.صور قطة'));
  assert.match(sent[0].body, /حصلت مشكلة/);
});
