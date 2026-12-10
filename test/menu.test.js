import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS } from '../src/commands.js';
import { buildMenu, formatUptime, MENU_CAPTION_LIMIT, DECOR, TEXT } from '../src/menu.js';

test('the menu fits inside one WhatsApp caption', () => {
  const menu = buildMenu({ commands: COMMANDS, uptimeMs: 90 * 60 * 1000, recipientName: 'أحمد' });
  assert.ok(menu.length <= MENU_CAPTION_LIMIT, `menu was ${menu.length} characters`);
});

test('the command count is computed, not typed', () => {
  const two = buildMenu({ commands: COMMANDS, uptimeMs: 0 });
  const three = buildMenu({
    commands: [...COMMANDS, { id: 'x', usage: '.شيء', description: 'أمر تجريبي' }],
    uptimeMs: 0,
  });
  assert.match(two, new RegExp(`Commands: ${COMMANDS.length}`));
  assert.match(three, new RegExp(`Commands: ${COMMANDS.length + 1}`));
});

test('uptime is computed and readable', () => {
  assert.equal(formatUptime(0), '0m');
  assert.equal(formatUptime(90 * 1000), '1m');
  assert.equal(formatUptime(65 * 60 * 1000), '1h 05m');
  assert.equal(formatUptime(26 * 60 * 60 * 1000), '1d 2h');
});

test('the blocks appear in his order', () => {
  const menu = buildMenu({ commands: COMMANDS, uptimeMs: 1000, recipientName: 'أحمد' });
  const positions = [
    menu.indexOf(TEXT.brand),
    menu.indexOf(DECOR.rule),
    menu.indexOf(TEXT.welcomePerson('أحمد')),
    menu.indexOf(DECOR.mainMenu),
    menu.indexOf(DECOR.quickView),
    menu.indexOf('Mode: Public'),
    menu.indexOf('Uptime:'),
  ];
  assert.ok(positions.every((p) => p >= 0), 'every block is present');
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'blocks are in order');
});

test('a group gets the group welcome, a person gets theirs', () => {
  const group = buildMenu({ commands: COMMANDS, isGroup: true, recipientName: 'أصحاب كين' });
  const person = buildMenu({ commands: COMMANDS, isGroup: false, recipientName: 'أحمد' });
  assert.match(group, /أصحاب كين/);
  assert.match(person, /يا أحمد/);
  assert.ok(!person.includes('أهلاً بيكم'));
});

test('the quick view carries mode, prefix and the command count', () => {
  const menu = buildMenu({ commands: COMMANDS, uptimeMs: 0, mode: 'Public', prefix: '.' });
  assert.match(menu, /Mode: Public/);
  assert.match(menu, /Prefix: \./);
  assert.match(menu, new RegExp(`Commands: ${COMMANDS.length}`));
});

test('every command in the list appears in the menu', () => {
  const menu = buildMenu({ commands: COMMANDS, uptimeMs: 0 });
  for (const command of COMMANDS) {
    assert.ok(menu.includes(command.usage), `missing ${command.usage}`);
    assert.ok(menu.includes(command.description), `missing description of ${command.usage}`);
  }
});

test('a menu that outgrows a caption is detectable before sending', () => {
  const many = Array.from({ length: 40 }, (_, i) => ({
    id: `c${i}`,
    usage: `.أمر${i}`,
    description: 'وصف طويل نسبياً للأمر ده عشان نوصل للحد',
  }));
  const menu = buildMenu({ commands: many, uptimeMs: 0 });
  assert.ok(menu.length > MENU_CAPTION_LIMIT);
});
