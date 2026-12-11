import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractText,
  isGroupChat,
  isIgnoredChat,
  isSelfChat,
  isOwnEcho,
} from '../src/message-text.js';

test('plain text messages are read', () => {
  assert.equal(extractText({ conversation: '.اوامر' }), '.اوامر');
  assert.equal(
    extractText({ extendedTextMessage: { text: '.تحميل https://vm.tiktok.com/ZMabc123/' } }),
    '.تحميل https://vm.tiktok.com/ZMabc123/',
  );
});

test('wrapped messages are unwrapped before reading', () => {
  const wrapped = {
    ephemeralMessage: { message: { extendedTextMessage: { text: '.اوامر' } } },
  };
  assert.equal(extractText(wrapped), '.اوامر');
});

test('a caption is not a command', () => {
  assert.equal(extractText({ imageMessage: { caption: '.تحميل https://youtu.be/x' } }), '');
  assert.equal(extractText({ videoMessage: { caption: '.اوامر' } }), '');
});

test('empty and missing messages are safe', () => {
  assert.equal(extractText(null), '');
  assert.equal(extractText({}), '');
  assert.equal(extractText({ reactionMessage: { text: '❤' } }), '');
});

test('group and ignored chats are told apart', () => {
  assert.equal(isGroupChat('120363000000000000@g.us'), true);
  assert.equal(isGroupChat('201125649962@s.whatsapp.net'), false);
  assert.equal(isIgnoredChat('status@broadcast'), true);
  assert.equal(isIgnoredChat('123@newsletter'), true);
  assert.equal(isIgnoredChat('201125649962@s.whatsapp.net'), false);
  assert.equal(isIgnoredChat(undefined), true);
});

import { resolveMediaMessage, unwrapMessage } from '../src/message-text.js';

test('resolveMediaMessage finds media in the message itself', () => {
  const message = { key: { remoteJid: 'x@s.whatsapp.net' }, message: { imageMessage: { url: 'u' } } };
  const resolved = resolveMediaMessage(message);
  assert.equal(resolved.type, 'imageMessage');
  assert.equal(resolved.target, message);
});

test('resolveMediaMessage finds the picture a command replied to', () => {
  const message = {
    key: { remoteJid: 'x@s.whatsapp.net' },
    message: {
      extendedTextMessage: {
        text: '.ملصق',
        contextInfo: {
          stanzaId: 'QUOTED',
          participant: 'p@s.whatsapp.net',
          quotedMessage: { imageMessage: { url: 'u' } },
        },
      },
    },
  };
  const resolved = resolveMediaMessage(message);
  assert.equal(resolved.type, 'imageMessage');
  assert.equal(resolved.target.key.id, 'QUOTED');
  assert.ok(resolved.target.message.imageMessage);
});

test('resolveMediaMessage unwraps an ephemeral quoted picture', () => {
  const message = {
    key: { remoteJid: 'x@s.whatsapp.net' },
    message: {
      extendedTextMessage: {
        text: '.ملصق',
        contextInfo: {
          stanzaId: 'Q2',
          quotedMessage: { ephemeralMessage: { message: { imageMessage: { url: 'u' } } } },
        },
      },
    },
  };
  assert.equal(resolveMediaMessage(message).type, 'imageMessage');
  assert.equal(unwrapMessage({ ephemeralMessage: { message: { imageMessage: {} } } }).imageMessage !== undefined, true);
});

test('resolveMediaMessage returns null when nothing carries media', () => {
  assert.equal(resolveMediaMessage({ key: {}, message: { extendedTextMessage: { text: 'hi' } } }), null);
  assert.equal(resolveMediaMessage({}), null);
});

test('the log shape names whether a reply carried a picture', async () => {
  const { messageShape } = await import('../src/message-text.js');
  assert.equal(
    messageShape({
      message: {
        extendedTextMessage: {
          text: '.ملصق',
          contextInfo: { stanzaId: 'x', quotedMessage: { imageMessage: {} } },
        },
      },
    }),
    'extendedTextMessage>reply:imageMessage',
  );
  assert.equal(messageShape({ message: { extendedTextMessage: { text: '.ملصق' } } }), 'extendedTextMessage>no-reply');
  assert.equal(messageShape({ message: { conversation: '.ملصق' } }), 'conversation>no-reply');
});

test('an image caption can carry the sticker command, a video caption cannot', async () => {
  const { extractImageCaption, extractText } = await import('../src/message-text.js');
  const image = { message: { imageMessage: { caption: '.ملصق' } } };
  assert.equal(extractImageCaption(image), '.ملصق');
  assert.equal(extractText(image.message), '');
  const video = { message: { videoMessage: { caption: '.تحميل' } } };
  assert.equal(extractImageCaption(video), '');
  assert.equal(extractText(video.message), '');
  // a disappearing photo still counts
  const viewOnce = { message: { viewOnceMessageV2: { message: { imageMessage: { caption: '.ملصق' } } } } };
  assert.equal(extractImageCaption(viewOnce), '.ملصق');
});


test('the chat with itself is recognised, and only that chat', () => {
  const self = '201125649962:12@s.whatsapp.net';
  assert.equal(isSelfChat('201125649962@s.whatsapp.net', self), true);
  assert.equal(isSelfChat('201125649962:3@s.whatsapp.net', self), true);
  assert.equal(isSelfChat('201094410087@s.whatsapp.net', self), false);
  assert.equal(isSelfChat('120363413950889541@g.us', self), false);
  assert.equal(isSelfChat(undefined, self), false);
});

test('an echo of our own send is caught by id, and by text inside the window', () => {
  const now = Date.now();
  const own = new Map([['ABC', { text: '.اوامر', at: now }]]);
  assert.equal(isOwnEcho({ id: 'ABC', text: '', now }, own), true);
  assert.equal(isOwnEcho({ id: 'ZZZ', text: '.اوامر', now }, own), true);
  assert.equal(isOwnEcho({ id: 'ZZZ', text: '.نقاطي', now }, own), false);
  assert.equal(isOwnEcho({ id: 'ZZZ', text: '.اوامر', now: now + 180000 }, own), false);
});

test('a menu reply that is read back is caught as our own echo', () => {
  const menu = ['🖤💎╔═══╗💎🖤', '┃  💠 .تحميل ━➤ نزّل فيديو من لينك', '╰────╯'].join('\n');
  const own = new Map([['MENU-ID', { text: menu, at: Date.now() }]]);
  assert.equal(isOwnEcho({ id: 'MENU-ID', text: menu }, own), true, 'by id');
  assert.equal(isOwnEcho({ id: 'OTHER', text: menu }, own), true, 'by text when the id is missing');
});
