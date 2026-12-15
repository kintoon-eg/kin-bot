// ".بحث" — a public profile lookup for a page Kin points at, or a name he types.
//
// Only what a platform actually publishes, read from its own public pages:
// YouTube's channel header and its "popular" sort, TikTok's profile JSON. No
// official API key is involved, so nothing here can get the number rate-limited
// into uselessness: two ordinary page loads per lookup, with a browser user
// agent, and the same address he would open himself.
//
// Fields a platform does not publish are reported as missing, never guessed.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TIMEOUT_MS = 12000;

// What each platform can and cannot answer, so the reply never implies more.
export const PLATFORM_GAPS = {
  youtube: 'يوتيوب مش بينشر عدد اللايكات الكلي ولا عدد اللي الحساب بيتابعهم.',
  tiktok: 'تيك توك مش بيدي أكتر فيديو اتشاف من غير API رسمي.',
};

export function parseTarget(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const tiktok = raw.match(/tiktok\.com\/@([\w.\-]+)/i);
  if (tiktok) return { platform: 'tiktok', id: tiktok[1].replace(/^@/, '') };
  const handle = raw.match(/youtube\.com\/@([\w.\-]+)/i);
  if (handle) return { platform: 'youtube', id: handle[1] };
  const channel = raw.match(/youtube\.com\/channel\/(UC[\w-]{10,})/i);
  if (channel) return { platform: 'youtube', id: channel[1] };
  const legacy = raw.match(/youtube\.com\/(?:c|user)\/([\w.\-]+)/i);
  if (legacy) return { platform: 'youtube', id: legacy[1] };
  if (/youtu\.be\//i.test(raw)) return { platform: 'youtube', id: null, shortLink: raw };
  // A bare name: no platform stated, so both get a turn.
  const name = raw.replace(/^@/, '').replace(/\s+/g, '');
  return { platform: null, id: name };
}

const SCALES = {
  K: 1e3,
  M: 1e6,
  B: 1e9,
  THOUSAND: 1e3,
  MILLION: 1e6,
  BILLION: 1e9,
  ألف: 1e3,
  مليون: 1e6,
  مليار: 1e9,
};

// "531M", "531 million subscribers", "1,234", "22 ألف" — all the shapes the two
// platforms use, and nothing invented when the number is not there.
export function parseCount(text) {
  const raw = String(text || '').replace(/,/g, '').trim();
  const match = raw.match(/([\d.]+)\s*([KMB]|[A-Za-z]+|ألف|مليون|مليار)?/);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  const unit = (match[2] || '').toUpperCase();
  const scale = SCALES[unit] ?? SCALES[match[2]] ?? 1;
  return Math.round(value * scale);
}

// YouTube renders the header two ways depending on the experiment bucket: one
// has "531M subscribers" and "1K videos" as separate parts, the other squeezes
// them into "531M1K" and marks the split with zero-width attachment runs. Both
// are the channel's own numbers, so read both.
function segmentsOf(part) {
  const text = part?.text?.content || '';
  const cuts = (part?.text?.attachmentRuns || [])
    .map((run) => run.startIndex)
    .filter((index) => Number.isInteger(index) && index > 0 && index < text.length)
    .sort((a, b) => a - b);
  if (!cuts.length) return [text];
  const out = [];
  let start = 0;
  for (const cut of cuts) {
    out.push(text.slice(start, cut));
    start = cut;
  }
  out.push(text.slice(start));
  return out.filter(Boolean);
}

function initialData(html) {
  const match = String(html).match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function walk(node, key, found = []) {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, key, found);
  } else if (node && typeof node === 'object') {
    for (const [k, value] of Object.entries(node)) {
      if (k === key) found.push(value);
      else walk(value, key, found);
    }
  }
  return found;
}

export function parseYouTubeAbout(html) {
  const data = initialData(html);
  if (!data) return null;
  const header = data.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;
  if (!header) return null;

  const title = header.title?.dynamicTextViewModel?.text?.content || data.header?.pageHeaderRenderer?.pageTitle || '';
  const rows = header.metadata?.contentMetadataViewModel?.metadataRows || [];
  const parts = rows.flatMap((row) => row.metadataParts || []);
  const handle = parts.map((part) => part.text?.content || '').find((text) => text.startsWith('@')) || '';

  let followers = null;
  let videos = null;
  for (const part of parts) {
    const label = part.accessibilityLabel || '';
    const text = part.text?.content || '';
    if (/subscriber|مشترك/i.test(label)) followers = parseCount(label);
    if (/subscriber|مشترك/i.test(text)) followers = parseCount(text);
    if (/^[\d.,]+\s*[KMB]?\s*video/i.test(text)) videos = parseCount(text);
    if (followers !== null && videos !== null) break;
    const segments = segmentsOf(part);
    if (segments.length >= 2 && /^[\d.,]+\s*[KMB]?$/.test(segments[0])) {
      followers = followers ?? parseCount(segments[0]);
      videos = videos ?? parseCount(segments[1]);
    }
  }
  const sources = header.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources || [];
  const avatar = [...sources].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || '';
  const about = header.description?.descriptionPreviewViewModel?.description?.content || '';

  return {
    platform: 'youtube',
    name: title,
    handle,
    avatarUrl: avatar,
    followers,
    following: null,
    likes: null,
    videos,
    about,
    topVideo: null,
  };
}

export function parseYouTubePopular(html) {
  const data = initialData(html);
  if (!data) return null;
  const lockups = walk(data, 'lockupViewModel');
  const first = lockups[0];
  if (!first) return null;
  const title = first.metadata?.lockupMetadataViewModel?.title?.content || '';
  const parts = first.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts || [];
  const viewsPart = parts.find((part) => part.leadingIcon?.name === 'PLAY_ARROW_OUTLINED') || parts[0];
  const viewsLabel = viewsPart?.text?.accessibilityLabel || viewsPart?.text?.content || '';
  const id = first.contentId || '';
  if (!title) return null;
  return { title, views: parseCount(viewsLabel), viewsLabel, url: id ? `https://youtu.be/${id}` : '' };
}

export function parseTikTokProfile(html) {
  const match = String(html).match(
    /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application\/json">(\{.*?\})<\/script>/s,
  );
  if (!match) return null;
  let data;
  try {
    data = JSON.parse(match[1]);
  } catch {
    return null;
  }
  const info = data?.['__DEFAULT_SCOPE__']?.['webapp.user-detail']?.userInfo;
  if (!info?.user) return null;
  const user = info.user;
  const stats = info.stats || {};
  return {
    platform: 'tiktok',
    name: user.nickname || user.uniqueId || '',
    handle: user.uniqueId ? `@${user.uniqueId}` : '',
    avatarUrl: typeof user.avatarLarger === 'string' ? user.avatarLarger : user.avatarLarger?.urlList?.[0] || '',
    followers: Number.isFinite(stats.followerCount) ? stats.followerCount : null,
    following: Number.isFinite(stats.followingCount) ? stats.followingCount : null,
    likes: Number.isFinite(stats.heartCount) ? stats.heartCount : null,
    videos: Number.isFinite(stats.videoCount) ? stats.videoCount : null,
    about: user.signature || '',
    topVideo: null,
  };
}

async function getPage(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: {
      'User-Agent': UA,
      'Accept-Language': 'en-US,en;q=0.9',
      Accept: 'text/html,application/xhtml+xml',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) return { error: `http-${response.status}` };
  const html = await response.text();
  if (!html || html.length < 500) return { error: 'empty' };
  return { html };
}

async function youtubeProfile(id, fetchImpl) {
  const base = id && id.startsWith('UC') ? `https://www.youtube.com/channel/${id}` : `https://www.youtube.com/@${id}`;
  const about = await getPage(`${base}/about`, fetchImpl);
  if (about.error) return { error: about.error };
  const profile = parseYouTubeAbout(about.html);
  if (!profile) return { error: 'unparsed' };
  // The popular sort is the honest source for "their most viewed video".
  const popular = await getPage(`${base}/videos?view=0&sort=p&flow=grid`, fetchImpl).catch(() => ({ error: 'network' }));
  if (!popular.error) profile.topVideo = parseYouTubePopular(popular.html);
  return { profile };
}

async function tiktokProfile(id, fetchImpl) {
  const page = await getPage(`https://www.tiktok.com/@${id}?lang=en`, fetchImpl);
  if (page.error) return { error: page.error };
  const profile = parseTikTokProfile(page.html);
  if (!profile) return { error: 'unparsed' };
  return { profile };
}

export async function lookupProfile({ input, fetchImpl = fetch } = {}) {
  const target = parseTarget(input);
  if (!target) return { error: 'no-target' };
  if (target.platform === 'youtube' && !target.id) {
    return { error: 'short-link', hint: 'ابعت لينك القناة نفسها (@اسم) بدل لينك الفيديو.' };
  }
  const order = target.platform
    ? [{ platform: target.platform, id: target.id }]
    : [
        { platform: 'youtube', id: target.id },
        { platform: 'tiktok', id: target.id },
      ];

  let lastError = 'not-found';
  for (const candidate of order) {
    if (!candidate.id) continue;
    const run = candidate.platform === 'youtube' ? youtubeProfile : tiktokProfile;
    try {
      const result = await run(candidate.id, fetchImpl);
      if (result.profile) return result;
      lastError = result.error || lastError;
    } catch (err) {
      lastError = err.name === 'TimeoutError' ? 'timeout' : 'network';
    }
  }
  return { error: lastError };
}
