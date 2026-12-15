import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLATFORM_GAPS,
  lookupProfile,
  parseCount,
  parseTarget,
  parseTikTokProfile,
  parseYouTubeAbout,
  parseYouTubePopular,
} from '../src/social.js';

// Two real shapes of YouTube's channel header, one with the words and one with
// the counts squeezed into "531M1K" and split by attachment runs.
const ytAboutSplit = `<script>var ytInitialData = ${JSON.stringify({
  header: {
    pageHeaderRenderer: {
      pageTitle: 'MrBeast',
      content: {
        pageHeaderViewModel: {
          title: { dynamicTextViewModel: { text: { content: 'MrBeast' } } },
          image: {
            decoratedAvatarViewModel: {
              avatar: {
                avatarViewModel: {
                  image: { sources: [{ url: 'https://yt3.example/s72.jpg', width: 72 }, { url: 'https://yt3.example/s160.jpg', width: 160 }] },
                },
              },
            },
          },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [
                { metadataParts: [{ text: { content: '@MrBeast' } }] },
                {
                  metadataParts: [
                    { text: { content: '531M subscribers' }, accessibilityLabel: '531 million subscribers' },
                    { text: { content: '1K videos' } },
                  ],
                },
              ],
            },
          },
          description: { descriptionPreviewViewModel: { description: { content: 'SUBSCRIBE FOR A COOKIE!' } } },
        },
      },
    },
  },
})};</script>`;

const ytAboutPacked = `<script>var ytInitialData = ${JSON.stringify({
  header: {
    pageHeaderRenderer: {
      content: {
        pageHeaderViewModel: {
          title: { dynamicTextViewModel: { text: { content: 'Packed Channel' } } },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [
                { metadataParts: [{ text: { content: '@packed' } }] },
                {
                  metadataParts: [
                    {
                      text: {
                        content: '531M1K',
                        attachmentRuns: [{ startIndex: 4, length: 0 }, { startIndex: 6, length: 0 }],
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
    },
  },
})};</script>`;

const ytPopular = `<script>var ytInitialData = ${JSON.stringify({
  contents: {
    items: [
      {
        content: {
          lockupViewModel: {
            contentId: '6C-xmYnZ_Rc',
            metadata: {
              lockupMetadataViewModel: {
                title: { content: 'Drive Around Earth In Lamborghini, Keep It!' },
                metadata: {
                  contentMetadataViewModel: {
                    metadataRows: [
                      {
                        metadataParts: [
                          { text: { content: '143M', accessibilityLabel: '143 million views' }, leadingIcon: { name: 'PLAY_ARROW_OUTLINED' } },
                          { text: { content: '2w ago' } },
                        ],
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      },
    ],
  },
})};</script>`;

const tiktok = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
  __DEFAULT_SCOPE__: {
    'webapp.user-detail': {
      userInfo: {
        user: {
          uniqueId: 'wermax',
          nickname: 'Wermax',
          signature: 'Dm For Promo',
          avatarLarger: 'https://p16.example/avatar.jpeg',
        },
        stats: { followerCount: 22000, followingCount: 114, heartCount: 1900000, videoCount: 276 },
      },
    },
  },
})}</script>`;

test('the target is read from a link, an @handle or a bare name', () => {
  assert.deepEqual(parseTarget('https://www.tiktok.com/@wermax'), { platform: 'tiktok', id: 'wermax' });
  assert.deepEqual(parseTarget('https://www.youtube.com/@MrBeast'), { platform: 'youtube', id: 'MrBeast' });
  assert.deepEqual(parseTarget('https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA'), {
    platform: 'youtube',
    id: 'UCX6OQ3DkcsbYNE6H8uQQuVA',
  });
  assert.deepEqual(parseTarget('@MrBeast'), { platform: null, id: 'MrBeast' });
  assert.equal(parseTarget(''), null);
});

test('counts are read in every shape the two sites print them', () => {
  assert.equal(parseCount('531M'), 531000000);
  assert.equal(parseCount('531 million subscribers'), 531000000);
  assert.equal(parseCount('1K videos'), 1000);
  assert.equal(parseCount('1,234'), 1234);
  assert.equal(parseCount('22 ألف'), 22000);
  assert.equal(parseCount(''), null);
});

test('a YouTube header gives the numbers, the picture and the bio', () => {
  const profile = parseYouTubeAbout(ytAboutSplit);
  assert.equal(profile.name, 'MrBeast');
  assert.equal(profile.handle, '@MrBeast');
  assert.equal(profile.followers, 531000000);
  assert.equal(profile.videos, 1000);
  assert.equal(profile.avatarUrl, 'https://yt3.example/s160.jpg', 'the biggest picture');
  assert.equal(profile.about, 'SUBSCRIBE FOR A COOKIE!');
  assert.equal(profile.following, null, 'YouTube does not publish a following count');
  assert.equal(profile.likes, null, 'nor a total likes count');
});

test('the other YouTube header layout reads the same numbers', () => {
  const profile = parseYouTubeAbout(ytAboutPacked);
  assert.equal(profile.name, 'Packed Channel');
  assert.equal(profile.followers, 531000000);
  assert.equal(profile.videos, 1000);
});

test('the popular sort gives the most viewed video', () => {
  const top = parseYouTubePopular(ytPopular);
  assert.equal(top.title, 'Drive Around Earth In Lamborghini, Keep It!');
  assert.equal(top.views, 143000000);
  assert.equal(top.url, 'https://youtu.be/6C-xmYnZ_Rc');
});

test('a TikTok profile gives the four counts, the picture and the bio', () => {
  const profile = parseTikTokProfile(tiktok);
  assert.equal(profile.handle, '@wermax');
  assert.equal(profile.followers, 22000);
  assert.equal(profile.following, 114);
  assert.equal(profile.likes, 1900000);
  assert.equal(profile.videos, 276);
  assert.equal(profile.avatarUrl, 'https://p16.example/avatar.jpeg');
  assert.equal(profile.about, 'Dm For Promo');
});

// A real page is never this small; the reader rejects a stub-sized body on
// purpose, so the fixtures get the same bulk a real page has.
const padded = (html) => `${html}<!--${'x'.repeat(600)}-->`;

test('a bare name tries YouTube first, then TikTok', async () => {
  const asked = [];
  const result = await lookupProfile({
    input: 'wermax',
    fetchImpl: async (url) => {
      asked.push(url);
      if (url.includes('youtube.com')) return { ok: false, status: 404 };
      return { ok: true, text: async () => padded(tiktok) };
    },
  });
  assert.equal(result.profile.platform, 'tiktok');
  assert.equal(asked.length, 2, 'both were tried');
});

test('a link goes straight to its own platform', async () => {
  const asked = [];
  const result = await lookupProfile({
    input: 'https://www.youtube.com/@MrBeast',
    fetchImpl: async (url) => {
      asked.push(url);
      if (url.includes('/about')) return { ok: true, text: async () => padded(ytAboutSplit) };
      return { ok: true, text: async () => padded(ytPopular) };
    },
  });
  assert.equal(result.profile.platform, 'youtube');
  assert.equal(result.profile.topVideo.views, 143000000);
  assert.ok(asked.every((url) => url.includes('youtube.com')));
  assert.ok(asked.some((url) => url.includes('sort=p')), 'the most viewed video is asked for');
});

test('a profile that is not there comes back as not found, not as zeros', async () => {
  const result = await lookupProfile({
    input: 'nobody-here-xyz',
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  assert.equal(result.profile, undefined);
  assert.equal(result.error, 'http-404');
});

test('each platform says what it cannot answer', () => {
  assert.match(PLATFORM_GAPS.youtube, /لايكات/);
  assert.match(PLATFORM_GAPS.tiktok, /فيديو/);
});
