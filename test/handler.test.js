import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { COMMANDS } from '../src/commands.js';
import { createHandler } from '../src/handler.js';
import { videoToVoiceSticker, VOICE_STICKER_SECONDS } from '../src/voice-sticker.js';
import { buildMenu } from '../src/menu.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { DownloadError } from '../src/downloader.js';

const VIDEO = new URL('../assets/menu.mp4', import.meta.url).pathname;

function setup(overrides = {}) {
  const calls = [];
  const responder = {
    sendText: async (chatId, body, quoted) => calls.push({ kind: 'text', chatId, body, quoted }),
    sendImage: async ({ chatId, imagePath, caption, quoted }) =>
      calls.push({ kind: 'image', chatId, imagePath, caption, quoted }),
    sendVideo: async ({ chatId, videoPath, caption, quoted }) => {
      if (overrides.failVideo) throw new Error('media rejected');
      calls.push({ kind: 'video', chatId, videoPath, caption, quoted });
    },
    sendFile: async ({ chatId, filePath, delivery }) =>
      calls.push({ kind: 'file', chatId, filePath, delivery }),
    hasMedia: (m) => !!(m && m.media),
    downloadMedia: async (m) => (m && m.media) || null,
    sendVoiceSticker: async (payload) => calls.push({ kind: 'voice-sticker', ...payload }),
    sendVoice: async (payload) => calls.push({ kind: 'voice', ...payload }),
    ...overrides.responder,
  };
  const downloads = [];
  const downloader = {
    download: async (url) => {
      downloads.push(url);
      return {
        filePath: '/tmp/x/video.mp4',
        sizeBytes: 3 * 1024 * 1024,
        delivery: { kind: 'video', mimeType: 'video/mp4' },
        cleanup: async () => {},
      };
    },
    ...overrides.downloader,
  };
  const config = {
    videoBytes: 64 * 1024 * 1024,
    documentBytes: 100 * 1024 * 1024,
    allowedGroups: [],
    allowedNumbers: [],
    menuMediaPath: VIDEO,
    ...overrides.config,
  };
  const limiter =
    overrides.limiter ||
    createRateLimiter({ windowMs: 10 * 60 * 1000, max: 3, dailyMax: 20 });
  const logger = { log() {}, warn() {}, error() {} };
  const handler = createHandler({
    config,
    responder,
    downloader,
    limiter,
    logger: overrides.logger || logger,
    startedAt: Date.now() - 65 * 60 * 1000,
    nameResolver: overrides.nameResolver || (async () => 'أحمد'),
    ...(overrides.commands ? { commands: overrides.commands } : {}),
    ...(overrides.sayApi ? { sayApi: overrides.sayApi } : {}),
  });
  return { handler, calls, downloads };
}

const dm = (text, extra = {}) => ({
  chatId: '201125649962@s.whatsapp.net',
  senderId: '201125649962@s.whatsapp.net',
  isGroup: false,
  text,
  senderName: 'كين',
  ...extra,
});

const group = (text, extra = {}) => ({
  chatId: '120363000000000000@g.us',
  senderId: '201000000000@s.whatsapp.net',
  isGroup: true,
  text,
  ...extra,
});

test('the menu goes out as the video and then the block, because the block no longer fits a caption', async () => {
  const { handler, calls } = setup();
  await handler(dm('.اوامر'));
  // Kin's block grew by one line (.صوت) and is now past WhatsApp's 1,024-unit
  // caption limit, so the video goes first and the block follows untouched.
  assert.equal(calls.length, 2);
  assert.equal(calls[0].kind, 'video');
  assert.equal(calls[0].videoPath, VIDEO);
  assert.ok(!calls[0].caption, 'no truncated caption on the video');
  assert.equal(calls[1].kind, 'text');
  assert.equal(calls[1].body, buildMenu());
  assert.match(calls[1].body, /𝗞𝗜𝗡 𝗧𝗢𝗡/);
  assert.match(calls[1].body, /⚡ الأوامر ⚡/);
});

test('without a media file the block still goes out on its own', async () => {
  const { handler, calls } = setup({ config: { menuMediaPath: '/nonexistent.mp4' } });
  await handler(dm('.اوامر'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].kind, 'text');
});

test('a video that will not send does not take the menu with it', async () => {
  const { handler, calls } = setup({ failVideo: true });
  await handler(dm('.اوامر'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].kind, 'text');
  assert.match(calls[0].body, /𝗞𝗜𝗡 𝗧𝗢𝗡/);
});

test('the menu is the same block whatever commands exist', async () => {
  const many = Array.from({ length: 40 }, (_, i) => ({
    id: `c${i}`,
    usage: `.أمر${i}`,
    description: 'وصف',
  }));
  const { handler, calls } = setup({ commands: many });
  await handler(dm('.اوامر'));
  const sent = calls.find((call) => call.kind === 'text' || call.caption);
  const body = sent.caption ?? sent.body;
  assert.ok(body, 'the block still goes out');
  assert.equal(body, buildMenu(), 'the block is fixed, whatever commands exist');
});

test('the group menu is the same fixed block', async () => {
  const { handler, calls } = setup({ nameResolver: async () => 'أصحاب كين' });
  await handler(group('.اوامر'));
  const sent = calls.find((call) => call.caption || call.kind === 'text');
  const body = sent.caption ?? sent.body;
  assert.match(body, /^🖤💎/);
  assert.match(body, /🛡️ الجروب 🛡️/);
});

test('a download in a DM acknowledges, then sends the video', async () => {
  const { handler, calls, downloads } = setup();
  await handler(dm('.تحميل https://vm.tiktok.com/ZMabc123/'));
  assert.deepEqual(downloads, ['https://vm.tiktok.com/ZMabc123/']);
  assert.equal(calls[0].kind, 'text');
  assert.match(calls[0].body, /بنزّل/);
  assert.equal(calls[1].kind, 'file');
  assert.equal(calls[1].delivery.kind, 'video');
});

test('the explicit command works in a group', async () => {
  const { handler, calls, downloads } = setup();
  await handler(group('.تحميل https://vm.tiktok.com/ZMabc123/'));
  assert.equal(downloads.length, 1);
  assert.equal(calls[1].kind, 'file');
});

test('a bare link in a group is just a link', async () => {
  const { handler, calls, downloads } = setup();
  await handler(group('https://vm.tiktok.com/ZMabc123/'));
  assert.equal(downloads.length, 0);
  assert.equal(calls.length, 0);
});

test('a command typed on the bot phone is answered in a DM', async () => {
  const { handler, calls } = setup();
  await handler(dm('.نقاطي', { fromMe: true }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].kind, 'text');
});

test('the same self-chat command is answered too', async () => {
  const { handler, calls } = setup();
  await handler(dm('.نقاطي', { fromMe: true, selfChat: true }));
  assert.equal(calls.length, 1);
});

test('chatter typed on the bot phone is never answered', async () => {
  const { handler, calls } = setup();
  await handler(dm('ازيك يا بوت', { fromMe: true }));
  assert.equal(calls.length, 0);
});

test('.صوت speaks the text in the gender asked for, as a voice note', async () => {
  const seen = [];
  const { handler, calls } = setup({
    sayApi: {
      enabled: true,
      say: async ({ text, gender }) => {
        seen.push({ text, gender });
        return { buffer: Buffer.alloc(4096, 1), mimetype: 'audio/ogg; codecs=opus', engine: 'edge', voice: 'v' };
      },
    },
  });
  await handler(dm('.صوت أهلاً بيك يا كين .ست'));
  assert.deepEqual(seen, [{ text: 'أهلاً بيك يا كين', gender: 'female' }]);
  assert.equal(calls[0].kind, 'text', 'it says it is working first');
  const voice = calls.find((call) => call.kind === 'voice');
  assert.ok(voice, 'the voice note went out');
  assert.ok(voice.buffer.length > 1000);
});

test('.صوت without a gender asks which voice instead of guessing', async () => {
  const { handler, calls } = setup({ sayApi: { enabled: true, say: async () => { throw new Error('should not run'); } } });
  await handler(dm('.صوت كلام من غير جنس'));
  assert.equal(calls.length, 1);
  assert.match(calls[0].body, /رجل/);
});

test('.صوت says so in Arabic when no voice can be made', async () => {
  const { handler, calls } = setup({ sayApi: { enabled: true, say: async () => { throw new Error('edge tts http 403'); } } });
  await handler(dm('.صوت أهلاً .رجل'));
  const last = calls[calls.length - 1];
  assert.match(last.body, /مش راضي يتعمل/);
});

test('a command typed on the bot phone in a group is answered', async () => {
  const lines = [];
  const { handler, calls } = setup({
    logger: { log: (line) => lines.push(line), warn() {}, error() {} },
  });
  await handler(group('.نقاطي', { fromMe: true }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].kind, 'text');
  assert.ok(lines.some((line) => line.startsWith('group:') && line.includes('self=1')), lines.join(' | '));
});

test('chatter typed on the bot phone in a group is still ignored', async () => {
  const { handler, calls } = setup();
  await handler(group('ازيك يا شباب', { fromMe: true }));
  assert.equal(calls.length, 0);
});

test('ordinary chatter is ignored in a group and in a DM alike', async () => {
  const { handler, calls } = setup();
  await handler(group('ازيك يا جماعة'));
  assert.equal(calls.length, 0);
  await handler(dm('ازيك'));
  assert.equal(calls.length, 0, 'a message that is not a command gets no reply');
});

test('an ordinary message in a DM gets no reply at all, and is logged', async () => {
  const lines = [];
  const { handler, calls } = setup({
    logger: { log: (line) => lines.push(line), warn() {}, error() {} },
  });
  await handler(dm('ازيك يا بوت'));
  assert.equal(calls.length, 0);
  const ignored = lines.find((line) => line.startsWith('ignored:'));
  assert.ok(ignored, lines.join(' | '));
  assert.match(ignored, /from=2011\*\*\*9962/, 'the sender is masked, never in full');
  assert.equal(ignored.includes('201125649962'), false);
  assert.equal(ignored.includes('ازيك'), false, 'the words are never logged');
  assert.match(ignored, /shape=/, 'the shape is logged instead');
  assert.match(ignored, /chars=11/);
  assert.match(ignored, /dot=0/);
});

test('an ordinary message in a group gets no reply at all', async () => {
  const { handler, calls } = setup();
  await handler(group('ازيك يا شباب'));
  assert.equal(calls.length, 0);
});

test('a command typed with a missing argument is not treated as chatter', async () => {
  const lines = [];
  const { handler, calls } = setup({
    logger: { log: (line) => lines.push(line), warn() {}, error() {} },
  });
  await handler(dm('.تحميل'));
  assert.equal(calls.length, 1, 'it still explains how to use the command');
  assert.equal(lines.some((line) => line.startsWith('ignored:')), false);
});

test('a real command still answers after the silent path', async () => {
  const { handler, calls } = setup();
  await handler(dm('كلام عادي'));
  await handler(dm('.نقاطي'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].kind, 'text');
});

test('a group outside the allow list gets nothing', async () => {
  const { handler, calls } = setup({ config: { allowedGroups: ['999@g.us'] } });
  await handler(group('.اوامر'));
  assert.equal(calls.length, 0);
});

test('a DM from a number outside the allow list gets nothing', async () => {
  const { handler, calls } = setup({ config: { allowedNumbers: ['201000000000'] } });
  await handler(dm('.اوامر'));
  assert.equal(calls.length, 0);
});

test('the fourth download in ten minutes is refused, and only once', async () => {
  const { handler, calls, downloads } = setup();
  for (let i = 0; i < 3; i += 1) {
    await handler(dm('.تحميل https://vm.tiktok.com/ZMabc123/'));
  }
  const before = calls.length;
  await handler(dm('.تحميل https://vm.tiktok.com/ZMabc123/'));
  await handler(dm('.تحميل https://vm.tiktok.com/ZMabc123/'));
  assert.equal(downloads.length, 3);
  assert.equal(calls.length, before + 1, 'one limit reply, not two');
  assert.match(calls.at(-1).body, /الحد/);
});

test('a second command in the same chat while downloading gets a busy reply', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { handler, calls } = setup({
    downloader: {
      download: async () => {
        await gate;
        return {
          filePath: '/tmp/x/video.mp4',
          sizeBytes: 1024,
          delivery: { kind: 'video', mimeType: 'video/mp4' },
          cleanup: async () => {},
        };
      },
    },
  });
  const first = handler(dm('.تحميل https://vm.tiktok.com/ZMabc123/'));
  await new Promise((r) => setTimeout(r, 10));
  await handler(dm('.تحميل https://vm.tiktok.com/ZMabc123/'));
  assert.ok(calls.some((call) => call.kind === 'text' && /بيتنزّل/.test(call.body)));
  release();
  await first;
});

test('a blocked download still produces a readable Arabic reply', async () => {
  const { handler, calls } = setup({
    downloader: {
      download: async () => {
        throw new DownloadError('blocked');
      },
    },
  });
  await handler(dm('.تحميل https://youtu.be/abc'));
  assert.equal(calls.at(-1).kind, 'text');
  assert.match(calls.at(-1).body, /رفض التحميل/);
});

test('a video over the cap is refused with the real number', async () => {
  const { handler, calls } = setup({
    downloader: {
      download: async () => ({
        filePath: '/tmp/x/big.mp4',
        sizeBytes: 200 * 1024 * 1024,
        delivery: { kind: 'too_large' },
        cleanup: async () => {},
      }),
    },
  });
  await handler(dm('.تحميل https://youtu.be/abc'));
  assert.match(calls.at(-1).body, /64 ميجا/);
});

test('a big video goes as a document when the transport allows it', async () => {
  const { handler, calls } = setup({
    downloader: {
      download: async () => ({
        filePath: '/tmp/x/big.mp4',
        sizeBytes: 40 * 1024 * 1024,
        delivery: { kind: 'document', mimeType: 'video/mp4', fileName: 'big.mp4' },
        cleanup: async () => {},
      }),
    },
  });
  await handler(dm('.تحميل https://youtu.be/abc'));
  assert.equal(calls.at(-1).kind, 'file');
  assert.equal(calls.at(-1).delivery.kind, 'document');
});

// The "never answer our own messages" rule lives in the client, not here: every
// send is recorded and an incoming fromMe message matching it is dropped as an
// echo before the handler ever sees it (see isOwnEcho in message-text.js).

test('a video replied to with .ملصق صوتي comes back as a voice sticker', async () => {
  const { handler, calls } = setup();
  const media = await readFile(VIDEO);
  await handler(dm('.ملصق صوتي', { quoted: { key: { id: 'q1' }, media } }));
  assert.equal(calls[0].kind, 'text', 'it answers at once, before the slow part');
  const sent = calls.find((call) => call.kind === 'voice-sticker');
  assert.ok(sent, 'the sticker went out');
  assert.ok(sent.sticker.length > 1000, 'a real webp');
  assert.ok(sent.audio.length > 1000, 'and its audio');
  assert.equal(sent.seconds, VOICE_STICKER_SECONDS);
  assert.ok(sent.sticker.length <= 500 * 1024, 'inside WhatsApp\'s 500 KB animated ceiling');
  const built = await videoToVoiceSticker(media);
  assert.ok(Math.abs(built.animationSeconds - built.audioSeconds) < 0.1, 'sound and picture end together');
  assert.ok(built.animationSeconds >= 14.5, 'it really runs the fifteen seconds asked for');
  assert.ok(Math.abs(built.audioSeconds - built.animationSeconds) < 0.05, 'the sound ends with the last frame');
});

test('.ملصق صوتي with nothing to reply to explains itself', async () => {
  const { handler, calls } = setup();
  await handler(dm('.ملصق صوتي'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].kind, 'text');
  assert.match(calls[0].body, /فيديو|صوت/);
});

test('the menu lists both sticker commands', async () => {
  const menu = buildMenu();
  assert.match(menu, /\.ملصق ━➤ رد على صورة/);
  assert.match(menu, /\.ملصق صوتي ━➤ من فيديو/);
  assert.match(menu, /\.انمي ━➤ معلومات أنمي/);
  assert.match(menu, /\.صوت ━➤ كلام بصوت \.رجل \/ \.ست/);
});

test('.انمي answers with a card from AniList, Arabic name and all', async () => {
  const seen = [];
  const anime = {
    id: 21,
    title: 'One Piece',
    english: 'One Piece',
    native: 'ワンピース',
    description: 'قرصان بيبحث عن الكنز.',
    cover: '',
    score: 88,
    genres: ['Action', 'Adventure'],
    episodes: 1100,
    status: 'RELEASING',
    year: 1999,
    format: 'TV',
    siteUrl: 'https://anilist.co/anime/21',
    links: [{ site: 'Crunchyroll', url: 'https://crunchyroll.com/one-piece' }],
  };
  const { handler, calls } = setup({
    responder: {},
  });
  const animeApi = {
    searchAnime: async (term) => {
      seen.push(term);
      return term === 'one piece' ? [anime] : [];
    },
  };
  // the handler takes the api through createHandler, so build it here directly
  const { createHandler } = await import('../src/handler.js');
  const built = createHandler({
    config: { videoBytes: 1, allowedGroups: [], allowedNumbers: [], menuMediaPath: VIDEO },
    responder: {
      sendText: async (chatId, body) => calls.push({ kind: 'text', body }),
      sendImageBuffer: async (payload) => calls.push({ kind: 'image', caption: payload.caption }),
      sendVideo: async () => {},
      hasMedia: () => false,
      downloadMedia: async () => null,
    },
    downloader: {},
    limiter: { take: () => true },
    logger: { log() {}, warn() {}, error() {} },
    startedAt: Date.now(),
    nameResolver: async () => 'كين',
    animeApi,
  });
  await built(dm('.انمي لوفي'));
  assert.deepEqual(seen[0], 'one piece', 'the Arabic alias becomes an English search');
  const sent = calls.find((call) => call.kind === 'image' || call.kind === 'text');
  assert.ok(sent, 'a card went out');
  const card = sent.caption || sent.body;
  assert.match(card, /One Piece/);
  assert.match(card, /الحلقات: 1100/);
  assert.match(card, /Crunchyroll/);
  void handler;
});

test('.انمي with no name explains how to use it', async () => {
  const calls = [];
  const { createHandler } = await import('../src/handler.js');
  const built = createHandler({
    config: { videoBytes: 1, allowedGroups: [], allowedNumbers: [], menuMediaPath: VIDEO },
    responder: {
      sendText: async (chatId, body) => calls.push({ body }),
      hasMedia: () => false,
      downloadMedia: async () => null,
    },
    downloader: {},
    limiter: { take: () => true },
    logger: { log() {}, warn() {}, error() {} },
    startedAt: Date.now(),
    nameResolver: async () => 'كين',
    animeApi: { searchAnime: async () => [] },
  });
  await built(dm('.انمي'));
  assert.match(calls[0].body, /\.انمي one piece/);
});
