// ".بينتريست <رابط>": one Pinterest pin, not a search. Pinterest's search is
// rendered by JavaScript and its search endpoint refuses plain requests, but a
// pin page still carries the picture in its og:image meta tag, which is what link
// previews use. That is the only route that works without a browser.

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

export const MAX_PIN_BYTES = 16 * 1024 * 1024;

export function isPinUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === 'pin.it' || host.endsWith('pinterest.com');
  } catch {
    return false;
  }
}

export function findPinUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  const url = match[0].replace(/[.,;:!?)\]]+$/, '');
  return isPinUrl(url) ? url : null;
}

export function extractOgImage(html) {
  const patterns = [
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
    /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
  ];
  for (const pattern of patterns) {
    const found = String(html || '').match(pattern);
    if (found) return found[1];
  }
  return null;
}

// A short link can land on the Pinterest home page with an error, which serves a
// generic share image. That is not a pin, so it is refused.
export function isPlaceholderImage(url) {
  return !url || url.includes('facebook_share_image') || new URL(url).hostname.startsWith('s.pinimg');
}

export async function fetchPinImage({ url, fetchImpl = fetch, maxBytes = MAX_PIN_BYTES }) {
  const page = await fetchImpl(url, {
    redirect: 'follow',
    headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en' },
  });
  if (!page.ok) throw new Error(`pin page ${page.status}`);
  const finalUrl = page.url || url;
  if (!finalUrl.includes('/pin/')) throw new Error('not a pin page');

  const html = await page.text();
  const imageUrl = extractOgImage(html);
  if (!imageUrl) throw new Error('no image on the pin');
  if (isPlaceholderImage(imageUrl)) throw new Error('placeholder image, not a pin');

  const image = await fetchImpl(imageUrl, { headers: { 'User-Agent': BROWSER_UA } });
  if (!image.ok) throw new Error(`pin image ${image.status}`);
  const buffer = Buffer.from(await image.arrayBuffer());
  if (buffer.length > maxBytes) throw new Error('pin image too large');

  const mime = sniffMime(buffer);
  if (!mime) throw new Error('pin image is not an image');
  return { buffer, mimeType: mime, imageUrl, pageUrl: finalUrl };
}

export function sniffMime(buffer) {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
  if (buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') {
    return 'image/webp';
  }
  return null;
}
