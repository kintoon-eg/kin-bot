// All the message logic for the linked-device build, independent of Baileys so
// it can be tested without a WhatsApp connection.
//
// Rules this file enforces:
// - never post anywhere unprompted: every send is a reply in the chat that asked
// - in a group, only the explicit ".تحميل" command counts; a pasted link is just a link
// - a hard per-user limit, because a fifty-person group can otherwise get the number killed
// - one download at a time per chat

import { existsSync } from 'node:fs';
import { COMMANDS, COMMAND_TRIGGERS, SECTIONS, parseCommand } from './commands.js';
import { buildMenu, MENU_CAPTION_LIMIT, menuPlan } from './menu.js';
import { decideDelivery } from './downloader.js';
import { pickRound } from './characters.js';
import { DEFAULT_CITY, currentLocalTime, fetchTimings, nextPrayer } from './prayer.js';
import { downloadRepoZip, parseRepo } from './github-zip.js';
import { imageToSticker } from './sticker.js';
import { directMediaTypeOf, audioInfoOf, messageShape } from './message-text.js';
import { answerWithModel, createAiBudget, shouldAnswer } from './ai/reply.js';
import { LUNA_PROMPT, lunaTriggered } from './luna.js';
import { transcribeAudio, transcribeWithGroq, isAudioMime } from './ai/transcribe.js';
import { speak, speakWithGroq, DEFAULT_TTS_MODEL, DEFAULT_TTS_VOICE, GROQ_TTS_MODEL } from './ai/speech.js';
import { pcmToVoiceNote } from './voice.js';
import { BUILD } from './build.js';
import { askModel, providerFromEnv, providerChainFromEnv } from './ai/provider.js';
import { generateImage } from './image-gen.js';
import { buildBladeAddon, buildItemAddon, kindFromText, ITEM_KINDS } from './minecraft.js';
import { textDocument, writeTempDocument } from './documents.js';
import { buildGame } from './games-html.js';
import { uploadToFilebin } from './upload.js';
import { videoToVoiceSticker } from './voice-sticker.js';
import { TRACE_DAILY_LIMIT, clockOf, confidenceOf, searchScene, titleOf } from './trace.js';
import { AUDIO_MAX_SECONDS, VIDEO_MAX_SECONDS, changeSpeed } from './speed.js';
import { GREEN_HEX, cutoutKeyFromEnv, cutoutProviderFromEnv, cutoutSizeFromEnv, removeBackground } from './cutout.js';
import { MOD_CATALOG, fetchModFile, fitList, itemFromState, pageLink, splitList, stateFor, stateKey } from './mods.js';
import { MAP_CATALOG } from './map-catalog.js';
import { PLATFORM_GAPS, lookupProfile } from './social.js';
import { editCaption, editQueries, findEdits, searchConfigFromEnv } from './edits.js';
import {
  READER_CATALOG,
  chapterOf,
  createKvChapterStore,
  nextChapter,
  previousChapter,
  readProgress,
  workById,
  writeProgress,
} from './reader.js';
import { SAY_MAX_CHARS, sayArabic } from './ai/say.js';
import { fetchPinImage, findPinUrl } from './pinterest.js';
import { searchImages } from './images.js';
import { genreFor, popularByGenre, searchAnime, searchManhwa } from './anilist.js';
import { createTranslateCache, translateToArabic, translatorFromEnv } from './ai/translate.js';
import { arabicDescription, searchTermFor } from './arabic.js';
import { largerCover } from './kitsu.js';
import { guessContent, menuContent } from './interactive.js';
import { messageForError } from './errors.js';
import * as M from './messages.js';

// A world we host ourselves (the open-source IXBOB bed wars). Read it from
// assets/worlds and hand back the same shape as fetchModFile, so the pick path
// does not care whether a map came from a URL or from our own disk.
async function readWorldAsset(name) {
  try {
    const { readFile } = await import('node:fs/promises');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const here = path.dirname(fileURLToPath(import.meta.url));
    const buffer = await readFile(path.join(here, '..', 'assets', 'worlds', name));
    return { buffer, bytes: buffer.length };
  } catch (err) {
    return { error: 'asset', message: err.message };
  }
}

// The text answer walks the provider chain (Groq first when its key exists, then
// Gemini), so a spent daily quota on one is not the end of the day.
function defaultAiApi() {
  const chain = providerChainFromEnv();
  const primary = chain[0] || providerFromEnv();
  return {
    provider: primary,
    chain,
    askModel: (provider, request, options) => askModel(chain.length ? chain : provider, request, options),
    budget: createAiBudget(),
  };
}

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
  characterImages = null,
  scoreStore = { get: async () => 0, add: async () => null },
  guess = { durationMs: 60000, attempts: 2 },
  groupSettings = { welcomeEnabled: async () => true, setWelcome: async () => false },
  kv = { getValue: async () => null, setValue: async () => false },
  aiApi = defaultAiApi(),
  // Voice notes in, and (when the flag is on) voice notes back. Its own provider
  // handle so voice can be switched off without touching text chat.
  voiceApi = {
    enabled: String(process.env.VOICE_ENABLED || '1') !== '0' && providerChainFromEnv().length > 0,
    replyEnabled: String(process.env.VOICE_REPLY_ENABLED || '1') !== '0',
    provider: providerFromEnv(),
    groq: providerChainFromEnv().find((item) => item.name === 'groq') || null,
    ttsModel: process.env.AI_TTS_MODEL || DEFAULT_TTS_MODEL,
    ttsVoice: process.env.AI_TTS_VOICE || DEFAULT_TTS_VOICE,
    groqTtsModel: process.env.GROQ_TTS_MODEL || GROQ_TTS_MODEL,
    groqTtsVoice: process.env.GROQ_TTS_VOICE || 'tara',
    // VOICE_ENGINE=groq or gemini pins one; anything else uses the order above.
    engine: String(process.env.VOICE_ENGINE || 'auto').toLowerCase(),
  },
  // ".صوت" — text in, a voice note out. Its own switch so it can be turned off
  // without touching anything else.
  sayApi = {
    enabled: String(process.env.TTS_ENABLED || '1') !== '0',
    say: (args) => sayArabic(args),
  },
  prayerApi = { fetchTimings },
  githubApi = { parseRepo, downloadRepoZip },
  stickerLib = { imageToSticker },
  pinterestApi = { fetchPinImage, findPinUrl },
  imageApi = { searchImages, generateImage },
  fileApi = { textDocument, writeTempDocument, uploadToFilebin },
  featureFlags = {
    voiceSticker: String(process.env.VOICE_STICKER_ENABLED || '1') !== '0',
    anime: String(process.env.ANIME_ENABLED || '1') !== '0',
    files: String(process.env.FILE_ENABLED || '1') !== '0',
    htmlGame: String(process.env.HTML_GAME_ENABLED || '1') !== '0',
    scene: String(process.env.SCENE_ENABLED || '1') !== '0',
    speed: String(process.env.SPEED_ENABLED || '1') !== '0',
    cutout: String(process.env.CUTOUT_ENABLED || '1') !== '0',
    mods: String(process.env.MODS_ENABLED || '1') !== '0',
  },
  manhwaApi = { searchManhwa, popularByGenre, genreFor },
  animeApi = { searchAnime },
  translateApi = { translateToArabic },
  translator = translatorFromEnv(),
  translationCache = createTranslateCache(),
  arabicApi = { arabicDescription, searchTermFor },
  coverApi = { largerCover },
  sceneApi = { searchScene },
  speedApi = { changeSpeed },
  cutoutApi = { removeBackground, keyFromEnv: cutoutKeyFromEnv, providerFromEnv: cutoutProviderFromEnv, sizeFromEnv: cutoutSizeFromEnv },
  modsApi = { catalog: MOD_CATALOG, fetchFile: fetchModFile },
  mapsApi = { catalog: MAP_CATALOG },
  socialApi = { lookupProfile },
  editSearch = searchConfigFromEnv(),
  editSearchApi = { findEdits },
  readerStore = null,
}) {
  // Group state that is read on every message (mute) is cached briefly so a busy
  // group does not turn into a Redis call per line.
  const groupState = new Map();
  // One live game per chat, keyed by chat id. The timer sends the reveal when
  // nobody answers in time.
  const games = new Map();
  const busy = new Set();
  const menuMedia =
    config.menuMediaPath && existsSync(config.menuMediaPath) ? config.menuMediaPath : null;
  const menuMediaIsVideo = Boolean(menuMedia) && /\.(mp4|3gp|mov|m4v)$/i.test(menuMedia);
  // The clip Kin sent for the mods section. It goes out first, then the list,
  // the same way the commands menu sends its video before its block.
  const modsMedia =
    config.modsMediaPath && existsSync(config.modsMediaPath) ? config.modsMediaPath : null;
  // The clip is 13.148 seconds; telling WhatsApp the duration stops it guessing.
  const MODS_VIDEO_SECONDS = 13;
  const limits = {
    videoBytes: config.videoBytes,
    documentBytes: config.documentBytes,
  };

  // The photo a picture command works on: the one it replies to, or the one it
  // was written on as a caption.
  function pictureFrom(quoted, message) {
    if (directMediaTypeOf(message) === 'imageMessage') return message;
    if (quoted && responder.hasMedia(quoted) && directMediaTypeOf(quoted) === 'imageMessage') return quoted;
    return null;
  }

  async function reply(chatId, body, quoted) {
    // An empty bubble in the chat is worse than silence: if a message body ever
    // comes out empty, say so in the log instead of sending it.
    if (!String(body ?? '').trim()) {
      logger.warn('reply skipped: empty body');
      return;
    }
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
      logger.warn(`download failed in ${chatId}: ${err.code || err.message}${err.detail ? ` :: ${err.detail}` : ''}`);
      await reply(chatId, messageForError(err), quoted);
    } finally {
      busy.delete(chatId);
      if (cleanup) await cleanup();
    }
  }

  // Commands grouped the way the menu shows them, so the list reads in sections
  // instead of one long column.
  function buildSections(commands) {
    const order = ['main', 'group', 'tools'];
    return order
      .map((key) => ({
        title: SECTIONS[key],
        rows: commands
          .filter((command) => (command.section || 'main') === key)
          .map((command) => ({
            id: `cmd:${command.id}`,
            title: command.usage,
            description: command.description,
          })),
      }))
      .filter((section) => section.rows.length);
  }

  async function sendMenu({ chatId, isGroup, quoted, senderName }) {
    const name = await Promise.resolve(nameResolver({ chatId, isGroup, senderName })).catch(() => '');
    const menu = buildMenu({
      commands,
      uptimeMs: Date.now() - startedAt,
      recipientName: name,
      isGroup,
    });

    // The menu goes out as one interactive message: his video as the header and
    // the commands as a tappable list. If WhatsApp or the phone refuses that,
    // the video-plus-caption version below is the fallback.
    if (config.interactive && typeof responder.sendInteractive === 'function') {
      try {
        await responder.sendInteractive({
          chatId,
          content: menuContent({
            videoPath: menuMediaIsVideo ? menuMedia : null,
            body: menu,
            footer: 'KIN TON — دوس على الأمر أو اكتبه بنفسك.',
            sections: buildSections(commands),
          }),
          quoted,
        });
        return;
      } catch (err) {
        logger.warn(`interactive menu failed, falling back: ${err.message}`);
      }
    }

    // The KIN TON video with the block as its caption, one message. If the block
    // ever grows past the caption limit the video goes first and the block
    // follows on its own: his design is never cut. A media failure still leaves
    // the text going out.
    const plan = menuPlan({ units: menu.length, hasMedia: Boolean(menuMedia) });
    if (menuMedia) {
      try {
        const withCaption = plan === 'caption';
        if (menuMediaIsVideo) {
          await responder.sendVideo({
            chatId,
            videoPath: menuMedia,
            caption: withCaption ? menu : '',
            quoted,
          });
        } else {
          await responder.sendImage({
            chatId,
            imagePath: menuMedia,
            caption: withCaption ? menu : '',
            quoted,
          });
        }
        if (withCaption) return;
      } catch (err) {
        logger.warn(`menu media failed, sending the text alone: ${err.message}`);
      }
    }
    await reply(chatId, menu, quoted);
  }

  function clearGame(chatId) {
    const game = games.get(chatId);
    if (game?.timer) clearTimeout(game.timer);
    games.delete(chatId);
  }

  // A number after a mod list: fetch the file and send it. Returns false when
  // this chat has no list open, so the caller can stay silent.
  async function deliverModPick({ chatId, number, quoted }) {
    const raw = await kv.getValue(stateKey(chatId));
    if (!raw) return false;
    let state = null;
    try {
      state = JSON.parse(raw);
    } catch {
      return false;
    }
    const isMaps = state?.kind === 'maps';
    const item = itemFromState(state, number, isMaps ? mapsApi.catalog : modsApi.catalog);
    if (!item) {
      await reply(chatId, M.modsNoList(), quoted);
      return true;
    }
    // A map we may not serve as a file: send the creator's own download page.
    if (item.linkOnly) {
      await reply(chatId, M.mapsOfficialLink({ ar: item.ar, label: item.label || '', link: item.url }), quoted);
      logger.log(`maps: pick=${item.slug} number=${number} sent=official-link`);
      return true;
    }
    await reply(chatId, isMaps ? M.mapsWorking({ ar: item.ar }) : M.modsWorking({ ar: item.ar }), quoted);
    const started = Date.now();
    const got = item.localFile ? await readWorldAsset(item.localFile) : await modsApi.fetchFile(item.url);
    if (got.error) {
      logger.warn(`${isMaps ? 'maps' : 'mods'}: pick=${item.slug} number=${number} download=${got.error}`);
      await reply(
        chatId,
        isMaps ? M.mapsFailed({ ar: item.ar, link: pageLink(item.slug) }) : M.modsFailed({ ar: item.ar, link: pageLink(item.slug) }),
        quoted,
      );
      return true;
    }
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-mod-'));
    const filePath = path.join(dir, item.file || `${item.slug}.mcaddon`);
    try {
      await writeFile(filePath, got.buffer);
      await responder.sendFile({
        chatId,
        filePath,
        delivery: { kind: 'document', mimeType: 'application/octet-stream', fileName: item.file || `${item.slug}.mcaddon` },
        quoted,
      });
      logger.log(
        `${isMaps ? 'maps' : 'mods'}: pick=${item.slug} number=${number} bytes=${got.bytes} ms=${Date.now() - started} sent=file`,
      );
    } catch (err) {
      logger.warn(`mods: pick=${item.slug} send failed (${err.message})`);
      await reply(chatId, M.modsFailed({ ar: item.ar, link: pageLink(item.slug) }), quoted);
    } finally {
      rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    return true;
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

    const seconds = Math.round(guess.durationMs / 1000);
    // A pool of URLs fetches the one picture this round needs; a pool of files
    // reads it from disk. Both end up as one image message.
    let image = null;
    if (!round.character.path && characterImages?.fetchImage) {
      try {
        image = await characterImages.fetchImage(round.character);
      } catch (err) {
        logger.warn(`guess image fetch failed: ${err.message}`);
      }
      if (!image) {
        clearGame(chatId);
        await reply(chatId, M.gameImageFailed(), quoted);
        return;
      }
    }
    let sent = false;
    if (config.interactive && round.character.path && typeof responder.sendInteractive === 'function') {
      try {
        await responder.sendInteractive({
          chatId,
          content: guessContent({
            imagePath: round.character.path,
            question: M.guessInteractiveBody({ seconds, attempts: guess.attempts }),
            options: round.options,
            footer: M.guessInteractiveFooter(),
          }),
          quoted,
        });
        sent = true;
      } catch (err) {
        logger.warn(`interactive game failed in ${chatId}, falling back to text: ${err.message}`);
      }
    }

    if (!sent) {
      const caption = M.guessQuestion({
        options: round.options,
        seconds,
        attempts: guess.attempts,
      });
      try {
        if (image) {
          await responder.sendImageBuffer({
            chatId,
            buffer: image.buffer,
            mimetype: image.mimetype,
            width: image.width,
            height: image.height,
            caption,
            quoted,
          });
        } else {
          await responder.sendImage({ chatId, imagePath: round.character.path, caption, quoted });
        }
      } catch (err) {
        logger.warn(`guess image failed in ${chatId}: ${err.message}`);
        clearGame(chatId);
        await reply(chatId, M.gameImageFailed(), quoted);
        return;
      }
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

  async function cachedValue(key, ttlMs = 60000) {
    const hit = groupState.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = await kv.getValue(key);
    groupState.set(key, { value, at: Date.now() });
    return value;
  }

  // ".بحث": read the page's own public numbers and answer with them. The avatar
  // rides along as the picture, and the text is the caption, so it lands as one
  // message. Everything the platform does not publish is said out loud instead
  // of being filled with a guess.
  async function socialLookup({ chatId, query, quoted }) {
    const asked = String(query || '').trim();
    if (!asked) {
      await reply(chatId, M.socialUsage(), quoted);
      return;
    }
    await reply(chatId, M.socialSearching(asked), quoted);
    const started = Date.now();
    let result;
    try {
      result = await socialApi.lookupProfile({ input: asked });
    } catch (err) {
      result = { error: err.name === 'TimeoutError' ? 'timeout' : 'network' };
    }
    const profile = result?.profile;
    if (!profile) {
      logger.log(`social: query=${asked} error=${result?.error || 'unknown'} ms=${Date.now() - started}`);
      await reply(chatId, M.socialNotFound(asked), quoted);
      return;
    }
    const body = M.socialReport({ profile, gap: PLATFORM_GAPS[profile.platform] });
    logger.log(
      `social: platform=${profile.platform} handle=${profile.handle || '-'} followers=${profile.followers ?? '-'} videos=${profile.videos ?? '-'} top=${profile.topVideo ? 'yes' : 'no'} ms=${Date.now() - started}`,
    );
    if (profile.avatarUrl) {
      try {
        const sent = await responder.sendImageUrl({ chatId, url: profile.avatarUrl, caption: body, quoted });
        logger.log(`social: picture sent id=${sent?.key?.id || 'none'}`);
      } catch (err) {
        logger.warn(`social: avatar failed (${err.message})`);
        await reply(chatId, body, quoted);
      }
    } else {
      await reply(chatId, body, quoted);
    }
    // The video goes out after the report, never in front of it: the numbers and
    // the description are already in the chat while this runs.
    if (profile.topVideo?.url) {
      void sendTopVideo({ chatId, video: profile.topVideo, quoted });
    }
  }

  // ".ايديت": a link he picked, or a name when a search key exists. Three
  // candidates at most, each one really downloaded before it is sent, so a dead
  // or oversized video never reaches the chat as a broken file.
  async function editFor({ chatId, target, quoted }) {
    const asked = String(target || '').trim();
    if (!asked) {
      await reply(chatId, M.editUsage(), quoted);
      return;
    }
    const link = (asked.match(/https?:\/\/\S+/) || [])[0] || '';
    if (link) {
      await reply(chatId, M.editWorking(), quoted);
      const id = (link.match(/\/video\/(\d+)/) || [])[1] || '';
      const sent = await sendEditFile({ chatId, link, name: '', quoted });
      if (sent) await rememberEdit(chatId, asked, id);
      return;
    }
    if (!editSearch?.apiKey) {
      await reply(chatId, M.editNoSearch(), quoted);
      return;
    }
    await reply(chatId, M.editSearching(asked), quoted);
    const found = await editSearchApi.findEdits({ name: asked, search: editSearch }).catch(() => ({ error: 'network' }));
    if (!found.candidates?.length) {
      logger.log(`edit: name=${asked} error=${found.error || 'no-results'} found=${found.found ?? 0}`);
      await reply(chatId, found.error === 'no-funk' ? M.editNoFunk(asked) : M.editNotFound(asked), quoted);
      return;
    }
    const memory = await readEditMemory(chatId, asked);
    const fresh = found.candidates.filter((item) => !memory.ids.includes(idOf(item.url)) && idOf(item.url) !== memory.last);
    // Everything this character has already sent has been sent: start the list
    // again, but never the video that went out last.
    const pool = fresh.length
      ? fresh
      : found.candidates.filter((item) => idOf(item.url) !== memory.last);
    if (!pool.length) {
      await reply(chatId, M.editFailed(), quoted);
      return;
    }
    for (const candidate of pool.slice(0, 3)) {
      const sent = await sendEditFile({ chatId, link: candidate.url, name: asked, quoted });
      if (sent) {
        await rememberEdit(chatId, asked, idOf(candidate.url));
        return;
      }
    }
    await reply(chatId, M.editFailed(), quoted);
  }

  // ".اقرا" and its siblings: the chapter reader. The catalogue is empty until a
  // work arrives with its creator's permission, and every path here says so
  // plainly instead of pretending there is something to read.
  const pages = readerStore || createKvChapterStore({ kv });
  const readerPickKey = (chatId) => `kinbot:readerpick:${chatId}`;

  // Which work a chat is inside. A second work is one more catalogue entry, not
  // another branch of code: the pick remembers the work id, and a bare number
  // after that is a chapter of that work.
  async function readPick(chatId) {
    const raw = await kv.getValue(readerPickKey(chatId)).catch(() => null);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  const writePick = (chatId, value) =>
    kv.setValue(readerPickKey(chatId), JSON.stringify({ ...value, at: Date.now() })).catch(() => {});

  // The cover, then the description, then the chapter flow as it already was.
  async function sendWorkIntro({ chatId, work, quoted }) {
    const poster =
      typeof pages.getPoster === 'function'
        ? await pages.getPoster({ workId: work.id }).catch(() => null)
        : null;
    if (poster?.buffer?.length) {
      try {
        await responder.sendImageBuffer({
          chatId,
          buffer: poster.buffer,
          mimetype: poster.contentType || 'image/jpeg',
          quoted,
        });
        logger.log(`reader: poster sent work=${work.id} bytes=${poster.buffer.length}`);
      } catch (err) {
        logger.warn(`reader: poster failed (${err.message})`);
      }
    } else {
      logger.log(`reader: poster missing work=${work.id}`);
    }
    if (work.description) await reply(chatId, work.description, quoted);
  }

  const lastChapterOf = (work) => (work?.chapters || []).slice(-1)[0]?.n || 0;

  async function readerFor({ chatId, senderId, kind, chapter, quoted }) {
    if (kind === 'read_list') {
      if (!READER_CATALOG.length) {
        await reply(chatId, M.readerEmpty(), quoted);
        logger.log('reader: list asked, catalogue empty');
        return;
      }
      await writePick(chatId, { workId: null });
      await reply(chatId, M.readerList(READER_CATALOG), quoted);
      logger.log(`reader: list sent works=${READER_CATALOG.length}`);
      return;
    }

    // ".فصل 13": the explicit jump, whatever a bare number would mean here.
    if (kind === 'read_chapter' || kind === 'read_chapter_missing') {
      if (kind === 'read_chapter_missing') {
        await reply(chatId, M.readerChapterNeedsNumber(), quoted);
        return;
      }
      const picked = await readPick(chatId);
      const chosen = picked?.workId ? workById(picked.workId) : null;
      const work = chosen || (READER_CATALOG.length === 1 ? READER_CATALOG[0] : null);
      if (!work) {
        await reply(chatId, M.readerPickWorkFirst(), quoted);
        return;
      }
      const target = chapterOf(work, chapter);
      if (!target) {
        const where = await readProgress({ kv, userId: senderId, workId: work.id }).catch(() => null);
        await reply(
          chatId,
          M.readerNotAvailable({
            ar: work.ar,
            chapter,
            last: work.complete ? lastChapterOf(work) : null,
            current: where?.chapter || null,
          }),
          quoted,
        );
        return;
      }
      await sendChapter({ chatId, senderId, work, chapter: target, quoted });
      return;
    }

    const pickedNow = await readPick(chatId);
    const activeWork = pickedNow?.workId ? workById(pickedNow.workId) : null;
    const progress = await readProgress({
      kv,
      userId: senderId,
      workId: (activeWork || workById(READER_CATALOG[0]?.id))?.id || '',
    }).catch(() => null);
    if (kind === 'read_where') {
      if (!progress) {
        await reply(chatId, M.readerNoProgress(), quoted);
        return;
      }
      const work = workById(progress.workId);
      await reply(chatId, M.readerWhere({ ar: work?.ar || progress.workId, chapter: progress.chapter }), quoted);
      return;
    }

    if (!READER_CATALOG.length) {
      await reply(chatId, M.readerEmpty(), quoted);
      logger.log(`reader: ${kind} asked, catalogue empty`);
      return;
    }
    if (!progress) {
      await reply(chatId, M.readerNoProgress(), quoted);
      return;
    }
    const work = workById(progress.workId);
    const target =
      kind === 'read_next'
        ? nextChapter(work, progress.chapter)
        : previousChapter(work, progress.chapter);
    if (!target) {
      await reply(chatId, kind === 'read_next' ? M.readerNoMore() : M.readerNoEarlier(), quoted);
      return;
    }
    await sendChapter({ chatId, senderId, work, chapter: target, quoted });
  }

  // A number after ".اقرا": the work at that position starts at its first
  // chapter. Returns false when no reader list is open, so the mod and map
  // picks keep working exactly as they did.
  async function deliverReaderPick({ chatId, senderId, number, quoted }) {
    const pick = await readPick(chatId);
    if (!pick) return false;
    const sayNotAvailable = async (work) => {
      const where = await readProgress({ kv, userId: senderId, workId: work.id }).catch(() => null);
      await reply(
        chatId,
        M.readerNotAvailable({
          ar: work.ar,
          chapter: number,
          last: work.complete ? lastChapterOf(work) : null,
          current: where?.chapter || null,
        }),
        quoted,
      );
    };

    if (!pick.workId) {
      // One work listed: the number a reader types is the chapter, because that
      // is what a reader types. The cover and the description go out when that
      // chapter is the work's first one.
      if (READER_CATALOG.length === 1) {
        const only = READER_CATALOG[0];
        const chapter = chapterOf(only, number);
        if (!chapter) {
          await sayNotAvailable(only);
          return true;
        }
        if (number === (only.chapters || [])[0]?.n) await sendWorkIntro({ chatId, work: only, quoted });
        await sendChapter({ chatId, senderId, work: only, chapter, quoted });
        return true;
      }
      // More than one work: the number picks the work, and the chapter follows.
      const work = READER_CATALOG[number - 1];
      if (!work) {
        await reply(chatId, M.readerNoPick(), quoted);
        return true;
      }
      await writePick(chatId, { workId: work.id });
      await sendWorkIntro({ chatId, work, quoted });
      const first = (work.chapters || [])[0];
      if (first) await sendChapter({ chatId, senderId, work, chapter: first, quoted });
      return true;
    }

    const work = workById(pick.workId);
    if (!work) {
      await reply(chatId, M.readerNoPick(), quoted);
      return true;
    }
    const chapter = chapterOf(work, number);
    if (!chapter) {
      await sayNotAvailable(work);
      return true;
    }
    await sendChapter({ chatId, senderId, work, chapter, quoted });
    return true;
  }

  async function sendChapter({ chatId, senderId, work, chapter, quoted }) {
    await reply(chatId, M.readerSending({ ar: work.ar, chapter: chapter.n }), quoted);
    const started = Date.now();
    let stored = null;
    try {
      stored = await pages.getChapter({ workId: work.id, chapter: chapter.n });
    } catch (err) {
      logger.warn(`reader: read failed (${err.message})`);
    }
    if (!stored?.buffer?.length) {
      await reply(chatId, M.readerUnavailable(), quoted);
      logger.log(`reader: chapter missing work=${work.id} chapter=${chapter.n}`);
      return;
    }
    try {
      const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
      const { tmpdir } = await import('node:os');
      const path = await import('node:path');
      const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-chapter-'));
      const filePath = path.join(dir, stored.fileName || `${work.id}-${chapter.n}.pdf`);
      await writeFile(filePath, stored.buffer);
      try {
        await responder.sendFile({
          chatId,
          filePath,
          delivery: {
            kind: 'document',
            mimeType: 'application/pdf',
            fileName: stored.fileName || `${work.id}-${chapter.n}.pdf`,
            caption: M.readerChapterCaption({
              ar: work.ar,
              chapter: chapter.n,
              credit: work.credit,
              hasNext: Boolean(nextChapter(work, chapter.n)),
            }),
          },
          quoted,
        });
      } finally {
        rm(dir, { recursive: true, force: true }).catch(() => {});
      }
      await writeProgress({ kv, userId: senderId, workId: work.id, chapter: chapter.n }).catch(() => {});
      logger.log(
        `reader: sent work=${work.id} chapter=${chapter.n} bytes=${stored.buffer.length} ms=${Date.now() - started}`,
      );
    } catch (err) {
      logger.warn(`reader: send failed (${err.message})`);
      await reply(chatId, M.readerFailed(), quoted);
    }
  }

  // The repeat memory: per chat, per character, the ids already sent, kept in
  // the bot's own key-value store so a restart or a deploy does not forget them.
  // It keeps the last thirty, and forgets anything older than thirty days, so a
  // character with only a handful of edits does not run dry forever.
  const EDIT_MEMORY_DAYS = 30;
  const EDIT_MEMORY_MAX = 30;
  const idOf = (url) => (String(url || '').match(/\/video\/(\d+)/) || [])[1] || String(url || '');
  const editMemoryKey = (chatId, name) =>
    `kinbot:edits:${chatId}:${String(name || '').trim().toLowerCase().replace(/\s+/g, '_')}`;

  async function readEditMemory(chatId, name) {
    let raw = null;
    try {
      raw = await kv.getValue(editMemoryKey(chatId, name));
    } catch {
      raw = null;
    }
    let parsed = null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = null;
    }
    const cutoff = Date.now() - EDIT_MEMORY_DAYS * 24 * 60 * 60 * 1000;
    const entries = Array.isArray(parsed?.entries)
      ? parsed.entries.filter((entry) => entry && typeof entry.id === 'string' && Number(entry.at) >= cutoff)
      : [];
    return { entries, ids: entries.map((entry) => entry.id), last: parsed?.last || null };
  }

  async function rememberEdit(chatId, name, id) {
    if (!id) return;
    try {
      const memory = await readEditMemory(chatId, name);
      const entries = [...memory.entries.filter((entry) => entry.id !== id), { id, at: Date.now() }].slice(
        -EDIT_MEMORY_MAX,
      );
      await kv.setValue(editMemoryKey(chatId, name), JSON.stringify({ entries, last: id }));
    } catch (err) {
      logger.warn(`edit: memory write failed (${err.message})`);
    }
  }

  async function sendEditFile({ chatId, link, name, quoted }) {
    const started = Date.now();
    let cleanup = null;
    try {
      const result = await downloader.download(link);
      cleanup = result.cleanup;
      const delivery = result.delivery || decideDelivery(result.filePath, result.sizeBytes, limits);
      if (delivery.kind !== 'video') {
        logger.log(`edit: link=${link} refused size=${result.sizeBytes}`);
        return false;
      }
      const sent = await responder.sendVideo({
        chatId,
        videoPath: result.filePath,
        caption: editCaption({ name, link }),
        mimetype: delivery.mimeType,
        quoted,
      });
      logger.log(`edit: sent bytes=${result.sizeBytes} id=${sent?.key?.id || 'none'} ms=${Date.now() - started} link=${link}`);
      return true;
    } catch (err) {
      logger.warn(`edit: download failed (${err.code || err.message}) ms=${Date.now() - started} link=${link}`);
      return false;
    } finally {
      if (cleanup) cleanup().catch?.(() => {});
    }
  }

  // The most viewed video itself. YouTube refuses to serve the media to this
  // host (it asks for a signed-in browser), so the first refusal is remembered
  // and the rest of the process does not pay for it again.
  let topVideoVerdict = null;
  async function sendTopVideo({ chatId, video, quoted }) {
    if (topVideoVerdict === 'blocked') {
      logger.log('social: video skipped, youtube refused earlier in this process');
      return;
    }
    const started = Date.now();
    let cleanup = null;
    try {
      const result = await downloader.download(video.url);
      cleanup = result.cleanup;
      const delivery = result.delivery || decideDelivery(result.filePath, result.sizeBytes, limits);
      if (delivery.kind === 'too_large') {
        await reply(chatId, M.socialVideoTooBig(Math.floor(limits.videoBytes / (1024 * 1024))), quoted);
        logger.log(`social: video too large bytes=${result.sizeBytes} ms=${Date.now() - started}`);
        return;
      }
      if (delivery.kind !== 'video') {
        await reply(chatId, M.socialVideoBlocked(), quoted);
        return;
      }
      const sent = await responder.sendVideo({
        chatId,
        videoPath: result.filePath,
        caption: `🔥 ${String(video.title || '').slice(0, 80)}`,
        mimetype: delivery.mimeType,
        quoted,
      });
      logger.log(
        `social: video sent bytes=${result.sizeBytes} id=${sent?.key?.id || 'none'} ms=${Date.now() - started}`,
      );
    } catch (err) {
      topVideoVerdict = 'blocked';
      logger.warn(`social: video failed (${err.code || err.message}) ms=${Date.now() - started}`);
      await reply(chatId, M.socialVideoBlocked(), quoted).catch(() => {});
    } finally {
      if (cleanup) cleanup().catch?.(() => {});
    }
  }

  async function prayerFor({ chatId, city, quoted }) {
    const key = `kinbot:city:${chatId}`;
    if (city) {
      const saved = await kv.setValue(key, city);
      if (!saved) {
        await reply(chatId, M.prayerFailed(), quoted);
        return;
      }
      groupState.delete(key);
      await reply(chatId, M.cityChanged({ city }), quoted);
      return;
    }

    const stored = (await cachedValue(key, 300000)) || DEFAULT_CITY;
    try {
      const data = await prayerApi.fetchTimings({ city: stored });
      const next = nextPrayer(data.timings, currentLocalTime(data.timezone));
      await reply(chatId, M.prayerTimes({ ...data, next }), quoted);
    } catch (err) {
      logger.warn(`prayer times failed: ${err.message}`);
      await reply(chatId, M.prayerFailed(), quoted);
    }
  }

  // One short token for the log: what the message actually is.
  function shapeOf(message) {
    try {
      return responder.describeMedia ? responder.describeMedia(message) : 'unknown';
    } catch {
      return 'unknown';
    }
  }

  // Three places a picture can come from, in order: the message the command
  // replied to (or the photo it is written on), then the last picture sent in
  // this chat. People do not reliably use WhatsApp's Reply.
  // The last picture a person sent the bot in a private chat, held in memory for
  // half an hour. In a group this is never used: republishing another member's
  // photo under Kin's command is not something the bot may do.
  const lastPictures = new Map();
  const LAST_PICTURE_MS = 30 * 60 * 1000;
  const LAST_PICTURE_LIMIT = 200;

  function rememberPicture({ chatId, senderId, isGroup, quoted }) {
    if (isGroup || !quoted) return;
    // Only a picture the message itself carries. A command written as a reply
    // to a photo must not overwrite that photo in the cache.
    if (!directMediaTypeOf(quoted)) return;
    if (responder.isEphemeralMedia && responder.isEphemeralMedia(quoted)) return;
    if (lastPictures.size >= LAST_PICTURE_LIMIT) {
      const oldest = lastPictures.keys().next().value;
      lastPictures.delete(oldest);
    }
    lastPictures.set(chatId, {
      key: { ...quoted.key },
      message: snapshotContent(quoted.message),
      senderId,
      at: Date.now(),
    });
  }

  // What the private-chat picture cache holds for this person right now, with
  // the reason it was used or skipped, so the log can say which.
  function cachedPicture(chatId, senderId) {
    const saved = lastPictures.get(chatId);
    if (!saved) return { saved: null, ageMs: 0, reason: 'empty' };
    const ageMs = Date.now() - saved.at;
    if (String(saved.senderId) !== String(senderId)) return { saved: null, ageMs, reason: 'other-sender' };
    if (ageMs > LAST_PICTURE_MS) {
      lastPictures.delete(chatId);
      return { saved: null, ageMs, reason: 'expired' };
    }
    return { saved, ageMs, reason: 'hit' };
  }

  function cachedSource(saved) {
    return { key: { ...saved.key }, message: snapshotContent(saved.message) };
  }

  function snapshotContent(message) {
    if (!message || typeof message !== 'object') return message;
    const copy = {};
    for (const [type, value] of Object.entries(message)) {
      copy[type] = value && typeof value === 'object' ? { ...value } : value;
    }
    return copy;
  }

  async function resolveStickerSource({ chatId, senderId, quoted }) {
    if (quoted && responder.hasMedia && responder.hasMedia(quoted)) {
      // Snapshotted before anything is said: a quoted reply mutates the inbound
      // message it quotes, and this target has to survive that.
      const target = responder.mediaTarget ? responder.mediaTarget(quoted) : quoted;
      if (target) return { source: target, from: 'reply' };
    }
    const { saved, ageMs, reason } = cachedPicture(chatId, senderId);
    logger.log(`sticker: cache ${reason} age=${Math.round(ageMs / 1000)}s`);
    if (!saved) return null;
    return { source: cachedSource(saved), from: 'last-image' };
  }

  async function makeSticker({ chatId, senderId, quoted }) {
    // The picture is resolved before anything is said, so the bot never
    // announces a conversion and then claims it saw no picture.
    const resolved = await resolveStickerSource({ chatId, senderId, quoted });
    logger.log(`sticker: id=${quoted?.key?.id || 'none'} source=${resolved ? resolved.from : 'none'} ${shapeOf(quoted)}`);
    if (!resolved) {
      await reply(chatId, M.stickerNeedsPhoto(), quoted);
      return;
    }
    await reply(chatId, M.stickerWorking(), quoted);
    try {
      let buffer = await responder.downloadMedia(resolved.source);
      if (!buffer && resolved.from === 'reply') {
        // The quoted picture could not be fetched. A picture he sent in this
        // chat a moment ago is the next best thing, and better than an error.
        const { saved, ageMs, reason } = cachedPicture(chatId, senderId);
        logger.log(`sticker: reply download empty, cache ${reason} age=${Math.round(ageMs / 1000)}s`);
        if (saved) buffer = await responder.downloadMedia(cachedSource(saved));
      }
      if (!buffer) {
        logger.log(`sticker: no image found (${shapeOf(quoted)})`);
        await reply(chatId, M.stickerNeedsPhoto(), quoted);
        return;
      }
      logger.log(`sticker: got ${buffer.length} bytes, converting`);
      if (buffer.length > 8 * 1024 * 1024) {
        await reply(chatId, M.stickerTooBig(), quoted);
        return;
      }
      const { webp, cleanup } = await stickerLib.imageToSticker(buffer);
      try {
        await responder.sendSticker({ chatId, sticker: webp, quoted });
      } finally {
        if (cleanup) await cleanup();
      }
    } catch (err) {
      logger.warn(`sticker failed in ${chatId}: ${err.message}\n${err.stack || ''}`);
      await reply(chatId, M.stickerFailed(), quoted);
    }
  }

  async function sendImages({ chatId, query, quoted }) {
    const word = String(query || '').trim();
    if (!word) {
      await reply(chatId, M.imagesUsage(), quoted);
      return;
    }
    const lockKey = `images:${chatId}`;
    if (busy.has(lockKey)) {
      await reply(chatId, M.busy(), quoted);
      return;
    }
    busy.add(lockKey);
    try {
      const images = await imageApi.searchImages({ query: word, count: 8 });
      if (!images.length) {
        await reply(chatId, M.imagesEmpty({ query: word }), quoted);
        return;
      }
      for (let index = 0; index < images.length; index += 1) {
        const image = images[index];
        const first = index === 0;
        await responder.sendImageBuffer({
          chatId,
          buffer: image.buffer,
          mimetype: image.mimetype,
          width: image.width,
          height: image.height,
          caption: first ? M.imagesCaption({ query: word }) : undefined,
          quoted: first ? quoted : undefined,
        });
      }
      logger.log(`images: sent ${images.length} for "${word}"`);
    } catch (err) {
      logger.warn(`images failed in ${chatId}: ${err.message}\n${err.stack || ''}`);
      await reply(chatId, M.imagesFailed(), quoted);
    } finally {
      busy.delete(lockKey);
    }
  }

  // The manhwa the person last opened, so ".مفضلة اضف" and ".مفضلة فصل" know
  // which work they mean. Memory only, half an hour.
  const lastManhwa = new Map();
  const LAST_MANHWA_MS = 30 * 60 * 1000;

  function favoritesKey(senderId) {
    return `kinbot:fav:${String(senderId || '').split('@')[0]}`;
  }

  async function readFavorites(senderId) {
    const raw = await kv.getValue(favoritesKey(senderId));
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async function writeFavorites(senderId, items) {
    return kv.setValue(favoritesKey(senderId), JSON.stringify(items.slice(0, 10)));
  }

  async function fetchCover(url) {
    if (!url) return null;
    try {
      const response = await fetch(url);
      if (!response.ok) return null;
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length) return null;
      return { buffer, mimetype: url.endsWith('.png') ? 'image/png' : 'image/jpeg' };
    } catch {
      return null;
    }
  }

  // Pollinations is free and needs no key, but it allows one image every 45
  // seconds from one address, so the gap is enforced here for the whole bot.
  const DRAW_GAP_MS = 45000;
  let lastDrawAt = 0;

  async function sendDrawing({ chatId, description, quoted }) {
    const word = String(description || '').trim();
    if (!word) {
      await reply(chatId, M.drawUsage(), quoted);
      return;
    }
    const waitMs = DRAW_GAP_MS - (Date.now() - lastDrawAt);
    if (waitMs > 0) {
      await reply(chatId, M.drawBusy({ seconds: Math.ceil(waitMs / 1000) }), quoted);
      return;
    }
    lastDrawAt = Date.now();
    const startedAt = Date.now();
    try {
      // The image model reads English best; Arabic gets translated first and
      // falls back to what was typed if the translator is down.
      let prompt = word;
      if (/[\u0600-\u06ff]/.test(word) && arabicApi.translateToEnglish) {
        const english = await arabicApi.translateToEnglish(word);
        if (english) prompt = english;
      }
      const image = await imageApi.generateImage(prompt);
      const { imageSize } = await import('./images.js');
      const size = imageSize(image.buffer);
      await responder.sendImageBuffer({
        chatId,
        buffer: image.buffer,
        mimetype: image.mimetype,
        width: size.width,
        height: size.height,
        caption: M.drawCaption({ text: word }),
        quoted,
      });
      logger.log(`draw: sent ${Math.round(image.buffer.length / 1024)}KB in ${Date.now() - startedAt}ms`);
    } catch (err) {
      logger.warn(`draw failed: ${err.message}`);
      await reply(chatId, M.drawFailed(), quoted);
    }
  }

  // One addon type: a custom sword, behaviour pack plus resource pack, zipped as
  // a .mcaddon. Built here, sent as a file, deleted straight after.
  async function sendAddon({ chatId, name, quoted, kind = 'sword' }) {
    const itemKind = ITEM_KINDS[kind] ? kind : 'sword';
    const itemName = String(name || '').trim() || `KIN TON ${itemKind}`;
    let filePath = '';
    try {
      const addon = buildItemAddon({ kind: itemKind, name: itemName.slice(0, 40) });
      // WhatsApp will not take a .mcaddon as a document, so the pack goes up as a
      // link and the caption says what it is and how long the link lives.
      const uploaded = await fileApi.uploadToFilebin({
        buffer: addon.buffer,
        fileName: addon.fileName,
        contentType: 'application/octet-stream',
      });
      await reply(chatId, M.addonLink({ name: itemName, kind: ITEM_KINDS[itemKind].label, url: uploaded.url }), quoted);
      logger.log(`addon: uploaded ${addon.fileName} (${Math.round(addon.buffer.length / 1024)}KB) kind=${itemKind}`);
    } catch (err) {
      logger.warn(`addon failed: ${err.message}`);
      await reply(chatId, M.addonFailed(), quoted);
    } finally {
      if (filePath) {
        const { unlink } = await import('node:fs/promises');
        await unlink(filePath).catch(() => {});
      }
    }
  }

  async function sendManhwaCard({ chatId, media, quoted }) {
    const arabic = await arabicApi.arabicDescription(media, { kv });
    const description = arabic.text ? arabic.text.slice(0, 420) : '';
    const origin = media.country && media.country !== 'KR' ? M.manhwaOrigin({ country: media.country }) : '';
    const caption = [origin, M.manhwaCard({ ...media, description }), M.manhwaLinks(media)]
      .filter(Boolean)
      .join('\n');
    let coverUrl = media.cover;
    try {
      const bigger = await coverApi.largerCover({ title: media.title, cover: media.cover });
      if (bigger?.url) coverUrl = bigger.url;
    } catch {
      // the AniList cover is still good enough
    }
    const cover = await fetchCover(coverUrl);
    if (cover) {
      const { imageSize } = await import('./images.js');
      const size = imageSize(cover.buffer);
      await responder.sendImageBuffer({
        chatId,
        buffer: cover.buffer,
        mimetype: cover.mimetype,
        width: size.width,
        height: size.height,
        caption: caption.slice(0, 1024),
        quoted,
      });
      return;
    }
    await reply(chatId, caption.slice(0, 1024), quoted);
  }

  // The anime card: the same shape as the manhwa one, with episodes and the
  // streaming links AniList lists. The poster is the AniList cover.
  async function sendAnimeCard({ chatId, media, quoted }) {
    // The synopsis goes to Arabic through the translate-only path. If that fails
    // the English text still goes out, with a line saying so.
    let arabic = '';
    let translation = 'off';
    if (media.description) {
      try {
        const out = await translateApi.translateToArabic(media.description, {
          translator,
          cache: translationCache,
        });
        if (out.text) {
          arabic = out.text;
          translation = out.cached ? 'cache' : 'fresh';
        } else {
          translation = out.error || 'off';
        }
      } catch (err) {
        translation = `failed ${err.message}`;
        logger.warn(`anime: translation failed (${err.message})`);
      }
    }
    logger.log(`anime: translation ${translation} chars=${arabic.length} cache=${translationCache?.size?.() ?? 0}`);
    const card = M.animeCard({ ...media, description: arabic || media.description, translated: !!arabic });
    const caption = [card, M.animeLinks(media)].filter(Boolean).join('\n');
    const cover = await fetchCover(media.cover);
    if (cover) {
      const { imageSize } = await import('./images.js');
      const size = imageSize(cover.buffer);
      await responder.sendImageBuffer({
        chatId,
        buffer: cover.buffer,
        mimetype: cover.mimetype,
        width: size.width,
        height: size.height,
        caption: caption.slice(0, 1024),
        quoted,
      });
      return;
    }
    await reply(chatId, caption.slice(0, 1024), quoted);
  }

  async function sendAnime({ chatId, name, quoted }) {
    const word = String(name || '').trim();
    if (!word) {
      await reply(chatId, M.animeUsage(), quoted);
      return;
    }
    try {
      // Arabic names first through the alias list, then the title as typed, so
      // "لوفي" finds One Piece and an English name still works.
      const term = arabicApi.searchTermFor(word);
      let media = (await animeApi.searchAnime(term))[0] || null;
      if (!media && term !== word) media = (await animeApi.searchAnime(word))[0] || null;
      if (!media) {
        await reply(chatId, M.animeNotFound({ name: word }), quoted);
        return;
      }
      await sendAnimeCard({ chatId, media, quoted });
      logger.log(`anime: sent ${media.title} (${media.episodes || '?'} episodes, ${media.links.length} links)`);
    } catch (err) {
      logger.warn(`anime failed in ${chatId}: ${err.message}`);
      await reply(chatId, M.animeFailed(), quoted);
    }
  }

  // Local index first (fast, 2000+ Korean titles), then a live Korean search
  // for anything newer, then everything AniList has so a Japanese title is
  // answered as a Japanese title instead of a dead end.
  async function findManhwa(term, word) {
    if (manhwaApi.searchIndex) {
      const hits = manhwaApi.searchIndex(term);
      if (hits.length) return hits[0];
    }
    if (manhwaApi.searchManhwa) {
      let results = await manhwaApi.searchManhwa(term);
      if (!results.length && term !== word) results = await manhwaApi.searchManhwa(word);
      if (results.length) return results[0];
    }
    if (manhwaApi.searchAnyManga) {
      const any = await manhwaApi.searchAnyManga(term);
      if (any.length) return any[0];
    }
    return null;
  }

  async function sendManhwa({ chatId, senderId, name, quoted }) {
    const word = String(name || '').trim();
    if (!word) {
      await reply(chatId, M.manhwaUsage(), quoted);
      return;
    }
    try {
      const term = arabicApi.searchTermFor(word);
      let media = await findManhwa(term, word);
      if (!media) {
        await reply(chatId, M.manhwaNotFound({ name: word }), quoted);
        return;
      }
      // The index carries no description or links: fetch them for this one title.
      if (media.fromIndex && manhwaApi.mediaById) {
        try {
          const full = await manhwaApi.mediaById(media.id);
          if (full) media = { ...media, ...full };
        } catch {
          // the card still works from the index alone
        }
      }
      lastManhwa.set(senderId, { media, at: Date.now() });
      await sendManhwaCard({ chatId, media, quoted });
    } catch (err) {
      logger.warn(`manhwa failed in ${chatId}: ${err.message}\n${err.stack || ''}`);
      await reply(chatId, M.manhwaFailed(), quoted);
    }
  }

  async function sendRecommend({ chatId, genre, quoted }) {
    const word = String(genre || '').trim();
    if (!word) {
      await reply(chatId, M.recommendUsage(), quoted);
      return;
    }
    try {
      const name = manhwaApi.genreFor(word) || 'Action';
      const results = await manhwaApi.popularByGenre(name);
      if (!results.length) {
        await reply(chatId, M.recommendEmpty({ genre: word }), quoted);
        return;
      }
      for (const media of results.slice(0, 3)) {
        let coverUrl = media.cover;
        try {
          const bigger = await coverApi.largerCover({ title: media.title, cover: media.cover });
          if (bigger?.url) coverUrl = bigger.url;
        } catch {
          // keep the AniList cover
        }
        const cover = await fetchCover(coverUrl);
        const caption = M.recommendCaption(media);
        if (!cover) continue;
        const { imageSize } = await import('./images.js');
        const size = imageSize(cover.buffer);
        await responder.sendImageBuffer({
          chatId,
          buffer: cover.buffer,
          mimetype: cover.mimetype,
          width: size.width,
          height: size.height,
          caption,
          quoted,
        });
      }
    } catch (err) {
      logger.warn(`recommend failed in ${chatId}: ${err.message}\n${err.stack || ''}`);
      await reply(chatId, M.manhwaFailed(), quoted);
    }
  }

  async function sendFavorites({ chatId, senderId, action, name, chapter, quoted }) {
    try {
      if (action === 'list') {
        const items = await readFavorites(senderId);
        if (!items.length) {
          await reply(chatId, M.favoritesEmpty(), quoted);
          return;
        }
        await reply(chatId, M.favoritesList({ items }), quoted);
        return;
      }

      if (action === 'add') {
        let media = null;
        const saved = lastManhwa.get(senderId);
        if (saved && Date.now() - saved.at < LAST_MANHWA_MS) media = saved.media;
        if (!media) {
          const word = String(name || '').trim();
          if (!word) {
            await reply(chatId, M.favoritesNotShown(), quoted);
            return;
          }
          const term = arabicApi.searchTermFor(word);
          media = await findManhwa(term, word);
          if (!media) {
            await reply(chatId, M.manhwaNotFound({ name: word }), quoted);
            return;
          }
        }
        const items = await readFavorites(senderId);
        if (items.some((item) => item.id === media.id)) {
          await reply(chatId, M.favoritesSaved({ title: media.title }), quoted);
          return;
        }
        if (items.length >= 10) {
          await reply(chatId, M.favoritesFull(), quoted);
          return;
        }
        items.push({ id: media.id, title: media.title, cover: media.cover, chapter: 0 });
        await writeFavorites(senderId, items);
        await reply(chatId, M.favoritesSaved({ title: media.title }), quoted);
        return;
      }

      if (action === 'chapter') {
        if (!chapter) {
          await reply(chatId, M.favoritesChapterNeedsNumber(), quoted);
          return;
        }
        const saved = lastManhwa.get(senderId);
        if (!saved || Date.now() - saved.at >= LAST_MANHWA_MS) {
          await reply(chatId, M.favoritesNotShown(), quoted);
          return;
        }
        const items = await readFavorites(senderId);
        const item = items.find((entry) => entry.id === saved.media.id);
        if (!item) {
          await reply(chatId, M.favoritesNotShown(), quoted);
          return;
        }
        item.chapter = chapter;
        await writeFavorites(senderId, items);
        await reply(chatId, M.favoritesChapterSaved({ title: item.title, chapter }), quoted);
      }
    } catch (err) {
      logger.warn(`favorites failed in ${chatId}: ${err.message}\n${err.stack || ''}`);
      await reply(chatId, M.manhwaFailed(), quoted);
    }
  }

  async function sendDeveloper({ chatId, quoted }) {
    try {
      await responder.sendDeveloper({
        chatId,
        songPath: config.devSongPath,
        quoted,
      });
    } catch (err) {
      logger.warn(`developer card failed in ${chatId}: ${err.message}\n${err.stack || ''}`);
      await reply(chatId, M.developerFailed(), quoted);
    }
  }

  async function sendPin({ chatId, url, quoted }) {
    const link = pinterestApi.findPinUrl(url);
    if (!link) {
      await reply(chatId, M.pinterestUsage(), quoted);
      return;
    }
    try {
      const pin = await pinterestApi.fetchPinImage({ url: link });
      await responder.sendImageBuffer({
        chatId,
        buffer: pin.buffer,
        caption: M.pinterestCaption(),
        quoted,
      });
    } catch (err) {
      logger.warn(`pinterest failed: ${err.message}`);
      const missing = /no image|placeholder|not a pin/.test(err.message);
      await reply(chatId, missing ? M.pinterestNotFound() : M.pinterestFailed(), quoted);
    }
  }

  async function setGroupLock({ chatId, senderId, quoted, lock }) {
    if (!(await responder.isAdmin(chatId, senderId))) {
      await reply(chatId, M.notAdmin(), quoted);
      return;
    }
    if (!(await responder.isBotAdmin(chatId))) {
      await reply(chatId, M.botNotAdmin(), quoted);
      return;
    }
    try {
      await responder.setGroupAnnouncement(chatId, lock);
      await reply(chatId, lock ? M.groupLocked() : M.groupUnlocked(), quoted);
    } catch (err) {
      logger.warn(`group setting failed in ${chatId}: ${err.message}`);
      await reply(chatId, M.groupSettingFailed(), quoted);
    }
  }

  async function mentionAdmins({ chatId, quoted }) {
    const admins = await responder.groupAdmins(chatId);
    if (!admins.length) {
      await reply(chatId, M.mentionNoAdmins(), quoted);
      return;
    }
    await responder.sendMention({
      chatId,
      text: M.mentionLine({ count: admins.length }),
      mentions: admins,
      quoted,
    });
  }

  async function downloadRepo({ chatId, repo, quoted }) {
    const parsed = githubApi.parseRepo(repo);
    if (!parsed) {
      await reply(chatId, M.githubUsage(), quoted);
      return;
    }
    await reply(chatId, M.githubWorking(), quoted);
    let result = null;
    try {
      result = await githubApi.downloadRepoZip(parsed);
      await responder.sendFile({
        chatId,
        filePath: result.filePath,
        delivery: {
          kind: 'document',
          mimeType: 'application/zip',
          fileName: result.fileName,
        },
        quoted,
      });
    } catch (err) {
      logger.warn(`github download failed: ${err.message}`);
      const message = /too large/.test(err.message)
        ? M.githubTooLarge()
        : err.status === 404
          ? M.githubNotFound()
          : M.githubFailed();
      await reply(chatId, message, quoted);
    } finally {
      if (result?.cleanup) await result.cleanup();
    }
  }

  // One greeting per person per event. WhatsApp can deliver the same
  // participants update twice, and a re-add shortly after a leave is the same
  // person, not two welcomes.
  const greeted = new Map();
  const ADD_SETTLE_MS = 1500;

  // The same text with the mention token taken out, for the retry.
  function stripMention(text) {
    return text
      .split('\n')
      .map((line) => (line.includes('@') ? line.replace(/@\S+/g, '').replace(/[ \t]{2,}/g, ' ').trimEnd() : line))
      .join('\n');
  }
  const GREET_AGAIN_MS = 10 * 60 * 1000;
  const GREETED_LIMIT = 500;

  async function handleGroupParticipants({ groupId, action, participants = [], subject = '' }) {
    // The bot itself was added: no greeting, but this group starts switched on.
    if (action === 'self') {
      const saved = await groupSettings.setWelcome(groupId, true);
      logger.log(`welcome: switched on for the group we just joined (${saved ? 'saved' : 'not saved'})`);
      return;
    }
    if (action !== 'add' && action !== 'remove') return;
    if (!groupId || !participants.length) return;

    const enabled = await groupSettings.welcomeEnabled(groupId);
    if (!enabled) {
      // The one silent exit that matters: a group where the switch is off.
      logger.log(`welcome: off in this group (${action})`);
      return;
    }

    const group = subject || 'الجروب';
    for (const participant of participants) {
      const jid = String(participant?.jid || '');
      if (jid) {
        const key = `${groupId}:${jid}:${action}`;
        const last = greeted.get(key);
        if (last && Date.now() - last < GREET_AGAIN_MS) {
          // No jid, no number, no group id in the log: just that it was a repeat.
          logger.log(`welcome: repeat ${action} skipped`);
          continue;
        }
        greeted.set(key, Date.now());
        if (greeted.size > GREETED_LIMIT) {
          const oldest = greeted.keys().next().value;
          greeted.delete(oldest);
        }
      }

      // WhatsApp has one way to tag someone: the body carries @<number> and the
      // message carries their jid in mentions. The client replaces that token
      // with the contact's name, which is how WhatsApp shows a joiner itself.
      // A lid is not a phone number, so a lid without a phone jid gets no
      // mention at all rather than a message WhatsApp will silently drop.
      // Prefer the phone jid the group metadata gave us; fall back to the id we
      // were handed, which is what the version Kin saw render used.
      const jidType = String(participant?.jidType || '');
      const usable = String(participant?.mentionJid || '') || jid;
      const mention = usable ? usable.split('@')[0].split(':')[0] : '';
      const placeholder = '\u0000mention\u0000';
      let text =
        action === 'add'
          ? M.groupWelcome({ mention: mention || placeholder, group })
          : M.groupGoodbye({ mention: mention || placeholder, group });
      if (!mention) {
        // Only the line that carried the token is touched, so the drawn header
        // keeps its indentation.
        const token = `@${placeholder}`;
        text = text
          .split('\n')
          .map((line) =>
            line.includes(token)
              ? line.split(token).join('').replace(/[ \t]{2,}/g, ' ').trimEnd()
              : line,
          )
          .join('\n');
      }

      const mentions = mention ? [usable] : [];
      const banner = M.WELCOME_BANNER_URL;
      if (action === 'add') {
        // The add stanza lands while the group's member list is still settling;
        // sending into that gap is what the server answers with smax-invalid.
        await new Promise((resolve) => setTimeout(resolve, ADD_SETTLE_MS));
      }
      try {
        const sent = banner
          ? await responder.sendImageUrl({ chatId: groupId, url: banner, caption: text, mentions })
          : await responder.sendMention({ chatId: groupId, text, mentions });
        // The id WhatsApp returns is the only thing we have that says the message
        // exists on their side; a resolved promise is not the same thing.
        const id = sent?.key?.id || '';
        logger.log(
          `welcome: ${action} sent id=${id || 'none'} target=${jidType || 'unknown'} mention=${mention ? 'yes' : 'no'}`,
        );
      } catch (err) {
        logger.warn(`welcome ${action} failed: ${err.message}`);
        if (mentions.length) {
          // One retry with the mention stripped, and only one.
          try {
            const retry = await responder.sendMention({ chatId: groupId, text: stripMention(text), mentions: [] });
            logger.log(`welcome: ${action} retried without mention id=${retry?.key?.id || 'none'}`);
            continue;
          } catch (second) {
            logger.warn(`welcome ${action} retry failed: ${second.message}`);
          }
        }
        if (banner) {
          // The banner is the only thing that failed: the words still go out once.
          try {
            await responder.sendMention({ chatId: groupId, text, mentions });
          } catch (second) {
            logger.warn(`welcome ${action} text failed: ${second.message}`);
          }
        }
      }
    }
  }

  async function handleIncoming(message) {
    const { chatId, senderId, isGroup, text, quoted, fromMe, selfChat } = message;
    // From this account means the owner typing on the bot's phone (the client
    // has already dropped our own echoes). Below it only runs when the text
    // really is a command, so a normal conversation from that phone is never
    // answered, in a DM or in a group.

    if (isGroup) {
      if (config.allowedGroups?.length && !config.allowedGroups.includes(chatId)) return;
    } else if (config.allowedNumbers?.length) {
      const digits = String(senderId).replace(/[^\d]/g, '');
      if (!config.allowedNumbers.includes(digits)) return;
    }

    if (isGroup) {
      const muted = (await cachedValue(`kinbot:mute:${chatId}`)) === '1';
      if (muted) {
        const admin = await responder.isAdmin(chatId, senderId);
        if (!admin) return;
      }
    }

    // A tap on a button or a list row arrives without text: it carries an id,
    // which is turned into the same command the person could have typed.
    let incomingText = text;
    const interactiveId = message.interactiveId || '';
    if (interactiveId.startsWith('guess:')) {
      const choice = Number(interactiveId.slice('guess:'.length));
      if (games.has(chatId)) {
        await answerGame({ chatId, senderId, choice, quoted });
      } else {
        await reply(chatId, M.guessNoGame(), quoted);
      }
      return;
    }
    if (interactiveId.startsWith('cmd:')) {
      incomingText = COMMAND_TRIGGERS[interactiveId.slice('cmd:'.length)] || '';
      if (!incomingText) return;
    }

    rememberPicture({ chatId, senderId, isGroup, quoted });

    // A voice note in the private chat is talk, not a command: read it first, then
    // the rest of the path treats it exactly like the same words typed.
    let voiceNote = null;
    if (!isGroup && voiceApi?.enabled && !incomingText && responder.hasMedia && responder.hasMedia(quoted)) {
      const media = audioInfoOf(quoted);
      if (media && isAudioMime(media.mimetype)) {
        try {
          const buffer = await responder.downloadMedia(quoted);
          if (buffer && buffer.length) {
            let said = '';
            if (voiceApi.groq) {
              try {
                said = await transcribeWithGroq(voiceApi.groq, { buffer, mimetype: media.mimetype });
              } catch (err) {
                logger.warn(`voice: groq transcribe failed (${err.message})`);
              }
            }
            if (!said) said = await transcribeAudio(voiceApi.provider, { buffer, mimetype: media.mimetype });
            if (said) {
              incomingText = said;
              voiceNote = { seconds: media.seconds || 0 };
              logger.log(`voice: transcribed ${buffer.length} bytes in, ${said.length} chars out`);
            } else {
              logger.log('voice: nothing understood');
            }
          }
        } catch (err) {
          logger.warn(`voice: transcribe failed (${err.message})`);
        }
      }
    }

    const command = parseCommand(incomingText);
    if (fromMe && (command.type === 'unknown' || command.type === 'empty')) return;

    // Asking for voice in words is as good as sending a voice note, and a chat
    // can leave voice on with .صوت تشغيل so every answer comes back spoken.
    const askedForVoice = /(فويس|صوت|بصوتك|voice)/i.test(String(incomingText || ''));
    let voiceChat = false;
    if (command.type === 'voice') {
      if (command.action === 'on' || command.action === 'off') {
        await kv.setValue(`kinbot:voice:${chatId}`, command.action === 'on' ? '1' : '0');
        await reply(chatId, command.action === 'on' ? M.voiceOn() : M.voiceOff(), quoted);
        return;
      }
      const on = (await cachedValue(`kinbot:voice:${chatId}`)) === '1';
      await reply(chatId, M.voiceStatus(on), quoted);
      return;
    }
    if (!isGroup) voiceChat = (await cachedValue(`kinbot:voice:${chatId}`)) === '1';
    const messageId = String(message.id || quoted?.key?.id || 'none');
    if (isGroup) {
      if (command.type !== 'unknown' && command.type !== 'empty') {
        logger.log(`group: id=${messageId} build=${BUILD} type=${command.type}${fromMe ? ' self=1' : ''}`);
      }
    } else {
      logger.log(
        `dm: id=${messageId} build=${BUILD} pid=${process.pid} type=${command.type}${selfChat ? ' self=1' : ''}`,
      );
    }

    // Talking to the bot: in its private chat every ordinary message is talk,
    // except a command or a link it should download. In a group only a tag, a
    // reply to the bot, or the command, which is what keeps it welcome there.
    // "يا لونه" — Luna answers in Kin's own voice. She is a persona in this bot,
    // not a bridge to the real conversation, and she says so when asked to do
    // something that needs real work.
    const luna = lunaTriggered({
      text: incomingText,
      isGroup,
      mentionedBot: Boolean(message.mentionedBot),
      repliedToBot: Boolean(message.repliedToBot),
    });
    if (luna.hit) {
      if (!aiApi?.provider?.enabled) {
        await reply(chatId, M.lunaOff(), quoted);
        return;
      }
      if (!aiApi.budget.take(chatId)) {
        await reply(chatId, M.aiBusy(), quoted);
        return;
      }
      const lunaAnswer = await answerWithModel({
        provider: aiApi.provider,
        askModel: aiApi.askModel,
        text: luna.question || incomingText,
        senderName: message.senderName,
        system: LUNA_PROMPT,
        onModelFail: ({ provider, model, status }) => {
          logger.log(`luna: ${provider}/${model} gave ${status}, trying the next in the chain`);
        },
        onAnswer: ({ provider, model }) => {
          logger.log(`luna: answered by ${provider}/${model} group=${isGroup}`);
        },
      });
      if (lunaAnswer.ok) {
        aiApi.budget.record(chatId);
        await reply(chatId, lunaAnswer.reply, quoted);
        logger.log(`luna: sent chars=${lunaAnswer.reply.length} group=${isGroup} asked=${Boolean(luna.question)}`);
      } else {
        await reply(chatId, M.lunaOff(), quoted);
        logger.warn(`luna: no answer (${lunaAnswer.reason})`);
      }
      return;
    }

    const wantsAi = shouldAnswer({
      text: incomingText,
      mentionedBot: Boolean(message.mentionedBot),
      repliedToBot: Boolean(message.repliedToBot),
      command: command.type === 'ask' ? 'ask' : null,
      direct: !isGroup,
      isCommand: command.type !== 'empty' && command.type !== 'unknown',
    });
    if (wantsAi && aiApi?.provider?.enabled) {
      const question = command.type === 'ask' ? command.question : incomingText;
      if (question) {
        if (!aiApi.budget.take(chatId)) {
          await reply(chatId, M.aiBusy(), quoted);
          return;
        }
        let answeredBy = '';
        const answer = await answerWithModel({
          provider: aiApi.provider,
          askModel: aiApi.askModel,
          text: question,
          senderName: message.senderName,
          onModelFail: ({ provider, model, status }) => {
            logger.log(`ai: ${provider}/${model} gave ${status}, trying the next in the chain`);
          },
          onAnswer: ({ provider, model }) => {
            answeredBy = `${provider}/${model}`;
          },
        });
        if (answer.ok) {
          aiApi.budget.record(chatId);
          // He sent a voice note, so the answer comes back as one. If the voice
          // path is off or fails, the text still goes out rather than nothing.
          if ((voiceNote || askedForVoice || voiceChat) && voiceApi?.replyEnabled) {
            try {
              // Voice engine order: Groq's Arabic model when its key exists (100 a
              // day), then Gemini's TTS (10 a day). Both go through the same
              // converter, so the note is identical in shape whichever speaks.
              const engines = [];
              if (voiceApi.groq && voiceApi.engine !== 'gemini') {
                engines.push(async () => speakWithGroq(voiceApi.groq, {
                  text: answer.reply,
                  model: voiceApi.groqTtsModel,
                  voice: voiceApi.groqTtsVoice,
                }));
              }
              if (voiceApi.engine !== 'groq') {
                engines.push(async () => speak(voiceApi.provider, {
                  text: answer.reply,
                  model: voiceApi.ttsModel,
                  voice: voiceApi.ttsVoice,
                }));
              }
              let speech = null;
              let lastVoiceError = null;
              for (const engine of engines) {
                try {
                  speech = await engine();
                  break;
                } catch (err) {
                  lastVoiceError = err;
                  logger.warn(`voice: engine failed (${err.message})`);
                }
              }
              if (!speech) throw lastVoiceError || new Error('no voice engine');
              const note = await pcmToVoiceNote(speech);
              await responder.sendVoice({ chatId, buffer: note.buffer, mimetype: note.mimetype, quoted });
              logger.log(`voice: replied with a voice note (${note.buffer.length} bytes)`);
              return;
            } catch (err) {
              logger.warn(`voice: reply failed, sending text instead (${err.message})`);
            }
          }
          logger.log(`ai: replied in a chat (${answer.reply.length} chars) by ${answeredBy || 'unknown'}`);
          if (!isGroup) logger.log(`dm: id=${messageId} build=${BUILD} branch=ai`);
          await reply(chatId, answer.reply, quoted);
          return;
        }
        logger.log(`ai: no reply (${answer.reason})`);
        // A private chat is a conversation, so a failed answer says so plainly
        // instead of falling through to the "unknown command" text.
        if (command.type === 'ask' || (!isGroup && command.type === 'unknown')) {
          logger.log(`dm: id=${messageId} build=${BUILD} branch=fallback reason=${answer.reason}`);
          await reply(chatId, M.aiFailed(BUILD), quoted);
          return;
        }
      }
    }

    if (command.type === 'empty') return;

    // A command written as a photo's caption is only the sticker command. A
    // video shared with the caption "تحميل" is still just a video.
    if (message.fromCaption && command.type !== 'sticker') return;

    if (command.type === 'help') {
      await sendMenu({ chatId, isGroup, quoted, senderName: message.senderName });
      return;
    }
    if (command.type === 'prayer') {
      await prayerFor({ chatId, city: command.city, quoted });
      return;
    }

    if (command.type === 'social') {
      await socialLookup({ chatId, query: command.query, quoted });
      return;
    }

    if (command.type === 'edit') {
      await editFor({ chatId, target: command.target, quoted });
      return;
    }

    if (command.type.startsWith('read_')) {
      await readerFor({ chatId, senderId, kind: command.type, chapter: command.chapter, quoted });
      return;
    }

    if (command.type === 'sticker') {
      await makeSticker({ chatId, senderId, quoted });
      return;
    }

    // A sticker that carries the video's own sound: the video's animation as the
    // sticker, its own audio attached, both cut from the same start.
    if (command.type === 'voice_sticker') {
      if (!featureFlags.voiceSticker) return;
      if (!quoted || !responder.hasMedia(quoted)) {
        await reply(chatId, M.voiceStickerUsage(), quoted);
        return;
      }
      // Encoding eleven seconds takes a while on a small instance, so the bot
      // answers at once instead of leaving the chat silent.
      await reply(chatId, M.voiceStickerWorking(), quoted);
      const started = Date.now();
      try {
        const media = await responder.downloadMedia(quoted);
        if (!media || !media.length) throw new Error('no media');
        const downloaded = Date.now();
        const built = await videoToVoiceSticker(media);
        const builtAt = Date.now();
        await responder.sendVoiceSticker({
          chatId,
          sticker: built.sticker,
          audio: built.audio,
          mimetype: built.mimetype,
          seconds: built.seconds,
          animated: built.animated,
        });
        logger.log(
          `voice-sticker: sent (${built.sticker.length} webp, ${built.frames || 0} frames, ` +
            `anim=${built.animationSeconds}s, ${built.audio.length} opus, audio=${built.audioSeconds}s, ` +
            `download=${downloaded - started}ms build=${builtAt - downloaded}ms send=${Date.now() - builtAt}ms)`,
        );
      } catch (err) {
        logger.warn(`voice-sticker: failed (${err.message})`);
        await reply(chatId, M.voiceStickerFailed(), quoted);
      }
      return;
    }

    // ".ايه ده": which anime is this picture from. The daily count is kept here
    // because trace.moe's limit is per IP per day and a silent stop is worse
    // than an honest "the searches are done for today".
    if (command.type === 'scene') {
      if (!featureFlags.scene) return;
      const picture = pictureFrom(quoted, message);
      if (!picture) {
        await reply(chatId, M.sceneNeedsPhoto(), quoted);
        return;
      }
      const dayKey = `kinbot:trace:${new Date().toISOString().slice(0, 10)}`;
      const used = Number(await kv.getValue(dayKey)) || 0;
      if (used >= TRACE_DAILY_LIMIT) {
        await reply(chatId, M.sceneQuota(), quoted);
        return;
      }
      await reply(chatId, M.sceneWorking(), quoted);
      const started = Date.now();
      try {
        const media = await responder.downloadMedia(picture);
        if (!media || !media.length) throw new Error('no media');
        const found = await sceneApi.searchScene(media);
        if (found.error === 'quota') {
          await reply(chatId, M.sceneQuota(), quoted);
          return;
        }
        if (found.error) throw new Error(found.error);
        await kv.setValue(dayKey, String(used + 1));
        const best = found.best;
        if (!best) {
          await reply(chatId, M.sceneNoMatch(), quoted);
          logger.log(`scene: no-match ms=${Date.now() - started} used=${used + 1}`);
          return;
        }
        const title = titleOf(best);
        const episode = best.episode ?? null;
        const at = clockOf(best.from);
        const similarity = Number(best.similarity) || 0;
        const level = confidenceOf(similarity);
        const anilistId = best.anilist?.id;
        const link = anilistId ? `https://anilist.co/anime/${anilistId}` : '';
        const body = level === 'unsure'
          ? M.sceneUnsure({ title, episode, at, similarity })
          : M.sceneCard({ title, episode, at, similarity, link, likely: level === 'likely' });
        await reply(chatId, body, quoted);
        logger.log(
          `scene: hit=${level} sim=${similarity.toFixed(3)} episode=${episode ?? '?'} at=${at} ` +
            `ms=${Date.now() - started} used=${used + 1}`,
        );
      } catch (err) {
        logger.warn(`scene: failed (${err.message})`);
        await reply(chatId, M.sceneFailed(), quoted);
      }
      return;
    }

    // ".بطء" and ".تسريع": the speed of a song, a voice note or a video, with the
    // sound either kept at its pitch or dropped with the speed.
    if (command.type === 'speed') {
      if (!featureFlags.speed) return;
      // Audio is not in the media list the responder checks (it is handled by
      // the transcription path), so a voice note or a song is detected here.
      const target = quoted && (responder.hasMedia(quoted) || audioInfoOf(quoted)) ? quoted : null;
      const kind = target ? (audioInfoOf(target) ? 'audioMessage' : directMediaTypeOf(target)) : null;
      const isVideo = kind === 'videoMessage';
      if (!target || (!isVideo && kind !== 'audioMessage')) {
        await reply(chatId, M.speedUsage(), quoted);
        return;
      }
      const audio = audioInfoOf(target);
      if (isVideo && audio && audio.seconds > VIDEO_MAX_SECONDS + 1) {
        await reply(chatId, M.speedVideoTooLong(VIDEO_MAX_SECONDS), quoted);
        return;
      }
      await reply(chatId, M.speedWorking({ speed: command.speed, mode: command.mode }), quoted);
      const started = Date.now();
      try {
        const media = await responder.downloadMedia(target);
        if (!media || !media.length) throw new Error('no media');
        const built = await speedApi.changeSpeed(media, {
          speed: command.speed,
          mode: command.mode,
          isVideo,
          maxSeconds: isVideo ? VIDEO_MAX_SECONDS : AUDIO_MAX_SECONDS,
        });
        if (built.kind === 'video') {
          await responder.sendVideoBuffer({ chatId, buffer: built.buffer, mimetype: built.mimetype, quoted });
        } else {
          // The length follows the speed, so the player shows the real duration.
          const seconds = audio?.seconds ? Math.round(audio.seconds / command.speed) : null;
          await responder.sendAudio({
            chatId,
            buffer: built.buffer,
            mimetype: built.mimetype,
            seconds,
            quoted,
          });
        }
        logger.log(
          `speed: ${command.direction} ${command.speed}x mode=${command.mode} kind=${built.kind} ` +
            `out=${built.buffer.length}B ms=${Date.now() - started}`,
        );
      } catch (err) {
        logger.warn(`speed: failed (${err.message})`);
        await reply(chatId, M.speedFailed(), quoted);
      }
      return;
    }

    // ".ريموف": the subject on a flat chroma green, or a transparent PNG.
    if (command.type === 'cutout') {
      if (!featureFlags.cutout) return;
      const picture = pictureFrom(quoted, message);
      if (!picture) {
        await reply(chatId, M.cutoutNeedsPhoto(), quoted);
        return;
      }
      const apiKey = cutoutApi.keyFromEnv();
      if (!apiKey) {
        await reply(chatId, M.cutoutNoKey(), quoted);
        return;
      }
      await reply(chatId, M.cutoutWorking(), quoted);
      const started = Date.now();
      try {
        const media = await responder.downloadMedia(picture);
        if (!media || !media.length) throw new Error('no media');
        const done = await cutoutApi.removeBackground(media, {
          mode: command.mode,
          provider: cutoutApi.providerFromEnv(),
          apiKey,
          size: cutoutApi.sizeFromEnv(),
        });
        if (done.error === 'credits') {
          await reply(chatId, M.cutoutCredits(), quoted);
          return;
        }
        if (done.error) throw new Error(done.error);
        await responder.sendImageBuffer({
          chatId,
          buffer: done.buffer,
          caption: M.cutoutDone({ mode: done.mode, color: GREEN_HEX }),
          mimetype: done.mimetype,
          width: done.width || undefined,
          height: done.height || undefined,
          quoted,
        });
        logger.log(
          `cutout: mode=${done.mode} color=${done.mode === 'green' ? GREEN_HEX : '-'} ` +
            `out=${done.buffer.length}B ms=${Date.now() - started}`,
        );
      } catch (err) {
        logger.warn(`cutout: failed (${err.message})`);
        await reply(chatId, M.cutoutFailed(), quoted);
      }
      return;
    }

    // ".مود": a numbered page of the Minecraft catalogue. What he was shown is
    // stored per chat, so the number he replies with still resolves after a
    // restart, and "6" always means the sixth line of the page he is looking at.
    if (command.type === 'mods') {
      if (!featureFlags.mods) return;
      // One message, the whole catalogue, numbered from one: Kin does not want
      // pages, he wants a list he scrolls. It goes out as plain text, not a
      // caption, so the caption limit does not apply to it.
      // One message: the clip with the numbered list as its caption. The caption
      // limit decides how many entries go out, so the list is cut in catalogue
      // order and every number still means a real entry.
      const fit = fitList({
        limit: M.MODS_CAPTION_LIMIT,
        catalog: modsApi.catalog,
        build: (items) => M.modsCaption({ items }),
      });
      const items = fit.items;
      const list = M.modsCaption({ items });
      await kv.setValue(stateKey(chatId), JSON.stringify(stateFor(items, 'mods')));
      // The clip first, the list straight after it: the list is 1,514 characters
      // so it cannot ride as the video's caption, and Kin wants the two to feel
      // like the commands menu. No quote strip on either: quoting his command
      // only puts a dark box over the top of the list.
      if (modsMedia) {
        try {
          // Log exactly what goes out: the byte size, the hash and the duration
          // of the file being streamed, so "the video is 20 MB" can be checked
          // against the file instead of guessed at.
          const { statSync, readFileSync } = await import('node:fs');
          const { createHash } = await import('node:crypto');
          const bytes = statSync(modsMedia).size;
          const sha = createHash('sha256').update(readFileSync(modsMedia)).digest('hex').slice(0, 16);
          await responder.sendVideo({
            chatId,
            videoPath: modsMedia,
            caption: list,
            seconds: MODS_VIDEO_SECONDS,
            mimetype: 'video/mp4',
            quoted: null,
          });
          logger.log(
            `mods: video sent file=${modsMedia} bytes=${bytes} sha256=${sha} seconds=${MODS_VIDEO_SECONDS} ` +
              `caption=${list.length} count=${items.length} dropped=${fit.dropped.length}`,
          );
          return;
        } catch (err) {
          logger.warn(`mods video failed, sending the caption alone: ${err.message}`);
        }
      }
      await reply(chatId, list, null);
      logger.log(`mods: no-video list count=${items.length} chars=${list.length}`);
      return;
    }

    // ".مابات": the maps catalogue, its own list with its own look. Same pick
    // by number as the mods, but maps are a separate thing to Kin.
    if (command.type === 'maps') {
      if (!featureFlags.mods) return;
      // Nothing is dropped: the catalogue goes out whole, in one message when it
      // fits and in ordered parts when it does not.
      const parts = splitList({
        limit: M.MAPS_TEXT_LIMIT,
        catalog: mapsApi.catalog,
        build: (items, part) => M.mapsList({ items, part }),
      });
      const items = parts.flat();
      await kv.setValue(stateKey(chatId), JSON.stringify(stateFor(items, 'maps')));
      let chars = 0;
      for (let index = 0; index < parts.length; index += 1) {
        const body = M.mapsList({ items: parts[index], part: { index: index + 1, total: parts.length } });
        chars += body.length;
        await reply(chatId, body, null);
      }
      logger.log(`maps: list count=${items.length} parts=${parts.length} chars=${chars}`);
      return;
    }

    // A text document the bot writes and sends as a .txt. No model call, so it
    // costs none of the daily AI quota.
    if (command.type === 'file') {
      if (!featureFlags.files) return;
      const body = String(command.body || '').trim();
      if (!body) {
        await reply(chatId, M.fileUsage(), quoted);
        return;
      }
      let cleanup = null;
      try {
        const doc = fileApi.textDocument({ body: body.slice(0, 8000), title: message.senderName || 'kin-ton' });
        const written = await fileApi.writeTempDocument(doc);
        cleanup = written.dir;
        await responder.sendFile({
          chatId,
          filePath: written.filePath,
          delivery: { kind: 'document', mimeType: doc.mimeType, fileName: doc.fileName },
          quoted,
        });
        logger.log(`file: sent ${doc.buffer.length} bytes`);
      } catch (err) {
        logger.warn(`file: failed (${err.message})`);
        await reply(chatId, M.fileFailed(), quoted);
      } finally {
        if (cleanup) {
          const { rm } = await import('node:fs/promises');
          await rm(cleanup, { recursive: true, force: true }).catch(() => {});
        }
      }
      return;
    }

    // An HTML game from our own template, uploaded because WhatsApp will not
    // take a .html document. No model call either.
    if (command.type === 'html_game') {
      if (!featureFlags.htmlGame) return;
      try {
        const game = buildGame({ kind: command.which || '' });
        const uploaded = await fileApi.uploadToFilebin({
          buffer: Buffer.from(game.html, 'utf8'),
          fileName: game.fileName,
          contentType: 'text/html; charset=utf-8',
        });
        logger.log(`game: uploaded ${game.fileName} (${Buffer.byteLength(game.html)} bytes)`);
        await reply(chatId, M.gameLink(uploaded.url), quoted);
      } catch (err) {
        logger.warn(`game: failed (${err.message})`);
        await reply(chatId, M.gameFailed(), quoted);
      }
      return;
    }

    if (command.type === 'group_lock' || command.type === 'group_unlock') {
      if (!isGroup) {
        await reply(chatId, M.groupOnly(), quoted);
        return;
      }
      await setGroupLock({ chatId, senderId, quoted, lock: command.type === 'group_lock' });
      return;
    }

    if (command.type === 'mention') {
      if (!isGroup) {
        await reply(chatId, M.groupOnly(), quoted);
        return;
      }
      await mentionAdmins({ chatId, quoted });
      return;
    }

    if (command.type === 'mute') {
      if (!isGroup) {
        await reply(chatId, M.groupOnly(), quoted);
        return;
      }
      if (command.action !== 'status' && !(await responder.isAdmin(chatId, senderId))) {
        await reply(chatId, M.notAdmin(), quoted);
        return;
      }
      const key = `kinbot:mute:${chatId}`;
      if (command.action === 'status') {
        const enabled = (await cachedValue(key)) === '1';
        await reply(chatId, M.muteStatus({ enabled }), quoted);
        return;
      }
      const wantOn = command.action === 'on';
      const saved = await kv.setValue(key, wantOn ? '1' : '0');
      groupState.delete(key);
      if (!saved) {
        await reply(chatId, M.groupSettingFailed(), quoted);
        return;
      }
      await reply(chatId, wantOn ? M.muteOn() : M.muteOff(), quoted);
      return;
    }

    if (command.type === 'developer') {
      await sendDeveloper({ chatId, quoted });
      return;
    }

    if (command.type === 'draw') {
      await sendDrawing({ chatId, description: command.description, quoted });
      return;
    }

    if (command.type === 'addon') {
      await sendAddon({ chatId, name: command.name, quoted, kind: kindFromText(command.kind || command.name) });
      return;
    }

    if (command.type === 'anime') {
      if (!featureFlags.anime) return;
      await sendAnime({ chatId, name: command.name, quoted });
      return;
    }

    if (command.type === 'manhwa') {
      await sendManhwa({ chatId, senderId, name: command.name, quoted });
      return;
    }

    if (command.type === 'recommend') {
      await sendRecommend({ chatId, genre: command.genre, quoted });
      return;
    }

    if (command.type === 'favorites') {
      await sendFavorites({
        chatId,
        senderId,
        action: command.action,
        name: command.name,
        chapter: command.chapter,
        quoted,
      });
      return;
    }

    if (command.type === 'images') {
      await sendImages({ chatId, query: command.query, quoted });
      return;
    }

    if (command.type === 'pinterest') {
      await sendPin({ chatId, url: command.url, quoted });
      return;
    }

    if (command.type === 'github') {
      await downloadRepo({ chatId, repo: command.repo, quoted });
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
    if (command.type === 'say') {
      if (!sayApi.enabled) {
        await reply(chatId, M.sayFailed(), quoted);
        return;
      }
      const said = String(command.text || '').trim();
      if (!said) {
        await reply(chatId, M.sayNeedText(), quoted);
        return;
      }
      if (!command.gender) {
        await reply(chatId, M.sayNeedGender(), quoted);
        return;
      }
      if (said.length > SAY_MAX_CHARS) {
        await reply(chatId, M.sayTooLong(SAY_MAX_CHARS), quoted);
        return;
      }
      await reply(chatId, M.sayWorking(), quoted);
      try {
        const note = await sayApi.say({ text: said, gender: command.gender });
        await responder.sendVoice({ chatId, buffer: note.buffer, mimetype: note.mimetype, quoted });
        logger.log(`say: sent ${note.engine} voice=${note.voice} opus=${note.buffer.length}`);
      } catch (err) {
        logger.warn(`say: failed (${err.message})`);
        await reply(chatId, M.sayFailed(), quoted);
      }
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
        // No game running, so a bare number is a pick from the mod page he was
        // last shown. Anything else stays silent, as Kin asked.
        if (command.type === 'answer' && command.bare) {
          const reading = await deliverReaderPick({ chatId, senderId, number: command.choice, quoted });
          if (reading) return;
          const picked = await deliverModPick({ chatId, number: command.choice, quoted });
          if (picked) return;
        }
        if (command.type === 'answer_missing' || !command.bare) {
          await reply(chatId, M.guessNoGame(), quoted);
        }
        return;
      }
      if (command.type === 'answer_missing') {
        await reply(chatId, M.guessNeedNumber(), quoted);
        return;
      }
      // A number the game does not have is a mod pick, not a wrong answer.
      if (command.wide && command.choice > 4) {
        const picked = await deliverModPick({ chatId, number: command.choice, quoted });
        if (picked) return;
      }
      await answerGame({ chatId, senderId, choice: command.choice, quoted });
      return;
    }

    if (command.type === 'download_missing_url') {
      await reply(chatId, M.missingUrl(), quoted);
      return;
    }
    if (command.type === 'unknown') {
      // Kin's rule (11 Dec): anything that is not a real command gets no reply
      // at all, in a DM or in a group. The old "مش فاهم الأمر" line annoyed
      // people, so it is gone; the message is logged so we can still see it
      // arrived. Silence is the answer.
      // The sender is masked (first four and last four digits) so a tester can be
      // told apart in the log without writing a full phone number into it. What
      // was said is never logged: people write personal things to this number,
      // and debugging needs the shape of the message, not the words.
      const ignoredDigits = String(senderId).replace(/[^\d]/g, '');
      const ignoredFrom =
        ignoredDigits.length > 8
          ? `${ignoredDigits.slice(0, 4)}***${ignoredDigits.slice(-4)}`
          : ignoredDigits || 'unknown';
      const ignoredText = String(incomingText || '').trim();
      logger.log(
        `ignored: id=${messageId} build=${BUILD} from=${ignoredFrom} ${isGroup ? `group=${chatId}` : 'dm'} shape=${messageShape(quoted)} chars=${ignoredText.length} dot=${ignoredText.startsWith('.') ? 1 : 0}`,
      );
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
