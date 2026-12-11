// The character pool for ".احزر", now an index instead of a folder of pictures.
//
// assets/characters-index.json holds a name, the anime, and a Kitsu portrait URL
// per character. A round fetches the one picture it needs and keeps the last few
// hundred in memory, so a busy chat costs a download only the first time a
// character comes up. Kitsu portraits are 500x600; nothing is upscaled.

import { readFile } from 'node:fs/promises';

const INDEX_PATH = new URL('../assets/characters-index.json', import.meta.url);
export const IMAGE_CACHE_LIMIT = 300;

export async function loadPool(logger = console) {
  try {
    const raw = JSON.parse(await readFile(INDEX_PATH, 'utf8'));
    const characters = (raw.characters || [])
      .filter((entry) => entry && entry.n && entry.c)
      .map((entry) => ({
        id: entry.i,
        name: entry.n,
        anime: entry.a || '',
        image: entry.c,
        width: entry.w || 0,
        height: entry.h || 0,
      }));
    logger.log(`character pool loaded: ${characters.length}`);
    return characters;
  } catch (err) {
    logger.warn(`character pool missing: ${err.message}`);
    return [];
  }
}

// Last-N image cache. Insertion order is the age order: the oldest key is the
// first one in the Map.
export function createImageCache({ limit = IMAGE_CACHE_LIMIT, fetchImpl = fetch } = {}) {
  const cache = new Map();
  let downloads = 0;
  let hits = 0;
  let totalMs = 0;

  async function fetchImage(character) {
    const key = String(character.image || '');
    if (!key) return null;
    if (cache.has(key)) {
      hits += 1;
      const value = cache.get(key);
      cache.delete(key);
      cache.set(key, value);
      return value;
    }
    const startedAt = Date.now();
    const response = await fetchImpl(key, { headers: { 'User-Agent': 'kin-bot/1.0' } });
    if (!response.ok) throw new Error(`image ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) throw new Error('image empty');
    const image = {
      buffer,
      mimetype: /\.png(\?|$)/i.test(key) ? 'image/png' : 'image/jpeg',
      width: character.width || 0,
      height: character.height || 0,
    };
    downloads += 1;
    totalMs += Date.now() - startedAt;
    cache.set(key, image);
    if (cache.size > limit) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
    return image;
  }

  return {
    fetchImage,
    size: () => cache.size,
    stats: () => ({
      downloads,
      hits,
      averageMs: downloads ? Math.round(totalMs / downloads) : 0,
    }),
  };
}
