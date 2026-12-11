import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { manhwaNotFound } from '../src/messages.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { parseCommand } from '../src/commands.js';
import { arabicLineFor, searchTermFor } from '../src/arabic.js';
import { officialLinks, cleanDescription, normalise } from '../src/anilist.js';

const ME = '201125649962@s.whatsapp.net';

const MEDIA = {
  id: 105398,
  title: 'Solo Leveling',
  description: 'A weak hunter gains a system.',
  cover: 'https://example.test/cover.jpg',
  score: 84,
  genres: ['Action', 'Fantasy'],
  chapters: 201,
  status: 'FINISHED',
  links: [{ site: 'KakaoPage', url: 'https://page.kakao.com/x', type: 'STREAMING' }],
};

const COVER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1]);

function harness(overrides = {}) {
  const sent = [];
  const values = new Map(overrides.values || []);
  const responder = {
    async sendText(chatId, body) {
      sent.push({ kind: 'text', body });
    },
    async sendImageBuffer({ buffer, caption }) {
      sent.push({ kind: 'image', bytes: buffer.length, caption });
    },
    hasMedia() {
      return false;
    },
  };
  const kv = {
    async getValue(key) {
      return values.has(key) ? values.get(key) : null;
    },
    async setValue(key, value) {
      values.set(key, value);
      return true;
    },
  };
  const handler = createHandler({
    config: {},
    responder,
    downloader: {},
    limiter: createRateLimiter({ windowMs: 60000, max: 30, dailyMax: 300 }),
    logger: { log() {}, warn() {}, error() {} },
    kv,
    manhwaApi: {
      genreFor: () => 'Action',
      async searchManhwa(name) {
        if (overrides.searchError) throw new Error('anilist 500');
        return name.toLowerCase().includes('solo') ? [MEDIA] : [];
      },
      async popularByGenre() {
        return [MEDIA, { ...MEDIA, id: 2, title: 'Tower of God' }];
      },
    },
    arabicApi: {
      searchTermFor,
      async arabicDescription() {
        return overrides.arabic ?? { text: 'نص عربي', source: 'translated' };
      },
    },
  });
  globalThis.fetch = overrides.fetchImpl || (async () => ({ ok: true, async arrayBuffer() { return COVER.buffer.slice(COVER.byteOffset, COVER.byteOffset + COVER.length); } }));
  return { handler, sent, values };
}

const dm = (text, overrides = {}) => ({
  chatId: ME,
  senderId: ME,
  isGroup: false,
  text,
  quoted: null,
  fromMe: false,
  senderName: '',
  ...overrides,
});

test('.مانهوا is a command and keeps the name', () => {
  assert.deepEqual(parseCommand('.مانهوا solo leveling'), { type: 'manhwa', name: 'solo leveling' });
  assert.deepEqual(parseCommand('.ترشيح اكشن'), { type: 'recommend', genre: 'اكشن' });
  assert.deepEqual(parseCommand('.مفضلة'), { type: 'favorites', action: 'list' });
});

test('an Arabic title is searched by the name AniList knows', () => {
  assert.equal(searchTermFor('المهندس الأعظم'), 'the greatest estate developer');
  assert.equal(searchTermFor('solo leveling'), 'solo leveling');
  assert.ok(arabicLineFor('Tower of God').length > 20);
});

test('only official links are kept, and html is stripped from the description', () => {
  const links = officialLinks({
    externalLinks: [
      { site: 'KakaoPage', url: 'https://page.kakao.com/x', type: 'STREAMING' },
      { site: 'SomeAggregator', url: 'https://example.test/x', type: 'UNKNOWN' },
      { site: 'NoUrl', url: '', type: 'STREAMING' },
    ],
  });
  assert.deepEqual(links.map((l) => l.site), ['KakaoPage']);
  assert.equal(cleanDescription('<br>hello <b>world</b>'), 'hello world');
  assert.equal(normalise(null), null);
});

test('.مانهوا sends the cover with an Arabic card', async () => {
  const { handler, sent } = harness();
  await handler(dm('.مانهوا solo leveling'));
  assert.equal(sent[0].kind, 'image');
  assert.match(sent[0].caption, /Solo Leveling/);
  assert.match(sent[0].caption, /84\/100/);
  assert.match(sent[0].caption, /نص عربي/);
  assert.match(sent[0].caption, /KakaoPage/);
});

test('.مانهوا says so when nothing matches', async () => {
  const { handler, sent } = harness();
  await handler(dm('.مانهوا شيءغيرموجود'));
  assert.match(sent[0].body, /مفيش نتيجة/);
});

test('the no-result line never tells someone to try English after they did', () => {
  assert.doesNotMatch(manhwaNotFound({ name: 'one piece two' }), /بالإنجليزي/);
  assert.match(manhwaNotFound({ name: 'one piece two' }), /الرومانجي/);
  assert.match(manhwaNotFound({ name: 'شيءغيرموجود' }), /بالإنجليزي/);
});

test('.مانهوا with no name explains how to use it', async () => {
  const { handler, sent } = harness();
  await handler(dm('.مانهوا'));
  assert.match(sent[0].body, /\.مانهوا solo leveling/);
});

test('.ترشيح sends three covers with short captions', async () => {
  const { handler, sent } = harness();
  await handler(dm('.ترشيح اكشن'));
  assert.equal(sent.filter((s) => s.kind === 'image').length, 2);
  assert.match(sent[0].caption, /Solo Leveling/);
});

test('.مفضلة saves the manhwa just opened and lists it with the chapter', async () => {
  const { handler, sent, values } = harness();
  await handler(dm('.مانهوا solo leveling'));
  await handler(dm('.مفضلة اضف'));
  assert.match(sent[sent.length - 1].body, /حفظت/);
  const saved = JSON.parse(values.get(`kinbot:fav:201125649962`));
  assert.equal(saved[0].title, 'Solo Leveling');

  await handler(dm('.مفضلة فصل 12'));
  const after = JSON.parse(values.get(`kinbot:fav:201125649962`));
  assert.equal(after[0].chapter, 12);

  await handler(dm('.مفضلة'));
  assert.match(sent[sent.length - 1].body, /الفصل 12/);
});

test('.مفضلة with nothing saved says how to save', async () => {
  const { handler, sent } = harness();
  await handler(dm('.مفضلة'));
  assert.match(sent[0].body, /مفضلتك فاضية/);
});

test('.مانهوا reports a failure instead of going silent', async () => {
  const { handler, sent } = harness({ searchError: true });
  await handler(dm('.مانهوا solo leveling'));
  assert.match(sent[0].body, /حصلت مشكلة/);
});
