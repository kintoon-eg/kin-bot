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

// The chat with itself: the bot's own number messaging the bot's own number.
// Kin tests commands from the bot's phone there, and those messages arrive with
// fromMe set, exactly like the bot's own replies do.
export function isSelfChat(chatId, selfId) {
  if (typeof chatId !== 'string' || typeof selfId !== 'string') return false;
  if (isGroupChat(chatId)) return false;
  const userOf = (jid) => String(jid).split('@')[0].split(':')[0];
  const self = userOf(selfId);
  return Boolean(self) && userOf(chatId) === self;
}

// True when an incoming fromMe message is one this process just sent: same id,
// or the same text inside the echo window. This is the loop guard; without it a
// reply in the self-chat would be read back as a new command.
export function isOwnEcho({ id, text = '', now = Date.now() }, ownSends, windowMs = 120000) {
  if (id && ownSends.has(id)) return true;
  if (!text) return false;
  for (const entry of ownSends.values()) {
    if (entry.text && entry.text === text && now - entry.at < windowMs) return true;
  }
  return false;
}

export function isIgnoredChat(jid) {
  if (typeof jid !== 'string') return true;
  if (jid === 'status@broadcast') return true;
  if (jid.endsWith('@newsletter')) return true;
  if (jid.endsWith('@broadcast')) return true;
  return false;
}

// Finds the media to download. A command like ".ملصق" usually arrives as a reply:
// the message itself is text and the picture sits inside its contextInfo, so the
// quoted content has to be rebuilt into a message Baileys can download.
const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'stickerMessage', 'documentMessage'];

export function unwrapMessage(message) {
  let current = message;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (current.ephemeralMessage?.message) current = current.ephemeralMessage.message;
    else if (current.viewOnceMessage?.message) current = current.viewOnceMessage.message;
    else if (current.viewOnceMessageV2?.message) current = current.viewOnceMessageV2.message;
    else if (current.viewOnceMessageV2Extension?.message) current = current.viewOnceMessageV2Extension.message;
    else if (current.documentWithCaptionMessage?.message) current = current.documentWithCaptionMessage.message;
    else break;
  }
  return current || null;
}

export function resolveMediaMessage(message) {
  const inner = unwrapMessage(message?.message);
  if (!inner) return null;

  const directType = MEDIA_TYPES.find((type) => inner[type]);
  if (directType) return { target: message, type: directType };

  // A reply: the media lives in the contextInfo of whatever this message is.
  for (const value of Object.values(inner)) {
    const context = value?.contextInfo;
    const quoted = unwrapMessage(context?.quotedMessage);
    if (!quoted) continue;
    const quotedType = MEDIA_TYPES.find((type) => quoted[type]);
    if (!quotedType) continue;
    return {
      type: quotedType,
      target: {
        key: {
          remoteJid: message?.key?.remoteJid,
          id: context.stanzaId,
          participant: context.participant,
          fromMe: false,
        },
        message: quoted,
      },
    };
  }
  return null;
}

// What the message actually is, in one short token, for the log. Knowing that a
// reply carried a text message rather than a picture is the difference between
// a bug and a person typing the command without replying to a photo.
export function messageShape(message) {
  const inner = unwrapMessage(message?.message);
  if (!inner) return 'empty';
  const type = Object.keys(inner)[0] || 'unknown';
  for (const value of Object.values(inner)) {
    const context = value?.contextInfo;
    if (!context) continue;
    const quoted = unwrapMessage(context.quotedMessage);
    if (!quoted) return `${type}>reply-without-content`;
    return `${type}>reply:${Object.keys(quoted)[0] || 'unknown'}`;
  }
  return `${type}>no-reply`;
}

// Whether this message tags the bot, or replies to one of its messages. Both
// arrive inside contextInfo, which is the only place WhatsApp puts them.
export function mentionInfo(message, selfJid) {
  const inner = unwrapMessage(message?.message) || {};
  const type = Object.keys(inner)[0];
  const context = type ? inner[type]?.contextInfo : null;
  const self = String(selfJid || '').split(':')[0].split('@')[0];
  if (!self) return { mentionedBot: false, repliedToBot: false };
  const mentioned = (context?.mentionedJid || []).map((jid) => String(jid).split('@')[0]);
  const participant = String(context?.participant || '').split('@')[0];
  return {
    mentionedBot: mentioned.includes(self),
    repliedToBot: Boolean(participant) && participant === self,
  };
}

export function mediaTypeOf(message) {
  return resolveMediaMessage(message)?.type || null;
}

// The media the message itself carries, ignoring any picture it merely replies
// to. The last-image cache uses this: a command written as a reply must not
// overwrite the photo it is replying to.
// A voice note (or any audio) as the two things the transcription path needs.
export function audioInfoOf(message) {
  const inner = unwrapMessage(message?.message);
  const audio = inner?.audioMessage;
  if (!audio) return null;
  return { mimetype: audio.mimetype || 'audio/ogg', seconds: Number(audio.seconds || 0) };
}

export function directMediaTypeOf(message) {
  const inner = unwrapMessage(message?.message);
  if (!inner) return null;
  return MEDIA_TYPES.find((type) => inner[type]) || null;
}

// A photo can carry a command as its caption: ".ملصق" written on the picture
// itself. Only images get this treatment; a video shared with the caption
// "تحميل" stays an ordinary video.
export function extractImageCaption(message) {
  const inner = unwrapMessage(message?.message ?? message);
  if (!inner?.imageMessage) return '';
  const caption = inner.imageMessage.caption;
  return typeof caption === 'string' ? caption : '';
}

// The structure of a message, with no content in it, for the log. Enough to see
// whether a reply carried a quoted picture and under which wrapper it arrived.
export function structureOf(message) {
  const inner = unwrapMessage(message?.message ?? message) || {};
  const type = Object.keys(inner)[0] || null;
  const context = type ? inner[type]?.contextInfo : undefined;
  const quoted = context?.quotedMessage;
  return JSON.stringify({
    type,
    contextInfo: context ? Object.keys(context) : null,
    quotedKeys: quoted ? Object.keys(quoted) : null,
    quotedInner: quoted ? Object.keys(unwrapMessage(quoted) || {}) : null,
  });
}

// View-once and disappearing media is never stored or converted: the sender
// chose for it to be seen once, and a sticker would outlive that choice.
export function isEphemeral(message) {
  const outer = message?.message ?? message;
  if (!outer) return false;
  return Boolean(
    outer.viewOnceMessage ||
      outer.viewOnceMessageV2 ||
      outer.viewOnceMessageV2Extension ||
      outer.ephemeralMessage,
  );
}
