// "ايه ده": which anime is this picture from.
//
// trace.moe indexes anime frames and answers with the title, the episode and the
// second. No key, no signup, 100 searches a day per IP, which is the real limit
// worth respecting: the count is kept in the bot's own store so a busy day ends
// with a clear Arabic answer instead of a silent failure.

export const TRACE_ENDPOINT = 'https://api.trace.moe/search';
export const TRACE_DAILY_LIMIT = 100;
// Above this the answer is stated plainly; below it the bot says it is guessing.
export const CONFIDENT_SIMILARITY = 0.86;
export const WEAK_SIMILARITY = 0.7;

export async function searchScene(image, { fetchImpl = fetch, timeoutMs = 25000, signal = null } = {}) {
  if (!image || !image.length) return { error: 'no-image' };
  const form = new FormData();
  form.append('image', new Blob([image], { type: 'image/jpeg' }), 'frame.jpg');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await fetchImpl(`${TRACE_ENDPOINT}?anilistInfo&cutBorders`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    if (response.status === 429 || response.status === 402) return { error: 'quota', status: response.status };
    if (!response.ok) return { error: 'http', status: response.status };
    const payload = await response.json();
    const results = Array.isArray(payload.result) ? payload.result : [];
    return {
      best: results[0] || null,
      others: results.slice(1, 3),
      quota: Number(payload.quota) || null,
      quotaUsed: Number(payload.quotaUsed) || null,
      error: payload.error ? String(payload.error) : null,
    };
  } catch (err) {
    return { error: err.name === 'AbortError' ? 'timeout' : 'network', message: err.message };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// "12:34" from trace.moe's seconds. They give `from` and `to` in seconds.
export function clockOf(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

export function titleOf(best) {
  const titles = best?.anilist?.title || {};
  return titles.romaji || titles.english || titles.native || best?.filename || '';
}

// How sure the bot is, in words a person uses.
export function confidenceOf(similarity) {
  const value = Number(similarity) || 0;
  if (value >= CONFIDENT_SIMILARITY) return 'confident';
  if (value >= WEAK_SIMILARITY) return 'likely';
  return 'unsure';
}
