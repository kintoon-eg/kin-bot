import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { COMMANDS } from '../src/commands.js';

// The pool is an index of URLs now, so these rounds get a throwaway file of
// their own instead of a picture committed to the repo.
import { mkdtempSync, writeFileSync } from 'node:fs';
const TMP = mkdtempSync('/tmp/kinbot-characters-');
const asset = (file) => {
  const path = `${TMP}/${file}`;
  writeFileSync(path, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  return path;
};

const CHARACTERS = [
  { file: 'c001.jpg', name: 'Character A', anime: 'Anime A', path: asset('c001.jpg') },
  { file: 'c002.jpg', name: 'Character B', anime: 'Anime B', path: asset('c002.jpg') },
  { file: 'c003.jpg', name: 'Character C', anime: 'Anime C', path: asset('c003.jpg') },
  { file: 'c004.jpg', name: 'Character D', anime: 'Anime D', path: asset('c004.jpg') },
];

function harness({ interactiveFails = false, withInteractive = true } = {}) {
  const sent = [];
  const responder = {
    async sendText(chatId, body) {
      sent.push({ kind: 'text', body });
    },
    async sendImage({ caption }) {
      sent.push({ kind: 'image', caption });
    },
    async sendVideo({ caption }) {
      sent.push({ kind: 'video', caption });
    },
    async sendImageUrl() {},
    async sendFile() {},
    async sendSticker() {},
    async sendMention() {},
    async downloadMedia() {
      return Buffer.from('x');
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
    async setGroupAnnouncement() {},
  };
  if (withInteractive) {
    responder.sendInteractive = async ({ content }) => {
      if (interactiveFails) throw new Error('rejected by WhatsApp');
      sent.push({ kind: 'interactive', content });
      return { key: { id: 'MSGID' } };
    };
  }

  const handler = createHandler({
    config: { interactive: true, videoBytes: 64 * 1024 * 1024, documentBytes: 100 * 1024 * 1024 },
    responder,
    downloader: {},
    limiter: createRateLimiter({ windowMs: 60000, max: 10, dailyMax: 100 }),
    logger: { log() {}, warn() {}, error() {} },
    characters: CHARACTERS,
    scoreStore: { get: async () => 4, add: async () => 5 },
    kv: { getValue: async () => null, setValue: async () => true },
  });

  return { handler, sent };
}

const msg = (text, extra = {}) => ({
  chatId: '201125649962@s.whatsapp.net',
  senderId: '201125649962@s.whatsapp.net',
  isGroup: false,
  text,
  quoted: null,
  fromMe: false,
  senderName: '',
  ...extra,
});

test('.احزر sends an interactive message with four quick replies', async () => {
  const { handler, sent } = harness();
  await handler(msg('.احزر'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'interactive');
  const buttons = sent[0].content.interactive.nativeFlow.buttons;
  assert.equal(buttons.length, 4);
  assert.deepEqual(
    buttons.map((button) => button.id),
    ['guess:1', 'guess:2', 'guess:3', 'guess:4'],
  );
  assert.ok(buttons.every((button) => button.type === 'quick_reply'));
  assert.ok(sent[0].content.interactive.header.image);
});

test('the game falls back to an image caption when the interactive send is rejected', async () => {
  const { handler, sent } = harness({ interactiveFails: true });
  await handler(msg('.احزر'));
  assert.equal(sent[0].kind, 'image');
  assert.match(sent[0].caption, /1\. /);
});

test('a tapped character answers the round', async () => {
  const { handler, sent } = harness();
  await handler(msg('.احزر'));
  const round = sent[0].content;
  const answerName = round.interactive.body; // body text, names live in the buttons
  assert.ok(answerName);

  // Tap the first button; the game either accepts it or says it was wrong, both
  // are answers, and a reveal or a correction must come back.
  await handler(msg('', { interactiveId: 'guess:1' }));
  const reply = sent[sent.length - 1];
  assert.ok(['text'].includes(reply.kind));
  assert.ok(/صح!|غلط|خلصت المحاولات/.test(reply.body));
});

test('a tapped menu row runs the command it names', async () => {
  const { handler, sent } = harness();
  await handler(msg('', { interactiveId: 'cmd:score' }));
  assert.match(sent[0].body, /نقاطك: 4/);
});

test('a tapped game button with no live game says so', async () => {
  const { handler, sent } = harness();
  await handler(msg('', { interactiveId: 'guess:3' }));
  assert.match(sent[0].body, /مفيش لعبة شغالة/);
});

test('.اوامر sends the menu as one interactive message with a row per command', async () => {
  const { handler, sent } = harness();
  await handler(msg('.اوامر'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'interactive');
  const button = sent[0].content.interactive.nativeFlow.buttons[0];
  assert.equal(button.type, 'single_select');
  const rows = button.sections.flatMap((section) => section.rows);
  assert.equal(rows.length, COMMANDS.length);
  assert.ok(rows.every((row) => row.id.startsWith('cmd:')));
  assert.ok(rows.some((row) => row.id === 'cmd:guess'));
  assert.ok(button.sections.length >= 2, 'the list is split into sections');
  assert.ok(button.sections.every((section) => section.title));
});

test('the menu falls back to text when the interactive send is rejected', async () => {
  const { handler, sent } = harness({ interactiveFails: true });
  await handler(msg('.اوامر'));
  assert.equal(sent.length, 1);
  assert.ok(['text', 'image', 'video'].includes(sent[0].kind));
});
