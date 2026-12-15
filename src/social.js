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
    contentLine: null,
  };
}

// "2w ago", "1mo ago", "3 days ago" -> days. A rough age is enough for a
// cadence, and the reply never quotes it as a date.
export function ageToDays(text) {
  const raw = String(text || '');
  // YouTube writes both "2 weeks ago" and "2w ago", and "1mo" must not be read
  // as one minute.
  const long = raw.match(/(\d+)\s*(second|minute|hour|day|week|month|year)s?/i);
  if (long) {
    const scale = { second: 1 / 86400, minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 30, year: 365 }[
      long[2].toLowerCase()
    ];
    return Number.isFinite(scale) ? Number(long[1]) * scale : null;
  }
  const short = raw.match(/(\d+)\s*(mo|y|w|d|h|m|s)\b/i);
  if (!short) return null;
  const scale = { mo: 30, y: 365, w: 7, d: 1, h: 1 / 24, m: 1 / 1440, s: 1 / 86400 }[short[2].toLowerCase()];
  return Number.isFinite(scale) ? Number(short[1]) * scale : null;
}

// The watch page for one video: what it is actually about, from the creator's
// own description. The first sentence is enough for one line of the reply.
export function parseYouTubeWatch(html) {
  const page = String(html);
  let description = '';
  let title = '';
  const player = page.match(/var ytInitialPlayerResponse = (\{.*?\});/s);
  if (player) {
    try {
      const details = JSON.parse(player[1])?.videoDetails;
      if (details) {
        description = String(details.shortDescription || '');
        title = String(details.title || '');
      }
    } catch {
      // fall through to the description block below
    }
  }
  // When the player is refused (no cookies, bot check) the description is still
  // on the page inside the engagement panel, so read it from there.
  if (!description) {
    const block = page.match(/"attributedDescription":\{"content":"((?:[^"\\]|\\.)*)"/);
    if (block) {
      try {
        description = JSON.parse(`"${block[1]}"`);
      } catch {
        description = block[1];
      }
    }
  }
  if (!description) return null;
  // Most descriptions open with a call to action, a shop link or a row of
  // hashtags. None of that says what the video is about, so those lines are
  // skipped; if nothing else is there, the reply keeps the title and drops the
  // line rather than dressing a promo up as a description.
  const promo = /subscribe|follow me|follow us|اشترك|تابعني|تابعوني|download|shop now|merch|discord|instagram|tiktok|twitter|patreon|facebook|whatsapp|كوبون|خصم|حسابي|لينك/i;
  const firstSentence =
    description
      .split(/\n+/)
      .map((line) => line.trim())
      .find(
        (line) =>
          line.length >= 25 &&
          !/^https?:\/\//i.test(line) &&
          !/^#/.test(line) &&
          !promo.test(line) &&
          (line.match(/https?:\/\//g) || []).length <= 1 &&
          // A row of "====" or "----" is a separator, not a sentence.
          (line.match(/\p{L}/gu) || []).length >= 10 &&
          !/^[\p{Emoji}\p{P}\s]+$/u.test(line),
      ) || '';
  return {
    title,
    description,
    about: firstSentence
      .split(/(?<=\.)\s+/)[0]
      .replace(/\s+/g, ' ')
      .trim(),
  };
}

// Every card on a channel's video grid, in the order the page shows them, with
// its view count and how old the upload is.
export function parseYouTubeVideoList(html) {
  const data = initialData(html);
  if (!data) return null;
  const lockups = walk(data, 'lockupViewModel');
  if (!lockups.length) return null;
  return lockups
    .map((item) => {
      const title = item.metadata?.lockupMetadataViewModel?.title?.content || '';
      const parts = item.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts || [];
      const viewsPart = parts.find((part) => part.leadingIcon?.name === 'PLAY_ARROW_OUTLINED') || parts[0];
      const viewsLabel = viewsPart?.text?.accessibilityLabel || viewsPart?.text?.content || '';
      const agePart = parts.find((part) => /ago$/i.test(part.text?.content || ''));
      const id = item.contentId || '';
      return {
        title,
        views: parseCount(viewsLabel),
        ageDays: ageToDays(agePart?.text?.content || agePart?.text?.accessibilityLabel || ''),
        url: id ? `https://youtu.be/${id}` : '',
      };
    })
    .filter((item) => item.title);
}

export function parseYouTubePopular(html) {
  const data = initialData(html);
  if (!data) return null;
  const lockups = walk(data, 'lockupViewModel');
  if (!lockups.length) return null;
  const titles = lockups
    .map((item) => item.metadata?.lockupMetadataViewModel?.title?.content || '')
    .filter(Boolean);
  const first = lockups[0];
  const title = first.metadata?.lockupMetadataViewModel?.title?.content || '';
  const parts = first.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts || [];
  const viewsPart = parts.find((part) => part.leadingIcon?.name === 'PLAY_ARROW_OUTLINED') || parts[0];
  const viewsLabel = viewsPart?.text?.accessibilityLabel || viewsPart?.text?.content || '';
  const id = first.contentId || '';
  if (!title) return null;
  return { title, views: parseCount(viewsLabel), viewsLabel, url: id ? `https://youtu.be/${id}` : '', titles };
}

// What the account actually posts, worked out from the titles of its videos.
// No model is involved: a niche only counts when the same word shows up in the
// titles more than once, and a word with no Arabic name of its own is shown as
// it is rather than translated into a guess. Nothing is derived from the bio.
const NICHES = {
  minecraft: 'ماين كرافت',
  mcpe: 'ماين كرافت',
  bedwars: 'بيد وورز',
  roblox: 'روبلوكس',
  fortnite: 'فورتنايت',
  gta: 'GTA',
  pubg: 'بابجي',
  freefire: 'فري فاير',
  valorant: 'فالورانت',
  gaming: 'ألعاب',
  gameplay: 'ألعاب',
  game: 'ألعاب',
  football: 'كورة',
  soccer: 'كورة',
  match: 'ماتشات',
  goals: 'أهداف',
  boxing: 'ملاكمة',
  ufc: 'فنون قتالية',
  wwe: 'مصارعة',
  gym: 'جيم',
  workout: 'تمرين',
  prank: 'مقالب',
  pranks: 'مقالب',
  challenge: 'تحديات',
  challenges: 'تحديات',
  vlog: 'فلوق',
  vlogs: 'فلوق',
  unboxing: 'فتح علب',
  review: 'مراجعات',
  cooking: 'طبخ',
  recipe: 'وصفات',
  food: 'أكل',
  mukbang: 'أكل',
  toon: 'كرتون',
  toons: 'كرتون',
  cartoon: 'كرتون',
  cartoons: 'كرتون',
  animation: 'أنيميشن',
  كرتون: 'كرتون',
  انيميشن: 'أنيميشن',
  photo: 'تصوير',
  photos: 'تصوير',
  photography: 'تصوير',
  photographer: 'تصوير',
  تصوير: 'تصوير',
  science: 'علوم',
  علوم: 'علوم',
  space: 'فضاء',
  فضاء: 'فضاء',
  nature: 'طبيعة',
  طبيعه: 'طبيعة',
  animals: 'حيوانات',
  حيوانات: 'حيوانات',
  anime: 'أنمي',
  manhwa: 'مانهوا',
  manga: 'مانجا',
  edit: 'إديت',
  edits: 'إديت',
  music: 'موسيقى',
  song: 'أغاني',
  cover: 'كوفرات',
  cars: 'عربيات',
  car: 'عربيات',
  bike: 'موتوسيكلات',
  tech: 'تكنولوجيا',
  phone: 'موبايلات',
  iphone: 'آيفون',
  pc: 'كمبيوتر',
  ai: 'ذكاء اصطناعي',
  tutorial: 'شرح',
  learn: 'تعليم',
  funny: 'كوميديا',
  comedy: 'كوميديا',
  memes: 'ميمز',
  meme: 'ميمز',
  horror: 'رعب',
  scary: 'رعب',
  travel: 'سفر',
  makeup: 'مكياج',
  fashion: 'موضة',
  podcast: 'بودكاست',
  interview: 'مقابلات',
  news: 'أخبار',
  روبوت: 'روبوتات',
  robot: 'روبوتات',
  win: 'تحديات وجوائز',
  winner: 'تحديات وجوائز',
  prize: 'تحديات وجوائز',
  giveaway: 'تحديات وجوائز',
  dollar: 'فلوس',
  dollars: 'فلوس',
  money: 'فلوس',
  rich: 'فلوس',
  luxury: 'رفاهية',
  quran: 'قرآن',
  islamic: 'محتوى ديني',
  study: 'دراسة',
  motivation: 'تحفيز',
  crypto: 'كريبتو',
  trading: 'تداول',
  dance: 'رقص',
  drawing: 'رسم',
  art: 'رسم',
  // Arabic titles, normalized the same way the tokenizer normalizes them.
  'ماين كرافت': 'ماين كرافت',
  ماينكرافت: 'ماين كرافت',
  روبلوكس: 'روبلوكس',
  ببجي: 'بابجي',
  فورتنايت: 'فورتنايت',
  تحدي: 'تحديات',
  تحديات: 'تحديات',
  مقلب: 'مقالب',
  مقالب: 'مقالب',
  ضحك: 'كوميديا',
  كوميدي: 'كوميديا',
  انمي: 'أنمي',
  مانهوا: 'مانهوا',
  مانجا: 'مانجا',
  كورا: 'كورة',
  مباراه: 'ماتشات',
  اهداف: 'أهداف',
  فلوق: 'فلوق',
  فلوغ: 'فلوق',
  مراجعه: 'مراجعات',
  شرح: 'شرح',
  تعليم: 'تعليم',
  طبخ: 'طبخ',
  وصفه: 'وصفات',
  اكل: 'أكل',
  سفر: 'سفر',
  موبايل: 'موبايلات',
  ايفون: 'آيفون',
  لابتوب: 'كمبيوتر',
  كمبيوتر: 'كمبيوتر',
  رعب: 'رعب',
  فلوس: 'فلوس',
  ربح: 'فلوس',
  دراسه: 'دراسة',
};

const STOP = new Set(
  'المقطع الفيديو فيديو لايف جديد حصري الجزء الحلقه الحلقة شوف اتفرج مشاهدة مشاهده افضل احسن اول اخر تاني كل الي اللي عن من في على مع هذا هذه ده دي the and for with you your my our his her its their this that these those from into out about over under again then than them they we our ours mine yours new full best top how what why when where who whom which all any some very more most much many few own same so too just only also not now here there today tomorrow yesterday video videos shorts short official channel subscribe like share comment part episode ep live vs ft feat remix edit version update trailer teaser clip clips fullhd hd 4k 8k'.split(
    /\s+/,
  ),
);

// TikTok ships no video titles at all, so the only words on the page are the
// account's own name and bio. When a niche word is in there, the line says so
// and says where it came from; it never turns a subscribe line into a genre.
export function describeFromBio({ name = '', about = '' } = {}) {
  const text = `${name} ${about}`;
  const words = new Set(
    text
      .toLowerCase()
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/[^\p{L}\p{N}#]+/gu, ' ')
      .split(' ')
      .filter(Boolean),
  );
  const arabicKeys = Object.keys(NICHES)
    .filter((key) => /[\u0600-\u06FF]/.test(key) && key.length >= 4)
    .sort((a, b) => b.length - a.length);
  const found = [];
  for (const word of words) {
    const niche = NICHES[word] || NICHES[arabicKeys.find((key) => word.startsWith(key))];
    if (niche && !found.includes(niche)) found.push(niche);
  }
  if (!found.length) return null;
  const [first, second] = found;
  return second
    ? `أغلب محتواه عن ${first} و${second} (من اسم الحساب أو البايو).`
    : `أغلب محتواه عن ${first} (من اسم الحساب أو البايو).`;
}

export function describeContent(titles = []) {
  const words = new Map();
  for (const title of titles) {
    const tokens = String(title || '')
      .toLowerCase()
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .split(' ')
      .filter((token) => token.length >= 3 && !STOP.has(token) && !/^\d+$/.test(token));
    for (const token of new Set(tokens)) words.set(token, (words.get(token) || 0) + 1);
  }
  if (!words.size) return null;

  // Arabic titles conjugate: "تحدي" also arrives as "تحديات" or "تحدوني". An
  // Arabic key therefore matches the start of a word, longest key first, while
  // Latin words have to match whole.
  const arabicKeys = Object.keys(NICHES)
    .filter((key) => /[\u0600-\u06FF]/.test(key) && key.length >= 4)
    .sort((a, b) => b.length - a.length);
  const nicheOf = (word) => {
    if (NICHES[word]) return NICHES[word];
    const hit = arabicKeys.find((key) => word.startsWith(key));
    return hit ? NICHES[hit] : null;
  };
  const nicheHits = new Map();
  for (const [word, count] of words) {
    const arabic = nicheOf(word);
    if (!arabic) continue;
    nicheHits.set(arabic, (nicheHits.get(arabic) || 0) + count);
  }
  // A niche has to show up in a real share of the titles, not once or twice in
  // passing, or the line would describe a stray word instead of the channel.
  const floor = Math.max(3, Math.ceil(titles.length * 0.1));
  const ranked = [...nicheHits.entries()].filter(([, count]) => count >= floor).sort((a, b) => b[1] - a[1]);
  if (ranked.length) {
    const [first, second] = ranked.map(([name]) => name);
    return second ? `أغلب فيديوهاته عن ${first} و${second}.` : `أغلب فيديوهاته عن ${first}.`;
  }
  // No niche word repeats: fall back to the words the titles really share,
  // spelled as the channel spells them, instead of inventing a category.
  const sharedFloor = Math.max(4, Math.ceil(titles.length * 0.25));
  const shared = [...words.entries()]
    .filter(([word, count]) => count >= sharedFloor && word.length >= 4 && !nicheOf(word))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  if (!shared.length) return null;
  const words3 = shared.map(([word]) => word);
  if (words3.length === 1) return `الفيديوهات كلها عن ${words3[0]}.`;
  return `الفيديوهات بتتكلم عن ${words3.slice(0, -1).join(' و')} و${words3[words3.length - 1]}.`;
}

const positive = (value) => (Number.isFinite(value) && value >= 0 ? value : null);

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
    // TikTok sometimes serves -1 for a hidden counter; that is not a number.
    followers: positive(stats.followerCount),
    following: positive(stats.followingCount),
    likes: positive(stats.heartCount),
    videos: positive(stats.videoCount),
    about: user.signature || '',
    topVideo: null,
    // The profile page carries no video titles at all, so there is nothing to
    // derive a content line from. The reply says "مش واضح" instead of guessing.
    contentLine: null,
    advice: [],
  };
}

// What the page actually shows, turned into one or two lines of advice that
// differ per account: how often they post, whether one video carries the whole
// channel, how many followers each video earned them, and how the likes compare
// to the audience. It is a rule set over the numbers we read, not a strategy
// and not a personality read. When the numbers cannot support a line, no line
// is written.
export function buildGrowthAdvice(profile, recent = []) {
  const lines = [];
  const followers = profile.followers;
  const videos = profile.videos;
  const views = recent.map((item) => item.views).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  const enough = views.length >= 5;
  const medianViews = enough ? views[Math.floor(views.length / 2)] : null;
  let checked = enough;

  if (profile.platform === 'youtube') {
    // Reach: what share of the audience actually watches a normal video. This is
    // the one number the channel page never puts in front of the owner.
    if (medianViews && Number.isFinite(followers) && followers > 0) {
      const ratio = medianViews / followers;
      if (ratio < 0.1) {
        lines.push(`فيديوهاتك العادية بتوصل لـ~${Math.max(1, Math.round(ratio * 100))}% من متابعينك — المشكلة في الظهور مش في المحتوى.`);
      }
    }
    // Followers earned per video: a big archive with a small audience.
    if (Number.isFinite(followers) && Number.isFinite(videos) && videos > 0) {
      const perVideo = followers / videos;
      if (perVideo < 500) {
        lines.push(`كل فيديو جابلك ~${Math.round(perVideo)} مشترك بس — قلّل العدد وركّز على فيديوهات أقوى.`);
      }
    }
    // One video far above the rest.
    if (medianViews && profile.topVideo?.views && profile.topVideo.views >= medianViews * 8) {
      lines.push(`أعلى فيديو جايب ${Math.round(profile.topVideo.views / medianViews)} أضعاف الفيديو العادي — كرر الفكرة دي.`);
    }
    // Consistency: how many of the newest videos sit far under the channel's own
    // normal level. That is a real count from the page, not a mood.
    if (medianViews && lines.length < 2) {
      const weak = views.filter((value) => value < medianViews / 2).length;
      if (weak >= Math.ceil(views.length * 0.4)) {
        lines.push(`${weak} من آخر ${views.length} فيديو تحت نص مستواك العادي — المستوى مش ثابت.`);
      }
    }
    return { lines: lines.slice(0, 2), checked };
  }

  // TikTok publishes no titles and no dates, so the counts are the whole signal
  // set: likes against audience, and likes against output.
  // A brand-new account has no meaningful ratios; say the data is thin rather
  // than telling a 600-follower channel that everything looks fine.
  checked = Number.isFinite(followers) && Number.isFinite(profile.likes) && followers >= 1000;
  if (checked) {
    const likesPerFollower = profile.likes / followers;
    if (likesPerFollower >= 20) {
      lines.push(`التفاعل قوي (${Math.round(likesPerFollower)} لايك لكل متابع) — الناقص وصول مش إعجاب.`);
    } else if (likesPerFollower < 3) {
      lines.push(`التفاعل ضعيف (${Math.round(likesPerFollower)} لايك لكل متابع) — البداية وأول ٣ ثواني محتاجين شغل.`);
    }
  }
  if (Number.isFinite(profile.likes) && Number.isFinite(videos) && videos > 0) {
    const likesPerVideo = Math.round(profile.likes / videos);
    if (likesPerVideo < 200) lines.push(`~${likesPerVideo} لايك للفيديو — فيديوهات كتير ومردود قليل، جرّب أفكار أقل وأقوى.`);
  }
  return { lines: lines.slice(0, 2), checked };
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
  // The grid is read twice: once as the channel's newest uploads (posting
  // cadence and the normal view level) and once sorted by views (the real most
  // viewed video). Both go out together, so the lookup stays one round trip.
  const [newest, popular] = await Promise.all([
    getPage(`${base}/videos`, fetchImpl).catch(() => ({ error: 'network' })),
    getPage(`${base}/videos?view=0&sort=p&flow=grid`, fetchImpl).catch(() => ({ error: 'network' })),
  ]);
  const recent = newest.error ? [] : parseYouTubeVideoList(newest.html) || [];
  const top = popular.error ? null : parseYouTubePopular(popular.html);
  if (top) {
    profile.topVideo = { title: top.title, views: top.views, url: top.url };
  }
  if (profile.topVideo?.url) {
    // What the video is about, from its own watch page. One extra load, only
    // when there is a video to describe.
    const watchUrl = `https://www.youtube.com/watch?v=${(profile.topVideo.url.match(/youtu\.be\/([\w-]+)/) || [])[1] || ''}`;
    if (/v=[\w-]+$/.test(watchUrl)) {
      const watch = await getPage(watchUrl, fetchImpl).catch(() => ({ error: 'network' }));
      if (!watch.error) {
        const info = parseYouTubeWatch(watch.html);
        if (info?.about) profile.topVideo.about = info.about;
      }
    }
  }
  const sample = recent.length ? recent : top ? top.titles.map((title) => ({ title })) : [];
  profile.contentLine = describeContent(sample.map((item) => item.title));
  profile.recent = recent;
  const advice = buildGrowthAdvice(profile, recent);
  profile.advice = advice.lines;
  profile.adviceChecked = advice.checked;
  return { profile };
}

async function tiktokProfile(id, fetchImpl) {
  const page = await getPage(`https://www.tiktok.com/@${id}?lang=en`, fetchImpl);
  if (page.error) return { error: page.error };
  const profile = parseTikTokProfile(page.html);
  if (!profile) return { error: 'unparsed' };
  profile.contentLine = describeFromBio({ name: profile.name, about: profile.about });
  const advice = buildGrowthAdvice(profile, []);
  profile.advice = advice.lines;
  profile.adviceChecked = advice.checked;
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
