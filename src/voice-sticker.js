// A voice sticker: one webp still from a video, plus the first seconds of that
// video's own audio as opus. Both are built here; the send path attaches the
// audio to the sticker message.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const VOICE_STICKER_SECONDS = 11;
// WhatsApp's animated sticker ceiling is 500 KB; staying under it is the whole
// job of the frame rate and quality choices below.
export const MAX_ANIMATED_BYTES = 480 * 1024;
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

// Walk the webp container properly: a byte scan would also match "ANMF" inside
// frame data and report nonsense. Each ANMF carries its frame duration in ms.
export function readWebpFrames(buffer) {
  const frames = [];
  let i = 12;
  while (i + 8 <= buffer.length) {
    const fourcc = buffer.toString('ascii', i, i + 4);
    const length = buffer.readUInt32LE(i + 4);
    if (fourcc === 'ANMF') {
      const at = i + 8;
      const duration = buffer[at + 12] | (buffer[at + 13] << 8) | (buffer[at + 14] << 16);
      frames.push(duration);
    }
    i += 8 + length + (length & 1);
  }
  return frames;
}

export function countAnimationFrames(buffer) {
  return readWebpFrames(buffer).length;
}

export function animationSeconds(buffer) {
  return readWebpFrames(buffer).reduce((total, ms) => total + ms, 0) / 1000;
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
    // Eleven seconds inside 500 KB is a tight budget, so the ladder keeps
    // trading resolution and frame rate for bytes. A sticker is small on screen.
    const ladder = [
      { size, fps: 10, quality: 50 },
      { size: 384, fps: 10, quality: 45 },
      { size: 320, fps: 10, quality: 40 },
      { size: 256, fps: 8, quality: 35 },
      { size: 240, fps: 8, quality: 30 },
      { size: 200, fps: 6, quality: 28 },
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
