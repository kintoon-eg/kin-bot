// Builds the local manhwa index that ".مانهوا" searches.
//
// One run against AniList: type MANGA, countryOfOrigin KR, sorted by popularity.
// Only what search and the card need is kept; the description and the official
// links stay a live call for the one title the person picks.
//
// Run from the repo root: node scripts/build-manhwa-index.mjs
// It is resumable: each page is written to the output file as it arrives, so a
// timeout or a rate limit only costs the page it was on.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const OUT = path.resolve('assets/manhwa-index.json');
const PAGES = Number(process.env.PAGES || 42); // 42 x 50 = 2100
const BUDGET_MS = Number(process.env.BUDGET_MS || 100000);
const SPACING_MS = Number(process.env.SPACING_MS || 1600);

const QUERY = `
  query ($page: Int) {
    Page(page: $page, perPage: 50) {
      pageInfo { hasNextPage }
      media(type: MANGA, countryOfOrigin: "KR", sort: POPULARITY_DESC) {
        id
        title { romaji english native }
        synonyms
        coverImage { extraLarge large }
        averageScore
        chapters
        status
        genres
        popularity
      }
    }
  }
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function lean(media) {
  const title = media?.title || {};
  const cover = media?.coverImage?.extraLarge || media?.coverImage?.large || '';
  if (!media?.id || !cover) return null;
  return {
    i: media.id,
    r: title.romaji || '',
    e: title.english || '',
    n: title.native || '',
    s: (media.synonyms || []).filter(Boolean).slice(0, 6),
    c: cover,
    a: media.averageScore || 0,
    ch: media.chapters || 0,
    st: media.status || '',
    g: (media.genres || []).slice(0, 5),
    p: media.popularity || 0,
  };
}

async function ask(page, attempt = 0) {
  const response = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { page } }),
  });
  if (response.status === 429 && attempt < 4) {
    const wait = 15000 * (attempt + 1);
    process.stdout.write(`rate limited on page ${page}, waiting ${wait}ms\n`);
    await sleep(wait);
    return ask(page, attempt + 1);
  }
  if (!response.ok) throw new Error(`anilist ${response.status}`);
  const payload = await response.json();
  return payload?.data?.Page || null;
}

let state = { builtAt: null, count: 0, pages: 0, entries: [] };
try {
  state = JSON.parse(await readFile(OUT, 'utf8'));
} catch {
  // first run
}

const seen = new Set(state.entries.map((entry) => entry.i));
const deadline = Date.now() + BUDGET_MS;

for (let page = state.pages + 1; page <= PAGES; page += 1) {
  if (Date.now() > deadline) {
    process.stdout.write(`budget reached at page ${page}, ${state.entries.length} entries so far\n`);
    break;
  }
  let result;
  try {
    result = await ask(page);
  } catch (err) {
    process.stdout.write(`page ${page} failed: ${err.message}\n`);
    break;
  }
  const media = result?.media || [];
  if (!media.length) break;
  for (const item of media) {
    const entry = lean(item);
    if (!entry || seen.has(entry.i)) continue;
    seen.add(entry.i);
    state.entries.push(entry);
  }
  state.pages = page;
  state.count = state.entries.length;
  state.builtAt = new Date().toISOString();
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(state));
  process.stdout.write(`page ${page}: ${state.entries.length} entries\n`);
  if (result?.pageInfo && result.pageInfo.hasNextPage === false) break;
  await sleep(SPACING_MS);
}

state.count = state.entries.length;
await writeFile(OUT, JSON.stringify(state));
const bytes = Buffer.byteLength(JSON.stringify(state));
process.stdout.write(`done: ${state.entries.length} entries, ${Math.round(bytes / 1024)} KB\n`);
