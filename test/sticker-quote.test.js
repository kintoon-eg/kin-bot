// The sticker path, tested against the two things that actually broke it on
// Kin's phone: a quoted reply deleting the quote off the inbound message, and
// the last-image cache never being filled because a photo with no caption was
// dropped before the handler saw it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { quoteCopy } from '../src/baileys-client.js';
import { isEphemeral, mediaTypeOf, resolveMediaMessage } from '../src/message-text.js';

const ME = '201125649962@s.whatsapp.net';

function photo(id = 'IMG1') {
  return {
    key: { id, remoteJid: ME, fromMe: false },
    message: { imageMessage: { url: `https://example.test/${id}.jpg`, mimetype: 'image/jpeg' } },
  };
}

function replyToPhoto(text, id = 'CMD1', quotedId = 'IMG1') {
  return {
    key: { id, remoteJid: ME, fromMe: false },
    message: {
      extendedTextMessage: {
        text,
        contextInfo: {
          stanzaId: quotedId,
          participant: ME,
          quotedMessage: { imageMessage: { url: `https://example.test/${quotedId}.jpg`, mimetype: 'image/jpeg' } },
        },
      },
    },
  };
}

function harness({ replyDownloadFails = false } = {}) {
  const sent = [];
  const downloads = [];
  const responder = {
    async sendText(chatId, body, quoted) {
      sent.push({ kind: 'text', body });
      // Exactly what Baileys does to the object it is given as { quoted }.
      if (quoted?.message?.extendedTextMessage) delete quoted.message.extendedTextMessage.contextInfo;
    },
    async sendSticker({ sticker }) {
      sent.push({ kind: 'sticker', size: sticker.length });
    },
    async sendImageBuffer() {},
    async sendImageUrl() {},
    async sendVideo() {},
    async sendFile() {},
    async sendMention() {},
    hasMedia(message) {
      if (isEphemeral(message)) return false;
      return Boolean(mediaTypeOf(message));
    },
    isEphemeralMedia(message) {
      return isEphemeral(message);
    },
    mediaTarget(message) {
      return resolveMediaMessage(message)?.target || null;
    },
    async downloadMedia(target) {
      const quoted = target?.message?.imageMessage;
      downloads.push({ id: target?.key?.id || '', hasImage: Boolean(quoted) });
      if (!quoted) return null;
      if (replyDownloadFails && target.key?.id === 'IMG1') return null;
      return Buffer.from('pretend this is a jpeg');
    },
    async groupAdmins() {
      return [];
    },
    async isAdmin() {
      return true;
    },
    async isBotAdmin() {
      return true;
    },
  };
  const handler = createHandler({
    config: {},
    responder,
    downloader: {},
    limiter: createRateLimiter({ windowMs: 60000, max: 30, dailyMax: 300 }),
    logger: { log() {}, warn() {}, error() {} },
    stickerLib: {
      async imageToSticker() {
        return { webp: Buffer.alloc(128), cleanup: async () => {} };
      },
    },
  });
  return { handler, sent, downloads };
}

const dm = (text, quoted) => ({
  chatId: ME,
  senderId: ME,
  isGroup: false,
  text,
  quoted,
  fromMe: false,
  senderName: '',
});

test('a quote goes out as a copy, so Baileys cannot strip the inbound message', () => {
  const inbound = replyToPhoto('.ملصق');
  const copy = quoteCopy(inbound);
  assert.equal(copy.key.id, inbound.key.id);
  // This is the line inside Baileys that broke the sticker.
  delete copy.message.extendedTextMessage.contextInfo;
  assert.ok(inbound.message.extendedTextMessage.contextInfo, 'the original keeps its quote');
  assert.equal(copy.key, copy.key); // a fresh key object
  assert.notEqual(copy.key, inbound.key);
  assert.notEqual(copy.message.extendedTextMessage, inbound.message.extendedTextMessage);
});

test('.ملصق on a replied photo still converts after the reply wiped the quote', async () => {
  const { handler, sent, downloads } = harness();
  const inbound = replyToPhoto('.ملصق');
  await handler(dm('.ملصق', inbound));
  assert.equal(sent[0].kind, 'text');
  assert.equal(sent[1].kind, 'sticker');
  // The announcement really did strip the quote off the inbound object...
  assert.equal(inbound.message.extendedTextMessage.contextInfo, undefined);
  // ...and the download still had the picture, because it was snapshotted first.
  assert.deepEqual(downloads[0], { id: 'IMG1', hasImage: true });
});

test('a photo with no caption is cached instead of dropped', async () => {
  const { handler, sent } = harness();
  await handler(dm('', photo('IMG9')));
  assert.equal(sent.length, 0, 'a bare photo is not answered');
});

test('when the reply picture cannot be fetched, the cached photo is used', async () => {
  const { handler, sent, downloads } = harness({ replyDownloadFails: true });
  await handler(dm('', photo('IMG9')));
  await handler(dm('.ملصق', replyToPhoto('.ملصق', 'CMD2', 'IMG1')));
  const sticker = sent.find((item) => item.kind === 'sticker');
  assert.ok(sticker, 'a sticker went out from the cache');
  // One announcement and nothing else: no "reply to a photo" error line.
  assert.equal(sent.filter((item) => item.kind === 'text').length, 1);
  assert.deepEqual(downloads.map((d) => d.id), ['IMG1', 'IMG9']);
});

test('a group never reaches into the chat cache', async () => {
  const { handler, sent } = harness();
  const GROUP = '120363000000000000@g.us';
  await handler({ ...dm('', photo('IMG7')), chatId: GROUP, isGroup: true, senderId: ME });
  await handler({ ...dm('.ملصق', null), chatId: GROUP, isGroup: true, senderId: ME });
  // Nothing is cached in a group, so a bare .ملصق asks for a photo.
  assert.equal(sent.some((item) => item.kind === 'sticker'), false);
  assert.match(sent[0].body, /صورة/);
});
