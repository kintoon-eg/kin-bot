// Baileys connection: linked device, QR or pairing code, reconnect with backoff.
// This is the piece that talks to WhatsApp; all message logic lives in handler.js.

import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  getInteractiveResponse,
  useMultiFileAuthState,
} from 'baileys';
import pino from 'pino';
import {
  extractImageCaption,
  extractText,
  mentionInfo,
  isGroupChat,
  isIgnoredChat,
  isOwnEcho,
  isSelfChat,
  mediaTypeOf,
  messageShape,
  structureOf,
  isEphemeral,
  resolveMediaMessage,
} from './message-text.js';

const BAILEYS_LOG_LEVEL = process.env.BAILEYS_LOG_LEVEL || 'warn';
const quietLogger = pino({ level: 'silent' });

// Baileys deletes contextInfo from whatever object is handed to
// sendMessage({ quoted }) -- it strips "redundant properties" from the quoted
// message, and its protobuf create() keeps the same nested content object, so
// the delete lands on OUR inbound message. That is what made ".ملصق" announce a
// conversion and then claim the reply carried no picture: the announcement was
// itself a quoted reply, and it wiped the quote before the download read it.
// Every quote therefore goes out as a copy with fresh content objects.
export function quoteCopy(message) {
  if (!message || typeof message !== 'object') return message;
  const copy = { ...message };
  if (message.key && typeof message.key === 'object') copy.key = { ...message.key };
  if (message.message && typeof message.message === 'object') {
    copy.message = {};
    for (const [type, value] of Object.entries(message.message)) {
      copy.message[type] = value && typeof value === 'object' ? { ...value } : value;
    }
  }
  return copy;
}

function quoteOption(quoted) {
  return quoted ? { quoted: quoteCopy(quoted) } : undefined;
}

export function createBaileysBot({
  config,
  onIncoming,
  onGroupParticipants = async () => {},
  onQr = () => {},
  onPairCode = () => {},
  onStatus = () => {},
  onCredsSaved = () => {},
  logger = console,
}) {
  let sock = null;
  let stopped = false;
  let attempt = 0;
  let reconnectTimer = null;

  async function start() {
    if (stopped) return;
    const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

    sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: BAILEYS_LOG_LEVEL }),
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false, // his phone keeps getting notifications
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      getMessage: async () => undefined,
    });

    sock.ev.on('creds.update', async () => {
      await saveCreds();
      onCredsSaved();
    });

    // The pairing-code flow starts right after the socket is created: Baileys
    // expects requestPairingCode to be called while the socket is still linking,
    // not after it has committed to the QR handshake. A short wait lets the
    // websocket open, and a couple of retries cover the moment it is not ready.
    let pairRequested = false;
    async function requestPairCode() {
      if (pairRequested) return;
      pairRequested = true;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await new Promise((r) => setTimeout(r, 1200 + attempt * 1500));
          const code = await sock.requestPairingCode(config.pairPhone);
          onPairCode(code);
          logger.log(`pairing code: ${code}`);
          return;
        } catch (err) {
          logger.error(`pairing code attempt ${attempt + 1} failed: ${err.message}`);
        }
      }
    }

    if (config.pairPhone && !state.creds.registered) {
      requestPairCode();
    }

    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr && config.pairPhone && !state.creds.registered) {
        requestPairCode();
      } else if (qr) {
        onQr(qr);
      }
      if (connection === 'open') {
        attempt = 0;
        onQr(null);
        onStatus({ state: 'open' });
        logger.log('connected to WhatsApp');
      }
      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        onStatus({ state: 'close', statusCode, loggedOut });

        if (loggedOut) {
          logger.error('session was logged out; a new pairing is required');
          return;
        }

        // 440 (conflict, replaced) means another instance of this session took
        // over, usually the new container during a deploy. Reconnecting here
        // makes the two fight over one identity and corrupts the keys, so stop.
        if (statusCode === 440) {
          logger.error('this session was replaced by another instance; not reconnecting');
          return;
        }
        if (stopped) return;

        // 515 (restartRequired) arrives right after a pairing code is accepted;
        // the socket has to come straight back, so do not back off for it.
        if (statusCode === DisconnectReason.restartRequired) {
          logger.log('restart required after pairing; reconnecting now');
          clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => {
            start().catch((err) => logger.error(`reconnect failed: ${err.message}`));
          }, 50);
          if (typeof reconnectTimer.unref === 'function') reconnectTimer.unref();
          return;
        }

        attempt += 1;
        const delay = Math.min(30000, 2000 * attempt);
        logger.warn(`connection closed (${statusCode || 'unknown'}), reconnecting in ${delay}ms`);
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          start().catch((err) => logger.error(`reconnect failed: ${err.message}`));
        }, delay);
        if (typeof reconnectTimer.unref === 'function') reconnectTimer.unref();
      }
    });

    // Welcome and goodbye. The event carries ids only, so the group name and
    // photo are fetched here; both are best effort and never block the message.
    const groupCache = new Map();
    // Names seen in chats, so a welcome can say a person's name instead of their
    // number. The participants event itself carries ids only.
    const nameCache = new Map();
    async function groupInfo(groupId) {
      const cached = groupCache.get(groupId);
      if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.value;
      const value = { subject: '', photoUrl: '' };
      try {
        const metadata = await sock.groupMetadata(groupId);
        value.subject = metadata?.subject || '';
      } catch (err) {
        logger.warn(`group metadata failed for ${groupId}: ${err.message}`);
      }
      try {
        value.photoUrl = (await sock.profilePictureUrl(groupId, 'image')) || '';
      } catch {
        // no photo, or not allowed to see it
      }
      groupCache.set(groupId, { value, at: Date.now() });
      return value;
    }

    sock.ev.on('group-participants.update', async (update) => {
      try {
        const { id: groupId, participants = [], action } = update || {};
        if (!groupId) return;
        const selfId = (sock.user?.id || '').split(':')[0].split('@')[0];
        const all = participants
          .map((participant) => (typeof participant === 'string' ? participant : participant?.id))
          .filter(Boolean)
          .map((jid) => String(jid));
        const jids = all.filter((jid) => !selfId || !jid.startsWith(selfId));
        // Two short lines so a log read can tell "no event arrived" from
        // "event arrived and was skipped". No jid, no number, no group id.
        logger.log(`group participants: ${action} ${jids.length} of ${all.length}`);
        if (!jids.length) {
          // Our own join: nothing to greet, but the group's switch is reset to on
          // so a fresh group greets the people who join it later.
          logger.log(`group participants: own join ignored (${action})`);
          if (action === 'add') {
            const info = await groupInfo(groupId);
            await onGroupParticipants({ groupId, action: 'self', participants: [], subject: info.subject });
          }
          return;
        }
        // No profile photo is fetched for a member. A WhatsApp photo can be
        // restricted to contacts, so the bot seeing one does not mean the group
        // can, and a repost would outlive the member's own setting.
        const people = participants
          .map((participant) => (typeof participant === 'string' ? { id: participant } : participant || {}))
          .map((participant) => {
            const jid = String(participant.id || '');
            if (!jid) return null;
            if (selfId && jid.startsWith(selfId)) return null;
            // A member who joins through an invite link can arrive as a lid. The
            // lid is not a phone number, and a mention built from one produces a
            // message WhatsApp accepts and then drops, so carry the phone jid
            // alongside it when WhatsApp gave us one.
            const alt = String(participant.phoneNumber || participant.pn || participant.participantAlt || '');
            return {
              jid,
              jidType: jid.endsWith('@lid') ? 'lid' : 'pn',
              mentionJid: alt && !alt.endsWith('@lid') ? alt : '',
              name:
                nameCache.get(String(jid).split('@')[0]) ||
                String(jid).split('@')[0].replace(/^\+/, ''),
            };
          })
          .filter(Boolean);
        const types = people.map((person) => (person.jidType === 'lid' && !person.mentionJid ? 'lid-only' : person.jidType));
        if (types.length) logger.log(`group participants: jid types ${types.join(',')}`);
        // A lid is not a phone number. Group metadata is where WhatsApp keeps
        // the phone jid for each member, so resolve through it before building
        // any mention; the given id stays the fallback, which is what worked.
        const metadata = await groupMetadata(groupId).catch(() => null);
        const phoneByJid = new Map();
        for (const entry of metadata?.participants || []) {
          const phone = String(entry.phoneNumber || entry.jid || '');
          if (!phone || phone.endsWith('@lid')) continue;
          if (entry.id) phoneByJid.set(String(entry.id), phone);
          if (entry.lid) phoneByJid.set(String(entry.lid), phone);
        }
        for (const person of people) {
          if (!person.mentionJid && phoneByJid.has(person.jid)) {
            person.mentionJid = phoneByJid.get(person.jid);
          }
        }
        const resolved = people.filter((person) => person.mentionJid).length;
        if (people.length) logger.log(`group participants: phone jid resolved for ${resolved} of ${people.length}`);
        const info = await groupInfo(groupId);
        await onGroupParticipants({
          groupId,
          action,
          participants: people,
          subject: info.subject,
          photoUrl: info.photoUrl,
        });
      } catch (err) {
        logger.warn(`group participants handling failed: ${err.message}`);
      }
    });

    // Everything this bot sends comes back through messages.upsert as fromMe.
    // Remember the id and the text of each send so a reply in the self-chat can
    // never be read back as a new command. This is the loop guard.
    const ownSends = new Map();
    const OWN_SEND_LIMIT = 500;
    const ownRecent = [];
    const OWN_PER_MINUTE = 6;
    const rawSendMessage = sock.sendMessage.bind(sock);
    sock.sendMessage = async (jid, content, options) => {
      const sent = await rawSendMessage(jid, content, options);
      const id = sent?.key?.id;
      if (id) {
        const text = typeof content?.text === 'string'
          ? content.text
          : (typeof content?.caption === 'string' ? content.caption : '');
        ownSends.set(id, { text, at: Date.now() });
        if (ownSends.size > OWN_SEND_LIMIT) {
          ownSends.delete(ownSends.keys().next().value);
        }
      }
      return sent;
    };

    // One inbound message can be delivered more than once. Without this, a
    // command runs twice and the second copy answers as if nothing was attached.
    const seenMessages = new Map();
    const SEEN_LIMIT = 500;
    const STALE_INBOUND_MS = 90 * 1000;
    function alreadyHandled(message) {
      const id = message?.key?.id;
      if (!id) return false;
      if (seenMessages.has(id)) {
        logger.log(`duplicate dropped id=${id}`);
        return true;
      }
      seenMessages.set(id, Date.now());
      if (seenMessages.size > SEEN_LIMIT) {
        const oldest = seenMessages.keys().next().value;
        seenMessages.delete(oldest);
      }
      return false;
    }

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const message of messages) {
        if (!message?.message) continue;
        const chatId = message.key?.remoteJid;
        // Commands typed on the bot's own phone, in the chat with itself, arrive
        // with fromMe set. They are allowed there and nowhere else, and never
        // when the message is an echo of something this process just sent.
        const selfChat = isSelfChat(chatId, sock.user?.id);
        if (message.key?.fromMe) {
          // From this account: the owner typing on the bot's phone, or one of our
          // own sends coming back. Never our own echo, and never more than a
          // handful a minute, which is the loop backstop. Groups included: his
          // commands have to work where he writes them.
          if (isIgnoredChat(chatId)) continue;
          const ownId = message.key?.id;
          const ownText = extractText(message.message) || extractImageCaption(message.message) || '';
          if (isOwnEcho({ id: ownId, text: ownText }, ownSends)) {
            logger.log(`fromMe: dropped our own reply echo id=${ownId}`);
            continue;
          }
          const now = Date.now();
          while (ownRecent.length && now - ownRecent[0] > 60000) ownRecent.shift();
          if (ownRecent.length >= OWN_PER_MINUTE) {
            logger.log(`fromMe: rate capped, dropped id=${ownId} in=${ownRecent.length}/min`);
            continue;
          }
          ownRecent.push(now);
          const maskedChat = String(chatId || '').replace(/[^\d]/g, '').replace(/^(\d{4})\d+(\d{4})$/, '$1***$2');
          const chatKind = isGroupChat(chatId) ? 'group' : 'dm';
          // Never the words: only that it happened, the shape and how long it was.
          logger.log(
            `fromMe: inbound ${chatKind} chat=${maskedChat} self=${selfChat ? 1 : 0} shape=${messageShape(message.message)} chars=${ownText.trim().length} dot=${ownText.trim().startsWith('.') ? 1 : 0}`,
          );
        }
        if (alreadyHandled(message)) continue;
        if (isIgnoredChat(chatId)) continue;
        // Anything older than this is history being replayed, not a command
        // typed now. Ninety seconds still covers a cold start on a free plan.
        const ageMs = Date.now() - Number(message.messageTimestamp || 0) * 1000;
        if (ageMs > STALE_INBOUND_MS) {
          logger.log(`stale inbound dropped id=${message.key?.id} age=${Math.round(ageMs / 1000)}s`);
          continue;
        }

        // A tap on a button or a list row carries no text, only an id.
        const response = getInteractiveResponse(message);
        const interactiveId = response?.id || '';
        const typed = extractText(message.message);
        const caption = extractImageCaption(message.message);
        const text = typed || response?.text || response?.title || caption;
        // A photo with no caption carries no command, but it does have to reach
        // the handler: it is the last picture ".ملصق" can fall back to. The
        // handler drops it after caching it.
        if (!text && !interactiveId && !mediaTypeOf(message)) continue;

        const senderKey = String(message.key.participant || chatId).split('@')[0];
        if (message.pushName && senderKey) nameCache.set(senderKey, message.pushName);

        const mentions = mentionInfo(message, sock.user?.id);
        onIncoming({
          chatId,
          mentionedBot: mentions.mentionedBot,
          repliedToBot: mentions.repliedToBot,
          senderId: message.key.participant || chatId,
          isGroup: isGroupChat(chatId),
          text,
          interactiveId,
          fromCaption: Boolean(caption) && !typed,
          quoted: message,
          senderName: message.pushName || '',
          fromMe: Boolean(message.key?.fromMe),
          selfChat,
        });
      }
    });

    return sock;
  }

  function stop() {
    stopped = true;
    clearTimeout(reconnectTimer);
    try {
      sock?.end(undefined);
    } catch {
      // already closed
    }
  }

  // Restarts the connection from a clean socket. Used when a pairing code has
  // to be requested and the current socket is already closed.
  async function restart() {
    stopped = false;
    clearTimeout(reconnectTimer);
    try {
      sock?.end(undefined);
    } catch {
      // already closed
    }
    sock = null;
    return start();
  }

  // On-demand request, used by the /pair endpoint when the automatic request
  // at first-qr did not produce a code (for example when PAIR_PHONE was missing
  // from the environment at boot). The number comes from the caller.
  async function requestPairingCode(phone) {
    const s = sock;
    if (!s) throw new Error('no socket yet');
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) throw new Error('no phone number');
    const code = await s.requestPairingCode(digits);
    onPairCode(code);
    logger.log(`pairing code (on demand): ${code}`);
    return code;
  }

  return { start, stop, restart, getSocket: () => sock, requestPairingCode };
}

// Sends through the live socket. Everything the handler does goes through here,
// and every call is a reply in an existing chat.
export function createResponder({ getSocket, logger = console }) {
  // The id of the last message WhatsApp accepted, so a self test can prove a send
  // really landed instead of being dropped.
  let lastSentId = null;
  async function sendText(chatId, body, quoted) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    return sock.sendMessage(chatId, { text: body }, quoteOption(quoted));
  }

  async function sendImage({ chatId, imagePath, caption, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const { createReadStream } = await import('node:fs');
    const sent = await sock.sendMessage(
      chatId,
      { image: { stream: createReadStream(imagePath) }, caption },
      quoteOption(quoted),
    );
    lastSentId = sent?.key?.id || null;
    return sent;
  }

  async function sendImageBuffer({ chatId, buffer, caption, mimetype, width, height, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const content = { image: buffer, caption };
    if (mimetype) content.mimetype = mimetype;
    // Without the real size WhatsApp shows a square crop instead of the picture.
    if (width && height) {
      content.width = width;
      content.height = height;
    }
    return sock.sendMessage(chatId, content, quoteOption(quoted));
  }

  // Does this message carry a picture (or video/sticker/document) worth
  // converting? Answered before anything is said in the chat.
  function hasMedia(message) {
    if (isEphemeral(message)) return false;
    return Boolean(mediaTypeOf(message));
  }

  function isEphemeralMedia(message) {
    return isEphemeral(message);
  }

  function describeMedia(message) {
    return `${messageShape(message)} ${structureOf(message)}`;
  }

  async function sendImageUrl({ chatId, url, caption, quoted, mentions }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const content = { image: { url }, caption };
    if (Array.isArray(mentions) && mentions.length) content.mentions = mentions;
    return sock.sendMessage(chatId, content, quoteOption(quoted));
  }

  // A voice note: opus in ogg, marked as a push-to-talk clip so WhatsApp shows
  // the waveform and plays it inline instead of a file attachment.
  async function sendVoice({ chatId, buffer, mimetype = 'audio/ogg; codecs=opus', quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    await sock.sendMessage(chatId, { audio: buffer, mimetype, ptt: true }, quoteOption(quoted));
  }

  // A song, not a voice note: ptt false so it arrives as a playable audio file.
  async function sendAudio({ chatId, buffer, mimetype = 'audio/mpeg', seconds = null, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const sent = await sock.sendMessage(
      chatId,
      { audio: buffer, mimetype, ptt: false, ...(seconds ? { seconds } : {}) },
      quoteOption(quoted),
    );
    lastSentId = sent?.key?.id || null;
    return sent;
  }

  async function sendVideoBuffer({ chatId, buffer, mimetype = 'video/mp4', caption, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const sent = await sock.sendMessage(chatId, { video: buffer, mimetype, caption }, quoteOption(quoted));
    lastSentId = sent?.key?.id || null;
    return sent;
  }

  async function sendVideo({ chatId, videoPath, caption, seconds = null, mimetype = null, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const { createReadStream } = await import('node:fs');
    const sent = await sock.sendMessage(
      chatId,
      {
        video: { stream: createReadStream(videoPath) },
        caption,
        ...(seconds ? { seconds } : {}),
        ...(mimetype ? { mimetype } : {}),
      },
      quoteOption(quoted),
    );
    // The menu video's id is what proves it was delivered, so keep it like the
    // image and interactive senders do.
    lastSentId = sent?.key?.id || null;
    return sent;
  }

  // Buttons and lists. Returns the sent message so a caller can check that
  // WhatsApp actually gave it an id instead of dropping it.
  async function sendInteractive({ chatId, content, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const sent = await sock.sendMessage(chatId, content, quoteOption(quoted));
    lastSentId = sent?.key?.id || null;
    return sent;
  }

  async function sendSticker({ chatId, sticker, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    return sock.sendMessage(chatId, { sticker }, quoteOption(quoted));
  }

  // A voice sticker: Baileys has no helper for this, so the sticker and the audio
  // are prepared as two media messages and the audio is attached to the sticker
  // before the whole thing is relayed. Whether WhatsApp plays it is the open
  // question; the caller logs what happened either way.
  async function sendVoiceSticker({ chatId, sticker, audio, mimetype = 'audio/ogg; codecs=opus', seconds = 3, animated = false, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const { prepareWAMessageMedia } = await import('baileys');
    const upload = sock.waUploadToServer;
    const stickerMedia = await prepareWAMessageMedia({ sticker }, { upload });
    const audioMedia = await prepareWAMessageMedia(
      { audio, mimetype, ptt: true, seconds },
      { upload },
    );
    const message = {
      stickerMessage: {
        ...stickerMedia.stickerMessage,
        // The clients decide whether to move based on this flag, so it has to
        // match the webp we actually built.
        isAnimated: Boolean(animated),
        audioMessage: audioMedia.audioMessage,
      },
    };
    return sock.relayMessage(chatId, message, { messageId: undefined, additionalNodes: quoted ? undefined : undefined });
  }

  async function sendMention({ chatId, text, mentions, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    return sock.sendMessage(chatId, { text, mentions }, quoteOption(quoted));
  }

  // The developer card: his own number as a contact, his profile picture, and
  // the clip he chose, in that order. Three messages because WhatsApp will not
  // carry a contact card and a photo and audio in one.
  async function sendDeveloper({ chatId, songPath, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const selfId = String(sock.user?.id || '');
    const number = selfId.split(':')[0].split('@')[0];
    if (!number) throw new Error('no own number');

    const name = 'KIN TON';
    const vcard = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${name}`,
      `N:${name};;;;`,
      `TEL;type=CELL;type=VOICE;waid=${number}:+${number}`,
      'END:VCARD',
    ].join('\n');

    const sent = [];
    sent.push(
      await sock.sendMessage(
        chatId,
        { contacts: { displayName: name, contacts: [{ vcard }] } },
        quoteOption(quoted),
      ),
    );

    try {
      const photo = await sock.profilePictureUrl(`${number}@s.whatsapp.net`, 'image');
      if (photo) {
        sent.push(
          await sock.sendMessage(
            chatId,
            { image: { url: photo }, caption: 'KIN TON' },
            quoteOption(quoted),
          ),
        );
      }
    } catch {
      // no public photo: the contact card and the audio still go out
    }

    if (songPath) {
      const { createReadStream } = await import('node:fs');
      sent.push(
        await sock.sendMessage(
          chatId,
          { audio: { stream: createReadStream(songPath) }, mimetype: 'audio/mp4', ptt: false },
          quoteOption(quoted),
        ),
      );
    }
    return sent;
  }

  // The download target for the media a command points at, resolved while the
  // inbound message still has its quote. Callers snapshot this before replying,
  // because a quoted reply mutates the message it quotes.
  function mediaTarget(message) {
    const target = resolveMediaMessage(message)?.target;
    if (!target) return null;
    // A copy even when the picture is the message itself: the download path can
    // rewrite the media it fetched, and the inbound message must not change
    // under anything else that still holds it.
    const content = {};
    for (const [type, value] of Object.entries(target.message || {})) {
      content[type] = value && typeof value === 'object' ? { ...value } : value;
    }
    return { key: { ...target.key }, message: content };
  }

  // Pulls the image (or video, sticker, document) out of the message a command
  // replied to, so ".ملصق" can convert it.
  async function downloadMedia(message) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const resolved = resolveMediaMessage(message);
    if (!resolved) return null;
    const { downloadMediaMessage } = await import('baileys');
    return downloadMediaMessage(resolved.target, 'buffer', {}, {
      logger: quietLogger,
      reuploadRequest: sock.updateMediaMessage,
    });
  }

  async function groupMetadata(chatId) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    return sock.groupMetadata(chatId);
  }

  async function groupAdmins(chatId) {
    const metadata = await groupMetadata(chatId);
    return (metadata?.participants || [])
      .filter((participant) => participant.admin)
      .map((participant) => participant.id);
  }

  function bareId(jid) {
    return String(jid || '').split('@')[0].split(':')[0];
  }

  async function isAdmin(chatId, jid) {
    try {
      const admins = await groupAdmins(chatId);
      return admins.some((admin) => bareId(admin) === bareId(jid));
    } catch {
      return false;
    }
  }

  async function isBotAdmin(chatId) {
    const sock = getSocket();
    if (!sock?.user?.id) return false;
    return isAdmin(chatId, sock.user.id);
  }

  async function setGroupAnnouncement(chatId, locked) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    return sock.groupSettingUpdate(chatId, locked ? 'announcement' : 'not_announcement');
  }

  async function sendFile({ chatId, filePath, delivery, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const { createReadStream } = await import('node:fs');
    const stream = createReadStream(filePath);

    const content =
      delivery.kind === 'video'
        ? { video: { stream }, mimetype: delivery.mimeType, caption: '' }
        : {
            document: { stream },
            mimetype: delivery.mimeType,
            fileName: delivery.fileName,
            caption: delivery.caption || '',
          };

    return sock.sendMessage(chatId, content, quoteOption(quoted));
  }

  return {
    lastSentId: () => lastSentId,
    sendText,
    sendInteractive,
    sendImage,
    sendImageBuffer,
    hasMedia,
    mediaTarget,
    isEphemeralMedia,
    describeMedia,
    sendImageUrl,
    sendSticker,
    sendVoiceSticker,
    sendDeveloper,
    sendMention,
    sendVideo,
    sendVideoBuffer,
    sendVoice,
    sendAudio,
    sendFile,
    downloadMedia,
    groupAdmins,
    isAdmin,
    isBotAdmin,
    setGroupAnnouncement,
  };
}
