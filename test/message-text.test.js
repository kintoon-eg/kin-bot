import test from 'node:test';
import assert from 'node:assert/strict';
import { extractText, isGroupChat, isIgnoredChat } from '../src/message-text.js';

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
