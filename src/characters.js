// Rounds for ".احزر". The pool itself is an index of Kitsu portraits
// (assets/characters-index.json, see src/character-pool.js); the picture is
// fetched for the round. This file only builds a round out of whatever pool it
// is handed, so it works the same for files and for URLs.

import { readFileSync } from 'node:fs';
import path from 'node:path';

export function loadCharacters(dir) {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'index.json'), 'utf8'));
  return manifest.characters.map((character) => ({
    ...character,
    path: path.join(dir, character.file),
  }));
}

// One round: the character to guess plus three wrong names, shuffled. rng is
// injectable so a test can pin the round.
export function pickRound(characters, rng = Math.random) {
  if (!Array.isArray(characters) || characters.length < 4) {
    throw new Error('the character pool needs at least four entries');
  }

  const rest = characters.slice();
  const character = rest.splice(Math.floor(rng() * rest.length), 1)[0];
  const options = [character];
  while (options.length < 4) {
    options.push(rest.splice(Math.floor(rng() * rest.length), 1)[0]);
  }

  for (let i = options.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }

  return { character, options, answerIndex: options.indexOf(character) };
}
