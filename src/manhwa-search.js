// Local search over the manhwa index built by scripts/build-manhwa-index.mjs.
//
// The index holds 2000+ Korean titles: id, romaji, english, native, synonyms,
// cover, score, chapters, status, genres, popularity. Descriptions and official
// links are still fetched live for the one title a person picks.
//
// Matching runs in four passes, cheapest and most certain first: exact, prefix,
// then a word-boundary contains, then a bounded fuzzy pass. Arabic input is
// normalised before any of it, so "المهندس الاعظم" and "المهندس الأعظم" are the
// same query.

const ARABIC_FOLD = [
  [/[\u064B-\u0652\u0670\u0640]/g, ''], // tashkeel, tatweel
  [/[أإآٱ]/g, 'ا'],
  [/ى/g, 'ي'],
  [/ة/g, 'ه'],
  [/ؤ/g, 'و'],
  [/ئ/g, 'ي'],
];

const LATIN_FOLD = [
  [/[àáâãäåā]/g, 'a'],
  [/[èéêëē]/g, 'e'],
  [/[ìíîïī]/g, 'i'],
  [/[òóôõöō]/g, 'o'],
  [/[ùúûüū]/g, 'u'],
  [/[ñ]/g, 'n'],
  [/[ç]/g, 'c'],
  [/[ø]/g, 'o'],
  [/[æ]/g, 'ae'],
  [/[œ]/g, 'oe'],
];

// One form for everything we compare: lower case, no diacritics, no
// punctuation, single spaces.
export function normaliseText(value) {
  let text = String(value || '').toLowerCase().trim();
  for (const [pattern, replacement] of ARABIC_FOLD) text = text.replace(pattern, replacement);
  for (const [pattern, replacement] of LATIN_FOLD) text = text.replace(pattern, replacement);
  return text
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Bounded Levenshtein: how many single-character edits turn a into b. Stops as
// soon as the answer is worse than `limit`, which keeps the fuzzy pass cheap
// over thousands of titles.
export function distance(a, b, limit = 3) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const previous = new Array(b.length + 1);
  const current = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) previous[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    let best = current[0];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      if (current[j] < best) best = current[j];
    }
    if (best > limit) return limit + 1;
    for (let j = 0; j <= b.length; j += 1) previous[j] = current[j];
  }
  return previous[b.length];
}

function entryKeys(entry) {
  return [entry.r, entry.e, entry.n, ...(entry.s || [])]
    .map(normaliseText)
    .filter((key) => key.length > 1);
}

// Builds the searchable form once, at boot.
export function buildEntries(raw) {
  const list = Array.isArray(raw) ? raw : raw?.entries || [];
  return list
    .filter((entry) => entry && entry.i && entry.c)
    .map((entry) => ({
      entry,
      keys: entryKeys(entry),
      popularity: entry.p || 0,
    }));
}

// rank: 3 exact, 2 prefix, 1 word-boundary contains, 0 fuzzy.
function rankOf(keys, query) {
  let best = -1;
  for (const key of keys) {
    if (key === query) return 3;
    if (key.startsWith(query) || query.startsWith(key)) best = Math.max(best, 2);
    else if (key.includes(query)) best = Math.max(best, 1);
  }
  return best;
}

function fuzzyRank(keys, query) {
  if (query.length < 4) return -1;
  const limit = query.length <= 6 ? 1 : 2;
  for (const key of keys) {
    const words = key.split(' ');
    for (const word of [key, ...words]) {
      if (Math.abs(word.length - query.length) > limit) continue;
      if (distance(word, query, limit) <= limit) return 0;
    }
  }
  return -1;
}

export function searchEntries(entries, query, { limit = 3, fuzzy = true } = {}) {
  const wanted = normaliseText(query);
  if (!wanted || wanted.length < 2) return [];
  const hits = [];
  for (const item of entries) {
    const rank = rankOf(item.keys, wanted);
    if (rank >= 0) {
      hits.push({ entry: item.entry, rank, popularity: item.popularity });
      continue;
    }
    if (fuzzy) {
      const near = fuzzyRank(item.keys, wanted);
      if (near >= 0) hits.push({ entry: item.entry, rank: near, popularity: item.popularity });
    }
  }
  hits.sort((a, b) => b.rank - a.rank || b.popularity - a.popularity);
  return hits.slice(0, limit).map((hit) => hit.entry);
}

// The index entry in the shape the manhwa card already understands.
export function toMedia(entry) {
  const title = entry.e || entry.r || entry.n || '';
  return {
    id: entry.i,
    title,
    romaji: entry.r,
    native: entry.n,
    cover: entry.c,
    score: entry.a || null,
    chapters: entry.ch || null,
    status: entry.st || '',
    genres: entry.g || [],
    links: [],
    description: '',
    fromIndex: true,
  };
}
