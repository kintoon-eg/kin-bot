// Google AI Studio (Gemini) adapter. Same contract as the OpenAI-compatible one:
// messages in, one short answer out. The key travels in a header, never a URL
// and never a log line.

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
// Google retires pinned flash names for new accounts (2.0 and 2.5 both answer
// 404 'no longer available' today), so the default is the alias that always
// points at the current flash model. AI_MODEL overrides it when needed.
export const GEMINI_MODEL = 'gemini-flash-latest';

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
          // The flash models think before they write, and thinking tokens come out
          // of maxOutputTokens: with thinking on, a short answer arrives cut off
          // ("أه"). Thinking is off for chat replies, which is all this adapter does.
          generationConfig: {
            maxOutputTokens: maxTokens,
            temperature: 0.7,
            topP: 0.9,
            thinkingConfig: { thinkingBudget: 0 },
          },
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
