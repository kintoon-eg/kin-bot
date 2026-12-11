// The manhwa library: one committed JSON index, loaded once at boot, searched
// in memory. No per-query crawl, no AniList call until a title is picked.

import { readFile } from 'node:fs/promises';
import { buildEntries, searchEntries, toMedia } from './manhwa-search.js';

const INDEX_PATH = new URL('../assets/manhwa-index.json', import.meta.url);

let entries = null;
let count = 0;

export async function preload(logger = console) {
  if (entries) return count;
  try {
    const raw = JSON.parse(await readFile(INDEX_PATH, 'utf8'));
    entries = buildEntries(raw);
    count = entries.length;
    logger.log(`manhwa index loaded: ${count}`);
  } catch (err) {
    entries = [];
    count = 0;
    logger.warn(`manhwa index missing: ${err.message}`);
  }
  return count;
}

export function size() {
  return count;
}

export function search(query, options = {}) {
  if (!entries) return [];
  return searchEntries(entries, query, options).map(toMedia);
}
