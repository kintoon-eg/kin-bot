// Builds the character index for ".احزر".
//
// The pictures are not committed any more: the index holds a name, the anime,
// and a Kitsu portrait URL per character, and the bot fetches the one picture a
// round needs and caches the last few hundred in memory. That keeps the repo
// small and lets the pool grow past a thousand characters.
//
// Kitsu's character portraits are 500x600 and that is the ceiling. Nothing here
// upscales, sharpens or invents a size.
//
// Run from the repo root: node scripts/build-character-index.mjs
// Resumable: every character is written to the output as it is checked.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const OUT = path.resolve('assets/characters-index.json');
const BUDGET_MS = Number(process.env.BUDGET_MS || 100000);
const TARGET = Number(process.env.TARGET || 1200);
const ANIME_PAGES = Number(process.env.ANIME_PAGES || 12); // 12 x 20 anime
const PER_ANIME = 20;
const MIN_BYTES = 15000; // smaller than this is Kitsu's blank white file
const CONCURRENCY = 12;

const H = { Accept: 'application/vnd.api+json', 'User-Agent': 'kin-bot/1.0' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(url, attempt = 0) {
  const response = await fetch(url, { headers: H });
  if (response.status === 429 && attempt < 3) {
    await sleep(8000 * (attempt + 1));
    return get(url, attempt + 1);
  }
  if (!response.ok) return null;
  return response.json();
}

function sizeOf(bytes) {
  return bytes.length;
}

let state = { builtAt: null, animeDone: 0, characters: [] };
try {
  state = JSON.parse(await readFile(OUT, 'utf8'));
} catch {
  // first run
}
const seen = new Set(state.characters.map((entry) => entry.i));
const deadline = Date.now() + BUDGET_MS;

async function checkImage(url) {
  try {
    const response = await fetch(url, { headers: { 'User-Agent': 'kin-bot/1.0' } });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    return buffer.length;
  } catch {
    return null;
  }
}

for (let page = state.animeDone; page < ANIME_PAGES; page += 1) {
  if (Date.now() > deadline || state.characters.length >= TARGET) break;
  const list = await get(`https://kitsu.io/api/edge/anime?sort=-userCount&page[limit]=${PER_ANIME}&page[offset]=${page * PER_ANIME}`);
  await sleep(120);
  for (const anime of list?.data || []) {
    if (Date.now() > deadline || state.characters.length >= TARGET) break;
    const title = anime.attributes?.canonicalTitle || '';
    const chars = await get(`https://kitsu.io/api/edge/anime/${anime.id}/characters?include=character&page[limit]=20`);
    await sleep(120);
    const roles = new Map();
    for (const rel of chars?.data || []) {
      const character = rel.relationships?.character?.links?.related;
      const id = String(character || '').split('/').pop();
      if (id) roles.set(id, rel.attributes?.role || '');
    }
    const candidates = (chars?.included || [])
      .filter((inc) => inc.type === 'characters')
      .map((inc) => ({ inc, role: roles.get(String(inc.id)) || '' }))
      .sort((a, b) => (a.role === 'main' ? -1 : 0) - (b.role === 'main' ? -1 : 0))
      .slice(0, 10);

    const pending = [];
    for (const { inc } of candidates) {
      const id = Number(inc.id);
      const name = inc.attributes?.canonicalName || '';
      if (!id || !name || seen.has(id)) continue;
      const image = inc.attributes?.image || {};
      const large = image.large || image.original;
      if (!large) continue;
      pending.push({ id, name, title, large, original: image.original || large, dims: image.meta?.dimensions?.large || image.meta?.dimensions?.original || {} });
    }

    // Check the pictures a few at a time: Kitsu serves a blank white file for
    // some characters and those must never reach a round.
    for (let i = 0; i < pending.length; i += CONCURRENCY) {
      const batch = pending.slice(i, i + CONCURRENCY);
      const sizes = await Promise.all(batch.map((item) => checkImage(item.large)));
      for (let k = 0; k < batch.length; k += 1) {
        const item = batch[k];
        if (seen.has(item.id)) continue;
        let bytes = sizes[k];
        let url = item.large;
        if (bytes !== null && bytes < MIN_BYTES && item.original !== item.large) {
          bytes = await checkImage(item.original);
          if (bytes !== null && bytes >= MIN_BYTES) url = item.original;
        }
        if (bytes === null || bytes < MIN_BYTES) continue;
        seen.add(item.id);
        state.characters.push({
          i: item.id,
          n: item.name,
          a: item.title,
          c: url,
          b: bytes,
          w: item.dims.width || 0,
          h: item.dims.height || 0,
        });
      }
    }
  }
  state.animeDone = page + 1;
  state.builtAt = new Date().toISOString();
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(state));
  process.stdout.write(`anime page ${page + 1}/${ANIME_PAGES}: ${state.characters.length} characters\n`);
}

state.builtAt = new Date().toISOString();
await writeFile(OUT, JSON.stringify(state));
const bytes = Buffer.byteLength(JSON.stringify(state));
process.stdout.write(`done: ${state.characters.length} characters, ${Math.round(bytes / 1024)} KB\n`);
