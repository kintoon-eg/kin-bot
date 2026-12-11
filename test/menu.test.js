import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMenu, MENU_CAPTION_LIMIT, MENU_TEXT } from '../src/menu.js';

test('the menu fits inside one WhatsApp caption', () => {
  assert.ok(buildMenu().length <= MENU_CAPTION_LIMIT);
});

test('the menu is the fixed block Kin wrote, line for line', () => {
  assert.equal(buildMenu(), MENU_TEXT);
  assert.equal(buildMenu().split('\n')[0], 'KIN TON');
  assert.match(MENU_TEXT, /\*الأوامر\*/);
  assert.match(MENU_TEXT, /\*الجروب\*/);
  assert.match(MENU_TEXT, /\*أدوات\*/);
  assert.match(MENU_TEXT, /\*معلومات\*/);
});

test('the caption carries no English words and no bullet characters', () => {
  const text = buildMenu().split('\n').slice(1).join('\n'); // the brand line is his, in Latin
  assert.doesNotMatch(text, /[A-Za-z]/);
  assert.doesNotMatch(text, /[•▪◆◈━]/);
});

test('every line is short enough to stay on one line', () => {
  for (const line of buildMenu().split('\n')) {
    assert.ok(line.length <= 34, `line too long: ${line}`);
  }
});

test('each command has one line in the right section', () => {
  const lines = buildMenu().split('\n');
  const section = (title) => {
    const start = lines.indexOf(title);
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => line.startsWith('*') || line === '');
    return (end === -1 ? rest : rest.slice(0, end)).filter(Boolean);
  };
  assert.equal(section('*الأوامر*').length, 3);
  assert.equal(section('*الجروب*').length, 5);
  assert.equal(section('*أدوات*').length, 4);
});
