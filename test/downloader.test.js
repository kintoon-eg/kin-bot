import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTEMPTS,
  VIDEO_MAX_BYTES,
  buildArgs,
  buildAttempts,
  classifyError,
  decideDelivery,
} from '../src/downloader.js';

test('the first attempt is a single progressive mp4 under the cap', () => {
  assert.equal(ATTEMPTS[0].id, 'progressive-mp4');
  assert.equal(ATTEMPTS[0].merge, false);
  assert.match(ATTEMPTS[0].selector, /ext=mp4/);
  assert.match(ATTEMPTS[0].selector, /filesize<=16M/);
});

test('the caps follow the transport: 64 MB attempts for a linked-device build', () => {
  const attempts = buildAttempts(64 * 1024 * 1024);
  assert.match(attempts[0].selector, /filesize<=64M/);
  assert.equal(attempts.at(-1).selector, 'wv*+wa/w');
});

test('later attempts get smaller, and the last one accepts anything', () => {
  assert.equal(ATTEMPTS.at(-1).id, 'merged-smallest');
  assert.equal(ATTEMPTS.at(-1).selector, 'wv*+wa/w');
});

test('args carry the size cap, no playlist, and the output template', () => {
  const args = buildArgs({
    attempt: ATTEMPTS[0],
    url: 'https://vm.tiktok.com/ZMabc123/',
    outDir: '/tmp/kinbot-test',
    cookiesFile: '',
  });
  assert.ok(args.includes('--no-playlist'));
  assert.equal(args[args.indexOf('--max-filesize') + 1], String(VIDEO_MAX_BYTES));
  assert.equal(args.at(-1), 'https://vm.tiktok.com/ZMabc123/');
  assert.ok(!args.includes('--merge-output-format'));
});

test('a merging attempt asks yt-dlp for mp4 and passes cookies when configured', () => {
  const args = buildArgs({
    attempt: ATTEMPTS[2],
    url: 'https://youtu.be/abc',
    outDir: '/tmp/x',
    cookiesFile: '/app/cookies.txt',
  });
  assert.equal(args[args.indexOf('--merge-output-format') + 1], 'mp4');
  assert.equal(args[args.indexOf('--cookies') + 1], '/app/cookies.txt');
});

test('delivery: mp4 under 16 MB goes as a video', () => {
  assert.deepEqual(decideDelivery('/tmp/a.mp4', 5 * 1024 * 1024), {
    kind: 'video',
    mimeType: 'video/mp4',
  });
  assert.deepEqual(decideDelivery('/tmp/a.3gp', 1024), {
    kind: 'video',
    mimeType: 'video/3gpp',
  });
});

test('delivery: over the cap, or a format WhatsApp refuses', () => {
  assert.equal(decideDelivery('/tmp/a.mp4', VIDEO_MAX_BYTES + 1).kind, 'too_large');
  assert.equal(decideDelivery('/tmp/a.webm', 2 * 1024 * 1024).kind, 'wrong_format');
  assert.equal(decideDelivery('/tmp/a.mkv', 2 * 1024 * 1024).kind, 'wrong_format');
});

test('delivery with a document channel: big video and odd formats go as files', () => {
  const limits = { videoBytes: 64 * 1024 * 1024, documentBytes: 100 * 1024 * 1024 };
  assert.equal(decideDelivery('/tmp/a.mp4', 40 * 1024 * 1024, limits).kind, 'video');
  assert.equal(decideDelivery('/tmp/a.webm', 5 * 1024 * 1024, limits).kind, 'document');
  assert.equal(decideDelivery('/tmp/a.mp4', 40 * 1024 * 1024, limits).mimeType, 'video/mp4');
  const big = decideDelivery('/tmp/a.mp4', 120 * 1024 * 1024, limits);
  assert.equal(big.kind, 'too_large');
});

test('errors are classified for the Arabic replies', () => {
  assert.equal(classifyError('ERROR: File is larger than max-filesize'), 'too_large');
  assert.equal(classifyError('Sign in to confirm you are not a bot'), 'blocked');
  assert.equal(classifyError('ERROR: HTTP Error 429: Too Many Requests'), 'blocked');
  assert.equal(classifyError('ERROR: Private video. Sign in if you have been granted access'), 'private');
  assert.equal(classifyError('ERROR: Video unavailable'), 'unavailable');
  assert.equal(classifyError('ERROR: Unsupported URL'), 'unsupported');
  assert.equal(classifyError('ffmpeg not found'), 'ffmpeg');
  assert.equal(classifyError('something else'), 'failed');
});
