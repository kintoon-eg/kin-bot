// Drawing and the Minecraft addon: the shape of what goes out, the one-image
// gap, and that a broken upstream never turns into a crash.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { buildPrompt, imageUrl, ANIME_STYLE } from '../src/image-gen.js';
import { buildBladeAddon } from '../src/minecraft.js';
import { crc32 } from '../src/zip.js';
import { parseCommand } from '../src/commands.js';

const ME = '201125649962@s.whatsapp.net';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4000)]);

function harness({ image = JPEG, failImage = false } = {}) {
  const sent = [];
  const uploaded = [];
  const responder = {
    async sendText(chatId, body) { sent.push({ kind: 'text', body }); },
    async sendImageBuffer({ buffer, caption, width, height }) {
      sent.push({ kind: 'image', bytes: buffer.length, caption, width, height });
    },
    async sendFile({ filePath, delivery }) { sent.push({ kind: 'file', filePath, delivery }); },
    async sendImage() {}, async sendImageUrl() {}, async sendVideo() {}, async sendSticker() {},
    async sendMention() {},
    async downloadMedia() { return null; },
    hasMedia() { return false; },
    isEphemeralMedia() { return false; },
    async groupAdmins() { return []; },
    async isAdmin() { return true; },
    async isBotAdmin() { return true; },
    async setGroupAnnouncement() {},
  };
  const handler = createHandler({
    config: {},
    responder,
    downloader: {},
    limiter: createRateLimiter({ windowMs: 60000, max: 30, dailyMax: 300 }),
    logger: { log() {}, warn() {}, error() {} },
    characters: [],
    imageApi: {
      searchImages: async () => [],
      async generateImage() {
        if (failImage) throw new Error('image 402');
        return { buffer: image, mimetype: 'image/jpeg', prompt: 'x' };
      },
    },
    arabicApi: {
      searchTermFor: (word) => word,
      async arabicDescription() { return { text: '', source: 'none' }; },
      async translateToEnglish() { return 'a pirate laughing at sea'; },
    },
    fileApi: {
      textDocument() { throw new Error('unused'); },
      async writeTempDocument() { throw new Error('unused'); },
      async uploadToFilebin(input) { uploaded.push(input); return { url: 'https://example.invalid/pack.mcaddon' }; },
    },
  });
  return { handler, sent, uploaded };
}

const dm = (text) => ({
  chatId: ME, senderId: ME, isGroup: false, text, quoted: null, fromMe: false, senderName: 'كين',
});

test('the drawing prompt always carries the fixed anime style', () => {
  const prompt = buildPrompt('  a knight   in the rain ');
  assert.ok(prompt.startsWith('a knight in the rain'));
  assert.ok(prompt.endsWith(ANIME_STYLE));
  assert.equal(buildPrompt('   '), '');
  const url = imageUrl('a knight', { seed: 7 });
  assert.match(url, /image\.pollinations\.ai/);
  assert.match(url, /seed=7/);
  assert.match(url, /nologo=true/);
});

test('.ارسم sends one picture with a short caption', async () => {
  const { handler, sent } = harness();
  await handler(dm('.ارسم لوفي بيضحك في البحر'));
  const image = sent.find((item) => item.kind === 'image');
  assert.ok(image, 'an image went out');
  assert.match(image.caption, /لوفي/);
});

test('a second drawing inside the 45 second gap is refused with the wait', async () => {
  const { handler, sent } = harness();
  await handler(dm('.ارسم قطة'));
  await handler(dm('.ارسم كلب'));
  assert.equal(sent.filter((item) => item.kind === 'image').length, 1);
  const busy = sent.filter((item) => item.kind === 'text').pop();
  assert.match(busy.body, /استنى/);
});

test('a failed drawing says so and does not throw', async () => {
  const { handler, sent } = harness({ failImage: true });
  await handler(dm('.ارسم قطة'));
  assert.match(sent[sent.length - 1].body, /مقدرتش أرسم/);
});

test('.ادون uploads a real mcaddon and sends its link', async () => {
  const { handler, sent, uploaded } = harness();
  await handler(dm('.ادون سيف كين'));
  assert.equal(uploaded.length, 1, 'the pack was uploaded');
  assert.match(uploaded[0].fileName, /\.mcaddon$/);
  const caption = sent.filter((item) => item.kind === 'text').pop();
  assert.match(caption.body, /سيف كين/);
  assert.match(caption.body, /https:/);
});

test('the addon contains a behaviour pack, a resource pack and valid json', () => {
  const addon = buildBladeAddon({ name: 'KIN TON Blade' });
  const names = addon.files.map((entry) => entry.name);
  assert.ok(names.includes('KIN_TON_BP/manifest.json'));
  assert.ok(names.includes('KIN_TON_BP/items/kin_ton_blade.json'));
  assert.ok(names.includes('KIN_TON_RP/manifest.json'));
  assert.ok(names.some((name) => name.endsWith('.png')));
  for (const entry of addon.files.filter((item) => item.name.endsWith('.json'))) {
    JSON.parse(String(entry.data));
  }
  const bp = JSON.parse(String(addon.files[0].data));
  const rp = JSON.parse(String(addon.files[2].data));
  assert.notEqual(bp.header.uuid, rp.header.uuid, 'packs never share a uuid');
  assert.equal(bp.modules[0].type, 'data');
  assert.equal(rp.modules[0].type, 'resources');
  // same input, same bytes: re-importing updates rather than duplicating
  assert.equal(buildBladeAddon({ name: 'KIN TON Blade' }).buffer.length, addon.buffer.length);
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('the two new commands parse with their text', () => {
  assert.deepEqual(parseCommand('.ارسم قطة بتنام'), { type: 'draw', description: 'قطة بتنام' });
  assert.equal(parseCommand('.ادون سيف').type, 'addon');
  assert.equal(parseCommand('.ادون سيف').name, 'سيف');
});
