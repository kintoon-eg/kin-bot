// Video download through yt-dlp. No re-encoding: every attempt either takes a
// single progressive file or stream-copies two tracks together with ffmpeg.
//
// The cap differs per transport: the official Cloud API takes video only up to
// 16 MB, while a linked-device WhatsApp client can send larger video and can
// also send an oversized file as a document.

import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { platformOf } from './commands.js';
import { createLimiter } from './queue.js';

export const VIDEO_MAX_BYTES = 16 * 1024 * 1024;

function megabytes(bytes) {
  return `${Math.floor(bytes / (1024 * 1024))}M`;
}

// Tried in order. Cheapest and most compatible first.
export function buildAttempts(maxBytes) {
  const cap = megabytes(maxBytes);
  return [
    {
      id: 'progressive-mp4',
      selector: `b[ext=mp4][filesize<=${cap}]/b[ext=mp4][filesize_approx<=${cap}]`,
      merge: false,
    },
    {
      id: 'progressive-360',
      selector: 'b[ext=mp4][height<=360]/b[ext=mp4]',
      merge: false,
    },
    {
      id: 'merged-low',
      selector: `bv*[height<=360][filesize<=${cap}]+ba/b[filesize<=${cap}]`,
      merge: true,
    },
    {
      id: 'merged-smallest',
      selector: 'wv*+wa/w',
      merge: true,
    },
  ];
}

export const ATTEMPTS = buildAttempts(VIDEO_MAX_BYTES);

export const DEFAULT_LIMITS = { videoBytes: VIDEO_MAX_BYTES, documentBytes: 0 };

export class DownloadError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'DownloadError';
    this.code = code;
    // The line yt-dlp printed, kept for the log so a failure can be explained.
    this.detail = detail || '';
  }
}

const MIME_BY_EXT = {
  '.mp4': 'video/mp4',
  '.3gp': 'video/3gpp',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
};

// Which send path a finished file gets. Video only for the formats WhatsApp
// plays, and only under the video cap; anything else can go as a document when
// the transport supports documents.
export function decideDelivery(filePath, sizeBytes, limits = DEFAULT_LIMITS) {
  const videoBytes = limits.videoBytes ?? VIDEO_MAX_BYTES;
  const documentBytes = limits.documentBytes ?? 0;
  const ext = path.extname(filePath).toLowerCase();
  const mimeType = MIME_BY_EXT[ext] || 'application/octet-stream';
  const isPlayable = ext === '.mp4' || ext === '.3gp';

  if (isPlayable && sizeBytes <= videoBytes) {
    return { kind: 'video', mimeType: ext === '.3gp' ? 'video/3gpp' : 'video/mp4' };
  }
  if (documentBytes > 0 && sizeBytes <= documentBytes) {
    return { kind: 'document', mimeType, fileName: path.basename(filePath) };
  }
  if (sizeBytes > Math.max(videoBytes, documentBytes)) return { kind: 'too_large' };
  return { kind: 'wrong_format' };
}

// The last line yt-dlp printed, with any URL cut out, is what tells a person
// what actually went wrong. It goes in the log, never to the chat.
export function reasonFromStderr(stderr) {
  const lines = String(stderr || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const last = lines.length ? lines[lines.length - 1] : '';
  return last.replace(/https?:\/\/\S+/g, '<url>').slice(0, 200);
}

export function classifyError(stderr) {
  const text = String(stderr || '');
  if (/max-filesize/i.test(text)) return 'too_large';
  // YouTube refusing to hand over a player response is its anti-bot answer to a
  // datacenter IP, not a broken link: say that instead of "something went wrong".
  if (/failed to extract any player response|player response|sign in to confirm|not a bot/i.test(text)) return 'blocked';
  if (/sign in to confirm|not a bot|cookies|--cookies/i.test(text)) return 'blocked';
  if (/private video|login required|members-only|age.restricted|requested content is not available/i.test(text)) return 'private';
  if (/http error 403|http error 429|rate.?limit/i.test(text)) return 'blocked';
  if (/video unavailable|has been removed|no longer available/i.test(text)) return 'unavailable';
  if (/unsupported url|no video formats|unable to extract|no video/i.test(text)) return 'unsupported';
  if (/ffmpeg|ffprobe/i.test(text)) return 'ffmpeg';
  return 'failed';
}

export function buildArgs({ attempt, url, outDir, cookiesFile, maxBytes = VIDEO_MAX_BYTES }) {
  const args = [
    '--no-playlist',
    '--no-warnings',
    '--no-progress',
    '--no-part',
    '--restrict-filenames',
    '--socket-timeout', '20',
    '--retries', '2',
    '--max-filesize', String(maxBytes),
    '-f', attempt.selector,
    '-o', path.join(outDir, '%(id)s.%(ext)s'),
  ];
  if (attempt.merge) args.push('--merge-output-format', 'mp4');
  if (cookiesFile) args.push('--cookies', cookiesFile);
  args.push(url);
  return args;
}

function runYtdlp(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    let stderr = '';
    let settled = false;
    let timer = null;
    let child;
    try {
      // Own process group, so a timeout can take yt-dlp and its children down together.
      child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    } catch (err) {
      resolve({ code: -1, stderr: String(err.message || err) });
      return;
    }
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    timer = setTimeout(() => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // already gone
        }
      }
      finish({ code: -1, stderr: 'timeout' });
    }, timeoutMs);

    child.stderr.on('data', (chunk) => {
      if (stderr.length < 8000) stderr += chunk.toString();
    });
    child.on('error', (err) => finish({ code: -1, stderr: String(err.message || err) }));
    child.on('close', (code) => finish({ code, stderr }));
  });
}

async function pickDownloadedFile(dir) {
  const entries = await readdir(dir);
  const files = [];
  for (const name of entries) {
    if (name.endsWith('.part') || name.endsWith('.ytdl')) continue;
    const full = path.join(dir, name);
    const info = await stat(full);
    if (info.isFile() && info.size > 0) files.push({ filePath: full, sizeBytes: info.size });
  }
  files.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return files[0] || null;
}

export function createDownloader(config, logger = console) {
  const limit = createLimiter(Math.max(1, config.downloadConcurrency || 1));
  const limits = {
    videoBytes: config.videoBytes ?? VIDEO_MAX_BYTES,
    documentBytes: config.documentBytes ?? 0,
  };
  const attempts = buildAttempts(Math.max(limits.videoBytes, limits.documentBytes || 0));

  async function attemptAll(url) {
    // A switch for hosts that cannot afford yt-dlp and ffmpeg in memory. Off
    // means the command answers instead of killing the process.
    if (config.downloadEnabled === false) throw new DownloadError('disabled');
    if (platformOf(url) === 'unsupported') throw new DownloadError('unsupported_platform');

    let lastCode = 'failed';
    let lastReason = '';
    for (const attempt of attempts) {
      const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-'));
      const args = buildArgs({
        attempt,
        url,
        outDir: dir,
        cookiesFile: config.cookiesFile,
        maxBytes: Math.max(limits.videoBytes, limits.documentBytes || 0),
      });
      const { code, stderr } = await runYtdlp(config.ytdlpBin, args, config.downloadTimeoutMs || 180000);

      if (code === 0) {
        const file = await pickDownloadedFile(dir);
        if (file) {
          const delivery = decideDelivery(file.filePath, file.sizeBytes, limits);
          if (delivery.kind === 'video' || delivery.kind === 'document') {
            logger.log(`download ok (${attempt.id}, ${file.sizeBytes} bytes, ${delivery.kind})`);
            return {
              ...file,
              attempt: attempt.id,
              delivery,
              cleanup: () => rm(dir, { recursive: true, force: true }),
            };
          }
          if (delivery.kind === 'too_large') lastCode = 'too_large';
          if (delivery.kind === 'wrong_format') lastCode = 'format';
        }
      } else {
        const classified = classifyError(stderr);
        if (classified === 'private' || classified === 'unavailable' || classified === 'unsupported') {
          await rm(dir, { recursive: true, force: true });
          throw new DownloadError(classified, stderr.slice(0, 300));
        }
        lastCode = classified;
        lastReason = reasonFromStderr(stderr);
        logger.warn(`attempt ${attempt.id} failed: ${classified} :: ${reasonFromStderr(stderr)}`);
      }
      await rm(dir, { recursive: true, force: true });
    }
    throw new DownloadError(lastCode, lastReason);
  }

  return {
    download: (url) => limit(() => attemptAll(url)),
  };
}
