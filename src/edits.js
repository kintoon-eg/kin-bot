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

// Every provider hands back its own shape; what matters here is the URL and the
// text around it, because the text is the only funk signal a server can read.
function candidatesFromPayload(payload) {
  const out = [];
  const textOf = (node) =>
    [node?.title, node?.snippet, node?.description, node?.content, node?.name]
      .filter((value) => typeof value === 'string')
      .join(' ')
      .trim();
  const push = (url, text) => {
    if (typeof url === 'string' && /tiktok\.com\/@[\w.\-]+\/video\/\d+/.test(url)) {
      out.push({ url: url.replace(/^http:/, 'https:'), text: String(text || '') });
    }
  };
  const walk = (node, depth = 0) => {
    if (depth > 6 || node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      const text = textOf(node);
      for (const [key, value] of Object.entries(node)) {
        if (key === 'url' || key === 'link' || key === 'href') push(value, text);
        else walk(value, depth + 1);
      }
    }
  };
  walk(payload);
  const seen = new Set();
  return out.filter((item) => (seen.has(item.url) ? false : seen.add(item.url)));
}

// The funk test, and its limit: the audio is never heard. The search result's
// own text (which mirrors the TikTok caption and hashtags) has to say funk or
// phonk. That is a caption check, not a listening check, and the report says so.
export function soundsLikeFunk(text) {
  return /\b(funk|phonk)\b/i.test(String(text || ''));
}

export const PROVIDERS = ['serper', 'brave', 'tavily'];

export function searchConfigFromEnv(env = process.env) {
  const apiKey = String(env.EDIT_SEARCH_KEY || env.BRAVE_SEARCH_KEY || '').trim();
  const provider = String(env.EDIT_SEARCH_PROVIDER || 'serper').trim().toLowerCase();
  if (!apiKey) return null;
  const baseUrl = String(
    env.EDIT_SEARCH_URL ||
      (provider === 'serper'
        ? 'https://google.serper.dev/search'
        : provider === 'tavily'
          ? 'https://api.tavily.com/search'
          : 'https://api.search.brave.com/res/v1/web/search'),
  ).replace(/\/+$/, '');
  return { apiKey, provider: PROVIDERS.includes(provider) ? provider : 'serper', baseUrl };
}

// One request per query. Serper speaks Google's results and takes the key in a
// header; Tavily takes the query as JSON and its own index; Brave is kept for
// the day it comes back. The rest of the flow does not care which one answered.
function requestFor({ provider, apiKey, baseUrl, query }) {
  // No site: operator. Measured against Serper: "site:tiktok.com luffy funk edit"
  // returns zero results, while "luffy funk edit tiktok" returns real video
  // links. The TikTok-only filter happens on the URLs anyway.
  const withSite = query;
  if (provider === 'serper') {
    return {
      url: baseUrl,
      init: {
        method: 'POST',
        headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ q: withSite, num: 30, gl: 'us', hl: 'en' }),
      },
    };
  }
  if (provider === 'tavily') {
    return {
      url: baseUrl,
      init: {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query: withSite, max_results: 20, include_domains: ['tiktok.com'] }),
      },
    };
  }
  return {
    url: `${baseUrl}?q=${encodeURIComponent(withSite)}&count=20`,
    init: {
      method: 'GET',
      headers: { 'X-Subscription-Token': apiKey, Accept: 'application/json', 'User-Agent': UA },
    },
  };
}

export async function findEdits({ name, search, fetchImpl = fetch, limit = 6, requireFunk = true } = {}) {
  if (!search?.apiKey) return { error: 'no-search-key' };
  const found = [];
  let lastError = null;
  for (const query of editQueries(name)) {
    const { url, init } = requestFor({ ...search, query });
    let payload = null;
    try {
      const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(12000) });
      if (!response.ok) {
        lastError = `http-${response.status}`;
        continue;
      }
      payload = await response.json();
    } catch (err) {
      lastError = err.name === 'TimeoutError' ? 'timeout' : 'network';
      continue;
    }
    for (const item of candidatesFromPayload(payload)) {
      if (!found.some((seen) => seen.url === item.url)) found.push(item);
    }
    if (found.filter((item) => !requireFunk || soundsLikeFunk(item.text)).length >= limit) break;
  }
  const funk = found.filter((item) => !requireFunk || soundsLikeFunk(item.text));
  if (!funk.length) return { error: found.length ? 'no-funk' : lastError || 'no-results', found: found.length };
  return { candidates: funk.slice(0, limit), provider: search.provider };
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
