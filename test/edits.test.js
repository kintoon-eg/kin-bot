import test from 'node:test';
import assert from 'node:assert/strict';
import {
  editCaption,
  editQueries,
  findEdits,
  searchConfigFromEnv,
  tiktokLinksFrom,
  tiktokLinksFromBrave,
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
  const brave = { web: { results: [{ url: 'https://www.tiktok.com/@x/video/1' }, { url: 'https://example.com' }] } };
  assert.deepEqual(tiktokLinksFromBrave(brave), ['https://www.tiktok.com/@x/video/1']);
});

test('no search key means no search, said plainly', async () => {
  assert.equal(searchConfigFromEnv({}), null);
  const result = await findEdits({ name: 'لوفي', search: null });
  assert.equal(result.error, 'no-search-key');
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
              { url: 'https://www.tiktok.com/@one/video/111' },
              { url: 'https://www.youtube.com/watch?v=x' },
              { url: 'https://www.tiktok.com/@two/video/222' },
            ],
          },
        }),
      };
    },
  });
  assert.deepEqual(result.links, ['https://www.tiktok.com/@one/video/111', 'https://www.tiktok.com/@two/video/222']);
  assert.match(asked[0], /site%3Atiktok\.com/);
});

test('the caption carries the character, the creator and the source link', () => {
  const caption = editCaption({ name: 'لوفي', link: 'https://www.tiktok.com/@yianzzzzz/video/7491270682769132820' });
  assert.match(caption, /إيديت لوفي/);
  assert.match(caption, /@yianzzzzz/);
  assert.match(caption, /https:\/\/www\.tiktok\.com\/@yianzzzzz\/video\/7491270682769132820/);
});
