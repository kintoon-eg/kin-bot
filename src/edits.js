// ".ايديت" — a funk/phonk edit of a character, sent as a file.
//
// Two ways in, and the difference matters:
//  - a link: the person picked the edit, and the bot only fetches it. This works
//    today with the same downloader ".تحميل" uses.
//  - a name: the bot has to find the edit first, which needs a web search, and
//    every keyless search endpoint refuses a server IP (DuckDuckGo answers 202
//    with a challenge, Mojeek 403, Ecosia 403, Brave 429, Bing returns nothing
//    that points at TikTok). So the name path runs only when a search API key is
//    configured, and says so plainly when it is not, instead of pretending.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Arabic spellings people actually type, mapped to the name the edits are
// tagged with. Anything missing is searched as typed, which is honest and
// sometimes still works.
const NAMES = {
  لوفي: 'luffy',
  زورو: 'zoro',
  سانجي: 'sanji',
  نامي: 'nami',
  روبين: 'robin',
  تشوبر: 'chopper',
  ناروتو: 'naruto',
  ساسكي: 'sasuke',
  ساكورا: 'sakura',
  كاكاشي: 'kakashi',
  إيتاتشي: 'itachi',
  ايتاتشي: 'itachi',
  مادارا: 'madara',
  غوجو: 'gojo',
  غوجو_ساتورو: 'gojo satoru',
  يوجي: 'yuji itadori',
  سوكونا: 'sukuna',
  ميقومي: 'megumi',
  نوبارا: 'nobara',
  ليفاي: 'levi',
  إرين: 'eren',
  ارين: 'eren',
  ميكاسا: 'mikasa',
  كانيكي: 'kaneki',
  توكيو: 'tokyo ghoul',
  ديكو: 'deku',
  باكوغو: 'bakugo',
  تودوروكي: 'todoroki',
  غون: 'gon',
  كيلوا: 'killua',
  هيسوكا: 'hisoka',
  سايتاما: 'saitama',
  غارو: 'garou',
  إينوسكي: 'inosuke',
  رينغوكو: 'rengoku',
  زينيتسو: 'zenitsu',
  نيزوكو: 'nezuko',
  تانجيرو: 'tanjiro',
  موزان: 'muzan',
  أكازا: 'akaza',
  أنيا: 'anya',
  بجي: 'beji',
};

export function editQueries(name) {
  const raw = String(name || '').trim();
  if (!raw) return [];
  const mapped = NAMES[raw.toLowerCase()] || NAMES[raw];
  const english = mapped || raw;
  const queries = [`${english} funk edit tiktok`, `${english} phonk edit tiktok`];
  if (mapped && raw !== english) queries.push(`${raw} ايديت تيك توك`);
  return [...new Set(queries)];
}

export function tiktokLinksFrom(html) {
  const found = String(html).match(/https?:\/\/(?:www\.)?tiktok\.com\/@[\w.\-]+\/video\/\d+/g) || [];
  return [...new Set(found.map((url) => url.replace(/^http:/, 'https:')))];
}

export function tiktokLinksFromBrave(payload) {
  const results = payload?.web?.results || [];
  const links = [];
  for (const result of results) {
    const url = String(result?.url || '');
    if (/tiktok\.com\/@[\w.\-]+\/video\/\d+/.test(url)) links.push(url);
  }
  return [...new Set(links)];
}

// Brave's Search API, free tier, key from the environment. No key means no
// search: the caller says so instead of scraping a page that will be a challenge.
export function searchConfigFromEnv(env = process.env) {
  const apiKey = String(env.EDIT_SEARCH_KEY || env.BRAVE_SEARCH_KEY || '').trim();
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: String(env.EDIT_SEARCH_URL || 'https://api.search.brave.com/res/v1/web/search').replace(/\/+$/, ''),
  };
}

export async function findEdits({ name, search, fetchImpl = fetch, limit = 3 } = {}) {
  if (!search?.apiKey) return { error: 'no-search-key' };
  const seen = [];
  for (const query of editQueries(name)) {
    const url = `${search.baseUrl}?q=${encodeURIComponent(`${query} site:tiktok.com`)}&count=20`;
    let payload = null;
    try {
      const response = await fetchImpl(url, {
        headers: {
          'X-Subscription-Token': search.apiKey,
          Accept: 'application/json',
          'User-Agent': UA,
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) continue;
      payload = await response.json();
    } catch {
      continue;
    }
    for (const link of tiktokLinksFromBrave(payload)) {
      if (!seen.includes(link)) seen.push(link);
    }
    if (seen.length >= limit) break;
  }
  if (!seen.length) return { error: 'no-results' };
  return { links: seen.slice(0, limit) };
}

// The credit line travels with the file: the character, the creator's handle and
// the page it came from.
export function editCaption({ name, link }) {
  const handle = (String(link).match(/tiktok\.com\/(@[\w.\-]+)\//) || [])[1] || '';
  const lines = [`🎬 إيديت ${name || ''}`.trim()];
  if (handle) lines.push(`صاحب الإيديت: ${handle}`);
  if (link) lines.push(link);
  return lines.join('\n');
}
