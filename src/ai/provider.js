// The provider layer. One adapter is implemented; the rest of the bot only ever
// sees askModel(). Switching providers later is a config change: base URL,
// model name and key all come from the environment.

import { GEMINI_BASE_URL, GEMINI_MODEL, askGemini } from './gemini.js';

export const DEFAULT_PROVIDER = 'gemini';
export const DEFAULT_BASE_URL = GEMINI_BASE_URL;
export const DEFAULT_MODEL = GEMINI_MODEL;

// Reads the key from the environment and nowhere else. It is never logged, never
// put in a message and never written to the repo.
export function providerFromEnv(env = process.env) {
  const apiKey = String(env.AI_API_KEY || '').trim();
  const enabled = String(env.AI_ENABLED || '1') !== '0';
  if (!enabled) return { name: 'off', enabled: false, reason: 'AI_ENABLED=0' };
  if (!apiKey) return { name: 'off', enabled: false, reason: 'no key' };
  const name = String(env.AI_PROVIDER || DEFAULT_PROVIDER);
  const baseUrl = String(env.AI_BASE_URL || (name === 'gemini' ? GEMINI_BASE_URL : 'https://api.groq.com/openai/v1'));
  return {
    name,
    enabled: true,
    apiKey,
    baseUrl: baseUrl.replace(/\/+$/, ''),
    model: String(env.AI_MODEL || (name === 'gemini' ? GEMINI_MODEL : 'llama-3.3-70b-versatile')),
    // Google counts free quota per model, so a spent model is a dead end until
    // midnight Pacific. These are the ones we fall back to, in order.
    models: String(env.AI_MODEL_CHAIN || DEFAULT_MODEL_CHAIN)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    modelIndex: 0,
  };
}

// Free tier here is 20 requests a day on the chat model, so a second model with
// its own daily budget is worth more than any retry.
export const DEFAULT_MODEL_CHAIN = 'gemini-flash-latest,gemini-flash-lite-latest,gemini-3.8-flash-lite,gemini-2.5-flash-lite';

// Ask with the first model, and move down the chain only when Google says the
// quota for that model is spent (429) or the model is gone (404). Whatever
// answered sticks, so the next message starts where this one succeeded.
export async function askModel(provider, request, options = {}) {
  if (provider?.name !== 'gemini') return askOpenAiCompatible(provider, request, options);
  const chain = [provider.model, ...(provider.models || [])].filter((item, index, all) => item && all.indexOf(item) === index);
  let lastError = null;
  for (const model of chain) {
    try {
      return await askGemini({ ...provider, model }, request, options);
    } catch (err) {
      lastError = err;
      const status = Number((String(err.message).match(/^(?:model|tts|transcribe) (\d{3})/) || [])[1] || 0);
      if (status !== 429 && status !== 404) throw err;
      if (options.onModelFail) options.onModelFail({ model, status, error: err });
    }
  }
  throw lastError || new Error('model unavailable');
}

// OpenAI-compatible chat completions: Groq, Together, OpenRouter, a local
// llama.cpp server, anything that speaks the same shape.
export async function askOpenAiCompatible(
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
