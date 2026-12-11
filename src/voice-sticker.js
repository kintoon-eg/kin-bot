// A voice sticker: one webp still from a video, plus the first seconds of that
// video's own audio as opus. Both are built here; the send path attaches the
// audio to the sticker message.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const VOICE_STICKER_SECONDS = 5;
export const STICKER_SIZE = 512;

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${bin} exit ${code} ${stderr.replace(/\s+/g, ' ').slice(0, 160)}`))));
  });
}

export async function videoToVoiceSticker(buffer, { ffmpegBin = 'ffmpeg', size = STICKER_SIZE, seconds = VOICE_STICKER_SECONDS } = {}) {
  if (!buffer || !buffer.length) throw new Error('no video');
  const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-vsticker-'));
  const input = path.join(dir, 'in.mp4');
  const still = path.join(dir, 'out.webp');
  const sound = path.join(dir, 'out.ogg');
  try {
    await writeFile(input, buffer);
    // One frame, square, transparent padding, webp: a normal static sticker.
    await run(ffmpegBin, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-ss', '0.5', '-i', input, '-frames:v', '1',
      '-vf', `scale=${size}:${size}:force_original_aspect_ratio=decrease,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`,
      '-c:v', 'libwebp', '-quality', '80', '-an', still,
    ]);
    // The sound of the same clip, short, in the opus WhatsApp wants.
    await run(ffmpegBin, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', input, '-t', String(seconds), '-vn',
      '-c:a', 'libopus', '-b:a', '48k', '-ar', '48000', '-ac', '1',
      '-f', 'ogg', sound,
    ]);
    return {
      sticker: await readFile(still),
      audio: await readFile(sound),
      mimetype: 'audio/ogg; codecs=opus',
      seconds,
    };
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
