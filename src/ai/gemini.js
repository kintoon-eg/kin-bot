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
  async function attemptOnce(attempt) {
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
    if (!response.ok) {
      // Google answers 503 when it is busy and 429 when we are over the limit.
      // Both are worth one more try before we call the answer a failure.
      const retryable = response.status === 503 || response.status === 429;
      if (retryable && attempt === 0) {
        await new Promise((done) => setTimeout(done, 900));
        return attemptOnce(1);
      }
      // The status alone was not enough to debug this from logs: keep a short
      // slice of the body, which says why Google refused, never the key.
      const detail = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
      const trimmed = String(detail).replace(/\s+/g, ' ').slice(0, 160);
      throw new Error(`model ${response.status} ${trimmed}`.trim());
    }
    const payload = await response.json();
    const parts = payload?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((part) => part?.text || '').join('').trim();
    if (!text) {
      const finish = payload?.candidates?.[0]?.finishReason || 'none';
      throw new Error(`model empty finishReason=${finish}`);
    }
    return text;
  }
  try {
    return await attemptOnce(0);
  } finally {
    clearTimeout(timer);
  }
}
