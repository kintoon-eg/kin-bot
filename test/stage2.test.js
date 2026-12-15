import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { isEphemeral, mediaTypeOf } from '../src/message-text.js';

const GROUP = '120363000000000000@g.us';
const ME = '201125649962@s.whatsapp.net';

function harness(overrides = {}) {
  const sent = [];
  const values = new Map(overrides.values || []);
  const responder = {
    async sendText(chatId, body) {
      sent.push({ kind: 'text', chatId, body });
    },
    async sendImage() {},
    async sendImageBuffer({ chatId, buffer, mimetype, caption }) {
      sent.push({ kind: 'image_buffer', chatId, size: buffer.length, mimetype, caption });
    },
    async sendImageUrl({ chatId, url, caption }) {
      sent.push({ kind: 'image', chatId, url, caption });
    },
    async sendVideo({ chatId, videoPath, caption, delivery }) {
      sent.push({ kind: 'video', chatId, videoPath, caption, delivery });
    },
    async sendFile({ chatId, filePath, delivery }) {
      sent.push({ kind: 'file', chatId, filePath, delivery });
    },
    async sendSticker({ chatId, sticker }) {
      sent.push({ kind: 'sticker', chatId, size: sticker.length });
    },
    async sendMention({ chatId, text, mentions }) {
      sent.push({ kind: 'mention', chatId, text, mentions });
    },
    hasMedia(message) {
      if (isEphemeral(message)) return false;
      return Boolean(mediaTypeOf(message));
    },
    isEphemeralMedia(message) {
      return isEphemeral(message);
    },
    async downloadMedia() {
      return Buffer.from('not really an image');
    },
    async groupAdmins() {
      return overrides.admins ?? [`${ME}@s.whatsapp.net`, '201111111111@s.whatsapp.net'];
    },
    async isAdmin(chatId, jid) {
      return (overrides.admins ?? [`${ME}@s.whatsapp.net`]).some(
        (admin) => admin.split('@')[0] === String(jid).split('@')[0],
      );
    },
    async isBotAdmin() {
      return overrides.botAdmin ?? true;
    },
    async setGroupAnnouncement(chatId, locked) {
      sent.push({ kind: 'setting', chatId, locked });
    },
  };

  const kv = {
    async getValue(key) {
      return values.has(key) ? values.get(key) : null;
    },
    async setValue(key, value) {
      values.set(key, value);
      return true;
    },
  };

  const handler = createHandler({
    config: { videoBytes: 64 * 1024 * 1024, documentBytes: 100 * 1024 * 1024 },
    responder,
    downloader: overrides.downloader || {},
    limiter: createRateLimiter({ windowMs: 60000, max: 10, dailyMax: 100 }),
    logger: { log() {}, warn() {}, error() {} },
    kv,
    groupSettings: { welcomeEnabled: async () => true, setWelcome: async () => true },
    prayerApi: {
      async fetchTimings({ city }) {
        return {
          city,
          timezone: 'Africa/Cairo',
          date: '11 Dec 2026',
          timings: [
            { key: 'Fajr', label: 'الفجر', time: '05:02' },
            { key: 'Dhuhr', label: 'الظهر', time: '11:46' },
            { key: 'Asr', label: 'العصر', time: '14:42' },
            { key: 'Maghrib', label: 'المغرب', time: '17:02' },
            { key: 'Isha', label: 'العشاء', time: '18:22' },
          ],
        };
      },
    },
    socialApi: overrides.socialApi,
    readerStore: overrides.readerStore,
    editSearch: overrides.editSearch,
    editSearchApi: overrides.editSearchApi,
    githubApi: {
      parseRepo: (text) => {
        const match = String(text).match(/^([\w.-]+)\/([\w.-]+)$/);
        return match ? { owner: match[1], repo: match[2] } : null;
      },
      async downloadRepoZip({ repo }) {
        return {
          filePath: `/tmp/${repo}.zip`,
          sizeBytes: 1024,
          fileName: `${repo}.zip`,
          cleanup: async () => {},
        };
      },
    },
    stickerLib: overrides.stickerLib || {
      async imageToSticker() {
        return { webp: Buffer.alloc(256), cleanup: async () => {} };
      },
    },
  });

  return { handler, sent, values };
}

const group = (text, overrides = {}) => ({
  chatId: GROUP,
  senderId: ME,
  isGroup: true,
  text,
  quoted: null,
  fromMe: false,
  senderName: '',
  ...overrides,
});

const dm = (text, overrides = {}) => ({
  chatId: ME,
  senderId: ME,
  isGroup: false,
  text,
  quoted: null,
  fromMe: false,
  senderName: '',
  ...overrides,
});

test('a number after .اقرا starts that work, and .بعدين moves to the next chapter', async () => {
  const chapters = new Map([
    ['greatest-estate:1', Buffer.from('%PDF-1.4 chapter one')],
    ['greatest-estate:2', Buffer.from('%PDF-1.4 chapter two')],
  ]);
  const store = {
    async getChapter({ workId, chapter }) {
      const buffer = chapters.get(`${workId}:${chapter}`);
      return buffer ? { buffer, fileName: `${workId}-${chapter}.pdf` } : null;
    },
    async hasChapter() {
      return true;
    },
    async getPoster() {
      return { buffer: Buffer.from('jpeg-bytes'), contentType: 'image/jpeg' };
    },
  };
  const { handler, sent } = harness({ readerStore: store });
  await handler(dm('.اقرا'));
  assert.match(sent[0].body, /المهندس الأعظم/);
  await handler(dm('1'));
  // The cover and the description come first, then the chapter as before.
  const poster = sent.find((s) => s.kind === 'image_buffer');
  assert.ok(poster, 'the cover went out');
  assert.equal(poster.mimetype, 'image/jpeg');
  assert.match(sent.find((s) => s.kind === 'text' && s.body.includes('مهندس فقير'))?.body || '', /مهندس فقير/);
  const files = sent.filter((s) => s.kind === 'file');
  assert.equal(files.length, 1, 'chapter 1 arrived as one file');
  assert.equal(files[0].delivery.mimeType, 'application/pdf');
  assert.match(files[0].delivery.caption, /الترجمة: MangaMaster33 \/ MangaOnyx/);

  await handler(dm('.بعدين'));
  const second = sent.filter((s) => s.kind === 'file');
  assert.equal(second.length, 2, 'chapter 2 followed');
  assert.match(second[1].delivery.caption, /الفصل 2/);

  await handler(dm('.وقف'));
  assert.match(sent.at(-1).body, /الفصل 2/);
});

test('.اقرا lists the works, and the chapter moves say where to start', async () => {
  const list = harness();
  await list.handler(dm('.اقرا'));
  assert.match(list.sent[0].body, /الأعمال المتاحة/);
  assert.match(list.sent[0].body, /المهندس الأعظم/);

  const next = harness();
  await next.handler(dm('.بعدين'));
  assert.match(next.sent[0].body, /لسه مفتحتش أي عمل/);

  const where = harness();
  await where.handler(dm('.وقف'));
  assert.match(where.sent[0].body, /لسه مفتحتش أي عمل/);

  const prev = harness();
  await prev.handler(dm('.قبلين'));
  assert.match(prev.sent[0].body, /لسه مفتحتش أي عمل/);
});

test('.اذان posts the day of prayer times for the default city', async () => {
  const { handler, sent } = harness();
  await handler(dm('.اذان'));
  const body = sent[0].body;
  assert.match(body, /مواعيد الصلاة في Sohag/);
  assert.match(body, /الفجر: 05:02/);
  assert.match(body, /العشاء: 18:22/);
});

test('.اذان with a city stores it for that chat and uses it next time', async () => {
  const { handler, sent, values } = harness();
  await handler(dm('.اذان اسيوط'));
  assert.match(sent[0].body, /المدينة بقت اسيوط/);
  assert.equal(values.get(`kinbot:city:${ME}`), 'اسيوط');

  await handler(dm('.اذان'));
  assert.match(sent[1].body, /مواعيد الصلاة في اسيوط/);
});

test('.ملصق converts a replied-to image into a sticker', async () => {
  const { handler, sent } = harness();
  await handler(dm('.ملصق', { quoted: { key: { id: 'abc' }, message: { imageMessage: {} } } }));
  assert.equal(sent[0].body, 'بحوّل الصورة لملصق...');
  assert.equal(sent[1].kind, 'sticker');
  assert.ok(sent[1].size > 0);
});

test('.ملصق replied to a text message asks for a photo without promising a sticker', async () => {
  const { handler, sent } = harness();
  await handler(
    dm('.ملصق', {
      quoted: {
        key: { id: 'abc' },
        message: { extendedTextMessage: { text: 'hello', contextInfo: { stanzaId: 'abc' } } },
      },
    }),
  );
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /رد على صورة/);
});

test('.ملصق written on the photo itself makes a sticker', async () => {
  const { handler, sent } = harness();
  const photo = {
    key: { id: 'img1', remoteJid: ME },
    message: { imageMessage: { caption: '.ملصق' } },
  };
  await handler(dm('.ملصق', { quoted: photo, fromCaption: true }));
  assert.equal(sent[0].body, 'بحوّل الصورة لملصق...');
  assert.equal(sent[1].kind, 'sticker');
});

test('a photo captioned .تحميل is not a download command', async () => {
  const { handler, sent } = harness();
  const photo = {
    key: { id: 'img2', remoteJid: ME },
    message: { imageMessage: { caption: '.تحميل https://vm.tiktok.com/x' } },
  };
  await handler(dm('.تحميل https://vm.tiktok.com/x', { quoted: photo, fromCaption: true }));
  assert.equal(sent.length, 0);
});

test('.ملصق says the conversion failed, with its own line', async () => {
  const { handler, sent } = harness({
    stickerLib: {
      async imageToSticker() {
        throw new Error('ffmpeg exited 1');
      },
    },
  });
  await handler(dm('.ملصق', { quoted: { key: { id: 'abc' }, message: { imageMessage: {} } } }));
  assert.equal(sent[0].body, 'بحوّل الصورة لملصق...');
  assert.match(sent[1].body, /مقدرتش أحوّل/);
});

test('.ملصق uses the last picture the same person sent in a private chat', async () => {
  const { handler, sent } = harness();
  const photo = { key: { id: 'last1', remoteJid: ME }, message: { imageMessage: { mimetype: 'image/jpeg' } } };
  await handler(dm('', { quoted: photo, text: '' }));
  await handler(dm('.ملصق'));
  assert.equal(sent[0].body, 'بحوّل الصورة لملصق...');
  assert.equal(sent[1].kind, 'sticker');
});

test('in a group the last picture is never reused for someone else', async () => {
  const { handler, sent } = harness();
  const photo = { key: { id: 'g1', remoteJid: GROUP }, message: { imageMessage: {} } };
  await handler(group('', { quoted: photo, text: '', senderId: '201111111111@s.whatsapp.net' }));
  await handler(group('.ملصق', { senderId: '201999999999@s.whatsapp.net' }));
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /رد على صورة/);
});

test('a view-once picture is never kept or converted', async () => {
  const { handler, sent } = harness();
  const viewOnce = {
    key: { id: 'vo1', remoteJid: ME },
    message: { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } } },
  };
  await handler(dm('', { quoted: viewOnce, text: '' }));
  await handler(dm('.ملصق'));
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /رد على صورة/);

  const direct = harness();
  await direct.handler(dm('.ملصق', { quoted: viewOnce }));
  assert.equal(direct.sent.length, 1);
  assert.match(direct.sent[0].body, /رد على صورة/);
});

test('.ملصق with nothing to convert says so in one line and announces nothing', async () => {
  const { handler, sent } = harness();
  await handler(dm('.ملصق'));
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /رد على صورة/);
});

test('.ملصق with nothing to convert says so in one line and announces nothing', async () => {
  const { handler, sent } = harness();
  await handler(dm('.ملصق'));
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /رد على صورة/);
});

test('.ملصق without a photo asks for one', async () => {
  const { handler, sent } = harness();
  await handler(dm('.ملصق'));
  assert.match(sent[0].body, /رد على صورة/);
});

test('.قفل and .فتح change the group setting for an admin', async () => {
  const { handler, sent } = harness();
  await handler(group('.قفل'));
  assert.deepEqual(sent[0], { kind: 'setting', chatId: GROUP, locked: true });
  assert.match(sent[1].body, /الجروب اتقفل/);

  await handler(group('.فتح'));
  assert.equal(sent[2].locked, false);
  assert.match(sent[3].body, /اتفتح للكل/);
});

test('.قفل from someone who is not an admin is refused', async () => {
  const { handler, sent } = harness({ admins: ['201111111111@s.whatsapp.net'] });
  await handler(group('.قفل', { senderId: '201999999999@s.whatsapp.net' }));
  assert.match(sent[0].body, /للأدمنز بس/);
  assert.equal(sent.length, 1);
});

test('.قفل says so when the bot itself is not an admin', async () => {
  const { handler, sent } = harness({ botAdmin: false });
  await handler(group('.قفل'));
  assert.match(sent[0].body, /لازم تخلّيني أدمن/);
});

test('.منشن mentions every admin in the group', async () => {
  const { handler, sent } = harness();
  await handler(group('.منشن'));
  assert.equal(sent[0].kind, 'mention');
  assert.equal(sent[0].mentions.length, 2);
  assert.match(sent[0].text, /تنبيه للأدمنز \(2\)/);
});

test('.كتم switches the group to admins-only and silences other members', async () => {
  const { handler, sent } = harness();
  await handler(group('.كتم تشغيل'));
  assert.match(sent[0].body, /الأوامر بقت للأدمنز بس/);

  await handler(group('.احزر', { senderId: '201999999999@s.whatsapp.net' }));
  assert.equal(sent.length, 1, 'a non-admin command is ignored while muted');

  await handler(group('.احزر'));
  assert.equal(sent.length, 2, 'an admin still gets the game');
});

test('.جيتهاب sends the repository zip as a document', async () => {
  const { handler, sent } = harness();
  await handler(dm('.جيتهاب octocat/Hello-World'));
  assert.match(sent[0].body, /بنزّل الريبو/);
  assert.equal(sent[1].kind, 'file');
  assert.equal(sent[1].delivery.fileName, 'hello-world.zip');
  assert.equal(sent[1].delivery.mimeType, 'application/zip');
});

test('.جيتهاب with a bad name explains the format', async () => {
  const { handler, sent } = harness();
  await handler(dm('.جيتهاب'));
  assert.match(sent[0].body, /owner\/repo/);
});

// The Minecraft catalogue: pages of ten, and a number resolves to the entry on
// the page the chat was shown, which is what makes a pick survive a restart.
test('the mods caption fits WhatsApp and keeps the catalogue order', async () => {
  const mods = await import('../src/mods.js');
  const M = await import('../src/messages.js');
  const fit = mods.fitList({
    limit: M.MODS_CAPTION_LIMIT,
    catalog: mods.MOD_CATALOG,
    build: (items) => M.modsCaption({ items }),
  });
  const caption = M.modsCaption({ items: fit.items });
  assert.ok(caption.length <= M.MODS_CAPTION_LIMIT, `caption ${caption.length}`);
  assert.ok(fit.items.length >= 25, `only ${fit.items.length} entries fit`);
  assert.equal(fit.items[0].number, 1);
  assert.equal(fit.items.at(-1).number, fit.items.length);
  const state = mods.stateFor(fit.items, 'mods');
  assert.equal(mods.itemFromState(state, 1).slug, fit.items[0].slug);
  assert.equal(mods.itemFromState(state, fit.items.length + 1), null);
});

test('the maps list goes out whole, clean names, one version note at the top', async () => {
  const mods = await import('../src/mods.js');
  const M = await import('../src/messages.js');
  const { MAP_CATALOG } = await import('../src/map-catalog.js');
  assert.ok(MAP_CATALOG.length >= 50, `only ${MAP_CATALOG.length} maps`);
  for (const map of MAP_CATALOG) {
    if (map.linkOnly) {
      assert.match(map.url, /^https:\/\/mcpedl\.com\//);
      assert.ok(map.label, `${map.slug} needs a version label`);
      continue;
    }
    if (map.localFile) {
      // A world we host ourselves, because its licence allows it: the file has
      // to be there at the size the catalogue claims.
      const { statSync } = await import('node:fs');
      const path = await import('node:path');
      const { fileURLToPath } = await import('node:url');
      const here = path.dirname(fileURLToPath(import.meta.url));
      const size = statSync(path.join(here, '..', 'assets', 'worlds', map.localFile)).size;
      assert.equal(size, map.bytes, `${map.slug} bytes`);
    } else {
      assert.match(map.url, /^https:\/\/edge\.forgecdn\.net\/files\//);
    }
    assert.ok(map.ar && map.title && map.file && map.minEngine, map.slug);
    const parts = map.minEngine.split('.').map(Number);
    while (parts.length < 3) parts.push(0);
    assert.ok(parts[0] <= 1 && (parts[1] < 21 || (parts[1] === 21 && parts[2] <= 90)), `${map.slug} needs ${map.minEngine}`);
  }
  const parts = mods.splitList({
    limit: M.MAPS_TEXT_LIMIT,
    catalog: MAP_CATALOG,
    build: (items, part) => M.mapsList({ items, part }),
  });
  const all = parts.flat();
  assert.equal(all.length, MAP_CATALOG.length, 'nothing is dropped');
  assert.equal(all.at(-1).number, MAP_CATALOG.length);
  const first = M.mapsList({ items: parts[0], part: { index: 1, total: parts.length } });
  assert.match(first, /مضمونة على 1\.21\.90/);
  assert.ok(!/لـ 1\.21\.90\)$/.test(first.split('\n')[3]), 'names carry no version tag');
  const state = mods.stateFor(all, 'maps');
  assert.equal(mods.itemFromState(state, 2, MAP_CATALOG).slug, all[1].slug);
});

test('.بحث answers with the page picture and only the numbers the platform publishes', async () => {
  const seen = [];
  const { handler, sent } = harness({
    socialApi: {
      async lookupProfile({ input }) {
        seen.push(input);
        return {
          profile: {
            platform: 'tiktok',
            name: 'Wermax',
            handle: '@wermax',
            avatarUrl: 'https://p16.example/avatar.jpeg',
            followers: 22000,
            following: 114,
            likes: 1900000,
            videos: 276,
            about: 'Dm For Promo',
            topVideo: null,
          },
        };
      },
    },
  });
  await handler(dm('.بحث https://www.tiktok.com/@wermax'));
  assert.deepEqual(seen, ['https://www.tiktok.com/@wermax'], 'the link is passed through as typed');
  assert.equal(sent[0].kind, 'text');
  assert.match(sent[0].body, /ببحث عن/);
  const picture = sent.find((s) => s.kind === 'image');
  assert.ok(picture, 'the profile picture is sent with the report');
  assert.equal(picture.url, 'https://p16.example/avatar.jpeg');
  assert.match(picture.caption, /Wermax \(@wermax\)/);
  assert.match(picture.caption, /👥 متابعين: 22K/);
  assert.match(picture.caption, /➡️ بيتابع: 114/);
  assert.match(picture.caption, /❤️ لايكات: 1\.9M/);
  assert.match(picture.caption, /🎬 فيديوهات: 276/);
  assert.match(picture.caption, /تيك توك مش بيدي/, 'the missing top video is said out loud');
});

test('.بحث with a name sends the name, and a YouTube hit carries its most viewed video', async () => {
  const seen = [];
  const { handler, sent } = harness({
    socialApi: {
      async lookupProfile({ input }) {
        seen.push(input);
        return {
          profile: {
            platform: 'youtube',
            name: 'MrBeast',
            handle: '@MrBeast',
            avatarUrl: 'https://yt3.example/s160.jpg',
            followers: 531000000,
            following: null,
            likes: null,
            videos: 1000,
            about: 'SUBSCRIBE FOR A COOKIE!',
            topVideo: { title: 'Drive Around Earth', views: 143000000, url: 'https://youtu.be/x' },
          },
        };
      },
    },
  });
  await handler(dm('.بحث MrBeast'));
  assert.deepEqual(seen, ['MrBeast']);
  const picture = sent.find((s) => s.kind === 'image');
  assert.match(picture.caption, /👥 متابعين: 531M/);
  assert.ok(!/^➡️ بيتابع:/m.test(picture.caption), 'YouTube has no following count');
  assert.ok(!/^❤️ لايكات:/m.test(picture.caption), 'YouTube has no total likes');
  assert.match(picture.caption, /🔥 أعلى فيديو في القايمة: Drive Around Earth — 143M مشاهدة/);
  assert.match(picture.caption, /يوتيوب مش بينشر عدد اللايكات/);
});

test('.بحث sends the report first, then the top video itself', async () => {
  const downloads = [];
  const { handler, sent } = harness({
    downloader: {
      async download(url) {
        downloads.push(url);
        return { filePath: '/tmp/top.mp4', sizeBytes: 2 * 1024 * 1024, fileName: 'top.mp4', cleanup: async () => {} };
      },
    },
    socialApi: {
      async lookupProfile() {
        return {
          profile: {
            platform: 'youtube',
            name: 'X',
            handle: '@x',
            avatarUrl: 'https://yt3.example/a.jpg',
            followers: 1000,
            videos: 10,
            contentLine: 'أغلب فيديوهاته عن ماين كرافت.',
            topVideo: { title: 'Big build', views: 5000, url: 'https://youtu.be/abc', about: 'We built a castle.' },
            advice: [],
            adviceChecked: true,
          },
        };
      },
    },
  });
  await handler(dm('.بحث @x'));
  // the report is already out before the download is attempted
  assert.ok(sent.some((s) => s.kind === 'image' && /أعلى فيديو في القايمة/.test(s.caption)));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(downloads, ['https://youtu.be/abc']);
  const video = sent.find((s) => s.kind === 'video');
  assert.ok(video, 'the video was sent');
  assert.match(video.caption, /Big build/);
});

test('.بحث says plainly when YouTube will not serve the video', async () => {
  const { handler, sent } = harness({
    downloader: {
      async download() {
        const err = new Error('refused');
        err.code = 'download-failed';
        throw err;
      },
    },
    socialApi: {
      async lookupProfile() {
        return {
          profile: {
            platform: 'youtube',
            name: 'X',
            handle: '@x',
            avatarUrl: '',
            followers: 1000,
            videos: 10,
            contentLine: null,
            topVideo: { title: 'Big build', views: 5000, url: 'https://youtu.be/abc' },
            advice: [],
            adviceChecked: true,
          },
        };
      },
    },
  });
  await handler(dm('.بحث @x'));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(sent.some((s) => /مش راضي ينزل من السيرفر/.test(s.body || '')));
});

test('.ايديت with a link downloads that link and sends the file with credit', async () => {
  const downloads = [];
  const { handler, sent } = harness({
    downloader: {
      async download(url) {
        downloads.push(url);
        return { filePath: '/tmp/e.mp4', sizeBytes: 3 * 1024 * 1024, fileName: 'e.mp4', cleanup: async () => {} };
      },
    },
  });
  await handler(dm('.ايديت https://www.tiktok.com/@yianzzzzz/video/7491270682769132820'));
  const video = sent.find((s) => s.kind === 'video');
  assert.ok(video, 'the file was sent');
  assert.deepEqual(downloads, ['https://www.tiktok.com/@yianzzzzz/video/7491270682769132820']);
  assert.match(video.caption, /@yianzzzzz/);
});

test('.ايديت never sends the same video twice in a row, and remembers across a restart', async () => {
  const candidates = [
    { url: 'https://www.tiktok.com/@a/video/1', text: 'funk' },
    { url: 'https://www.tiktok.com/@b/video/2', text: 'funk' },
  ];
  const build = (values) =>
    harness({
      values,
      editSearch: { apiKey: 'k', baseUrl: 'https://x' },
      editSearchApi: { async findEdits() { return { candidates }; } },
      downloader: {
        async download(url) {
          return { filePath: '/tmp/e.mp4', sizeBytes: 1024, fileName: 'e.mp4', cleanup: async () => {} };
        },
      },
    });

  const first = build();
  await first.handler(dm('.ايديت لوفي'));
  assert.ok(first.sent.some((s) => s.kind === 'video'));

  // a fresh handler on the same store is what a restart looks like
  const second = build(first.values);
  await second.handler(dm('.ايديت لوفي'));
  const videos = second.sent.filter((s) => s.kind === 'video');
  assert.equal(videos.length, 1);
  const stored = [...first.values.entries()].find(([key]) => key.includes('kinbot:edits:'));
  assert.ok(stored, 'the memory was written to the store');
  const memory = JSON.parse(stored[1]);
  assert.equal(memory.last, '1', 'the first video is remembered');
});

test('.ايديت says so when nothing it found is a funk edit', async () => {
  const { handler, sent } = harness({
    editSearch: { apiKey: 'k', baseUrl: 'https://x' },
    editSearchApi: { async findEdits() { return { error: 'no-funk', found: 4 }; } },
  });
  await handler(dm('.ايديت لوفي'));
  assert.match(sent.at(-1).body, /مش لاقي إيديت لوفي مكتوب عليه funk/);
});

test('.ايديت with a name says it needs a search key instead of pretending', async () => {
  const { handler, sent } = harness({ editSearch: null });
  await handler(dm('.ايديت لوفي'));
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /محتاج مفتاح بحث/);
  assert.match(sent[0].body, /ابعتلي لينك الإيديت/);
});

test('.ايديت with a name tries three candidates and stops at the first that works', async () => {
  const tried = [];
  const { handler, sent } = harness({
    editSearch: { apiKey: 'k', baseUrl: 'https://api.example/search' },
    editSearchApi: {
      async findEdits() {
        return {
          candidates: [
            { url: 'https://www.tiktok.com/@a/video/1', text: 'funk' },
            { url: 'https://www.tiktok.com/@b/video/2', text: 'funk' },
            { url: 'https://www.tiktok.com/@c/video/3', text: 'funk' },
          ],
        };
      },
    },
    downloader: {
      async download(url) {
        tried.push(url);
        if (url.endsWith('/1')) throw Object.assign(new Error('gone'), { code: 'download-failed' });
        return { filePath: '/tmp/e.mp4', sizeBytes: 1024, fileName: 'e.mp4', cleanup: async () => {} };
      },
    },
  });
  await handler(dm('.ايديت لوفي'));
  assert.deepEqual(tried, ['https://www.tiktok.com/@a/video/1', 'https://www.tiktok.com/@b/video/2']);
  const video = sent.find((s) => s.kind === 'video');
  assert.ok(video);
  assert.match(video.caption, /إيديت لوفي/);
});

test('.بحث with nothing after it explains how to use it, and a miss says so plainly', async () => {
  const empty = harness();
  await empty.handler(dm('.بحث'));
  assert.match(empty.sent[0].body, /ابعت اللينك أو الاسم/);

  const miss = harness({
    socialApi: {
      async lookupProfile() {
        return { error: 'http-404' };
      },
    },
  });
  await miss.handler(dm('.بحث @nobody-here-xyz'));
  assert.equal(miss.sent.length, 2);
  assert.match(miss.sent[1].body, /مش لاقي حساب/);
  assert.equal(miss.sent.filter((s) => s.kind === 'image').length, 0);
});

test('picking the open-source bed wars sends the world we host, not a download', async () => {
  const { MAP_CATALOG } = await import('../src/map-catalog.js');
  const index = MAP_CATALOG.findIndex((m) => m.localFile);
  assert.ok(index >= 0, 'no self-hosted world in the catalogue');
  const map = MAP_CATALOG[index];

  const { handler, sent } = harness();
  await handler(dm('.مابات'));
  assert.match(sent[0].body, /مابات ماين كرافت/);
  await handler(dm(String(index + 1)));

  const file = sent.find((s) => s.kind === 'file');
  assert.ok(file, 'no file was sent');
  assert.ok(file.filePath.endsWith(map.localFile), file.filePath);
  assert.equal(file.delivery.caption, undefined);
  const { statSync, readFileSync } = await import('node:fs');
  assert.equal(statSync(file.filePath).size, map.bytes);
  assert.equal(readFileSync(file.filePath).subarray(0, 2).toString(), 'PK');
});

test('every mod also declares an engine old enough for both versions', async () => {
  const { MOD_CATALOG } = await import('../src/mod-catalog.js');
  assert.ok(MOD_CATALOG.length >= 30);
  for (const mod of MOD_CATALOG) {
    assert.ok(mod.minEngine, mod.slug);
    const parts = mod.minEngine.split('.').map(Number);
    while (parts.length < 3) parts.push(0);
    assert.ok(parts[0] <= 1 && (parts[1] < 21 || (parts[1] === 21 && parts[2] <= 90)), `${mod.slug} needs ${mod.minEngine}`);
  }
});

test('a mod file is only sent when what came back is really a zip', async () => {
  const mods = await import('../src/mods.js');
  const zip = Buffer.from('504b030400000000', 'hex');
  const ok = await mods.fetchModFile('https://example.test/a.mcaddon', {
    fetchImpl: async () => ({ ok: true, status: 200, arrayBuffer: async () => zip }),
  });
  assert.equal(ok.error, undefined);
  assert.equal(mods.looksLikeArchive(ok.buffer), true);
  const html = await mods.fetchModFile('https://example.test/a.mcaddon', {
    fetchImpl: async () => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from('<html>') }),
  });
  assert.equal(html.error, 'not-a-file');
});
