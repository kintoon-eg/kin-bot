import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { pickRound } from '../src/characters.js';

const CHARACTERS = [
  { file: 'a.jpg', name: 'Character A', anime: 'Anime A', path: '/tmp/a.jpg' },
  { file: 'b.jpg', name: 'Character B', anime: 'Anime B', path: '/tmp/b.jpg' },
  { file: 'c.jpg', name: 'Character C', anime: 'Anime C', path: '/tmp/c.jpg' },
  { file: 'd.jpg', name: 'Character D', anime: 'Anime D', path: '/tmp/d.jpg' },
  { file: 'e.jpg', name: 'Character E', anime: 'Anime E', path: '/tmp/e.jpg' },
];

function harness({ scores = new Map(), characters = CHARACTERS, durationMs = 60000 } = {}) {
  const sent = [];
  const responder = {
    async sendText(chatId, body, quoted) {
      sent.push({ kind: 'text', chatId, body, quoted });
    },
    async sendImage({ chatId, imagePath, caption, quoted }) {
      sent.push({ kind: 'image', chatId, imagePath, caption, quoted });
    },
    async sendImageUrl({ chatId, url, caption }) {
      sent.push({ kind: 'imageUrl', chatId, url, caption });
    },
    async sendVideo({ chatId, videoPath, caption }) {
      sent.push({ kind: 'video', chatId, videoPath, caption });
    },
    async sendFile() {
      sent.push({ kind: 'file' });
    },
    async sendMention({ chatId, text, mentions }) {
      sent.push({ kind: 'mention', chatId, body: text, mentions });
    },
  };
  const scoreStore = {
    async get(userId) {
      return scores.get(userId) || 0;
    },
    async add(userId, points) {
      const next = (scores.get(userId) || 0) + points;
      scores.set(userId, next);
      return next;
    },
  };
  const groupFlags = new Map();
  const groupSettings = {
    async welcomeEnabled(groupId) {
      return groupFlags.get(groupId) !== false;
    },
    async setWelcome(groupId, value) {
      groupFlags.set(groupId, value);
      return true;
    },
  };

  const handler = createHandler({
    config: { videoBytes: 64 * 1024 * 1024, documentBytes: 100 * 1024 * 1024 },
    responder,
    downloader: { download: async () => ({}) },
    limiter: createRateLimiter({ windowMs: 60000, max: 10, dailyMax: 100 }),
    logger: { log() {}, warn() {}, error() {} },
    characters,
    scoreStore,
    groupSettings,
    guess: { durationMs, attempts: 2 },
  });

  return { handler, sent, scores, groupFlags };
}

function message(text, overrides = {}) {
  return {
    chatId: '201000000000@s.whatsapp.net',
    senderId: '201000000000@s.whatsapp.net',
    isGroup: false,
    text,
    quoted: null,
    fromMe: false,
    senderName: '',
    ...overrides,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('pickRound gives four distinct options with the answer among them', () => {
  const round = pickRound(CHARACTERS);
  assert.equal(round.options.length, 4);
  assert.equal(new Set(round.options.map((option) => option.name)).size, 4);
  assert.equal(round.options[round.answerIndex], round.character);
});

test('.احزر posts the character image with four numbered options', async () => {
  const { handler, sent } = harness();
  await handler(message('.احزر'));

  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'image');
  assert.match(sent[0].caption, /1\. /);
  assert.match(sent[0].caption, /4\. /);
  assert.match(sent[0].caption, /60 ثانية/);
  assert.match(sent[0].caption, /KIN TON/);
});

test('a second .احزر in the same chat is refused while a game is live', async () => {
  const { handler, sent } = harness();
  await handler(message('.احزر'));
  await handler(message('.احزر'));
  assert.equal(sent.length, 2);
  assert.match(sent[1].body, /في لعبة شغالة/);
});

function answerIndexFrom(caption, imagePath) {
  const character = CHARACTERS.find((entry) => entry.path === imagePath);
  const line = caption.split('\n').find((row) => row.includes(character.name));
  return Number(line.split('.')[0].trim());
}

test('the right answer scores a point and the score shows in .نقاطي', async () => {
  const scores = new Map();
  const { handler, sent } = harness({ scores });

  await handler(message('.نقاطي'));
  assert.match(sent[0].body, /نقاطك: 0/);

  await handler(message('.احزر'));
  const round = sent[1];
  const right = answerIndexFrom(round.caption, round.imagePath);

  await handler(message(`.جوابي ${right}`));
  const congrats = sent[sent.length - 1].body;
  assert.match(congrats, /صح!/);
  assert.match(congrats, /\+1 نقطة/);
  assert.match(congrats, /مجموعك بقى 1/);

  await handler(message('.نقاطي'));
  assert.match(sent[sent.length - 1].body, /نقاطك: 1/);
  assert.equal(scores.get('201000000000@s.whatsapp.net'), 1);
});

test('a wrong answer reports the attempts left, and two wrong ones reveal the character', async () => {
  const { handler, sent } = harness();
  await handler(message('.احزر'));
  const round = sent[0];
  const right = answerIndexFrom(round.caption, round.imagePath);
  const wrong = right === 1 ? 2 : 1;

  await handler(message(`${wrong}`));
  assert.match(sent[1].body, /غلط\. فاضل لك محاولة واحدة بس/);

  const secondWrong = [1, 2, 3, 4].find((value) => value !== right && value !== wrong);
  await handler(message(`.جوابي ${secondWrong}`));
  assert.match(sent[2].body, /خلصت المحاولات\. الإجابة كانت/);
});

test('a game times out and reveals the answer', async () => {
  const { handler, sent } = harness({ durationMs: 40 });
  await handler(message('.احزر'));
  await sleep(120);
  const last = sent[sent.length - 1];
  assert.match(last.body, /الوقت خلص/);
  assert.match(last.body, /الإجابة كانت/);
});

test('a bare number answers while a game is live and is ignored otherwise', async () => {
  const { handler, sent } = harness();
  await handler(message('2'));
  assert.equal(sent.length, 0);

  await handler(message('.احزر'));
  await handler(message('3'));
  assert.equal(sent.length, 2);
  assert.ok(/غلط|صح!/.test(sent[1].body));
});

test('.ترحيب switches the group greeting off and on', async () => {
  const { handler, sent, groupFlags } = harness();
  const group = message('.ترحيب', { chatId: '120363000000000000@g.us', isGroup: true });

  await handler(group);
  assert.match(sent[0].body, /شغالة هنا/);

  await handler({ ...group, text: '.ترحيب إيقاف' });
  assert.match(sent[1].body, /اتوقفت/);
  assert.equal(groupFlags.get('120363000000000000@g.us'), false);

  await handler({ ...group, text: '.ترحيب تشغيل' });
  assert.match(sent[2].body, /شغالة/);
  assert.equal(groupFlags.get('120363000000000000@g.us'), true);
});

test('a join and a leave post one message each, and nothing when switched off', async () => {
  const { handler, sent, groupFlags } = harness();
  const groupId = '120363000000000000@g.us';

  await handler.groupParticipants({
    groupId,
    action: 'add',
    participants: [{ jid: '201111111111@s.whatsapp.net', name: '201111111111' }],
    subject: 'جروب الصحاب',
  });
  assert.match(sent[0].body, /نوّرت يا @201111111111/);
  assert.match(sent[0].body, /جروب الصحاب/);

  await handler.groupParticipants({
    groupId,
    action: 'remove',
    participants: [{ jid: '201111111111@s.whatsapp.net', name: '201111111111' }],
    subject: 'جروب الصحاب',
  });
  assert.match(sent[1].body, /@201111111111 سابنا/);

  groupFlags.set(groupId, false);
  await handler.groupParticipants({
    groupId,
    action: 'add',
    participants: [{ jid: '201222222222@s.whatsapp.net', name: '201222222222' }],
    subject: 'جروب الصحاب',
  });
  assert.equal(sent.length, 2);
});

test('a member photo is never reposted, even when one is passed in', async () => {
  const { handler, sent } = harness();
  await handler.groupParticipants({
    groupId: '120363000000000000@g.us',
    action: 'add',
    participants: [
      { jid: '201111111111@s.whatsapp.net', name: '201111111111', photoUrl: 'https://example.invalid/photo.jpg' },
    ],
    subject: 'جروب الصحاب',
  });
  assert.equal(sent[0].kind, 'mention');
  assert.match(sent[0].body, /نوّرت يا @201111111111/);
  assert.equal(sent.some((item) => item.kind === 'imageUrl'), false);
});
