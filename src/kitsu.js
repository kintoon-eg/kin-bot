// Kitsu, for cover art only. AniList's biggest manga cover is 460x643; Kitsu
// keeps the original poster, which is usually 720x972 or larger. Nothing here is
// ever upscaled: if both sources are small, the cover stays small.

const ENDPOINT = 'https://kitsu.io/api/edge/manga';

export function bestImage(attributes) {
  const image = attributes?.posterImage;
  if (!image) return null;
  const meta = image.meta?.dimensions || {};
  const candidates = ['original', 'large', 'medium']
    .map((key) => ({
      url: image[key],
      width: meta[key]?.width || 0,
      height: meta[key]?.height || 0,
      key,
    }))
    .filter((entry) => typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url))
    // WhatsApp shows jpeg and png without a fuss; anything else falls back.
    .filter((entry) => /\.(jpe?g|png)(\?|$)/i.test(entry.url));
  if (!candidates.length) return null;
  return candidates[0];
}

export function normaliseTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .trim();
}

// Kitsu's search is loose, so the result is only used when its title actually
// matches what was asked for.
export async function findCover(title, { fetchImpl = fetch, timeoutMs = 6000 } = {}) {
  const wanted = normaliseTitle(title);
  if (!wanted) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${ENDPOINT}?filter[text]=${encodeURIComponent(title)}&page[limit]=5`;
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/vnd.api+json', 'User-Agent': 'kin-bot/1.0' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = await response.json();
    for (const entry of payload?.data || []) {
      const found = normaliseTitle(entry?.attributes?.canonicalTitle);
      if (!found) continue;
      if (found === wanted || found.includes(wanted) || wanted.includes(found)) {
        const image = bestImage(entry.attributes);
        if (image) return image;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Kitsu's own "original" is the biggest official poster either source has, so it
// is preferred whenever the title matches. AniList stays the fallback.
export async function largerCover({ title, cover }, { fetchImpl = fetch } = {}) {
  const kitsu = await findCover(title, { fetchImpl });
  if (kitsu?.url) return { url: kitsu.url, source: 'kitsu' };
  return { url: cover, source: 'anilist' };
}
