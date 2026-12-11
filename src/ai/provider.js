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

// A provider list, best first. Groq's free tier is 1,000 requests a day against
// Google's 20, so it goes first when its key exists; Gemini stays as the fallback
// and as the voice engine, where it is already proven.
export function providerChainFromEnv(env = process.env) {
  const chain = [];
  const groqKey = String(env.GROQ_API_KEY || '').trim();
  if (groqKey && String(env.AI_ENABLED || '1') !== '0') {
    chain.push({
      name: 'groq',
      enabled: true,
      apiKey: groqKey,
      baseUrl: String(env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
      model: String(env.GROQ_MODEL || 'openai/gpt-oss-120b'),
      models: String(env.GROQ_MODEL_CHAIN || 'openai/gpt-oss-120b,openai/gpt-oss-20b,qwen/qwen3.8-27b')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    });
  }
  const gemini = providerFromEnv(env);
  if (gemini.enabled) chain.push(gemini);
  return chain;
}

// Ask down the whole chain: each provider's models in order, moving on only when
// a model says its quota is spent (429), it is gone (404), or the service is
// briefly unavailable (503). Anything else is a real error and stops the walk.
export async function askModel(providerOrChain, request, options = {}) {
  const chain = (Array.isArray(providerOrChain) ? providerOrChain : [providerOrChain]).filter(Boolean);
  let lastError = null;
  for (const provider of chain) {
    if (!provider.enabled) {
      lastError = new Error(provider.reason || 'off');
      continue;
    }
    const models = [provider.model, ...(provider.models || [])].filter((item, index, all) => item && all.indexOf(item) === index);
    for (const model of models) {
      try {
        const one = { ...provider, model };
        const text = provider.name === 'gemini'
          ? await askGemini(one, request, options)
          : await askOpenAiCompatible(one, request, options);
        if (options.onAnswer) options.onAnswer({ provider: provider.name, model });
        return text;
      } catch (err) {
        lastError = err;
        const status = Number((String(err.message).match(/^(?:model|tts|transcribe) (\d{3})/) || [])[1] || 0);
        if (status !== 429 && status !== 404 && status !== 503) throw err;
        if (options.onModelFail) options.onModelFail({ provider: provider.name, model, status, error: err });
      }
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
        // gpt-oss is a reasoning model; on a chat reply the thinking is pure
        // latency, so ask for the least of it. Other models ignore the field.
        ...(String(provider.model || '').startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
      const trimmed = String(detail).replace(/\s+/g, ' ').slice(0, 160);
      throw new Error(`model ${response.status} ${trimmed}`.trim());
    }
    const payload = await response.json();
    const text = payload?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('model empty');
    return text.trim();
  } finally {
    clearTimeout(timer);
  }
}
