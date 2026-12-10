// Runs the real download path with a stub yt-dlp, so the spawn, file discovery,
// size checks and cleanup are covered without touching the network.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDownloader, DownloadError } from '../src/downloader.js';

const silent = { log() {}, warn() {}, error() {} };

async function stubYtdlp(body) {
  const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-stub-'));
  const file = path.join(dir, 'yt-dlp');
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
  return file;
}

// Reads -o, substitutes the yt-dlp placeholders, writes a file of the given size.
function writeFileStub(kilobytes) {
  return [
    'out=""',
    'prev=""',
    'for a in "$@"; do',
    '  if [ "$prev" = "-o" ]; then out="$a"; fi',
    '  prev="$a"',
    'done',
    'out=$(printf %s "$out" | sed "s/%(id)s/vid/; s/%(ext)s/mp4/")',
    'mkdir -p "$(dirname "$out")"',
    `dd if=/dev/zero of="$out" bs=1024 count=${kilobytes} 2>/dev/null`,
    'exit 0',
  ].join('\n');
}

function downloaderFor(bin, overrides = {}) {
  return createDownloader(
    {
      ytdlpBin: bin,
      cookiesFile: '',
      downloadConcurrency: 1,
      downloadTimeoutMs: 5000,
      ...overrides,
    },
    silent,
  );
}

test('a successful download returns the file and can clean up after itself', async () => {
  const bin = await stubYtdlp(writeFileStub(1024));
  const downloader = downloaderFor(bin);
  const result = await downloader.download('https://vm.tiktok.com/ZMabc123/');

  assert.equal(result.attempt, 'progressive-mp4');
  assert.equal(result.sizeBytes, 1024 * 1024);
  assert.equal(result.delivery.kind, 'video');
  assert.match(result.filePath, /vid\.mp4$/);

  const dir = path.dirname(result.filePath);
  await result.cleanup();
  await assert.rejects(() => stat(dir));
});

test('a file over 16 MB is never returned as a video', async () => {
  const bin = await stubYtdlp(writeFileStub(17 * 1024));
  const downloader = downloaderFor(bin);
  await assert.rejects(
    () => downloader.download('https://vm.tiktok.com/ZMabc123/'),
    (err) => err instanceof DownloadError && err.code === 'too_large',
  );
});

test('a bot check becomes a blocked error, not a crash', async () => {
  const bin = await stubYtdlp(
    'echo "ERROR: Sign in to confirm you are not a bot" >&2\nexit 1',
  );
  const downloader = downloaderFor(bin);
  await assert.rejects(
    () => downloader.download('https://youtu.be/abc'),
    (err) => err instanceof DownloadError && err.code === 'blocked',
  );
});

test('a private video stops at the first attempt', async () => {
  const bin = await stubYtdlp('echo "ERROR: Private video. Sign in if you have been granted access" >&2\nexit 1');
  const downloader = downloaderFor(bin);
  await assert.rejects(
    () => downloader.download('https://www.instagram.com/reel/abc/'),
    (err) => err instanceof DownloadError && err.code === 'private',
  );
});

test('an unsupported site is refused without running yt-dlp', async () => {
  const downloader = downloaderFor('/nonexistent/yt-dlp');
  await assert.rejects(
    () => downloader.download('https://vimeo.com/12345'),
    (err) => err instanceof DownloadError && err.code === 'unsupported_platform',
  );
});

test('a hanging download is killed and reported', async () => {
  const bin = await stubYtdlp('sleep 30');
  const downloader = downloaderFor(bin, { downloadTimeoutMs: 300 });
  await assert.rejects(
    () => downloader.download('https://vm.tiktok.com/ZMabc123/'),
    (err) => err instanceof DownloadError && err.code === 'failed',
  );
});
