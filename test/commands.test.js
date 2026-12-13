import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, parseCommand, extractUrl, platformOf } from '../src/commands.js';

test('normalize strips the leading dot and invisible characters', () => {
  assert.equal(normalize('.اوامر'), 'اوامر');
  assert.equal(normalize('  .اوامر\u200f '), 'اوامر');
  assert.equal(normalize('...تحميل  رابط'), 'تحميل رابط');
});

test('normalize unifies Arabic letter variants', () => {
  assert.equal(normalize('.أوامر'), 'اوامر');
  assert.equal(normalize('.الأوامر'), 'الاوامر');
});

test('.اوامر returns help', () => {
  assert.deepEqual(parseCommand('.اوامر'), { type: 'help' });
  assert.deepEqual(parseCommand('اوامر'), { type: 'help' });
  assert.deepEqual(parseCommand('.الأوامر'), { type: 'help' });
  assert.deepEqual(parseCommand('.help'), { type: 'help' });
});

test('.تحميل with a link returns a download command', () => {
  const command = parseCommand('.تحميل https://vm.tiktok.com/ZMabc123/');
  assert.equal(command.type, 'download');
  assert.equal(command.url, 'https://vm.tiktok.com/ZMabc123/');
});

test('.تحميل without a link asks for one', () => {
  assert.deepEqual(parseCommand('.تحميل'), { type: 'download_missing_url' });
  assert.deepEqual(parseCommand('.تحميل فيديو حلو'), { type: 'download_missing_url' });
});

test('a bare link is treated as a download', () => {
  const command = parseCommand('https://www.instagram.com/reel/Cabc123/');
  assert.equal(command.type, 'download');
});

test('a link without a scheme gets https', () => {
  const command = parseCommand('.تحميل youtu.be/dQw4w9WgXcQ');
  assert.equal(command.type, 'download');
  assert.equal(command.url, 'https://youtu.be/dQw4w9WgXcQ');
});

test('unknown text is not a command', () => {
  assert.deepEqual(parseCommand('ازيك'), { type: 'unknown' });
  assert.deepEqual(parseCommand(''), { type: 'empty' });
});

test('trailing punctuation is trimmed from links', () => {
  assert.equal(extractUrl('شوف https://vm.tiktok.com/ZMabc123.'), 'https://vm.tiktok.com/ZMabc123');
});

test('platforms are detected by host', () => {
  assert.equal(platformOf('https://vm.tiktok.com/ZMabc123/'), 'tiktok');
  assert.equal(platformOf('https://www.tiktok.com/@user/video/123'), 'tiktok');
  assert.equal(platformOf('https://youtu.be/dQw4w9WgXcQ'), 'youtube');
  assert.equal(platformOf('https://www.youtube.com/shorts/abc'), 'youtube');
  assert.equal(platformOf('https://www.instagram.com/reel/Cabc123/'), 'instagram');
  assert.equal(platformOf('https://vimeo.com/123'), 'unsupported');
  assert.equal(platformOf('not a url'), 'unsupported');
});

test('.صوت with a gender at the end is a speak command', () => {
  assert.deepEqual(parseCommand('.صوت أهلاً بيك يا كين .رجل'), {
    type: 'say',
    text: 'أهلاً بيك يا كين',
    gender: 'male',
  });
  assert.deepEqual(parseCommand('.صوت أهلاً بيك يا كين .ست'), {
    type: 'say',
    text: 'أهلاً بيك يا كين',
    gender: 'female',
  });
});

test('.صوت without a gender keeps the text and leaves the voice open', () => {
  const parsed = parseCommand('.صوت كلام من غير صوت محدد');
  assert.equal(parsed.type, 'say');
  assert.equal(parsed.gender, null);
  assert.equal(parsed.text, 'كلام من غير صوت محدد');
});

test('.صوت تشغيل is still the voice-reply switch, not a speak command', () => {
  assert.deepEqual(parseCommand('.صوت تشغيل'), { type: 'voice', action: 'on' });
  assert.deepEqual(parseCommand('.صوت'), { type: 'voice', action: 'status' });
});

// ".بطء" and ".تسريع": the word decides the direction, a number or a word
// decides the speed, and "غويط" asks for the deeper tape sound.
test('.بطء and .تسريع carry a speed and a sound', () => {
  assert.deepEqual(parseCommand('.بطء'), { type: 'speed', direction: 'slow', speed: 0.5, mode: 'same' });
  assert.deepEqual(parseCommand('.بطء نص'), { type: 'speed', direction: 'slow', speed: 0.5, mode: 'same' });
  assert.deepEqual(parseCommand('.بطء نص غويط'), { type: 'speed', direction: 'slow', speed: 0.5, mode: 'tape' });
  assert.deepEqual(parseCommand('.بطء 0.8'), { type: 'speed', direction: 'slow', speed: 0.8, mode: 'same' });
  assert.deepEqual(parseCommand('.تسريع'), { type: 'speed', direction: 'fast', speed: 1.5, mode: 'same' });
  assert.deepEqual(parseCommand('.تسريع ضعف'), { type: 'speed', direction: 'fast', speed: 2, mode: 'same' });
  assert.deepEqual(parseCommand('تسريع 1.2'), { type: 'speed', direction: 'fast', speed: 1.2, mode: 'same' });
});

// ".ريموف": the green by default, the transparent PNG when he asks for it.
test('.ريموف asks for green, .ريموف شفاف for transparent', () => {
  assert.deepEqual(parseCommand('.ريموف'), { type: 'cutout', mode: 'green' });
  assert.deepEqual(parseCommand('.ريموف شفاف'), { type: 'cutout', mode: 'transparent' });
});

// ".مود": the Minecraft catalogue, and ".مود 2" for the second page.
test('.مود opens the catalogue and takes a page number', () => {
  assert.deepEqual(parseCommand('.مود'), { type: 'mods', page: 1 });
  assert.deepEqual(parseCommand('.مود 2'), { type: 'mods', page: 2 });
  assert.deepEqual(parseCommand('مود 3'), { type: 'mods', page: 3 });
  assert.deepEqual(parseCommand('.مود 0'), { type: 'mods', page: 1 });
});
