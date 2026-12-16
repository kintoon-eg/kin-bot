// When the bot answers like a person, and how much it may say.
//
// Trigger rules. In the bot's private chat it answers every ordinary message,
// the way a DM with an assistant works. In a group it stays narrow: a mention, a
// reply to one of the bot's own messages, or the explicit command. A bot that
// answers every message in a group gets muted or reported, so there silence is
// the default.

import { AI_MAX_TOKENS, AI_TIMEOUT_MS, AI_HISTORY_TURNS, SYSTEM_PROMPT, clampReply } from './prompt.js';

export { clampReply };

export const AI_LIMIT_PER_WINDOW = 6;
export const AI_WINDOW_MS = 10 * 60 * 1000;
export const AI_DAILY_LIMIT = 60;

// The private chat answers ordinary talk; a group needs a tag, a reply to the
// bot, or the command. Commands are never answered as chat, in either place.
export function shouldAnswer({ text, mentionedBot = false, repliedToBot = false, command = null, direct = false, isCommand = false }) {
  const said = Boolean(String(text || '').trim());
  if (command === 'ask') return said;
  if (direct) return said && !isCommand;
  return mentionedBot || repliedToBot;
}

// What to send the model: the system rules, a few turns of the conversation in
// this chat, then the message itself with the mention text taken out.
export function buildMessages({ text, history = [], senderName = '', system = SYSTEM_PROMPT }) {
  const turns = history.slice(-AI_HISTORY_TURNS).map((turn) => ({
    role: turn.role === 'assistant' ? 'assistant' : 'user',
    content: String(turn.text || '').slice(0, 500),
  }));
  const who = String(senderName || '').trim();
  const clean = String(text || '')
    .replace(/@\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 800);
  return [
    { role: 'system', content: system },
    ...turns,
    { role: 'user', content: who ? `${who}: ${clean}` : clean },
  ];
}

// Per-chat budget. Memory only: a restart clears it, which is the safe direction.
export function createAiBudget({ perWindow = AI_LIMIT_PER_WINDOW, windowMs = AI_WINDOW_MS, dailyLimit = AI_DAILY_LIMIT, now = Date.now } = {}) {
  const chats = new Map();
  const day = { startedAt: now(), count: 0 };

  function state(chatId) {
    if (!chats.has(chatId)) chats.set(chatId, { startedAt: now(), count: 0 });
    return chats.get(chatId);
  }

  return {
    // True when the reply may be attempted; the caller records only on send.
    take(chatId) {
      const stamp = now();
      if (stamp - day.startedAt > 24 * 60 * 60 * 1000) {
        day.startedAt = stamp;
        day.count = 0;
      }
      if (day.count >= dailyLimit) return false;
      const entry = state(chatId);
      if (stamp - entry.startedAt > windowMs) {
        entry.startedAt = stamp;
        entry.count = 0;
      }
      if (entry.count >= perWindow) return false;
      return true;
    },
    record(chatId) {
      state(chatId).count += 1;
      day.count += 1;
    },
    stats(chatId) {
      const entry = state(chatId);
      return { inWindow: entry.count, today: day.count };
    },
  };
}

// The whole answer path: ask the model, keep it short, never throw at the caller.
export async function answerWithModel({
  provider,
  askModel,
  text,
  history = [],
  senderName = '',
  system = SYSTEM_PROMPT,
  fetchImpl = fetch,
  onModelFail = null,
  onAnswer = null,
}) {
  if (!provider?.enabled) return { ok: false, reason: provider?.reason || 'off' };
  try {
    const raw = await askModel(
      provider,
      { messages: buildMessages({ text, history, senderName, system }), maxTokens: AI_MAX_TOKENS, timeoutMs: AI_TIMEOUT_MS },
      { fetchImpl, onModelFail, onAnswer },
    );
    const reply = clampReply(raw);
    if (!reply) return { ok: false, reason: 'empty' };
    return { ok: true, reply };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}
