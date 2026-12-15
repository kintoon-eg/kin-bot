// The ".اوامر" menu: Kin's block, exactly as he wrote it, sent as one message.

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMenu, buildMenuExtra, MENU_CAPTION_LIMIT, MENU_EXTRA_TEXT, MENU_TEXT, menuPlan } from '../src/menu.js';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';

test('the menu is the fixed block Kin wrote, line for line', () => {
  const lines = buildMenu().split('\n');
  assert.equal(buildMenu(), MENU_TEXT);
  assert.equal(lines[0], '🖤💎╔═══════════════════════╗💎🖤');
  assert.equal(lines[1], '        👑 𝗞𝗜𝗡 𝗧𝗢𝗡 👑');
  assert.equal(lines[2], '      ✨ 𝗥𝗢𝗬𝗔𝗟 𝗕𝗢𝗧 ✨');
  assert.equal(lines[3], '🖤💎╚═══════════════════════╝💎🖤');
  assert.equal(lines.at(-1), '💎✨ 𝗞𝗜𝗡 𝗧𝗢𝗡 • 𝗧𝗛𝗘 𝗞𝗜𝗡𝗚 ✨💎');
});

// The anime section carries 🎌 instead of ⚜️, which is the mockup Kin drew, so
// the shape is checked without pinning the ornament.
test('every section header has the same shape', () => {
  const headers = buildMenu()
    .split('\n')
    .filter((line) => line.startsWith('╭'));
  assert.equal(headers.length, 5);
  for (const header of headers) {
    assert.match(header, /^╭━━━〔 .+ .+ .+ 〕━━━╮$/u);
    assert.equal([...header].filter((c) => c === '━').length, 6);
  }
});

test('all four sections are there with their commands', () => {
  const text = buildMenu();
  for (const word of ['الأوامر', 'الجروب', 'أدوات', 'معلومات']) assert.ok(text.includes(word), word);
  for (const command of [
    '.تحميل', '.احزر', '.نقاطي',
    '.قفل', '.فتح', '.منشن', '.كتم', '.ترحيب',
    '.صور', '.مانهوا', '.ترشيح', '.مفضلة', '.اذان', '.ملصق', '.جيتهاب', '.المطور',
    '.بطء', '.تسريع', '.مود', '.مابات',
  ]) {
    assert.ok(text.includes(command), command);
  }
});

test('the block fits a WhatsApp caption again, after compacting the formatting', () => {
  // WhatsApp counts UTF-16 units. Adding .صوت took the block to 1,057, nine past
  // the limit, so the formatting gave the room back: one space of indent on each
  // command line and the long dash in the arrow. Adding .بطء / .تسريع then cost
  // 32 more, paid for by the empty "┃" rows inside each box and two dashes off
  // every box floor. The Minecraft section then needed a box of its own: the
  // معلومات box was folded into أدوات (its two lines are still there), the blank
  // rows between boxes went, and every floor lost ten dashes. No command was
  // dropped; 994 of 1,024.
  // .مابات then added its own line to the Minecraft box: 1,022 of 1,024, with
  // both commands visible and nothing dropped.
  assert.ok(buildMenu().length <= MENU_CAPTION_LIMIT);
  assert.equal(buildMenu().length, 1022);
});

test('the new section sits below his block, in his shape, and does not touch it', () => {
  const extra = buildMenuExtra();
  assert.equal(extra, MENU_EXTRA_TEXT);
  assert.ok(extra.includes('قسم الانبهار'));
  assert.ok(extra.includes('.بحث') && extra.includes('.ايديت'));
  const lines = extra.split('\n');
  assert.match(lines[0], /^╭━━━〔 .+ .+ .+ 〕━━━╮$/u);
  assert.match(lines.at(-1), /^╰━+╯$/u);
  for (const line of lines.slice(1, -1)) assert.match(line, /^┃ .+ ➤ .+$/u);
  // his block is still exactly what it was, and still fits on its own
  assert.equal(buildMenu(), MENU_TEXT);
  assert.equal(buildMenu().length, 1022);
  assert.ok(extra.length < MENU_CAPTION_LIMIT);
});

test('the plan is a caption while the block fits, and media-then-text after', () => {
  assert.equal(menuPlan({ units: 1022, hasMedia: true }), 'caption');
  assert.equal(menuPlan({ units: 1024, hasMedia: true }), 'caption');
  assert.equal(menuPlan({ units: 1025, hasMedia: true }), 'media-then-text');
  assert.equal(menuPlan({ units: 1022, hasMedia: false }), 'text');
});

test('.اوامر without media sends the block alone', async () => {
  const sent = [];
  const responder = {
    async sendText(chatId, body) { sent.push({ kind: 'text', body }); },
    async sendVideo() { sent.push({ kind: 'video' }); },
    async sendImage() { sent.push({ kind: 'image' }); },
    async sendImageBuffer() { sent.push({ kind: 'buffer' }); },
    hasMedia() { return false; },
    isEphemeralMedia() { return false; },
    async downloadMedia() { return null; },
    async groupAdmins() { return []; },
    async isAdmin() { return true; },
    async isBotAdmin() { return true; },
    async setGroupAnnouncement() {},
  };
  const handler = createHandler({
    config: { menuMediaPath: '/nonexistent.mp4', interactive: false },
    responder,
    downloader: {},
    limiter: createRateLimiter({ windowMs: 60000, max: 10, dailyMax: 100 }),
    logger: { log() {}, warn() {}, error() {} },
    characters: [],
  });
  await handler({ chatId: '201125649962@s.whatsapp.net', senderId: '201125649962@s.whatsapp.net', isGroup: false, text: '.اوامر', quoted: null, fromMe: false, senderName: '' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'text');
  assert.equal(sent[0].body, buildMenu());
});
