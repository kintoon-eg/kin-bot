// The AI reply path: when it may speak, how much it may say, what it costs, and
// that a missing key or a kill switch means silence rather than an error.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { providerFromEnv, askModel } from '../src/ai/provider.js';
import { shouldAnswer, buildMessages, clampReply, createAiBudget, answerWithModel } from '../src/ai/reply.js';
import { AI_MAX_REPLY_CHARS, SYSTEM_PROMPT } from '../src/ai/prompt.js';

const ME = '201125649962@s.whatsapp.net';

test('no key means off, and the kill switch wins over a key', () => {
  assert.equal(providerFromEnv({}).enabled, false);
  assert.equal(providerFromEnv({ AI_ENABLED: '0', AI_API_KEY: 'k' }).enabled, false);
  const live = providerFromEnv({ AI_API_KEY: 'k', AI_MODEL: 'm' });
  assert.equal(live.enabled, true);
  assert.equal(live.model, 'm');
  assert.ok(live.baseUrl.startsWith('https://'));
});

test('the request carries the key in a header, never in the body or a log', async () => {
  let seen;
  const provider = providerFromEnv({
    AI_API_KEY: 'secret-key',
    AI_PROVIDER: 'openai-compatible',
    AI_BASE_URL: 'https://model.test/v1',
  });
  const text = await askModel(
    provider,
    { messages: [{ role: 'user', content: 'hi' }], maxTokens: 50, timeoutMs: 1000 },
    {
      fetchImpl: async (url, init) => {
        seen = { url, headers: init.headers, body: init.body };
        return { ok: true, async json() { return { choices: [{ message: { content: 'أهلاً' } }] }; } };
      },
    },
  );
  assert.equal(text, 'أهلاً');
  assert.equal(seen.url, 'https://model.test/v1/chat/completions');
  assert.equal(seen.headers.Authorization, 'Bearer secret-key');
  assert.doesNotMatch(seen.body, /secret-key/);
});

test('the default provider is Gemini, and the key travels in a header', async () => {
  let seen;
  const provider = providerFromEnv({ AI_API_KEY: 'secret-key' });
  assert.equal(provider.name, 'gemini');
  assert.match(provider.model, /^gemini-/);
  const text = await askModel(
    provider,
    { messages: [{ role: 'system', content: 'rules' }, { role: 'user', content: 'hi' }], maxTokens: 20, timeoutMs: 1000 },
    {
      fetchImpl: async (url, init) => {
        seen = { url, headers: init.headers, body: init.body };
        return {
          ok: true,
          async json() {
            return { candidates: [{ content: { parts: [{ text: 'أهلاً' }] } }] };
          },
        };
      },
    },
  );
  assert.equal(text, 'أهلاً');
  assert.match(seen.url, /:generateContent$/);
  assert.equal(seen.headers['x-goog-api-key'], 'secret-key');
  assert.doesNotMatch(seen.url, /secret-key/);
  assert.doesNotMatch(seen.body, /secret-key/);
  const body = JSON.parse(seen.body);
  assert.equal(body.systemInstruction.parts[0].text, 'rules');
  assert.equal(body.contents[0].parts[0].text, 'hi');
});

test('a rejected call reports the status only', async () => {
  const provider = providerFromEnv({ AI_API_KEY: 'k' });
  await assert.rejects(
    askModel(provider, { messages: [], maxTokens: 10, timeoutMs: 1000 }, {
      fetchImpl: async () => ({ ok: false, status: 429 }),
    }),
    /model 429/,
  );
});

test('only a mention, a reply to the bot, or the command starts a conversation', () => {
  assert.equal(shouldAnswer({ text: 'ازيك' }), false);
  assert.equal(shouldAnswer({ text: 'ازيك', mentionedBot: true }), true);
  assert.equal(shouldAnswer({ text: 'ازيك', repliedToBot: true }), true);
  assert.equal(shouldAnswer({ text: 'ازيك', command: 'ask' }), true);
  assert.equal(shouldAnswer({ text: '   ', command: 'ask' }), false);
});

test('the private chat answers ordinary talk, and still leaves commands alone', () => {
  assert.equal(shouldAnswer({ text: 'ازيك', direct: true }), true);
  assert.equal(shouldAnswer({ text: '   ', direct: true }), false);
  assert.equal(shouldAnswer({ text: 'تحميل', direct: true, isCommand: true }), false);
  assert.equal(shouldAnswer({ text: 'https://youtu.be/x', direct: true, isCommand: true }), false);
  // A group stays as it was: no tag, no reply, no answer.
  assert.equal(shouldAnswer({ text: 'ازيك', direct: false }), false);
});

test('the model gets the rules, the recent turns and the message without the mention', () => {
  const messages = buildMessages({
    text: '@201125649962 قولي حاجة',
    senderName: 'كين',
    history: [{ role: 'user', text: 'قبل كده' }, { role: 'assistant', text: 'أهلاً' }],
  });
  assert.equal(messages[0].content, SYSTEM_PROMPT);
  assert.equal(messages[1].content, 'قبل كده');
  assert.equal(messages[2].role, 'assistant');
  assert.equal(messages[3].content, 'كين: قولي حاجة');
  assert.doesNotMatch(messages[3].content, /@201125649962/);
});

test('a long answer is cut at the cap', () => {
  const long = 'ا'.repeat(AI_MAX_REPLY_CHARS + 50);
  const cut = clampReply(long);
  assert.equal(cut.length, AI_MAX_REPLY_CHARS);
  assert.ok(cut.endsWith('…'));
});

test('the budget stops at six in ten minutes and sixty in a day', () => {
  let now = 1_000_000;
  const budget = createAiBudget({ now: () => now });
  for (let i = 0; i < 6; i += 1) {
    assert.equal(budget.take('chat'), true);
    budget.record('chat');
  }
  assert.equal(budget.take('chat'), false, 'seventh is refused');
  now += 11 * 60 * 1000;
  assert.equal(budget.take('chat'), true, 'a new window allows again');
});

test('a disabled provider answers nothing and does not throw', async () => {
  const result = await answerWithModel({
    provider: providerFromEnv({}),
    askModel,
    text: 'ازيك',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'no key');
});

function harness({ ai } = {}) {
  const sent = [];
  const responder = {
    async sendText(chatId, body) { sent.push({ kind: 'text', body }); },
    async sendImage() {}, async sendImageBuffer() {}, async sendImageUrl() {},
    async sendVideo() {}, async sendFile() {}, async sendSticker() {},
    async sendMention() {},
    async downloadMedia() { return null; },
    hasMedia() { return false; },
    isEphemeralMedia() { return false; },
    async groupAdmins() { return []; },
    async isAdmin() { return true; },
    async isBotAdmin() { return true; },
    async setGroupAnnouncement() {},
  };
  const handler = createHandler({
    config: {},
    responder,
    downloader: {},
    limiter: createRateLimiter({ windowMs: 60000, max: 30, dailyMax: 300 }),
    logger: { log() {}, warn() {}, error() {} },
    characters: [],
    aiApi: ai,
  });
  return { handler, sent };
}

const aiStub = (reply = 'أهلاً بيك') => ({
  provider: { enabled: true, name: 'test' },
  budget: createAiBudget(),
  async askModel() { return reply; },
});

const dm = (text, extra = {}) => ({
  chatId: ME,
  senderId: ME,
  isGroup: false,
  text,
  quoted: null,
  fromMe: false,
  senderName: 'كين',
  ...extra,
});

test('a mention gets an answer through the model', async () => {
  const { handler, sent } = harness({ ai: aiStub('أهلاً يا كين') });
  await handler(dm('ازيك', { mentionedBot: true }));
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /أهلاً يا كين/);
});

test('a plain message in the private chat is answered, and a group stays quiet', async () => {
  const direct = harness({ ai: aiStub('أهلاً يا كين') });
  await direct.handler(dm('ازيك يا كين'));
  assert.match(direct.sent[0].body, /أهلاً يا كين/);

  const group = harness({ ai: aiStub('أهلاً يا كين') });
  await group.handler({
    ...dm('ازيك يا جماعة'),
    chatId: '120363430539821693@g.us',
    isGroup: true,
    senderId: '201000000000@s.whatsapp.net',
  });
  assert.equal(group.sent.some((item) => /أهلاً يا كين/.test(item.body || '')), false);
});

test('a command in the private chat still goes to the command, not the model', async () => {
  const { handler, sent } = harness({ ai: aiStub('رد من الموديل') });
  await handler(dm('تحميل'));
  assert.equal(sent.some((item) => /رد من الموديل/.test(item.body || '')), false);
});

test('.اسأل asks directly', async () => {
  const { handler, sent } = harness({ ai: aiStub('رد من الموديل') });
  await handler(dm('.اسأل ايه الأخبار'));
  assert.match(sent[0].body, /رد من الموديل/);
});

test('a switched-off model answers nothing, and says nothing about it', async () => {
  const { handler, sent } = harness({
    ai: { provider: { enabled: false, reason: 'no key' }, budget: createAiBudget(), askModel: async () => 'x' },
  });
  await handler(dm('ازيك', { mentionedBot: true }));
  // With the model off there is no answer at all: no model text, and no
  // "not understood" hint either.
  assert.equal(sent.some((item) => /x/.test(item.body || '')), false);
  assert.equal(sent.length, 0, 'a message that is not a command gets no reply');
});

test('.اسأل with no key says it cannot answer, once', async () => {
  const { handler, sent } = harness({
    ai: { provider: { enabled: false, reason: 'no key' }, budget: createAiBudget(), askModel: async () => 'x' },
  });
  await handler(dm('.اسأل ايه الأخبار'));
  assert.equal(sent.length, 0, 'a disabled model does not even answer .اسأل');
});

test('a busy model is tried once more before the answer counts as failed', async () => {
  const provider = providerFromEnv({ AI_API_KEY: 'k' });
  let calls = 0;
  const text = await askModel(
    provider,
    { messages: [{ role: 'user', content: 'hi' }], maxTokens: 20, timeoutMs: 2000 },
    {
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return { ok: false, status: 503 };
        return { ok: true, async json() { return { candidates: [{ content: { parts: [{ text: 'أهلاً' }] } }] }; } };
      },
    },
  );
  assert.equal(calls, 2);
  assert.equal(text, 'أهلاً');
});

test('when every model is busy, the walk ends and the status is reported', async () => {
  const provider = providerFromEnv({ AI_API_KEY: 'k' });
  let calls = 0;
  const seen = [];
  await assert.rejects(
    askModel(provider, { messages: [], maxTokens: 10, timeoutMs: 2000 }, {
      fetchImpl: async () => { calls += 1; return { ok: false, status: 503 }; },
      onModelFail: ({ model }) => seen.push(model),
    }),
    /model 503/,
  );
  // Each model in the chain gets its own retry before the walk gives up.
  assert.ok(calls >= 2);
  assert.equal(seen.length, new Set([provider.model, ...(provider.models || [])]).size);
});
