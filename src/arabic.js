// Arabic for manhwa descriptions, in three layers: what is already cached, a
// machine translation, then a hand-written line for the titles people actually
// ask for. Nothing here pretends English is Arabic.

const MEMORY = 'https://api.mymemory.translated.net/get';
const CACHE_PREFIX = 'kinbot:ar:';
const CACHE_DAYS = 60 * 60 * 24 * 30;

// One line each, written by hand, for the titles that come up most. Used when
// the translation endpoint is down, rate-limited or returns nonsense.
export const ARABIC_LINES = {
  'solo leveling':
    'عالم فيه صيادين بيحاربوا وحوش، وسونغ جين-وو بيبدأ أضعف صياد ويكتسب نظام بيخليه يقوى لوحده.',
  'omniscient reader':
    'كيم دوك-جا كان بيقرأ رواية وبقى جواها، وهو الوحيد اللي يعرف نهاية العالم جاية إزاي.',
  'tower of god':
    'برج بيمتد لآلاف الأدوار، واللي يوصله لقمة البرج بياخد اللي نفسه فيه. بام دخل يدور على صاحبته.',
  'the greatest estate developer':
    'لويد فرونتيرا بيوصل لعالم تاني مفلس، وبيستخدم خبرته في الهندسة عشان يبقى أغنى راجل فيه.',
  lookism:
    'ولد بيتنمّر عليه، ويصحى يوم يلاقي نفسه في جسم تاني ويبدأ يعيش حياة تانية غير حياته.',
  'nano machine':
    'بطل من عيلة فنون قتالية بياخد شريحة نانو من المستقبل بتعلمه ويتدرب جواه.',
  'return of the mount hua sect':
    'بعد ما مات، بيرجع بطل جبل هوا لزمنه القديم عشان يرجّع مجد طائفته اللي اندثرت.',
  'sweet home':
    'الناس بتبدأ تتحول لوحوش، وسكان عمارة بيحاولوا يعيشوا ويحموا نفسهم جوه الشقة.',
  'true beauty':
    'بنت بتتعلم المكياج وبتخفي شكلها الحقيقي، وبتتقلب حياتها بين المدرسة والسر اللي بتخفيه.',
  'viral hit':
    'ولد ضعيف بيبدأ يصور فيديوهات قتال على النت وبيتحول لنجم، وبيتعلم يتعامل مع الشهرة.',
  'study group':
    'طالب في مدرسة مليانة عيال خطيرة بيأسس جروب مذاكرة، وبيدافع عنه بفنون قتالية.',
  'bastard':
    'ابن سفاح بيقع في حب زميلته، وبيحاول يوقف والده قبل ما يقتلها.',
  'killing stalking':
    'شاب بيدخل حياة شخص مريض نفسيًا، والقصة بتلف حواليهم في بيت واحد.',
  'the beginning after the end':
    'ملك قوي بيموت ويتولد من جديد في عالم تاني كطفل، وبيبدأ من الأول بقوة ذكرياته.',
  'wind breaker':
    'ولد بيحب العجل، وبيتعرف على عالم الدراجات وسباقاتها في المدينة.',
};

export function arabicLineFor(title) {
  const key = String(title || '').trim().toLowerCase();
  if (ARABIC_LINES[key]) return ARABIC_LINES[key];
  const found = Object.keys(ARABIC_LINES).find((name) => key.includes(name) || name.includes(key));
  return found ? ARABIC_LINES[found] : '';
}

// People type the Arabic name they know, AniList only knows English and romaji.
export const SEARCH_ALIASES = {
  'المهندس الأعظم': 'the greatest estate developer',
  'المهندس الاعظم': 'the greatest estate developer',
  'سولو ليفلينج': 'solo leveling',
  'سولو ليفلنج': 'solo leveling',
  'برج الله': 'tower of god',
  'برج الإله': 'tower of god',
  'القارئ العليم': 'omniscient reader',
  'القارئ الذي يعرف كل شيء': 'omniscient reader',
  'لوكيزم': 'lookism',
  'نانو ماشين': 'nano machine',
  'عودة طائفة جبل هوا': 'return of the mount hua sect',
  'سويت هوم': 'sweet home',
  'الجمال الحقيقي': 'true beauty',
  'فايرال هيت': 'viral hit',
  'جروب مذاكرة': 'study group',
  'باستارد': 'bastard',
  'لوفي': 'one piece',
  'ون بيس': 'one piece',
  'ون بيسو': 'one piece',
  'هجوم العماليق': 'attack on titan',
  'هجوم العمالقه': 'attack on titan',
  'اتاك اون تايتن': 'attack on titan',
  'ناروتو': 'naruto',
  'ديث نوت': 'death note',
  'مذكره الموت': 'death note',
  'قاتل الشياطين': 'demon slayer',
  'ديمون سلاير': 'demon slayer',
  'جوجوتسو كايسن': 'jujutsu kaisen',
  'جوجيتسو كايسن': 'jujutsu kaisen',
  'بليتش': 'bleach',
  'هنتر اكس هنتر': 'hunter x hunter',
  'ماي هيرو اكاديميا': 'my hero academia',
  'اكاديميه بطولي': 'my hero academia',
  'سباي فاميلي': 'spy x family',
  'طوكيو غول': 'tokyo ghoul',
  'طوكيو ريفنجرز': 'tokyo revengers',
  'فينلاند ساجا': 'vinland saga',
  'موب سايكو': 'mob psycho 100',
};

export function searchTermFor(word) {
  const key = String(word || '').trim();
  return SEARCH_ALIASES[key] || key;
}

// The image model reads English best. Same free endpoint, other direction, and
// it is allowed to fail: the caller falls back to what the person typed.
export async function translateToEnglish(text, { fetchImpl = fetch, timeoutMs = 6000 } = {}) {
  const source = String(text || '').trim();
  if (!source || !/[\u0600-\u06ff]/.test(source)) return source;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${MEMORY}?q=${encodeURIComponent(source.slice(0, 480))}&langpair=ar|en`;
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) return '';
    const payload = await response.json();
    const translated = payload?.responseData?.translatedText;
    if (!translated || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(translated)) return '';
    return /[a-z]/i.test(translated) ? String(translated).trim() : '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

export async function translateToArabic(
  text,
  { fetchImpl = fetch, cache = null, timeoutMs = 7000 } = {},
) {
  const source = String(text || '').trim();
  if (!source) return '';
  if (/[\u0600-\u06ff]/.test(source)) return source; // already Arabic

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${MEMORY}?q=${encodeURIComponent(source.slice(0, 480))}&langpair=en|ar`;
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) return '';
    const payload = await response.json();
    const translated = payload?.responseData?.translatedText;
    if (!translated || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(translated)) return '';
    if (!/[\u0600-\u06ff]/.test(translated)) return '';
    return String(translated).trim();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

// Cache first, then translate, then the hand-written line.
export async function arabicDescription(
  { id, title, description },
  { fetchImpl = fetch, kv = null } = {},
) {
  const key = `${CACHE_PREFIX}${id}`;
  if (kv) {
    const saved = await kv.getValue(key);
    if (saved) return { text: saved, source: 'cache' };
  }

  const translated = await translateToArabic(description, { fetchImpl });
  if (translated) {
    if (kv) await kv.setValue(key, translated);
    return { text: translated, source: 'translated' };
  }

  const written = arabicLineFor(title);
  if (written) return { text: written, source: 'written' };

  return { text: '', source: 'none' };
}
