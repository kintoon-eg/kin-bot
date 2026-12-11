// Google AI Studio (Gemini) adapter. Same contract as the OpenAI-compatible one:
// messages in, one short answer out. The key travels in a header, never a URL
// and never a log line.

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const GEMINI_MODEL = 'gemini-2.0-flash';

export async function askGemini(provider, { messages, maxTokens, timeoutMs }, { fetchImpl = fetch } = {}) {
  if (!provider?.enabled) throw new Error('provider disabled');
  const system = messages.filter((message) => message.role === 'system').map((m) => m.content).join('\n');
  const turns = messages
    .filter((message) => message.role !== 'system')
    .map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(message.content || '') }],
    }));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(
      `${provider.baseUrl}/models/${provider.model}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': provider.apiKey,
        },
        body: JSON.stringify({
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          contents: turns,
          generationConfig: { maxOutputTokens: maxTokens, temperature: 0.7, topP: 0.9 },
        }),
        signal: controller.signal,
      },
    );
    if (!response.ok) throw new Error(`model ${response.status}`);
    const payload = await response.json();
    const parts = payload?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((part) => part?.text || '').join('').trim();
    if (!text) throw new Error('model empty');
    return text;
  } finally {
    clearTimeout(timer);
  }
}
