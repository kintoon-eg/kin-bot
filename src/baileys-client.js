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
  isGroupChat,
  isIgnoredChat,
  mediaTypeOf,
  messageShape,
  structureOf,
  isEphemeral,
  resolveMediaMessage,
} from './message-text.js';

const BAILEYS_LOG_LEVEL = process.env.BAILEYS_LOG_LEVEL || 'warn';
const quietLogger = pino({ level: 'silent' });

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
        const people = participants
          .map((participant) => (typeof participant === 'string' ? participant : participant?.id))
          .filter(Boolean)
          .map((jid) => String(jid))
          .filter((jid) => !selfId || !jid.startsWith(selfId))
          .map((jid) => ({
            jid,
            name:
              nameCache.get(String(jid).split('@')[0]) ||
              String(jid).split('@')[0].replace(/^\+/, ''),
          }));
        if (!people.length) return;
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

    // One inbound message can be delivered more than once. Without this, a
    // command runs twice and the second copy answers as if nothing was attached.
    const seenMessages = new Map();
    const SEEN_LIMIT = 500;
    function alreadyHandled(message) {
      const id = message?.key?.id;
      if (!id) return false;
      if (seenMessages.has(id)) return true;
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
        if (message.key?.fromMe) continue;
        if (alreadyHandled(message)) continue;
        const chatId = message.key?.remoteJid;
        if (isIgnoredChat(chatId)) continue;

        // A tap on a button or a list row carries no text, only an id.
        const response = getInteractiveResponse(message);
        const interactiveId = response?.id || '';
        const typed = extractText(message.message);
        const caption = extractImageCaption(message.message);
        const text = typed || response?.text || response?.title || caption;
        if (!text && !interactiveId) continue;

        const senderKey = String(message.key.participant || chatId).split('@')[0];
        if (message.pushName && senderKey) nameCache.set(senderKey, message.pushName);

        onIncoming({
          chatId,
          senderId: message.key.participant || chatId,
          isGroup: isGroupChat(chatId),
          text,
          interactiveId,
          fromCaption: Boolean(caption) && !typed,
          quoted: message,
          senderName: message.pushName || '',
          fromMe: Boolean(message.key?.fromMe),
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
    return sock.sendMessage(chatId, { text: body }, quoted ? { quoted } : undefined);
  }

  async function sendImage({ chatId, imagePath, caption, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const { createReadStream } = await import('node:fs');
    const sent = await sock.sendMessage(
      chatId,
      { image: { stream: createReadStream(imagePath) }, caption },
      quoted ? { quoted } : undefined,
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
    return sock.sendMessage(chatId, content, quoted ? { quoted } : undefined);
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

  async function sendImageUrl({ chatId, url, caption, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    return sock.sendMessage(
      chatId,
      { image: { url }, caption },
      quoted ? { quoted } : undefined,
    );
  }

  async function sendVideo({ chatId, videoPath, caption, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const { createReadStream } = await import('node:fs');
    return sock.sendMessage(
      chatId,
      { video: { stream: createReadStream(videoPath) }, caption },
      quoted ? { quoted } : undefined,
    );
  }

  // Buttons and lists. Returns the sent message so a caller can check that
  // WhatsApp actually gave it an id instead of dropping it.
  async function sendInteractive({ chatId, content, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    const sent = await sock.sendMessage(chatId, content, quoted ? { quoted } : undefined);
    lastSentId = sent?.key?.id || null;
    return sent;
  }

  async function sendSticker({ chatId, sticker, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    return sock.sendMessage(chatId, { sticker }, quoted ? { quoted } : undefined);
  }

  async function sendMention({ chatId, text, mentions, quoted }) {
    const sock = getSocket();
    if (!sock) throw new Error('not connected');
    return sock.sendMessage(chatId, { text, mentions }, quoted ? { quoted } : undefined);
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
        quoted ? { quoted } : undefined,
      ),
    );

    try {
      const photo = await sock.profilePictureUrl(`${number}@s.whatsapp.net`, 'image');
      if (photo) {
        sent.push(
          await sock.sendMessage(
            chatId,
            { image: { url: photo }, caption: 'KIN TON' },
            quoted ? { quoted } : undefined,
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
          quoted ? { quoted } : undefined,
        ),
      );
    }
    return sent;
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
            caption: '',
          };

    return sock.sendMessage(chatId, content, quoted ? { quoted } : undefined);
  }

  return {
    lastSentId: () => lastSentId,
    sendText,
    sendInteractive,
    sendImage,
    sendImageBuffer,
    hasMedia,
    isEphemeralMedia,
    describeMedia,
    sendImageUrl,
    sendSticker,
    sendDeveloper,
    sendMention,
    sendVideo,
    sendFile,
    downloadMedia,
    groupAdmins,
    isAdmin,
    isBotAdmin,
    setGroupAnnouncement,
  };
}
