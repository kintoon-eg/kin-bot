// Translate-only path. The chat model stays off (AI_ENABLED=0); this is the one
// place a model is called, and it only ever turns English text into Arabic for
// the anime card. Its own flag keeps the two separate.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const TRANSLATE_MODEL = 'openai/gpt-oss-120b';
export const TRANSLATE_SYSTEM = [
  'أنت مترجم. ترجم النص الإنجليزي اللي هيوصلك لعربي بسيط ومفهوم، بلهجة مصرية خفيفة في السرد.',
  'سيب أسماء الشخصيات والأماكن وأسماء الأعمال زي ما هي بالإنجليزي لو ترجمتها هتلخبط.',
  'ماتضيفش أي كلام من عندك وماتشرحش، ابعت الترجمة بس في سطر واحد أو سطرين.',
].join('\n');

export function translatorFromEnv(env = process.env) {
  const enabled = String(env.AI_TRANSLATE_ENABLED || '1') !== '0';
  const apiKey = String(env.GROQ_API_KEY || '').trim();
  if (!enabled) return { enabled: false, reason: 'AI_TRANSLATE_ENABLED=0' };
  if (!apiKey) return { enabled: false, reason: 'no GROQ_API_KEY' };
  return {
    enabled: true,
    apiKey,
    baseUrl: String(env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
    model: String(env.GROQ_TRANSLATE_MODEL || TRANSLATE_MODEL),
  };
}

// One small JSON file of finished translations, so a title asked for twice
// costs one request. The disk on a free instance is rebuilt on every deploy,
// so this saves requests within a deploy, not across one.
export function createTranslateCache({ filePath, limit = 500 } = {}) {
  const file = filePath || path.join(tmpdir(), 'kinbot-translations.json');
  let entries = {};
  try {
    entries = JSON.parse(readFileSync(file, 'utf8')) || {};
  } catch {
    entries = {};
  }
  function save() {
    const keys = Object.keys(entries);
    if (keys.length > limit) {
      for (const key of keys.slice(0, keys.length - limit)) delete entries[key];
    }
    try {
      writeFileSync(file, JSON.stringify(entries));
    } catch {
      // a cache that cannot be written is still a working cache in memory
    }
  }
  return {
    filePath: file,
    get(key) {
      return entries[key] || '';
    },
    set(key, value) {
      if (!key || !value) return;
      entries[key] = value;
      save();
    },
    size: () => Object.keys(entries).length,
  };
}

export function translationKey(text) {
  return createHash('sha1').update(String(text || '')).digest('hex').slice(0, 16);
}

export async function translateToArabic(text, { translator, cache, fetchImpl = fetch, timeoutMs = 12000 } = {}) {
  const source = String(text || '').trim();
  if (!source) return { text: '', cached: false };
  const key = translationKey(source);
  const hit = cache?.get(key);
  if (hit) return { text: hit, cached: true };
  if (!translator?.enabled) return { text: '', cached: false, error: translator?.reason || 'off' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${translator.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${translator.apiKey}`,
      },
      body: JSON.stringify({
        model: translator.model,
        temperature: 0.3,
        max_tokens: 500,
        messages: [
          { role: 'system', content: TRANSLATE_SYSTEM },
          { role: 'user', content: source.slice(0, 2000) },
        ],
      }),
    });
    if (!response.ok) throw new Error(`groq ${response.status}`);
    const payload = await response.json();
    const out = String(payload?.choices?.[0]?.message?.content || '').trim();
    if (!out || !/[\u0600-\u06ff]/.test(out)) throw new Error('empty translation');
    cache?.set(key, out);
    return { text: out, cached: false };
  } finally {
    clearTimeout(timer);
  }
}
