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
import { pickRound } from './characters.js';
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
  characters = [],
  scoreStore = { get: async () => 0, add: async () => null },
  guess = { durationMs: 60000, attempts: 2 },
  groupSettings = { welcomeEnabled: async () => true, setWelcome: async () => false },
}) {
  // One live game per chat, keyed by chat id. The timer sends the reveal when
  // nobody answers in time.
  const games = new Map();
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

  function clearGame(chatId) {
    const game = games.get(chatId);
    if (game?.timer) clearTimeout(game.timer);
    games.delete(chatId);
  }

  async function startGame({ chatId, quoted }) {
    if (games.has(chatId)) {
      await reply(chatId, M.guessBusy(), quoted);
      return;
    }
    if (!characters.length) {
      logger.warn('the character pool is empty: .احزر cannot start');
      await reply(chatId, M.gameImageFailed(), quoted);
      return;
    }

    const round = pickRound(characters);
    const game = {
      round,
      attemptsLeft: guess.attempts,
      timer: null,
      startedAt: Date.now(),
    };
    games.set(chatId, game);

    try {
      await responder.sendImage({
        chatId,
        imagePath: round.character.path,
        caption: M.guessQuestion({
          options: round.options,
          seconds: Math.round(guess.durationMs / 1000),
          attempts: guess.attempts,
        }),
        quoted,
      });
    } catch (err) {
      logger.warn(`guess image failed in ${chatId}: ${err.message}`);
      clearGame(chatId);
      await reply(chatId, M.gameImageFailed(), quoted);
      return;
    }

    game.timer = setTimeout(() => {
      const live = games.get(chatId);
      if (live !== game) return;
      clearGame(chatId);
      reply(
        chatId,
        M.guessTimeout({ name: round.character.name, anime: round.character.anime }),
      ).catch(() => {});
    }, guess.durationMs);
    if (typeof game.timer.unref === 'function') game.timer.unref();
  }

  async function answerGame({ chatId, senderId, choice, quoted }) {
    const game = games.get(chatId);
    if (!game) return false;
    const { character } = game.round;

    if (choice === game.round.answerIndex + 1) {
      clearGame(chatId);
      const total = await scoreStore.add(senderId, 1);
      await reply(
        chatId,
        M.guessCorrect({ name: character.name, anime: character.anime, points: 1, total }),
        quoted,
      );
      return true;
    }

    game.attemptsLeft -= 1;
    if (game.attemptsLeft <= 0) {
      clearGame(chatId);
      await reply(chatId, M.guessReveal({ name: character.name, anime: character.anime }), quoted);
      return true;
    }
    await reply(chatId, M.guessWrong({ attemptsLeft: game.attemptsLeft }), quoted);
    return true;
  }

  async function handleGroupParticipants({
    groupId,
    action,
    participants = [],
    subject = '',
    photoUrl = '',
  }) {
    if (action !== 'add' && action !== 'remove') return;
    if (!groupId || !participants.length) return;

    const enabled = await groupSettings.welcomeEnabled(groupId);
    if (!enabled) return;

    const names = participants
      .map((participant) => String(participant.name || participant.jid || '').trim())
      .filter(Boolean)
      .join(' و ');
    if (!names) return;

    const group = subject || 'الجروب';
    const body =
      action === 'add' ? M.groupWelcome({ name: names, group }) : M.groupGoodbye({ name: names, group });

    if (photoUrl) {
      try {
        await responder.sendImageUrl({ chatId: groupId, url: photoUrl, caption: body });
        return;
      } catch (err) {
        logger.warn(`welcome image failed in ${groupId}: ${err.message}`);
      }
    }
    await reply(groupId, body);
  }

  async function handleIncoming(message) {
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
    if (command.type === 'welcome') {
      if (!isGroup) {
        await reply(chatId, M.welcomeOnlyGroups(), quoted);
        return;
      }
      if (command.action === 'status') {
        const enabled = await groupSettings.welcomeEnabled(chatId);
        await reply(chatId, M.welcomeStatus({ enabled }), quoted);
        return;
      }
      const wantOn = command.action === 'on';
      const saved = await groupSettings.setWelcome(chatId, wantOn);
      if (!saved) {
        await reply(chatId, M.scoreNotSaved(), quoted);
        return;
      }
      await reply(chatId, wantOn ? M.welcomeOn() : M.welcomeOff(), quoted);
      return;
    }

    if (command.type === 'guess') {
      await startGame({ chatId, quoted });
      return;
    }
    if (command.type === 'score') {
      const points = await scoreStore.get(senderId);
      await reply(chatId, M.scoreLine({ points }), quoted);
      return;
    }
    if (command.type === 'answer' || command.type === 'answer_missing') {
      const live = games.has(chatId);
      if (!live) {
        // A stray number in a chat with no game is not worth an answer.
        if (command.type === 'answer_missing' || !command.bare) {
          await reply(chatId, M.guessNoGame(), quoted);
        }
        return;
      }
      if (command.type === 'answer_missing') {
        await reply(chatId, M.guessNeedNumber(), quoted);
        return;
      }
      await answerGame({ chatId, senderId, choice: command.choice, quoted });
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
  }

  handleIncoming.groupParticipants = handleGroupParticipants;
  return handleIncoming;
}
