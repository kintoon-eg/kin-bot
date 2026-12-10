// All the message logic for the linked-device build, independent of Baileys so
// it can be tested without a WhatsApp connection.
//
// Rules this file enforces:
// - never post anywhere unprompted: every send is a reply in the chat that asked
// - in a group, only the explicit ".تحميل" command counts; a pasted link is just a link
// - a hard per-user limit, because a fifty-person group can otherwise get the number killed
// - one download at a time per chat

import { existsSync } from 'node:fs';
import { COMMANDS, parseCommand } from './commands.js';
import { buildMenu, MENU_CAPTION_LIMIT } from './menu.js';
import { decideDelivery } from './downloader.js';
import { messageForError } from './errors.js';
import * as M from './messages.js';

export function createHandler({
  config,
  responder,
  downloader,
  limiter,
  logger = console,
  startedAt = Date.now(),
  commands = COMMANDS,
  nameResolver = async () => '',
}) {
  const busy = new Set();
  const menuMedia =
    config.menuMediaPath && existsSync(config.menuMediaPath) ? config.menuMediaPath : null;
  const menuMediaIsVideo = Boolean(menuMedia) && /\.(mp4|3gp|mov|m4v)$/i.test(menuMedia);
  const limits = {
    videoBytes: config.videoBytes,
    documentBytes: config.documentBytes,
  };

  async function reply(chatId, body, quoted) {
    try {
      await responder.sendText(chatId, body, quoted);
    } catch (err) {
      logger.warn(`reply to ${chatId} failed: ${err.message}`);
    }
  }

  async function runDownload({ chatId, url, quoted }) {
    if (busy.has(chatId)) {
      await reply(chatId, M.busy(), quoted);
      return;
    }
    busy.add(chatId);
    let cleanup = null;
    try {
      await reply(chatId, M.acknowledge(), quoted);
      const result = await downloader.download(url);
      cleanup = result.cleanup;
      const delivery =
        result.delivery || decideDelivery(result.filePath, result.sizeBytes, limits);

      if (delivery.kind === 'too_large') {
        await reply(chatId, M.tooLarge(Math.floor(limits.videoBytes / (1024 * 1024))), quoted);
        return;
      }
      if (delivery.kind === 'wrong_format') {
        await reply(chatId, M.formatUnsupported(), quoted);
        return;
      }
      await responder.sendFile({
        chatId,
        filePath: result.filePath,
        delivery,
        quoted,
      });
    } catch (err) {
      logger.warn(`download failed in ${chatId}: ${err.message}`);
      await reply(chatId, messageForError(err), quoted);
    } finally {
      busy.delete(chatId);
      if (cleanup) await cleanup();
    }
  }

  async function sendMenu({ chatId, isGroup, quoted, senderName }) {
    const name = await Promise.resolve(nameResolver({ chatId, isGroup, senderName })).catch(() => '');
    const menu = buildMenu({
      commands,
      uptimeMs: Date.now() - startedAt,
      recipientName: name,
      isGroup,
    });

    // One message only: image plus caption. If the layout outgrows a caption,
    // the text still goes out whole rather than being cut.
    if (menu.length > MENU_CAPTION_LIMIT) {
      logger.warn(
        `menu is ${menu.length} characters, over the ${MENU_CAPTION_LIMIT} caption limit: sending text only`,
      );
      await reply(chatId, menu, quoted);
      return;
    }
    if (!menuMedia) {
      await reply(chatId, menu, quoted);
      return;
    }
    try {
      if (menuMediaIsVideo) {
        await responder.sendVideo({ chatId, videoPath: menuMedia, caption: menu, quoted });
      } else {
        await responder.sendImage({ chatId, imagePath: menuMedia, caption: menu, quoted });
      }
    } catch (err) {
      logger.warn(`menu media failed, falling back to text: ${err.message}`);
      await reply(chatId, menu, quoted);
    }
  }

  return async function handleIncoming(message) {
    const { chatId, senderId, isGroup, text, quoted, fromMe } = message;
    if (fromMe) return;

    if (isGroup) {
      if (config.allowedGroups?.length && !config.allowedGroups.includes(chatId)) return;
    } else if (config.allowedNumbers?.length) {
      const digits = String(senderId).replace(/[^\d]/g, '');
      if (!config.allowedNumbers.includes(digits)) return;
    }

    const command = parseCommand(text);
    if (command.type === 'empty') return;

    if (command.type === 'help') {
      await sendMenu({ chatId, isGroup, quoted, senderName: message.senderName });
      return;
    }
    if (command.type === 'download_missing_url') {
      await reply(chatId, M.missingUrl(), quoted);
      return;
    }
    if (command.type === 'unknown') {
      // In a group, unparsed chatter is not our business.
      if (!isGroup) await reply(chatId, M.unknown(), quoted);
      return;
    }

    if (command.type !== 'download') return;
    if (isGroup && !command.explicit) return;

    const verdict = limiter.take(senderId);
    if (!verdict.allowed) {
      if (limiter.shouldNotify(senderId)) {
        await reply(chatId, verdict.reason === 'daily' ? M.dailyLimit() : M.rateLimited(), quoted);
      }
      return;
    }

    await runDownload({ chatId, url: command.url, quoted });
  };
}
