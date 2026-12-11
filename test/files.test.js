// The two generators that must never touch the AI quota: a .txt document and an
// HTML game from our own template.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { textDocument } from '../src/documents.js';
import { buildGame } from '../src/games-html.js';

const ME = '201125649962@s.whatsapp.net';
const LINK = 'https://filebin.net/bin/x.html';

function harness({ files = {}, flags = {} } = {}) {
  const sent = [];
  const uploaded = [];
  const responder = {
    async sendText(chatId, body) { sent.push({ kind: 'text', body }); },
    async sendFile(args) { sent.push({ kind: 'file', ...args }); },
    async sendImage() {}, async sendImageBuffer() {}, async sendVideo() {},
    async sendSticker() {}, async sendMention() {}, async sendInteractive() {},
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
    aiApi: { provider: { enabled: false }, budget: null, askModel: async () => '' },
    fileApi: {
      textDocument,
      async writeTempDocument(doc) { return { filePath: `/tmp/${doc.fileName}`, dir: '/tmp' }; },
      async uploadToFilebin(input) { uploaded.push(input); return { url: LINK }; },
      ...files,
    },
    featureFlags: { files: true, htmlGame: true, ...flags },
  });
  const dm = (text) => ({ chatId: ME, senderId: ME, isGroup: false, text, quoted: null, fromMe: false, senderName: 'كين' });
  return { handler, sent, uploaded, dm };
}

test('a text document is written and sent as a .txt', async () => {
  const { handler, sent, dm } = harness();
  await handler(dm('.ملف اتفضل يا كين ده ملف تجريبي'));
  const file = sent.find((item) => item.kind === 'file');
  assert.ok(file, 'a file was sent');
  assert.equal(file.delivery.mimeType, 'text/plain');
  assert.match(file.delivery.fileName, /\.txt$/);
});

test('the document carries the text, with a BOM so it opens anywhere', () => {
  const doc = textDocument({ body: 'سطر عربي', title: 'كين' });
  assert.deepEqual([...doc.buffer.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(doc.buffer.toString('utf8'), /سطر عربي/);
});

test('no text means the usage line, not an empty file', async () => {
  const { handler, sent, dm } = harness();
  await handler(dm('.ملف'));
  assert.equal(sent.some((item) => item.kind === 'file'), false);
  assert.match(sent[0].body, /\.ملف/);
});

test('the game is built, uploaded, and its link is sent', async () => {
  const { handler, sent, uploaded, dm } = harness();
  await handler(dm('.العاب'));
  assert.equal(uploaded.length, 1);
  assert.match(uploaded[0].fileName, /\.html$/);
  assert.match(sent[0].body, new RegExp(LINK.replace(/[.]/g, '\\.')));
  assert.match(sent[0].body, /٦ أيام/);
});

test('the game template is real html with no outside requests', () => {
  const game = buildGame({ seed: 7 });
  assert.match(game.html, /^<!doctype html>/);
  assert.match(game.html, /<script>/);
  assert.doesNotMatch(game.html, /https?:\/\//);
});

test('a switched-off flag stays silent', async () => {
  const { handler, sent, uploaded, dm } = harness({ flags: { htmlGame: false, files: false } });
  await handler(dm('.العاب'));
  await handler(dm('.ملف نص'));
  assert.equal(uploaded.length, 0);
  assert.equal(sent.length, 0);
});
