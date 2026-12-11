// ".صور <كلمة>": six pictures for a word, from Openverse.
//
// Openverse (api.openverse.org) needs no key, indexes Creative Commons work from
// Flickr, Wikimedia and museums, and returns direct image URLs plus a thumbnail.
// The full picture is tried first for quality; the thumbnail is the fallback so a
// phone on a data bundle never eats a 3 MB photo per picture.

const API = 'https://api.openverse.org/v1/images/';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 14 * 1024 * 1024;
export const TARGET_LONG_SIDE = 1080;
export const MIN_LONG_SIDE = 600;
export const RESULT_COUNT = 8;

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

export function searchUrl(query, pageSize = 20, page = 1) {
  const url = new URL(API);
  url.searchParams.set('q', String(query || '').trim());
  url.searchParams.set('page_size', String(pageSize));
  if (page > 1) url.searchParams.set('page', String(page));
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

// The size of the picture, read from its own header. WhatsApp uses it to show
// the photo at its real shape instead of cropping it into a square preview.
export function imageSize(buffer) {
  const bytes = buffer || Buffer.alloc(0);
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    const length = bytes.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return { width: 0, height: 0 };
}

export function pickCandidates(results, limit = 40) {
  const seen = new Set();
  const picked = [];
  for (const item of results || []) {
    if (SKIP_EXTENSIONS.has(extensionOf(item))) continue;
    const full = typeof item?.url === 'string' ? item.url : '';
    if (!/^https?:\/\//i.test(full) || seen.has(full)) continue;
    seen.add(full);
    picked.push({
      full,
      thumb: typeof item?.thumbnail === 'string' ? item.thumbnail : '',
      width: Number(item?.width) || 0,
      height: Number(item?.height) || 0,
    });
    if (picked.length >= limit) break;
  }
  // Large originals first: 1080 on the long side is what looks sharp on a
  // phone, and the small ones come back soft.
  const longSide = (item) => Math.max(Number(item?.width) || 0, Number(item?.height) || 0);
  return picked.sort(
    (a, b) =>
      (longSide(b) >= TARGET_LONG_SIDE) - (longSide(a) >= TARGET_LONG_SIDE) || longSide(b) - longSide(a),
  );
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
    const { width, height } = imageSize(buffer);
    return { buffer, mimetype, width, height };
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
  // Twenty is the anonymous page limit, and one page of Arabic results is often
  // mostly small pictures, so a second page is fetched when it is needed.
  const headers = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };
  const first = await fetchImpl(searchUrl(query), { headers });
  if (!first.ok) throw new Error(`openverse ${first.status}`);
  const found = pickCandidates((await first.json())?.results);
  const second = await fetchImpl(searchUrl(query, 20, 2), { headers }).catch(() => null);
  if (second?.ok) {
    try {
      found.push(...pickCandidates((await second.json())?.results));
    } catch {
      // a broken second page must not break the command
    }
  }
  const seen = new Set();
  const candidates = found.filter((candidate) => {
    if (seen.has(candidate.full)) return false;
    seen.add(candidate.full);
    return true;
  });

  const images = [];
  let total = 0;
  // A few extra, so the small ones can be dropped in favour of sharper ones.
  const wanted = Math.max(count * 2, count);
  for (const candidate of candidates) {
    if (images.length >= wanted) break;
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

  // Sharp pictures first. Small ones only fill the gaps when there are not
  // enough big ones, so eight soft thumbnails never beat five good photos.
  const longSide = (image) => Math.max(image.width || 0, image.height || 0);
  const ranked = [...images].sort((a, b) => longSide(b) - longSide(a));
  const sharp = ranked.filter((image) => longSide(image) >= MIN_LONG_SIDE);
  if (sharp.length >= Math.min(4, count)) return sharp.slice(0, count);
  return ranked.slice(0, count);
}
