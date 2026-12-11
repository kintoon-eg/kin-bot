// Voice notes in: Gemini reads the audio itself and writes what was said.
//
// The note is small enough for an inline request (Google's ceiling is 20 MB per
// request including the prompt), so nothing is uploaded to the Files API.

const TRANSCRIBE_PROMPT =
  'اكتب بالحرف الكلام اللي في التسجيل ده. اللهجة مصرية. ' +
  'اكتب الكلام بس من غير أي تعليق أو ترجمة أو وصف، ولو مفيش كلام مفهوم اكتب: (مفيش كلام).';

export function isAudioMime(mimetype = '') {
  return /^audio\//i.test(String(mimetype));
}

export async function transcribeAudio(
  provider,
  { buffer, mimetype = 'audio/ogg' },
  { fetchImpl = fetch } = {},
) {
  if (!provider?.enabled) throw new Error('provider disabled');
  if (!buffer || !buffer.length) throw new Error('empty audio');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetchImpl(`${provider.baseUrl}/models/${provider.model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': provider.apiKey },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: TRANSCRIBE_PROMPT },
              { inlineData: { mimeType: mimetype, data: buffer.toString('base64') } },
            ],
          },
        ],
        generationConfig: { maxOutputTokens: 400, temperature: 0, thinkingConfig: { thinkingBudget: 0 } },
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
      throw new Error(`transcribe ${response.status} ${String(detail).replace(/\s+/g, ' ').slice(0, 160)}`.trim());
    }
    const payload = await response.json();
    const parts = payload?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((part) => part?.text || '').join('').trim();
    if (!text) throw new Error('transcribe empty');
    return text.replace(/^\(مفيش كلام\)$/u, '').trim();
  } finally {
    clearTimeout(timer);
  }
}
