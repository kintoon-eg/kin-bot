// Reading the text of an inbound Baileys message, including the wrappers
// WhatsApp puts around some messages (ephemeral, view-once, edited).

import { getContentType, normalizeMessageContent } from 'baileys';

export function extractText(message) {
  if (!message) return '';
  const content = normalizeMessageContent(message) || {};
  const type = getContentType(content);
  if (!type) return '';

  if (type === 'conversation') {
    return typeof content.conversation === 'string' ? content.conversation : '';
  }
  if (type === 'extendedTextMessage') {
    const text = content.extendedTextMessage?.text;
    return typeof text === 'string' ? text : '';
  }
  // Media captions are deliberately not commands: a video someone shares with
  // the caption "تحميل" is not an instruction to the bot.
  return '';
}

export function isGroupChat(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

export function isIgnoredChat(jid) {
  if (typeof jid !== 'string') return true;
  if (jid === 'status@broadcast') return true;
  if (jid.endsWith('@newsletter')) return true;
  if (jid.endsWith('@broadcast')) return true;
  return false;
}
