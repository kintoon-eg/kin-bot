import test from 'node:test';
import assert from 'node:assert/strict';
import { LUNA_PROMPT, buildLunaMessages, lunaTriggered } from '../src/luna.js';

test('Luna answers when she is called by name in a private chat', () => {
  assert.deepEqual(lunaTriggered({ text: 'يا لونه انتي مين' }), { hit: true, question: 'انتي مين' });
  assert.deepEqual(lunaTriggered({ text: 'يا لونا صباح الخير' }), { hit: true, question: 'صباح الخير' });
  assert.deepEqual(lunaTriggered({ text: '.لونا اعمليلي ملف' }), { hit: true, question: 'اعمليلي ملف' });
  assert.deepEqual(lunaTriggered({ text: 'لونا' }), { hit: true, question: '' });
  assert.deepEqual(lunaTriggered({ text: 'لونا يا قمر' }), { hit: true, question: 'قمر' });
  assert.deepEqual(lunaTriggered({ text: 'لونا، عاملة ايه' }), { hit: true, question: 'عاملة ايه' });
});

test('a message that merely contains the word is not a call', () => {
  assert.equal(lunaTriggered({ text: 'لونه أحمر' }).hit, false);
  assert.equal(lunaTriggered({ text: 'هات اللون' }).hit, false);
  assert.equal(lunaTriggered({ text: '' }).hit, false);
  assert.equal(lunaTriggered({ text: 'صباح الخير' }).hit, false);
});

test('in a group she answers only when she is addressed', () => {
  assert.equal(lunaTriggered({ text: 'يا لونا ايه الاخبار', isGroup: true }).hit, false);
  assert.equal(lunaTriggered({ text: 'لونا', isGroup: true }).hit, false);
  assert.equal(
    lunaTriggered({ text: 'يا لونا ايه الاخبار', isGroup: true, mentionedBot: true }).hit,
    true,
  );
  assert.equal(
    lunaTriggered({ text: 'يا لونه قولي حاجة', isGroup: true, repliedToBot: true }).hit,
    true,
  );
});

test('what the model receives is Luna, not the bot default', () => {
  const messages = buildLunaMessages({ text: 'انتي مين', history: [{ role: 'user', text: 'هاي' }] });
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[0].content, LUNA_PROMPT);
  assert.match(LUNA_PROMPT, /كين/);
  assert.match(LUNA_PROMPT, /تليجرام/);
  assert.equal(messages.at(-1).content, 'انتي مين');
  assert.equal(messages.length, 3);
});
