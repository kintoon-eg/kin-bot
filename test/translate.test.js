import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTranslateCache, translateToArabic, translatorFromEnv } from '../src/ai/translate.js';

const EN = 'Gold Roger was known as the Pirate King and his last words revealed the One Piece.';

function groq(reply) {
  return async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: reply } }] }),
  });
}

test('the translate path has its own flag, not the chat one', () => {
  const off = translatorFromEnv({ AI_TRANSLATE_ENABLED: '0', GROQ_API_KEY: 'k' });
  assert.equal(off.enabled, false);
  const noKey = translatorFromEnv({ GROQ_API_KEY: '' });
  assert.equal(noKey.enabled, false);
  const on = translatorFromEnv({ GROQ_API_KEY: 'k' });
  assert.equal(on.enabled, true);
  assert.match(on.baseUrl, /api\.groq\.com/);
});

test('a synopsis is translated once, then served from the cache', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-tr-'));
  const cache = createTranslateCache({ filePath: path.join(dir, 'c.json') });
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'جولد روجر كان معروف بملك القراصنة.' } }] }) };
  };
  const translator = translatorFromEnv({ GROQ_API_KEY: 'k' });
  const first = await translateToArabic(EN, { translator, cache, fetchImpl });
  assert.match(first.text, /جولد روجر/);
  assert.equal(first.cached, false);
  const second = await translateToArabic(EN, { translator, cache, fetchImpl });
  assert.equal(second.cached, true);
  assert.equal(calls, 1, 'the second ask costs no request');
});

test('with the flag off the card keeps its English text', async () => {
  const cache = createTranslateCache({ filePath: path.join(await mkdtemp(path.join(tmpdir(), 'kinbot-tr-')), 'c.json') });
  const out = await translateToArabic(EN, { translator: translatorFromEnv({ AI_TRANSLATE_ENABLED: '0', GROQ_API_KEY: 'k' }), cache });
  assert.equal(out.text, '');
  assert.match(out.error, /AI_TRANSLATE_ENABLED/);
});

test('a failed call throws so the card can fall back', async () => {
  const cache = createTranslateCache({ filePath: path.join(await mkdtemp(path.join(tmpdir(), 'kinbot-tr-')), 'c.json') });
  const translator = translatorFromEnv({ GROQ_API_KEY: 'k' });
  const fetchImpl = async () => ({ ok: false, status: 429, json: async () => ({}) });
  await assert.rejects(() => translateToArabic(EN, { translator, cache, fetchImpl }), /groq 429/);
});

test('an English reply is not accepted as a translation', async () => {
  const cache = createTranslateCache({ filePath: path.join(await mkdtemp(path.join(tmpdir(), 'kinbot-tr-')), 'c.json') });
  const translator = translatorFromEnv({ GROQ_API_KEY: 'k' });
  await assert.rejects(() => translateToArabic(EN, { translator, cache, fetchImpl: groq('Gold Roger was the Pirate King.') }), /empty translation/);
});
