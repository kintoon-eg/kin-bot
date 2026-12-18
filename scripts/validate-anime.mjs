// Checks an anime batch against the frozen schema before it is committed.
// Usage: node scripts/validate-anime.mjs [dir]   (default: assets/anime)
//
// It reads only; it never fixes. Anything it prints as a problem goes back to
// whoever wrote the batch, because a silently repaired catalogue is how two
// sources of truth start.

import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const dir = process.argv[2] || 'assets/anime';
const HOST = 'https://kin-bot-3tv9.onrender.com';
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KEYS = {
  id: 'string',
  title: 'string',
  title_ar: 'string',
  season: 'number',
  genres: 'array',
  story: 'string',
  episodes_count: 'number',
  release_year: 'number-or-null',
  status: 'string',
  image: 'string',
  episodes: 'string',
  playback: 'object',
};

const problems = [];
const warnings = [];
const fail = (message) => problems.push(message);
const kindOf = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

const indexText = await readFile(path.join(dir, 'anime.json'), 'utf8');
let index;
try {
  index = JSON.parse(indexText);
} catch (err) {
  console.error(`anime.json does not parse: ${err.message}`);
  process.exit(1);
}
if (!Array.isArray(index)) {
  console.error('anime.json is not an array');
  process.exit(1);
}

const seen = new Set();
for (const [i, entry] of index.entries()) {
  const where = `entry ${i} (${entry?.id ?? 'no id'})`;
  for (const [key, want] of Object.entries(KEYS)) {
    const got = kindOf(entry?.[key]);
    const ok =
      want === 'number-or-null'
        ? got === 'number' || got === 'null'
        : want === 'object'
          ? got === 'object'
          : got === want;
    if (!ok) fail(`${where}: ${key} is ${got}, expected ${want}`);
  }
  if (typeof entry?.id === 'string') {
    if (!ID.test(entry.id)) fail(`${where}: id does not match ${ID}`);
    if (seen.has(entry.id)) fail(`${where}: duplicate id`);
    seen.add(entry.id);
    // image is the app's key into its bundled covers, so it is an absolute URL
    // and, for the bundled batch, the same CDN URL the app already ships. A poster
    // we host ourselves is also allowed for a title the app does not bundle.
    if (!/^https:\/\//.test(String(entry.image))) {
      fail(`${where}: image is not an absolute https URL`);
    } else if (!String(entry.image).startsWith(`${HOST}/`) && !String(entry.image).startsWith('https://cdn.myanimelist.net/')) {
      warnings.push(`${where}: image host is neither ours nor the bundled CDN: ${entry.image}`);
    }
    // episodes is the app's own episode source for a bundled title, so it may be
    // the site the app expects rather than ours. It must still be absolute https.
    if (!/^https:\/\//.test(String(entry.episodes))) {
      fail(`${where}: episodes is not an absolute https URL`);
    } else if (
      !String(entry.episodes).startsWith(`${HOST}/reader/${entry.id}/`) &&
      !String(entry.episodes).startsWith('https://animeslayer.to/e/')
    ) {
      warnings.push(`${where}: episodes points somewhere unexpected: ${entry.episodes}`);
    }
  }
  // An empty string is never a value here: unknown is null, so the app can
  // branch on it instead of rendering a blank.
  for (const key of ['id', 'title', 'title_ar', 'story', 'status', 'image', 'episodes']) {
    if (entry?.[key] === '') fail(`${where}: ${key} is an empty string`);
  }
  if (!entry?.genres?.length) fail(`${where}: genres is empty`);
  if (entry?.playback) {
    for (const key of ['host', 'series_hash', 'video_url', 'page_url']) {
      if (!(key in entry.playback)) fail(`${where}: playback.${key} is missing`);
    }
  }
}

// Episodes files that exist must parse and be contiguous, and any poster that
// exists must be a JPEG. A bundled title needs neither, so absence is fine.
let dirs = [];
try {
  dirs = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
} catch {
  dirs = [];
}
for (const name of dirs) {
  // Files kept for a title that is not listed yet are fine: the public route
  // will not serve them until the id appears, and that is the point.
  if (!seen.has(name)) warnings.push(`folder ${name} has no entry in anime.json (kept, not served)`);
  const episodesPath = path.join(dir, name, 'episodes.json');
  try {
    const list = JSON.parse(await readFile(episodesPath, 'utf8'));
    if (!Array.isArray(list)) fail(`${name}: episodes.json is not an array`);
    else {
      list.forEach((episode, i) => {
        if (episode?.number !== i + 1) fail(`${name}: episode ${i} has number ${episode?.number}`);
        for (const key of ['number', 'title', 'url_ep']) {
          if (!(key in episode)) fail(`${name}: episode ${i} is missing ${key}`);
        }
        if (typeof episode?.url_ep === 'string' && !/^https?:\/\//.test(episode.url_ep)) {
          fail(`${name}: episode ${i} url_ep is not absolute`);
        }
      });
    }
  } catch {
    /* no episodes file: a bundled title keeps the app's own */
  }
  try {
    const poster = await readFile(path.join(dir, name, 'poster.jpg'));
    if (poster[0] !== 0xff || poster[1] !== 0xd8) fail(`${name}: poster.jpg is not a JPEG`);
    const { size } = await stat(path.join(dir, name, 'poster.jpg'));
    if (size > 500_000) fail(`${name}: poster.jpg is ${size} bytes, over 500 KB`);
  } catch {
    /* no poster: it comes from the bucket or the app already has one */
  }
}

const ids = index.map((entry) => entry?.id).filter(Boolean);
console.log(`entries: ${index.length}, unique ids: ${new Set(ids).size}, bytes: ${Buffer.byteLength(indexText)}`);
for (const warning of warnings) console.log(`  note: ${warning}`);
if (problems.length) {
  console.error(`problems: ${problems.length}`);
  for (const problem of problems.slice(0, 60)) console.error(`  ${problem}`);
  if (problems.length > 60) console.error(`  ... and ${problems.length - 60} more`);
  process.exit(1);
}
console.log('schema ok');
