// The provider layer. One adapter is implemented; the rest of the bot only ever
// sees askModel(). Switching providers later is a config change: base URL,
// model name and key all come from the environment.

export const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
export const DEFAULT_MODEL = 'llama-3.3-70b-versatile';

// Reads the key from the environment and nowhere else. It is never logged, never
// put in a message and never written to the repo.
export function providerFromEnv(env = process.env) {
  const apiKey = String(env.AI_API_KEY || '').trim();
  const enabled = String(env.AI_ENABLED || '1') !== '0';
  if (!enabled) return { name: 'off', enabled: false, reason: 'AI_ENABLED=0' };
  if (!apiKey) return { name: 'off', enabled: false, reason: 'no key' };
  return {
    name: String(env.AI_PROVIDER || 'openai-compatible'),
    enabled: true,
    apiKey,
    baseUrl: String(env.AI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    model: String(env.AI_MODEL || DEFAULT_MODEL),
  };
}

// OpenAI-compatible chat completions: Groq, Together, OpenRouter, a local
// llama.cpp server, anything that speaks the same shape.
export async function askModel(
  provider,
  { messages, maxTokens, timeoutMs },
  { fetchImpl = fetch } = {},
) {
  if (!provider?.enabled) throw new Error('provider disabled');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify({
        model: provider.model,
        messages,
        max_tokens: maxTokens,
        temperature: 0.7,
        top_p: 0.9,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      // The status only: the body can echo the request back.
      throw new Error(`model ${response.status}`);
    }
    const payload = await response.json();
    const text = payload?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('model empty');
    return text.trim();
  } finally {
    clearTimeout(timer);
  }
}
