// Anime pictures from a description, with no key: Pollinations serves an image
// for a prompt and nothing else. One request, one picture.
//
// The style is fixed and prepended here rather than left to the person, so what
// comes back looks like the same artist every time.

export const ANIME_STYLE =
  'anime style, clean cel shading, bold outlines, vibrant colors, detailed background, high quality';

export const IMAGE_ENDPOINT = 'https://image.pollinations.ai/prompt';

export function buildPrompt(text) {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
  if (!clean) return '';
  return `${clean}, ${ANIME_STYLE}`;
}

export function imageUrl(prompt, { width = 768, height = 768, seed } = {}) {
  const url = new URL(`${IMAGE_ENDPOINT}/${encodeURIComponent(prompt)}`);
  url.searchParams.set('width', String(width));
  url.searchParams.set('height', String(height));
  url.searchParams.set('nologo', 'true');
  url.searchParams.set('model', 'flux');
  if (seed !== undefined) url.searchParams.set('seed', String(seed));
  return url.toString();
}

export async function generateImage(text, { fetchImpl = fetch, timeoutMs = 45000, seed } = {}) {
  const prompt = buildPrompt(text);
  if (!prompt) throw new Error('empty prompt');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(imageUrl(prompt, { seed }), { signal: controller.signal });
    if (!response.ok) throw new Error(`image ${response.status}`);
    const type = response.headers?.get?.('content-type') || 'image/jpeg';
    if (!/^image\//i.test(type)) throw new Error(`image type ${type.slice(0, 20)}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 2000) throw new Error('image too small');
    return { buffer, mimetype: type.split(';')[0], prompt };
  } finally {
    clearTimeout(timer);
  }
}
