// AniList, for manhwa metadata only: title, cover, score, genres, chapter count
// and the official reading links the publishers themselves list. No chapters are
// ever fetched or hosted here.

const ENDPOINT = 'https://graphql.anilist.co';

export const COVER_FIELD = 'extraLarge';

const MEDIA_FIELDS = `
  id
  title { romaji english native }
  description(asHtml: false)
  coverImage { extraLarge large color }
  bannerImage
  averageScore
  genres
  chapters
  status
  siteUrl
  countryOfOrigin
  format
  externalLinks { site url type language }
`;

const SEARCH_QUERY = `
  query ($search: String, $page: Int) {
    Page(page: $page, perPage: 5) {
      media(search: $search, type: MANGA, countryOfOrigin: "KR", sort: SEARCH_MATCH) {
        ${MEDIA_FIELDS}
      }
    }
  }
`;

const ANY_QUERY = `
  query ($search: String, $page: Int) {
    Page(page: $page, perPage: 5) {
      media(search: $search, type: MANGA, sort: SEARCH_MATCH) {
        ${MEDIA_FIELDS}
      }
    }
  }
`;

const ANIME_FIELDS = `
  id
  title { romaji english native }
  description(asHtml: false)
  coverImage { extraLarge large color }
  averageScore
  genres
  episodes
  status
  seasonYear
  format
  siteUrl
  externalLinks { site url type language }
`;

const ANIME_QUERY = `
  query ($search: String, $page: Int) {
    Page(page: $page, perPage: 5) {
      media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
        ${ANIME_FIELDS}
      }
    }
  }
`;

const BY_ID_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: MANGA) {
      ${MEDIA_FIELDS}
    }
  }
`;

const GENRE_QUERY = `
  query ($genre: String, $page: Int) {
    Page(page: $page, perPage: 3) {
      media(genre: $genre, type: MANGA, countryOfOrigin: "KR", sort: POPULARITY_DESC) {
        ${MEDIA_FIELDS}
      }
    }
  }
`;

// AniList's genre names are English and fixed. Anything else falls back to
// popularity across Korean comics.
export const GENRES = {
  اكشن: 'Action',
  action: 'Action',
  فانتازيا: 'Fantasy',
  fantasy: 'Fantasy',
  رومانسيه: 'Romance',
  رومانسي: 'Romance',
  romance: 'Romance',
  دراما: 'Drama',
  drama: 'Drama',
  مغامرات: 'Adventure',
  adventure: 'Adventure',
  كوميدي: 'Comedy',
  comedy: 'Comedy',
  رعب: 'Horror',
  horror: 'Horror',
  غموض: 'Mystery',
  mystery: 'Mystery',
  اثاره: 'Thriller',
  thriller: 'Thriller',
  خيال_علمي: 'Sci-Fi',
};

export function genreFor(word) {
  const key = String(word || '').trim().toLowerCase();
  return GENRES[key] || null;
}

export function cleanDescription(text) {
  if (!text) return '';
  return String(text)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#039;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function titleOf(media) {
  const title = media?.title || {};
  return title.english || title.romaji || title.native || '';
}

// Only links the publishers and platforms list themselves. Reading sites that
// host someone else's chapters are not part of this list.
export function officialLinks(media, limit = 4) {
  const links = (media?.externalLinks || []).filter((link) => {
    if (!link?.url || !/^https?:\/\//i.test(link.url)) return false;
    return link.type === 'STREAMING' || link.type === 'INFO' || link.type === 'OTHER';
  });
  return links.slice(0, limit);
}

export function normalise(media) {
  if (!media) return null;
  return {
    id: media.id,
    title: titleOf(media),
    description: cleanDescription(media.description),
    cover: media.coverImage?.extraLarge || media.coverImage?.large || '',
    score: media.averageScore || null,
    genres: media.genres || [],
    chapters: media.chapters || null,
    status: media.status || '',
    country: media.countryOfOrigin || '',
    siteUrl: media.siteUrl || '',
    links: officialLinks(media),
  };
}

export async function searchManhwa(name, { fetchImpl = fetch, page = 1 } = {}) {
  const query = String(name || '').trim();
  if (!query) return [];
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: SEARCH_QUERY, variables: { search: query, page } }),
  });
  if (!response.ok) throw new Error(`anilist ${response.status}`);
  const payload = await response.json();
  const media = payload?.data?.Page?.media || [];
  return media.map(normalise).filter(Boolean);
}

// Anything AniList has, Korean or not. Used only when nothing Korean matches,
// so the answer can say plainly that the title is Japanese or Chinese.
export async function searchAnyManga(name, { fetchImpl = fetch, page = 1 } = {}) {
  const query = String(name || '').trim();
  if (!query) return [];
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: ANY_QUERY, variables: { search: query, page } }),
  });
  if (!response.ok) throw new Error(`anilist ${response.status}`);
  const payload = await response.json();
  const media = payload?.data?.Page?.media || [];
  return media.map(normalise).filter(Boolean);
}

// One title by id, for the description and the official links the index does
// not carry.
// An anime card: the same AniList record shape, with episodes instead of
// chapters and the streaming links AniList itself carries.
export function normaliseAnime(media) {
  if (!media) return null;
  const title = media.title || {};
  return {
    id: media.id,
    title: title.romaji || title.english || title.native || '',
    english: title.english || '',
    native: title.native || '',
    description: cleanDescription(media.description),
    cover: media.coverImage?.extraLarge || media.coverImage?.large || '',
    score: media.averageScore || null,
    genres: media.genres || [],
    episodes: media.episodes || null,
    status: media.status || '',
    year: media.seasonYear || null,
    format: media.format || '',
    siteUrl: media.siteUrl || '',
    links: (media.externalLinks || []).filter((link) => link?.url && /^https?:\/\//i.test(link.url)).slice(0, 5),
  };
}

export async function searchAnime(name, { fetchImpl = fetch, page = 1 } = {}) {
  const query = String(name || '').trim();
  if (!query) return [];
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: ANIME_QUERY, variables: { search: query, page } }),
  });
  if (!response.ok) throw new Error(`anilist ${response.status}`);
  const payload = await response.json();
  const media = payload?.data?.Page?.media || [];
  return media.map(normaliseAnime).filter(Boolean);
}

export async function mediaById(id, { fetchImpl = fetch } = {}) {
  if (!id) return null;
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: BY_ID_QUERY, variables: { id: Number(id) } }),
  });
  if (!response.ok) throw new Error(`anilist ${response.status}`);
  const payload = await response.json();
  return normalise(payload?.data?.Media);
}

export async function popularByGenre(genre, { fetchImpl = fetch, page = 1 } = {}) {
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: GENRE_QUERY, variables: { genre, page } }),
  });
  if (!response.ok) throw new Error(`anilist ${response.status}`);
  const payload = await response.json();
  const media = payload?.data?.Page?.media || [];
  return media.map(normalise).filter(Boolean);
}
