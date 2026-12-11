// Voice notes out: Google's TTS models return raw PCM, which ffmpeg turns into
// the opus that WhatsApp wants for a voice note.

export const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-tts';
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
    return { pcm: Buffer.from(part.inlineData.data, 'base64'), sampleRate: rate, mime };
  } finally {
    clearTimeout(timer);
  }
}
