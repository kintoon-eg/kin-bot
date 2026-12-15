import { speedFromWord, modeFromWords } from './speed.js';
// Command parsing. He types Arabic with a leading dot: ".اوامر" and ".تحميل <link>".
// Parsing is forgiving: extra spaces, missing dot, and the common Arabic letter
// variants all resolve to the same command.

const HELP_WORDS = ['اوامر', 'الاوامر', 'مساعده', 'help', 'commands'];

// The single source of truth for what the bot offers. The menu, the command
// count and the tests all read this list, so adding a command in one place is
// enough. `usage` is what a person types.
export const COMMANDS = [
  {
    id: 'help',
    section: 'main',
    usage: '.اوامر',
    description: 'تعرض القائمة دي',
  },
  {
    id: 'download',
    section: 'main',
    usage: '.تحميل <رابط>',
    description: 'تنزّل الفيديو من تيك توك أو يوتيوب أو انستجرام',
  },
  {
    id: 'guess',
    section: 'main',
    usage: '.احزر',
    description: 'تبدأ لعبة تخمين شخصية أنمي',
  },
  {
    id: 'score',
    section: 'main',
    usage: '.نقاطي',
    description: 'بتقولك نقاطك في اللعبة',
  },
  {
    id: 'prayer',
    section: 'main',
    usage: '.اذان',
    description: 'مواعيد الصلاة النهاردة، وابعت .اذان اسم المدينة عشان تغيّرها',
  },
  {
    id: 'sticker',
    section: 'main',
    usage: '.ملصق',
    description: 'رد على صورة واكتب .ملصق تحوّلها لملصق',
  },
  {
    id: 'group_lock',
    section: 'group',
    usage: '.قفل',
    description: 'تقفل الجروب للأدمنز بس (البوت لازم يكون أدمن)',
  },
  {
    id: 'group_unlock',
    section: 'group',
    usage: '.فتح',
    description: 'تفتح الجروب للكل تاني',
  },
  {
    id: 'mention',
    section: 'group',
    usage: '.منشن',
    description: 'تنبّه كل أدمنز الجروب في رسالة',
  },
  {
    id: 'mute',
    section: 'group',
    usage: '.كتم تشغيل / إيقاف',
    description: 'تمنع غير الأدمنز من استخدام أوامر البوت في الجروب',
  },
  {
    id: 'github',
    section: 'tools',
    usage: '.جيتهاب owner/repo',
    description: 'تنزّل ريبو جيتهاب عام وتبعتهولك زي ملف',
  },
  {
    id: 'welcome',
    section: 'group',
    usage: '.ترحيب تشغيل / إيقاف',
    description: 'بتشغّل أو توقف رسايل الترحيب والوداع في الجروب',
  },
];
const DOWNLOAD_WORD = 'تحميل';
const GUESS_WORDS = ['احزر', 'لعبه', 'لعبة', 'game'];
const SCORE_WORDS = ['نقاطي', 'نقطي', 'نقاط', 'score'];
const ANSWER_WORD = 'جوابي';
const WELCOME_WORDS = ['ترحيب', 'الترحيب', 'welcome'];
const ASK_WORDS = ['اسأل', 'اسال', 'كلمني', 'ask'];
const DRAW_WORDS = ['ارسم', 'ارسملي', 'رسم', 'draw'];
const ADDON_WORDS = ['ادون', 'أدون', 'ماينكرافت', 'addon', 'minecraft'];
const PRAYER_WORDS = ['اذان', 'الاذان', 'صلاه', 'مواقيت'];
const STICKER_WORDS = ['ملصق', 'ستيكر', 'sticker'];
const LOCK_WORDS = ['قفل', 'اقفل', 'lock'];
const UNLOCK_WORDS = ['فتح', 'افتح', 'unlock'];
const MENTION_WORDS = ['منشن', 'mention', 'نادي'];
const MUTE_WORDS = ['كتم', 'اسكت', 'mute'];
const GITHUB_WORDS = ['جيتهاب', 'جيثب', 'github', 'ريبو'];
const PINTEREST_WORDS = ['بينتريست', 'بنترست', 'pinterest'];
const IMAGE_WORDS = ['صور', 'صوره', 'صورا', 'image', 'images', 'pics'];
const MANHWA_WORDS = ['مانهوا', 'مانهو', 'manhwa'];
const ANIME_WORDS = ['انمي', 'انيمي', 'أنمي', 'anime'];
const RECOMMEND_WORDS = ['ترشيح', 'رشح', 'recommend'];
const FAVORITE_WORDS = ['مفضله', 'المفضله', 'مفضلتي', 'مفضلاتي', 'favorites', 'fav'];
const DEVELOPER_WORDS = ['المطور', 'مطور', 'developer', 'dev'];
const WELCOME_ON = ['تشغيل', 'فعل', 'شغل', 'on'];
const WELCOME_OFF = ['ايقاف', 'قفل', 'وقف', 'off'];
const FILE_WORDS = ['ملف', 'file', 'txt'];
const HTML_GAME_WORDS = ['العاب', 'العبنى', 'games', 'htmlgame'];
const VOICE_WORDS = ['صوت', 'فويس', 'voice'];

// The last word of a ".صوت" message names the voice, so the parser needs the
// same word list the speaker uses.
import { genderFromWord } from './ai/say.js';

const SUPPORTED_HOSTS = [
  { platform: 'tiktok', hosts: ['tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'] },
  { platform: 'youtube', hosts: ['youtube.com', 'youtu.be', 'm.youtube.com', 'music.youtube.com'] },
  { platform: 'instagram', hosts: ['instagram.com', 'instagr.am'] },
];

// What a tapped row in the menu runs. A tap sends the command as if it had been
// typed, so there is one code path for both.
export const COMMAND_TRIGGERS = {
  help: '.اوامر',
  download: '.تحميل',
  guess: '.احزر',
  score: '.نقاطي',
  prayer: '.اذان',
  sticker: '.ملصق',
  group_lock: '.قفل',
  group_unlock: '.فتح',
  mention: '.منشن',
  mute: '.كتم',
  github: '.جيتهاب',
  images: '.صور',
  manhwa: '.مانهوا',
  developer: '.المطور',
  recommend: '.ترشيح',
  favorites: '.مفضلة',
  welcome: '.ترحيب',
};

export const SECTIONS = {
  main: 'الأوامر',
  group: 'الجروب',
  tools: 'أدوات',
};

export function normalize(text) {
  return String(text || '')
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '') // invisible marks
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/^[\s.،,!:؛]+/, '') // leading dot(s) and punctuation
    .replace(/[.،,!:؛]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const SPEED_SLOW_WORDS = ['بطء', 'بطيء', 'ابطء', 'بطا', 'slow'];
const SPEED_FAST_WORDS = ['تسريع', 'سرعه', 'اسرع', 'fast', 'سرع'];
const CUTOUT_WORDS = ['ريموف', 'ريموموف', 'شيل', 'remove', 'rembg'];
const MOD_WORDS = ['مود', 'مودات', 'mods', 'mod'];
const MAP_WORDS = ['مابات', 'ماب', 'خرايط', 'maps', 'map'];
const SEARCH_WORDS = ['بحث', 'ابحث', 'سيرش', 'search', 'find'];
const EDIT_WORDS = ['ايديت', 'إيديت', 'edit', 'اديت'];
const READ_WORDS = ['اقرا', 'اقرأ', 'قراءه', 'قراءة', 'read'];
const NEXT_WORDS = ['بعدين', 'التالي', 'التالى', 'next'];
const PREV_WORDS = ['قبلين', 'السابق', 'previous', 'prev'];
const WHERE_WORDS = ['وقف', 'فين وصلت', 'وصلت لفين', 'where'];
const CHAPTER_WORDS = ['فصل', 'chapter'];

export function parseCommand(text) {
  const raw = String(text || '');
  const normalized = normalize(raw);

  if (!normalized) return { type: 'empty' };

  const words = normalized.split(' ');
  if (HELP_WORDS.includes(words[0])) return { type: 'help' };
  // ".ايه ده" — two words, so it is matched as a pair before anything else.
  if (['ايه', 'اي', 'ايهو'].includes(words[0]) && ['ده', 'دي', 'دى', 'هو', 'هي', 'هذا'].includes(words[1])) {
    return { type: 'scene' };
  }

  // ".بطء" and ".تسريع" with a speed word, and an optional "غويط" for the
  // deeper tape sound. No speed word means the obvious half or one and a half.
  if (SPEED_SLOW_WORDS.includes(words[0]) || SPEED_FAST_WORDS.includes(words[0])) {
    const direction = SPEED_FAST_WORDS.includes(words[0]) ? 'fast' : 'slow';
    const rest = words.slice(1);
    const said = rest.map((word) => speedFromWord(word)).find((value) => value !== null && value !== undefined);
    return {
      type: 'speed',
      direction,
      speed: said ?? (direction === 'fast' ? 1.5 : 0.5),
      mode: modeFromWords(rest),
    };
  }

  // ".مود" — the Minecraft catalogue, and ".مود 2" for its second page.
  if (MOD_WORDS.includes(words[0])) {
    const page = Number(words[1]);
    return { type: 'mods', page: Number.isFinite(page) && page > 0 ? page : 1 };
  }

  // ".مابات" — the Minecraft maps catalogue, a separate thing from the mods.
  if (MAP_WORDS.includes(words[0])) return { type: 'maps' };

  // ".اقرا" — the chapter reader: list, next, previous, where am I.
  if (READ_WORDS.includes(words[0])) return { type: 'read_list' };
  if (NEXT_WORDS.includes(words[0])) return { type: 'read_next' };
  if (PREV_WORDS.includes(words[0])) return { type: 'read_prev' };
  if (WHERE_WORDS.includes(words[0])) return { type: 'read_where' };
  // ".فصل 13" — the explicit jump, whatever the number would otherwise mean.
  if (CHAPTER_WORDS.includes(words[0])) {
    const said = String(words[1] || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    const number = Number(said);
    return Number.isInteger(number) && number > 0
      ? { type: 'read_chapter', chapter: number }
      : { type: 'read_chapter_missing' };
  }

  // ".ايديت" — a funk edit: a link he picked, or a character name when a search
  // key is configured.
  if (EDIT_WORDS.includes(words[0])) {
    const target = String(raw)
      .replace(/^[\s.،,!:؛]+/, '')
      .split(/\s+/)
      .slice(1)
      .join(' ')
      .trim();
    return { type: 'edit', target };
  }

  // ".بحث" — a public page: a link, an @handle or a plain name. The query keeps
  // the text as typed (a link is case-sensitive to look at, even when the site
  // is not), so it is taken from the raw message, not the normalized one.
  if (SEARCH_WORDS.includes(words[0])) {
    const query = String(raw)
      .replace(/^[\s.،,!:؛]+/, '')
      .split(/\s+/)
      .slice(1)
      .join(' ')
      .trim();
    return { type: 'social', query };
  }

  // ".ريموف" — the photo on a flat green, unless he asks for the transparent one.
  if (CUTOUT_WORDS.includes(words[0])) {
    const transparent = ['شفاف', 'شفافه', 'transparent', 'png'].includes(words[1]);
    return { type: 'cutout', mode: transparent ? 'transparent' : 'green' };
  }

  if (GUESS_WORDS.includes(words[0])) return { type: 'guess' };
  if (SCORE_WORDS.includes(words[0])) return { type: 'score' };
  if (PRAYER_WORDS.includes(words[0])) {
    return { type: 'prayer', city: raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim() };
  }
  if (STICKER_WORDS.includes(words[0])) {
    const voice = ['صوتي', 'بصوت', 'voice', 'sound'].includes(words[1]);
    return voice ? { type: 'voice_sticker' } : { type: 'sticker' };
  }
  if (LOCK_WORDS.includes(words[0])) return { type: 'group_lock' };
  if (UNLOCK_WORDS.includes(words[0])) return { type: 'group_unlock' };
  if (MENTION_WORDS.includes(words[0])) return { type: 'mention' };
  if (MUTE_WORDS.includes(words[0])) {
    if (WELCOME_ON.includes(words[1])) return { type: 'mute', action: 'on' };
    if (WELCOME_OFF.includes(words[1])) return { type: 'mute', action: 'off' };
    return { type: 'mute', action: 'status' };
  }
  if (FILE_WORDS.includes(words[0])) {
    return { type: 'file', body: raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim() };
  }
  if (HTML_GAME_WORDS.includes(words[0])) {
    return { type: 'html_game', which: raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim() };
  }
  if (VOICE_WORDS.includes(words[0])) {
    if (WELCOME_ON.includes(words[1])) return { type: 'voice', action: 'on' };
    if (WELCOME_OFF.includes(words[1])) return { type: 'voice', action: 'off' };
    // ".صوت <كلام> .رجل" or ".صوت <كلام> .ست": the word at the end picks the
    // voice. Anything else after ".صوت" that is not just on/off is text to say.
    const said = raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim();
    if (said) {
      const parts = said.split(/\s+/);
      const last = parts[parts.length - 1] || '';
      const gender = genderFromWord(last);
      const text = (gender ? parts.slice(0, -1).join(' ') : said).trim();
      return { type: 'say', text, gender };
    }
    return { type: 'voice', action: 'status' };
  }
  if (DEVELOPER_WORDS.includes(words[0])) return { type: 'developer' };
  if (MANHWA_WORDS.includes(words[0])) {
    const name = raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim();
    return { type: 'manhwa', name };
  }
  if (ANIME_WORDS.includes(words[0])) {
    const name = raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim();
    return { type: 'anime', name };
  }
  if (RECOMMEND_WORDS.includes(words[0])) {
    const genre = raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim();
    return { type: 'recommend', genre };
  }
  if (FAVORITE_WORDS.includes(words[0])) {
    const action = words[1] || '';
    if (action === 'اضف' || action === 'ضيف' || action === 'add') {
      const name = raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(2).join(' ').trim();
      return { type: 'favorites', action: 'add', name };
    }
    if (action === 'فصل' || action === 'chapter') {
      return { type: 'favorites', action: 'chapter', chapter: Number(words[2]) || 0 };
    }
    return { type: 'favorites', action: 'list' };
  }
  if (IMAGE_WORDS.includes(words[0])) {
    const query = raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim();
    return { type: 'images', query };
  }
  if (PINTEREST_WORDS.includes(words[0])) {
    const link = extractUrl(raw);
    return { type: 'pinterest', url: link || '' };
  }
  if (GITHUB_WORDS.includes(words[0])) {
    return { type: 'github', repo: words[1] || '' };
  }
  if (DRAW_WORDS.includes(words[0])) {
    const description = raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim();
    return { type: 'draw', description };
  }
  if (ADDON_WORDS.includes(words[0])) {
    const name = raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim();
    return { type: 'addon', name, kind: raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim() };
  }
  if (ASK_WORDS.includes(words[0])) {
    const question = raw.replace(/^[\s.،,!:؛]+/, '').split(/\s+/).slice(1).join(' ').trim();
    return { type: 'ask', question };
  }
  if (WELCOME_WORDS.includes(words[0])) {
    if (WELCOME_ON.includes(words[1])) return { type: 'welcome', action: 'on' };
    if (WELCOME_OFF.includes(words[1])) return { type: 'welcome', action: 'off' };
    return { type: 'welcome', action: 'status' };
  }
  if (words[0] === ANSWER_WORD) {
    const choice = answerNumber(words[1]);
    return choice ? { type: 'answer', choice } : { type: 'answer_missing' };
  }
  // A bare number is an answer only while a game is live; the handler decides.
  if (words.length === 1 && answerNumber(words[0])) {
    return { type: 'answer', choice: answerNumber(words[0]), bare: true };
  }
  // A number above the game's four choices is a pick from the mod page he was
  // last shown. Marked `wide` so a live game never mistakes it for a wrong
  // answer and takes a point off him.
  if (words.length === 1) {
    const wide = Number(words[0].replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))));
    if (Number.isInteger(wide) && wide >= 5 && wide <= 999) {
      return { type: 'answer', choice: wide, bare: true, wide: true };
    }
  }

  if (words[0] === DOWNLOAD_WORD) {
    const url = extractUrl(raw);
    return url ? { type: 'download', url, explicit: true } : { type: 'download_missing_url' };
  }

  // A bare link is treated as a download too, but only where it is wanted:
  // in a group a pasted link is just a link, so `explicit` stays false.
  const bare = extractUrl(raw);
  if (bare && normalize(raw.replace(bare, '')) === '') {
    return { type: 'download', url: bare, explicit: false };
  }

  return { type: 'unknown' };
}

function answerNumber(word) {
  const digits = String(word || '').replace(/[^\d]/g, '');
  if (!digits) return null;
  const value = Number(digits);
  return value >= 1 && value <= 4 ? value : null;
}

export function extractUrl(text) {
  const raw = String(text || '');
  const full = raw.match(/https?:\/\/[^\s<>"']+/i);
  if (full) return trimTrailing(full[0]);

  // Links pasted without a scheme: vm.tiktok.com/abc, youtu.be/xyz
  const hostPattern = SUPPORTED_HOSTS.flatMap((entry) => entry.hosts)
    .map((host) => host.replace(/\./g, '\\.'))
    .join('|');
  const bare = raw.match(new RegExp(`(?:^|\\s)((?:www\\.)?(?:${hostPattern})/[^\\s<>"']+)`, 'i'));
  if (bare) return trimTrailing(`https://${bare[1]}`);
  return null;
}

function trimTrailing(url) {
  return url.replace(/[.,;:!?)\]]+$/, '');
}

export function platformOf(url) {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'unsupported';
  }
  for (const entry of SUPPORTED_HOSTS) {
    if (entry.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return entry.platform;
  }
  return 'unsupported';
}
