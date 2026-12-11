// Voice notes in: Gemini reads the audio itself and writes what was said.
//
// The note is small enough for an inline request (Google's ceiling is 20 MB per
// request including the prompt), so nothing is uploaded to the Files API.

const TRANSCRIBE_PROMPT =
  'اكتب بالحرف الكلام اللي في التسجيل ده. اللهجة مصرية. ' +
  'اكتب الكلام بس من غير أي تعليق أو ترجمة أو وصف، ولو مفيش كلام مفهوم اكتب: (مفيش كلام).';

// Groq runs whisper on its free tier (2,000 requests a day), so a voice note
// costs none of Google's 20. Same contract: audio in, text out.
export async function transcribeWithGroq(provider, { buffer, mimetype = 'audio/ogg' }, { fetchImpl = fetch } = {}) {
  if (!provider?.enabled) throw new Error('groq off');
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimetype }), 'note.ogg');
  form.append('model', String(provider.transcribeModel || 'whisper-large-v3-turbo'));
  form.append('language', 'ar');
  form.append('response_format', 'json');
  const response = await fetchImpl(`${provider.baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${provider.apiKey}` },
    body: form,
  });
  if (!response.ok) {
    const detail = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
    throw new Error(`transcribe ${response.status} ${String(detail).replace(/\s+/g, ' ').slice(0, 160)}`.trim());
  }
  const payload = await response.json();
  return String(payload?.text || '').trim();
}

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
