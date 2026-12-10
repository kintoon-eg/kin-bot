// ".صور <كلمة>": six pictures for a word, from Openverse.
//
// Openverse (api.openverse.org) needs no key, indexes Creative Commons work from
// Flickr, Wikimedia and museums, and returns direct image URLs plus a thumbnail.
// The full picture is tried first for quality; the thumbnail is the fallback so a
// phone on a data bundle never eats a 3 MB photo per picture.

const API = 'https://api.openverse.org/v1/images/';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const RESULT_COUNT = 6;

// Openverse often leaves `filetype` empty, so the extension comes from the URL.
// Anything that is clearly not a jpeg or png is skipped here; the bytes are
// checked again after download.
const SKIP_EXTENSIONS = new Set(['gif', 'svg', 'webp', 'tif', 'tiff', 'bmp', 'ico', 'mp4', 'webm', 'pdf']);

export function extensionOf(item) {
  const declared = String(item?.filetype || '').toLowerCase().replace(/^image\//, '');
  if (declared) return declared === 'jpeg' ? 'jpg' : declared;
  const match = String(item?.url || '').match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i);
  return match ? match[1].toLowerCase() : '';
}

export function searchUrl(query, pageSize = 20) {
  const url = new URL(API);
  url.searchParams.set('q', String(query || '').trim());
  url.searchParams.set('page_size', String(pageSize));
  url.searchParams.set('mature', 'false');
  return url.toString();
}

// The bytes decide the type; the file extension is only a hint.
export function sniffMime(buffer) {
  const bytes = buffer || Buffer.alloc(0);
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  return null;
}

export function pickCandidates(results, limit = 40) {
  const seen = new Set();
  const picked = [];
  for (const item of results || []) {
    if (SKIP_EXTENSIONS.has(extensionOf(item))) continue;
    const full = typeof item?.url === 'string' ? item.url : '';
    if (!/^https?:\/\//i.test(full) || seen.has(full)) continue;
    seen.add(full);
    picked.push({ full, thumb: typeof item?.thumbnail === 'string' ? item.thumbnail : '' });
    if (picked.length >= limit) break;
  }
  return picked;
}

async function readBytes(url, { fetchImpl, maxBytes, timeoutMs }) {
  if (!url) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > maxBytes) return null;
    const mimetype = sniffMime(buffer);
    if (!mimetype) return null;
    return { buffer, mimetype };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchImages({
  query,
  count = RESULT_COUNT,
  fetchImpl = fetch,
  maxBytes = MAX_IMAGE_BYTES,
  maxTotalBytes = MAX_TOTAL_BYTES,
  timeoutMs = 8000,
}) {
  const response = await fetchImpl(searchUrl(query), {
    headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`openverse ${response.status}`);
  const payload = await response.json();
  const candidates = pickCandidates(payload?.results);

  const images = [];
  let total = 0;
  for (const candidate of candidates) {
    if (images.length >= count) break;
    if (total >= maxTotalBytes) break;
    let image = await readBytes(candidate.full, { fetchImpl, maxBytes, timeoutMs });
    // A big original is normal (a phone photo of a cat can be 3 MB); the
    // thumbnail is the same picture at a size that suits a chat.
    if (!image) image = await readBytes(candidate.thumb, { fetchImpl, maxBytes, timeoutMs });
    if (!image) continue;
    if (total + image.buffer.length > maxTotalBytes) continue;
    total += image.buffer.length;
    images.push(image);
  }
  return images;
}
