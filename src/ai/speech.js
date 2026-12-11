// Voice notes out: Google's TTS models return raw PCM, which ffmpeg turns into
// the opus that WhatsApp wants for a voice note.

export const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-tts';
export const GROQ_TTS_MODEL = 'canopylabs/orpheus-arabic-saudi';

// Groq's Arabic voice model: 100 requests a day on the free tier, which is ten
// times Gemini's free voice allowance. Its voice names are its own, not ours.
export async function speakWithGroq(provider, { text, model = GROQ_TTS_MODEL, voice = 'tara' }, { fetchImpl = fetch } = {}) {
  if (!provider?.enabled) throw new Error('groq off');
  const said = String(text || '').trim();
  if (!said) throw new Error('nothing to say');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetchImpl(`${provider.baseUrl}/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
      body: JSON.stringify({ model, input: said, voice, response_format: 'wav' }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
      throw new Error(`tts ${response.status} ${String(detail).replace(/\s+/g, ' ').slice(0, 200)}`.trim());
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    return { pcm: buffer, sampleRate: 24000, mime: 'audio/wav', seconds: null, engine: 'groq' };
  } finally {
    clearTimeout(timer);
  }
}
export const DEFAULT_TTS_VOICE = 'Charon';

export async function speak(
  provider,
  { text, model = DEFAULT_TTS_MODEL, voice = DEFAULT_TTS_VOICE },
  { fetchImpl = fetch } = {},
) {
  if (!provider?.enabled) throw new Error('provider disabled');
  const said = String(text || '').trim();
  if (!said) throw new Error('nothing to say');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetchImpl(`${provider.baseUrl}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': provider.apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: said }] }],
        generationConfig: {
          // Without an explicit ceiling the model stops early and the voice note
          // ends mid-word. Audio is 25 tokens per second, so this is minutes.
          maxOutputTokens: Number(process.env.AI_TTS_MAX_TOKENS || 4096),
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
        },
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
      throw new Error(`tts ${response.status} ${String(detail).replace(/\s+/g, ' ').slice(0, 160)}`.trim());
    }
    const payload = await response.json();
    const part = (payload?.candidates?.[0]?.content?.parts || []).find((item) => item?.inlineData?.data);
    if (!part) throw new Error('tts empty');
    const mime = String(part.inlineData.mimeType || 'audio/L16;rate=24000');
    const rate = Number((mime.match(/rate=(\d+)/) || [])[1] || 24000);
    const pcm = Buffer.from(part.inlineData.data, 'base64');
    // Seconds of speech the model actually sent: 16-bit mono at `rate` Hz.
    const seconds = pcm.length / (2 * rate);
    return { pcm, sampleRate: rate, mime, seconds };
  } finally {
    clearTimeout(timer);
  }
}
