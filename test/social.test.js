import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLATFORM_GAPS,
  ageToDays,
  buildGrowthAdvice,
  describeContent,
  describeFromBio,
  lookupProfile,
  parseCount,
  parseTarget,
  parseTikTokProfile,
  parseYouTubeAbout,
  parseYouTubePopular,
  parseYouTubeWatch,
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

test('the content line comes from the titles, not from the bio', () => {
  const minecraft = describeContent([
    'Minecraft Speedrunner VS 6 Hunters FINALE',
    'Minecraft Speedrunner Swap VS 3 Hunters',
    'Minecraft Murder Mystery with 10 YouTubers',
    'Every Gold Block = $1 in Minecraft',
  ]);
  assert.match(minecraft, /ماين كرافت/);

  const prizes = describeContent([
    'Beat Professional Athlete, Win $100,000',
    'Lose 150 Lbs Together, Win $250,000',
    'Eat Everything In A Grocery Store, Win $1,000,000',
    'Giveaway time, win a car',
  ]);
  assert.match(prizes, /تحديات وجوائز/);
});

test('titles that share nothing give no content line at all, rather than a guess', () => {
  assert.equal(describeContent([]), null);
  assert.equal(describeContent(['It is gone too far', 'So I got access to it', 'I failed again']), null);
});

test('the reply always carries a content line, and offers a next step when there is none', async () => {
  const M = await import('../src/messages.js');
  const body = M.socialReport({
    profile: {
      platform: 'tiktok',
      name: 'Wermax',
      handle: '@wermax',
      followers: 22000,
      following: 114,
      likes: 1900000,
      videos: 276,
      about: 'Dm For Promo',
      topVideo: null,
      contentLine: null,
    },
    gap: PLATFORM_GAPS.tiktok,
  });
  assert.match(body, /🧩 محتواه: مش قادر أقرا الفيديوهات/);
});

test('ages are read in both the long and the short form YouTube uses', () => {
  assert.equal(ageToDays('2 weeks ago'), 14);
  assert.equal(ageToDays('2w ago'), 14);
  assert.equal(ageToDays('1mo ago'), 30, '1mo is a month, not a minute');
  assert.equal(ageToDays('3d ago'), 3);
  assert.equal(ageToDays(''), null);
});

test('the growth line follows the numbers, and differs between two channels', () => {
  const quiet = buildGrowthAdvice(
    { platform: 'youtube', followers: 531000000, videos: 1000, topVideo: { views: 150000000 } },
    Array.from({ length: 10 }, () => ({ views: 150000000 })),
  );
  assert.equal(quiet.checked, true);
  assert.equal(quiet.lines.length, 0, 'nothing is wrong, so nothing is invented');

  const lowReach = buildGrowthAdvice(
    { platform: 'youtube', followers: 50000000, videos: 800, topVideo: { views: 900000 } },
    Array.from({ length: 10 }, () => ({ views: 4000000 })),
  );
  assert.match(lowReach.lines[0], /بتوصل لـ~8% من متابعينك/);

  const oneHit = buildGrowthAdvice(
    { platform: 'youtube', followers: 200000, videos: 40, topVideo: { views: 9000000 } },
    [...Array.from({ length: 9 }, () => ({ views: 90000 })), { views: 9000000 }],
  );
  assert.ok(oneHit.lines.some((line) => /أعلى فيديو جايب/.test(line)));
});

test('TikTok advice comes from likes against audience, not from a mood', () => {
  const strong = buildGrowthAdvice({ platform: 'tiktok', followers: 22000, likes: 1900000, videos: 276 }, []);
  assert.match(strong.lines[0], /التفاعل قوي \(86 لايك لكل متابع\)/);

  const weak = buildGrowthAdvice({ platform: 'tiktok', followers: 100000, likes: 100000, videos: 500 }, []);
  assert.match(weak.lines[0], /التفاعل ضعيف/);

  const thin = buildGrowthAdvice({ platform: 'tiktok', followers: null, likes: null, videos: null }, []);
  assert.equal(thin.checked, false);
  assert.equal(thin.lines.length, 0);
});

test('what the top video is about comes from its own page, skipping the promo', () => {
  const page = (content) =>
    `<script>var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { title: 'T', shortDescription: content } })};</script>`;
  const real = parseYouTubeWatch(page('Today we built a pool inside a grocery store.\nSubscribe for more!'));
  assert.equal(real.about, 'Today we built a pool inside a grocery store.');

  const promoOnly = parseYouTubeWatch(page('اشترك في القناة عشان نكبر!\nhttps://example.com/shop'));
  assert.equal(promoOnly.about, '', 'a promo line is not a description');

  const separators = parseYouTubeWatch(page('========================================\n/ aboflah'));
  assert.equal(separators.about, '', 'a separator row is not a description');
});

test('the description is read from the page even when the player is refused', () => {
  const html = `<html><script>{"attributedDescription":{"content":"We drove a Lamborghini around the whole planet and gave it away at the end."}}</script></html>`;
  const info = parseYouTubeWatch(html);
  assert.equal(info.about, 'We drove a Lamborghini around the whole planet and gave it away at the end.');
});

test('the report carries the top video, what it is about, and its link', async () => {
  const M = await import('../src/messages.js');
  const body = M.socialReport({
    profile: {
      platform: 'youtube',
      name: 'X',
      handle: '@x',
      followers: 1000,
      videos: 10,
      about: '',
      contentLine: 'أغلب فيديوهاته عن ماين كرافت.',
      topVideo: { title: 'Big build', views: 5000, url: 'https://youtu.be/abc', about: 'We built a castle.' },
      advice: ['خط'],
      adviceChecked: true,
    },
    gap: PLATFORM_GAPS.youtube,
  });
  assert.match(body, /🔥 أعلى فيديو في القايمة: Big build — 5K مشاهدة/);
  assert.match(body, /🎯 بيتكلم عن: We built a castle\./);
  assert.match(body, /🔗 https:\/\/youtu\.be\/abc/);
  assert.ok(body.length < 1024, 'still one caption');
});

test('a TikTok niche is read from the name or the bio, and says where it came from', () => {
  assert.match(describeFromBio({ name: '✨KIN TOON✨', about: 'اشترك يا برو' }), /كرتون/);
  assert.match(describeFromBio({ name: 'X', about: 'Bringing you news on FIFA and football' }), /كورة/);
  assert.equal(describeFromBio({ name: 'Wermax', about: 'Dm For Promo' }), null, 'no niche is invented');
});

test('with no niche anywhere the line is actionable, not a shrug', async () => {
  const M = await import('../src/messages.js');
  const body = M.socialReport({
    profile: {
      platform: 'tiktok',
      name: 'W',
      handle: '@w',
      followers: 22000,
      following: 114,
      likes: 1900000,
      videos: 276,
      about: 'Dm For Promo',
      topVideo: null,
      contentLine: null,
      advice: [],
      adviceChecked: true,
    },
    gap: PLATFORM_GAPS.tiktok,
  });
  assert.match(body, /مش قادر أقرا الفيديوهات/);
  assert.match(body, /عندك 276 فيديو/);
});

test('each platform says what it cannot answer', () => {
  assert.match(PLATFORM_GAPS.youtube, /لايكات/);
  assert.match(PLATFORM_GAPS.tiktok, /فيديو/);
});
