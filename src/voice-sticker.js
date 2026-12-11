// A voice sticker: one webp still from a video, plus the first seconds of that
// video's own audio as opus. Both are built here; the send path attaches the
// audio to the sticker message.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const VOICE_STICKER_SECONDS = 6;
// WhatsApp's animated sticker ceiling is 500 KB; staying under it is the whole
// job of the frame rate and quality choices below.
export const MAX_ANIMATED_BYTES = 500 * 1024;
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

// A webp is animated when it carries ANMF frames; counting them is the honest
// way to report what was produced rather than assuming.
export function countAnimationFrames(buffer) {
  let count = 0;
  for (let i = 0; i + 4 <= buffer.length; i += 1) {
    if (buffer[i] === 0x41 && buffer[i + 1] === 0x4e && buffer[i + 2] === 0x4d && buffer[i + 3] === 0x46) count += 1;
  }
  return count;
}

// Real length of the animation: the sum of the frame durations written into the
// file, which is what a player will show, not what we asked ffmpeg for.
export function animationSeconds(buffer) {
  let ms = 0;
  for (let i = 0; i + 24 <= buffer.length; i += 1) {
    if (buffer[i] === 0x41 && buffer[i + 1] === 0x4e && buffer[i + 2] === 0x4d && buffer[i + 3] === 0x46) {
      ms += buffer[i + 12] | (buffer[i + 13] << 8) | (buffer[i + 14] << 16);
    }
  }
  return ms / 1000;
}

export async function videoToVoiceSticker(buffer, { ffmpegBin = 'ffmpeg', size = STICKER_SIZE, seconds = VOICE_STICKER_SECONDS } = {}) {
  if (!buffer || !buffer.length) throw new Error('no video');
  const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-vsticker-'));
  const input = path.join(dir, 'in.mp4');
  const still = path.join(dir, 'out.webp');
  const sound = path.join(dir, 'out.ogg');
  try {
    await writeFile(input, buffer);
    // An animated webp: the clip itself, square, padded, six seconds long. The
    // settings fall until it fits inside WhatsApp's 500 KB animated ceiling.
    const ladder = [
      { size, fps: 12, quality: 60 },
      { size, fps: 10, quality: 50 },
      { size: 480, fps: 10, quality: 45 },
      { size: 384, fps: 10, quality: 40 },
      { size: 320, fps: 8, quality: 35 },
    ];
    let sticker = null;
    let used = ladder[0];
    for (const step of ladder) {
      await run(ffmpegBin, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-stream_loop', '-1', '-t', String(seconds), '-i', input,
        '-vf', `fps=${step.fps},scale=${step.size}:${step.size}:force_original_aspect_ratio=decrease,` +
          `pad=${step.size}:${step.size}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`,
        // libwebp_anim is the animated encoder; plain libwebp writes a single frame.
        '-c:v', 'libwebp_anim', '-lossless', '0', '-quality', String(step.quality), '-loop', '0', '-an', still,
      ]);
      sticker = await readFile(still);
      used = step;
      if (sticker.length <= MAX_ANIMATED_BYTES) break;
    }
    // The sound of the same clip, short, in the opus WhatsApp wants.
    await run(ffmpegBin, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-stream_loop', '-1', '-i', input, '-t', String(seconds), '-vn',
      '-c:a', 'libopus', '-b:a', '48k', '-ar', '48000', '-ac', '1',
      '-f', 'ogg', sound,
    ]);
    return {
      sticker,
      audio: await readFile(sound),
      mimetype: 'audio/ogg; codecs=opus',
      seconds,
      animated: countAnimationFrames(sticker) > 1,
      frames: countAnimationFrames(sticker),
      fps: used.fps,
      size: used.size,
      bytes: sticker.length,
      animationSeconds: animationSeconds(sticker),
    };
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
