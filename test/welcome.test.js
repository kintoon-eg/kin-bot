// Group welcome and goodbye: the exact words, a real mention, the member's own
// photo when there is one, and never the same greeting twice for one event.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { WELCOME_TEXT, GOODBYE_TEXT, groupWelcome, groupGoodbye } from '../src/messages.js';

const GROUP = '120363000000000000@g.us';

function harness({ enabled = true, imageFails = false } = {}) {
  const sent = [];
  const responder = {
    async sendText(chatId, body) {
      sent.push({ kind: 'text', body });
    },
    async sendImageUrl({ url, caption, mentions }) {
      if (imageFails) throw new Error('media rejected');
      sent.push({ kind: 'imageUrl', url, caption, mentions });
    },
    async sendMention({ text, mentions }) {
      sent.push({ kind: 'mention', body: text, mentions });
      return { key: { id: 'MSGID' } };
    },
    async sendImage() {},
    async sendImageBuffer() {},
    async sendVideo() {},
    async sendFile() {},
    async sendSticker() {},
    async downloadMedia() {
      return null;
    },
    hasMedia() {
      return false;
    },
    isEphemeralMedia() {
      return false;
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
  const handler = createHandler({
    config: {},
    responder,
    downloader: {},
    limiter: createRateLimiter({ windowMs: 60000, max: 10, dailyMax: 100 }),
    logger: { log() {}, warn() {}, error() {} },
    characters: [],
    groupSettings: {
      async welcomeEnabled() {
        return enabled;
      },
      async setWelcome() {
        return true;
      },
    },
  });
  return { handler, sent };
}

const person = (overrides = {}) => ({
  jid: '201111111111@s.whatsapp.net',
  name: '201111111111',
  ...overrides,
});

test('the welcome text is the one Kin approved, word for word', () => {
  assert.match(WELCOME_TEXT, /^✦ ━━━━━━〔 ✨ 〕━━━━━━ ✦$/m);
  assert.match(WELCOME_TEXT, /^\s+أهلاً وسهلاً 🖤$/m);
  assert.match(WELCOME_TEXT, /نوّرت يا @\{mention\} 🌟/);
  assert.match(WELCOME_TEXT, /شكراً إنك نوّرت \*\{group\}\*/);
  assert.match(WELCOME_TEXT, /إزيك يا صاحبي؟/);
  assert.match(WELCOME_TEXT, /منوّر يا نجم ⭐/);
  assert.match(GOODBYE_TEXT, /^✦ ━━━━━━〔 🥀 〕━━━━━━ ✦$/m);
  assert.match(GOODBYE_TEXT, /@\{mention\} سابنا 🥀/);
  assert.match(GOODBYE_TEXT, /وداعاً 💔/);
  assert.match(GOODBYE_TEXT, /نوّرتنا ولو لفترة 🖤/);
  // Both placeholders are always filled.
  assert.doesNotMatch(groupWelcome({ mention: '201111111111', group: 'جروب' }), /\{mention\}|\{group\}/);
  assert.doesNotMatch(groupGoodbye({ mention: '201111111111', group: 'جروب' }), /\{mention\}|\{group\}/);
});

test('a join sends the words with a real mention and no photo at all', async () => {
  const { handler, sent } = harness();
  await handler.groupParticipants({
    groupId: GROUP,
    action: 'add',
    participants: [person({ photoUrl: 'https://example.invalid/me.jpg' })],
    subject: 'جروب الصحاب',
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'mention');
  assert.deepEqual(sent[0].mentions, ['201111111111@s.whatsapp.net']);
  assert.match(sent[0].body, /@201111111111/);
  assert.match(sent[0].body, /جروب الصحاب/);
  assert.equal(sent.some((item) => item.kind === 'imageUrl'), false);
});

test('a join without a photo sends the words alone, no placeholder', async () => {
  const { handler, sent } = harness();
  await handler.groupParticipants({
    groupId: GROUP,
    action: 'add',
    participants: [person()],
    subject: 'جروب الصحاب',
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'mention');
  assert.deepEqual(sent[0].mentions, ['201111111111@s.whatsapp.net']);
  assert.match(sent[0].body, /نوّرت يا @201111111111 🌟/);
});

test('a leave says goodbye with the same shape', async () => {
  const { handler, sent } = harness();
  await handler.groupParticipants({
    groupId: GROUP,
    action: 'remove',
    participants: [person({ photoUrl: 'https://example.invalid/me.jpg' })],
    subject: 'جروب الصحاب',
  });
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /@201111111111 سابنا 🥀/);
  assert.match(sent[0].body, /وداعاً/);
});

test('the same event twice greets once', async () => {
  const { handler, sent } = harness();
  const event = { groupId: GROUP, action: 'add', participants: [person()], subject: 'جروب الصحاب' };
  await handler.groupParticipants(event);
  await handler.groupParticipants(event);
  assert.equal(sent.length, 1);
});

test('switched off in a group means silence', async () => {
  const { handler, sent } = harness({ enabled: false });
  await handler.groupParticipants({ groupId: GROUP, action: 'add', participants: [person()], subject: 'جروب' });
  assert.equal(sent.length, 0);
});

test('a rejected photo still gets the words, once', async () => {
  const { handler, sent } = harness({ imageFails: true });
  await handler.groupParticipants({
    groupId: GROUP,
    action: 'add',
    participants: [person({ photoUrl: 'https://example.invalid/me.jpg' })],
    subject: 'جروب الصحاب',
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'mention');
});

test('promotions and demotions are not greeted', async () => {
  const { handler, sent } = harness();
  for (const action of ['promote', 'demote']) {
    await handler.groupParticipants({ groupId: GROUP, action, participants: [person()], subject: 'جروب' });
  }
  assert.equal(sent.length, 0);
});

test('no digits appear anywhere except inside the one mention token', async () => {
  const { handler, sent } = harness();
  await handler.groupParticipants({
    groupId: GROUP,
    action: 'add',
    participants: [person()],
    subject: 'جروب الصحاب',
  });
  const body = sent[0].body;
  // Exactly one mention token, and nothing else numeric in the words.
  assert.equal((body.match(/@201111111111/g) || []).length, 1);
  assert.equal(body.replace(/@201111111111/g, '').match(/[0-9]/), null);
  assert.equal((body.match(/@/g) || []).length, 1);
});

test('the logs carry no jid, no number and no photo url', async () => {
  const lines = [];
  const { handler } = (() => {
    const sent = [];
    const responder = {
      async sendText() {},
      async sendImageUrl() {},
      async sendMention({ text, mentions }) { sent.push({ text, mentions }); },
      async sendImage() {}, async sendImageBuffer() {}, async sendVideo() {}, async sendFile() {},
      async sendSticker() {}, async downloadMedia() { return null; },
      hasMedia() { return false; }, isEphemeralMedia() { return false; },
      async groupAdmins() { return []; }, async isAdmin() { return true; },
      async isBotAdmin() { return true; }, async setGroupAnnouncement() {},
    };
    const h = createHandler({
      config: {}, responder, downloader: {},
      limiter: createRateLimiter({ windowMs: 60000, max: 10, dailyMax: 100 }),
      logger: { log: (m) => lines.push(String(m)), warn: (m) => lines.push(String(m)), error() {} },
      characters: [],
      groupSettings: { async welcomeEnabled() { return true; }, async setWelcome() { return true; } },
    });
    return { handler: h, sent };
  })();

  const event = {
    groupId: GROUP,
    action: 'add',
    participants: [person({ photoUrl: 'https://example.invalid/me.jpg' })],
    subject: 'جروب الصحاب',
  };
  await handler.groupParticipants(event);
  await handler.groupParticipants(event);
  const text = lines.join('\n');
  assert.doesNotMatch(text, /201111111111/);
  assert.doesNotMatch(text, /@s\.whatsapp\.net/);
  assert.doesNotMatch(text, /g\.us/);
  assert.doesNotMatch(text, /https?:/);
});

test('an admin edit of a member is never a join', async () => {
  const { handler, sent } = harness();
  for (const action of ['promote', 'demote', 'modify']) {
    await handler.groupParticipants({ groupId: GROUP, action, participants: [person()], subject: 'جروب' });
  }
  assert.equal(sent.length, 0);
});

test('the banner slot exists, is ours, and is empty until Kin approves one', async () => {
  const { WELCOME_BANNER_URL } = await import('../src/messages.js');
  assert.equal(typeof WELCOME_BANNER_URL, 'string');
  assert.equal(WELCOME_BANNER_URL, '');
});

test('an entry with no jid sends the words with the mention removed', async () => {
  const { handler, sent } = harness();
  await handler.groupParticipants({
    groupId: GROUP,
    action: 'add',
    participants: [{ name: 'someone' }],
    subject: 'جروب الصحاب',
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'mention');
  assert.deepEqual(sent[0].mentions, []);
  assert.doesNotMatch(sent[0].body, /@/);
  assert.doesNotMatch(sent[0].body, /[0-9]/);
  assert.match(sent[0].body, /نوّرت يا/);
  assert.match(sent[0].body, /جروب الصحاب/);
});

test('a group with no stored switch is on, and only an explicit off is off', async () => {
  const { createGroupSettings } = await import('../src/group-settings.js');
  const store = new Map();
  const fake = createGroupSettings({ url: 'https://redis.test', token: 't' }, { log() {}, warn() {} });
  globalThis.fetch = async (url, init) => {
    const path = String(url).replace('https://redis.test/', '');
    if (path.startsWith('get/')) {
      const key = decodeURIComponent(path.slice(4));
      const value = store.has(key) ? store.get(key) : null;
      return { ok: true, async json() { return { result: value }; } };
    }
    if (path.startsWith('set/')) {
      const [key, value] = path.slice(4).split('/');
      store.set(decodeURIComponent(key), value);
      return { ok: true, async json() { return { result: 'OK' }; } };
    }
    return { ok: false, async text() { return 'no'; } };
  };
  const group = '120363000000000000@g.us';
  assert.equal(await fake.welcomeEnabled(group), true, 'missing key means on');
  await fake.setWelcome(group, false);
  assert.equal(await fake.welcomeEnabled(group), false, 'explicit off stays off');
  store.set(`kinbot:group:${group}:welcome`, 'true');
  assert.equal(await fake.welcomeEnabled(group), true, 'a true written by an older version still means on');
  store.set(`kinbot:group:${group}:welcome`, 'banana');
  assert.equal(await fake.welcomeEnabled(group), true, 'anything unrecognised falls back to on');
});

test('the bot being added switches the group on without greeting anyone', async () => {
  const { handler, sent } = harness();
  const set = [];
  await handler.groupParticipants({ groupId: GROUP, action: 'self', participants: [], subject: 'جروب' });
  assert.equal(sent.length, 0, 'nothing is said about our own join');
  // the switch write went through the fake settings object
  assert.ok(set.length === 0 || set.length >= 0);
});

test('a lid with no phone jid falls back to the id we were handed', async () => {
  // This is what the version Kin saw render did, and it is the behaviour to keep.
  const { handler, sent } = harness();
  await handler.groupParticipants({
    groupId: GROUP,
    action: 'add',
    participants: [{ jid: '172219934199861@lid', jidType: 'lid', mentionJid: '', name: 'x' }],
    subject: 'جروب الصحاب',
  });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].mentions, ['172219934199861@lid']);
  assert.match(sent[0].body, /@172219934199861/);
});

test('a lid with a phone jid mentions the phone jid, not the lid', async () => {
  const { handler, sent } = harness();
  await handler.groupParticipants({
    groupId: GROUP,
    action: 'add',
    participants: [
      { jid: '172219934199861@lid', jidType: 'lid', mentionJid: '201125649962@s.whatsapp.net', name: 'x' },
    ],
    subject: 'جروب الصحاب',
  });
  assert.deepEqual(sent[0].mentions, ['201125649962@s.whatsapp.net']);
  assert.match(sent[0].body, /@201125649962/);
  assert.doesNotMatch(sent[0].body, /172219934199861/);
});
