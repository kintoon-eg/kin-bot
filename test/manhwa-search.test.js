// The local manhwa index: normalisation, the four matching passes, and the
// index entry turning into the card the handler already sends.

import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseText, buildEntries, searchEntries, toMedia, distance } from '../src/manhwa-search.js';

const RAW = {
  entries: [
    { i: 1, r: 'Solo Leveling', e: 'Solo Leveling', n: '나 혼자만 레벨업', s: ['Only I Level Up'], c: 'https://c/1.jpg', a: 84, ch: 201, st: 'FINISHED', g: ['Action'], p: 500000 },
    { i: 2, r: 'The Greatest Estate Developer', e: 'The Greatest Estate Developer', n: '역대급 영지 설계사', s: [], c: 'https://c/2.jpg', a: 82, ch: 180, st: 'RELEASING', g: ['Fantasy'], p: 400000 },
    { i: 3, r: 'Tower of God', e: 'Tower of God', n: '신의 탑', s: ['Kami no Tou'], c: 'https://c/3.jpg', a: 80, ch: 600, st: 'RELEASING', g: ['Action'], p: 450000 },
  ],
};

test('Arabic is folded before matching', () => {
  assert.equal(normaliseText('المهندس الأعظم'), normaliseText('المهندس الاعظم'));
  assert.equal(normaliseText('مانهوا  !!!  حلوة'), 'مانهوا حلوه');
  assert.equal(normaliseText('Tower  of—God'), 'tower of god');
});

test('edits are counted, and the count stops early', () => {
  assert.equal(distance('solo', 'solo'), 0);
  assert.equal(distance('solo', 'solu'), 1);
  assert.equal(distance('sololeveling', 'solo', 2), 3); // over the limit
});

test('exact beats prefix beats contains', () => {
  const entries = buildEntries(RAW);
  assert.equal(searchEntries(entries, 'Tower of God')[0].i, 3);
  assert.equal(searchEntries(entries, 'solo')[0].i, 1);
  assert.equal(searchEntries(entries, 'leveling')[0].i, 1);
});

test('a synonym and a romanised spelling both hit', () => {
  const entries = buildEntries(RAW);
  assert.equal(searchEntries(entries, 'Only I Level Up')[0].i, 1);
  assert.equal(searchEntries(entries, 'Kami no Tou')[0].i, 3);
});

test('a typo still finds the title', () => {
  const entries = buildEntries(RAW);
  assert.equal(searchEntries(entries, 'tower of gd')[0].i, 3);
  assert.equal(searchEntries(entries, 'solo levelin')[0].i, 1);
});

test('an index entry becomes the card the handler sends', () => {
  const entries = buildEntries(RAW);
  const [entry] = searchEntries(entries, 'solo leveling');
  const media = toMedia(entry);
  assert.equal(media.id, 1);
  assert.equal(media.title, 'Solo Leveling');
  assert.equal(media.cover, 'https://c/1.jpg');
  assert.equal(media.score, 84);
  assert.equal(media.chapters, 201);
  assert.equal(media.fromIndex, true);
});

test('nothing in common returns nothing', () => {
  const entries = buildEntries(RAW);
  assert.deepEqual(searchEntries(entries, 'بيتزا'), []);
});
