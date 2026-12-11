// Re-fetches the guessing-game character images from AniList at the largest
// size their CDN serves, in place of the 360px copies the first build used.
// Run from the repo root: node scripts/refresh-covers.mjs

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const INDEX = path.resolve('assets/characters/index.json');
const DIR = path.resolve('assets/characters');
const QUERY = `query ($search: String) { Character(search: $search) { id name { full } image { large } } }`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function anilist(name, attempt = 0) {
  const response = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { search: name } }),
  });
  if (response.status === 429 && attempt < 3) {
    await sleep(20000 * (attempt + 1));
    return anilist(name, attempt + 1);
  }
  if (!response.ok) throw new Error(`anilist ${response.status}`);
  const payload = await response.json();
  return payload?.data?.Character || null;
}

async function kitsuCharacter(name, attempt = 0) {
  const url = `https://kitsu.io/api/edge/characters?filter[name]=${encodeURIComponent(name)}&page[limit]=5`;
  const response = await fetch(url, { headers: { Accept: 'application/vnd.api+json', 'User-Agent': 'kin-bot/1.0' } });
  if (response.status === 429 && attempt < 3) {
    await sleep(15000 * (attempt + 1));
    return kitsuCharacter(name, attempt + 1);
  }
  if (!response.ok) return null;
  const payload = await response.json();
  const wanted = String(name).toLowerCase().trim();
  for (const entry of payload?.data || []) {
    const found = String(entry?.attributes?.canonicalName || '').toLowerCase().trim();
    if (!found) continue;
    if (found === wanted || found.startsWith(wanted) || wanted.startsWith(found)) {
      const image = entry.attributes.image || {};
      const link = image.large || image.original;
      if (link) return link;
    }
  }
  return null;
}

async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`image ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50;
  if (!isJpeg && !isPng) throw new Error('not an image');
  return buffer;
}

const index = JSON.parse(await readFile(INDEX, 'utf8'));
let updated = 0;
let failed = 0;

for (const character of index.characters) {
  if (character.kitsu) continue; // already refreshed
  try {
    // Kitsu keeps a 500x600 character portrait; AniList stops at 230x345.
    let url = await kitsuCharacter(character.name);
    if (!url) {
      const found = await anilist(character.name);
      url = found?.image?.large;
    }
    if (!url) throw new Error('no image');
    const buffer = await download(url);
    if (buffer.length < 12000) throw new Error('too small');
    await writeFile(path.join(DIR, character.file), buffer);
    character.source = url;
    character.bytes = buffer.length;
    character.kitsu = url.includes('kitsu.app');
    updated += 1;
    // Saved as we go: the run may be cut short by a timeout or a rate limit.
    await writeFile(INDEX, `${JSON.stringify(index, null, 1)}\n`);
    process.stdout.write(`ok ${character.name} ${Math.round(buffer.length / 1024)}KB\n`);
  } catch (err) {
    failed += 1;
    process.stdout.write(`skip ${character.name}: ${err.message}\n`);
  }
  await sleep(900);
}

index.note = 'character images refetched at AniList image.large';
await writeFile(INDEX, `${JSON.stringify(index, null, 1)}\n`);
process.stdout.write(`done: ${updated} updated, ${failed} left alone\n`);
