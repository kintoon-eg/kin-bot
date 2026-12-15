import test from 'node:test';
import assert from 'node:assert/strict';
import {
  editCaption,
  editQueries,
  findEdits,
  searchConfigFromEnv,
  soundsLikeFunk,
  tiktokLinksFrom,
} from '../src/edits.js';

test('an Arabic character name is searched with the tag the edits use', () => {
  assert.deepEqual(editQueries('لوفي').slice(0, 1), ['luffy funk edit tiktok']);
  assert.ok(editQueries('لوفي').some((q) => q.includes('phonk')));
  assert.deepEqual(editQueries('gojo').slice(0, 1), ['gojo funk edit tiktok']);
  assert.deepEqual(editQueries(''), []);
});

test('only real TikTok video links are collected', () => {
  const html = 'see https://www.tiktok.com/@a.b/video/7491270682769132820 and http://www.tiktok.com/@c/video/7613616394504129799 plus https://tiktok.com/@nope';
  assert.deepEqual(tiktokLinksFrom(html), [
    'https://www.tiktok.com/@a.b/video/7491270682769132820',
    'https://www.tiktok.com/@c/video/7613616394504129799',
  ]);
});

test('no search key means no search, said plainly', async () => {
  assert.equal(searchConfigFromEnv({}), null);
  const result = await findEdits({ name: 'لوفي', search: null });
  assert.equal(result.error, 'no-search-key');
});

test('serper is the default provider, and the key picks the right request shape', () => {
  const serper = searchConfigFromEnv({ EDIT_SEARCH_KEY: 'k' });
  assert.equal(serper.provider, 'serper');
  assert.equal(serper.baseUrl, 'https://google.serper.dev/search');
  const brave = searchConfigFromEnv({ EDIT_SEARCH_KEY: 'k', EDIT_SEARCH_PROVIDER: 'brave' });
  assert.equal(brave.baseUrl, 'https://api.search.brave.com/res/v1/web/search');
  const tavily = searchConfigFromEnv({ EDIT_SEARCH_KEY: 'k', EDIT_SEARCH_PROVIDER: 'tavily' });
  assert.equal(tavily.baseUrl, 'https://api.tavily.com/search');
  assert.equal(searchConfigFromEnv({ EDIT_SEARCH_KEY: 'k', EDIT_SEARCH_PROVIDER: 'nonsense' }).provider, 'serper');
});

test('a serper answer is read from its organic results, and the request is a Google query', async () => {
  const calls = [];
  const result = await findEdits({
    name: 'لوفي',
    search: { apiKey: 'secret', provider: 'serper', baseUrl: 'https://google.serper.dev/search' },
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        json: async () => ({
          organic: [
            { title: 'luffy funk edit', link: 'https://www.tiktok.com/@a/video/111' },
            { title: 'other', link: 'https://example.com/x' },
            { title: 'luffy phonk edit', link: 'https://www.tiktok.com/@b/video/222' },
          ],
        }),
      };
    },
  });
  assert.deepEqual(
    result.candidates.map((c) => c.url),
    ['https://www.tiktok.com/@a/video/111', 'https://www.tiktok.com/@b/video/222'],
  );
  assert.equal(result.provider, 'serper');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['X-API-KEY'], 'secret');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.q, 'luffy funk edit tiktok', 'no site: operator, it kills the results');
  assert.equal(body.num, 30);
});

test('a tavily answer is read from its results too', async () => {
  const result = await findEdits({
    name: 'gojo',
    search: { apiKey: 'secret', provider: 'tavily', baseUrl: 'https://api.tavily.com/search' },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ results: [{ url: 'https://www.tiktok.com/@c/video/333', title: 'gojo funk edit' }] }),
    }),
  });
  assert.deepEqual(result.candidates.map((c) => c.url), ['https://www.tiktok.com/@c/video/333']);
});

test('a configured search returns TikTok candidates in order, and nothing else', async () => {
  const asked = [];
  const result = await findEdits({
    name: 'لوفي',
    search: { apiKey: 'k', baseUrl: 'https://api.example/search' },
    fetchImpl: async (url) => {
      asked.push(url);
      return {
        ok: true,
        json: async () => ({
          web: {
            results: [
              { url: 'https://www.tiktok.com/@one/video/111', title: 'luffy funk edit' },
              { url: 'https://www.youtube.com/watch?v=x', title: 'luffy funk edit' },
              { url: 'https://www.tiktok.com/@two/video/222', title: 'luffy phonk edit' },
            ],
          },
        }),
      };
    },
  });
  assert.deepEqual(result.candidates.map((c) => c.url), [
    'https://www.tiktok.com/@one/video/111',
    'https://www.tiktok.com/@two/video/222',
  ]);
});

test('a candidate without funk in its text is not accepted', async () => {
  assert.equal(soundsLikeFunk('luffy funk edit'), true);
  assert.equal(soundsLikeFunk('gojo PHONK edit #anime'), true);
  assert.equal(soundsLikeFunk('luffy edit sad'), false);
  const result = await findEdits({
    name: 'لوفي',
    search: { apiKey: 'k', provider: 'serper', baseUrl: 'https://x' },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        organic: [
          { title: 'luffy sad edit', link: 'https://www.tiktok.com/@a/video/111' },
          { title: 'luffy funk edit', link: 'https://www.tiktok.com/@b/video/222' },
        ],
      }),
    }),
  });
  assert.deepEqual(result.candidates.map((c) => c.url), ['https://www.tiktok.com/@b/video/222']);
});

test('nothing with funk in it comes back as its own error, not as silence', async () => {
  const result = await findEdits({
    name: 'لوفي',
    search: { apiKey: 'k', provider: 'serper', baseUrl: 'https://x' },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ organic: [{ title: 'luffy sad edit', link: 'https://www.tiktok.com/@a/video/111' }] }),
    }),
  });
  assert.equal(result.error, 'no-funk');
  assert.equal(result.found, 1);
});

test('the caption carries the character, the creator and the source link', () => {
  const caption = editCaption({ name: 'لوفي', link: 'https://www.tiktok.com/@yianzzzzz/video/7491270682769132820' });
  assert.match(caption, /إيديت لوفي/);
  assert.match(caption, /@yianzzzzz/);
  assert.match(caption, /https:\/\/www\.tiktok\.com\/@yianzzzzz\/video\/7491270682769132820/);
});
