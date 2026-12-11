// The index-based character pool: a round fetches one picture, the cache keeps
// it, and a failed fetch never leaves a game running without an image.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createImageCache, IMAGE_CACHE_LIMIT } from '../src/character-pool.js';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { pickRound } from '../src/characters.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const character = (id) => ({
  id,
  name: `Character ${id}`,
  anime: `Anime ${id}`,
  image: `https://cdn.test/${id}.jpg`,
  width: 500,
  height: 600,
});

test('the cache downloads once and serves the second round from memory', async () => {
  let calls = 0;
  const cache = createImageCache({
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, async arrayBuffer() { return JPEG.buffer.slice(JPEG.byteOffset, JPEG.byteOffset + JPEG.length); } };
    },
  });
  const first = await cache.fetchImage(character(1));
  const second = await cache.fetchImage(character(1));
  assert.equal(calls, 1);
  assert.equal(first.width, 500);
  assert.equal(second.mimetype, 'image/jpeg');
  assert.equal(cache.stats().downloads, 1);
  assert.equal(cache.stats().hits, 1);
});

test('the cache forgets the oldest picture past its limit', async () => {
  const cache = createImageCache({
    limit: 2,
    fetchImpl: async () => ({ ok: true, async arrayBuffer() { return JPEG.buffer.slice(JPEG.byteOffset, JPEG.byteOffset + JPEG.length); } }),
  });
  await cache.fetchImage(character(1));
  await cache.fetchImage(character(2));
  await cache.fetchImage(character(3));
  assert.equal(cache.size(), 2);
  assert.equal(IMAGE_CACHE_LIMIT, 300);
});

test('a round from the index sends the fetched picture, not a file path', async () => {
  const sent = [];
  const responder = {
    async sendText(chatId, body) { sent.push({ kind: 'text', body }); },
    async sendImage() { sent.push({ kind: 'file-image' }); },
    async sendImageBuffer({ buffer, width, height, caption }) {
      sent.push({ kind: 'buffer-image', bytes: buffer.length, width, height, caption });
    },
    async sendInteractive() { throw new Error('off'); },
    hasMedia() { return false; },
    isEphemeralMedia() { return false; },
    async downloadMedia() { return null; },
    async groupAdmins() { return []; },
    async isAdmin() { return true; },
    async isBotAdmin() { return true; },
    async setGroupAnnouncement() {},
  };
  const handler = createHandler({
    config: { interactive: false },
    responder,
    downloader: {},
    limiter: createRateLimiter({ windowMs: 60000, max: 10, dailyMax: 100 }),
    logger: { log() {}, warn() {}, error() {} },
    characters: [1, 2, 3, 4, 5].map(character),
    characterImages: createImageCache({
      fetchImpl: async () => ({ ok: true, async arrayBuffer() { return JPEG.buffer.slice(JPEG.byteOffset, JPEG.byteOffset + JPEG.length); } }),
    }),
    scoreStore: { get: async () => 0, add: async () => 1 },
    kv: { getValue: async () => null, setValue: async () => true },
  });
  await handler({ chatId: '201125649962@s.whatsapp.net', senderId: '201125649962@s.whatsapp.net', isGroup: false, text: '.احزر', quoted: null, fromMe: false, senderName: '' });
  assert.equal(sent[0].kind, 'buffer-image');
  assert.equal(sent[0].width, 500);
  assert.equal(sent[0].height, 600);
  assert.match(sent[0].caption, /1\. /);
});

test('pickRound still hands back four distinct options', () => {
  const pool = [1, 2, 3, 4, 5, 6].map(character);
  const round = pickRound(pool, () => 0.5);
  assert.equal(round.options.length, 4);
  assert.ok(round.options.includes(round.character));
  assert.equal(new Set(round.options.map((option) => option.id)).size, 4);
});
