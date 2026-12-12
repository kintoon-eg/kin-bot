// A voice sticker: one webp still from a video, plus the first seconds of that
// video's own audio as opus. Both are built here; the send path attaches the
// audio to the sticker message.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const VOICE_STICKER_SECONDS = 15;
// WhatsApp's animated sticker ceiling is 500 KB; staying under it is the whole
// job of the frame rate and quality choices below.
export const MAX_ANIMATED_BYTES = 480 * 1024;
// WhatsApp plays the audio under the animation with no way to mix or separate
// its parts, so a mixed clip keeps its own balance. What can be done honestly is
// bring the whole track to a steady broadcast level, so one sticker is not much
// louder than the next and nothing clips.
export const AUDIO_LOUDNESS = 'loudnorm=I=-16:TP=-1.5:LRA=11';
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

// The length of the opus track, read from the last Ogg page's granule position:
// opus granules are 48 kHz samples. No decoder and no ffprobe needed.
export function oggOpusSeconds(buffer) {
  if (!buffer || !buffer.length) return 0;
  let last = -1;
  for (let i = buffer.length - 27; i >= 0; i -= 1) {
    if (buffer[i] === 0x4f && buffer[i + 1] === 0x67 && buffer[i + 2] === 0x67 && buffer[i + 3] === 0x53) {
      last = i;
      break;
    }
  }
  if (last < 0) return 0;
  const granule = Number(buffer.readBigUInt64LE(last + 6));
  if (!Number.isFinite(granule) || granule <= 0) return 0;
  return Math.round((granule / 48000) * 1000) / 1000;
}

export async function videoToVoiceSticker(buffer, { ffmpegBin = 'ffmpeg', size = STICKER_SIZE, seconds = VOICE_STICKER_SECONDS } = {}) {
  if (!buffer || !buffer.length) throw new Error('no video');
  const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-vsticker-'));
  const input = path.join(dir, 'in.mp4');
  const still = path.join(dir, 'out.webp');
  const sound = path.join(dir, 'out.ogg');
  try {
    await writeFile(input, buffer);
    // An animated webp: the clip itself, square, padded. The settings fall until
    // it fits inside WhatsApp's 500 KB animated ceiling. How much room there is
    // depends on the length asked for, so the first rung is picked by duration:
    // measured on a busy clip, 320px at 10fps fits 11 seconds (369 KB) and 20
    // seconds needs 288px at 8fps (477 KB). The rest of the ladder is the
    // fallback for a clip that still will not fit, so the usual case is one
    // encode instead of four on a host this slow.
    // Three bands, each measured on a busy clip at 320px: up to 12 seconds the
    // old settings fit (11 s = 369 KB), 15 seconds needs quality 34 to stay
    // under 480 KB (480 KB), and past 17 seconds the frame rate has to give
    // (20 s at 8 fps and quality 28 = 473 KB). Each band then steps down in
    // size and quality until the file fits, so a busy clip still delivers.
    const band = seconds > 17 ? 'long' : (seconds > 12 ? 'mid' : 'short');
    const ladder = {
      short: [
        { size: Math.min(size, 320), fps: 10, quality: 40 },
        { size: 256, fps: 8, quality: 35 },
        { size: 224, fps: 8, quality: 30 },
        { size: 200, fps: 6, quality: 28 },
      ],
      mid: [
        { size: Math.min(size, 320), fps: 10, quality: 34 },
        { size: 304, fps: 10, quality: 32 },
        { size: 288, fps: 9, quality: 34 },
        { size: 256, fps: 8, quality: 30 },
      ],
      long: [
        { size: Math.min(size, 320), fps: 8, quality: 28 },
        { size: 288, fps: 8, quality: 34 },
        { size: 256, fps: 8, quality: 30 },
        { size: 224, fps: 6, quality: 26 },
      ],
    }[band];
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
    // The sound of the same clip, in the opus WhatsApp wants. Its length comes
    // from the animation that was actually written, not from the seconds that
    // were asked for: the encoder drops duplicate frames, so the real animation
    // can be a little shorter, and cutting the audio to the requested number
    // would leave it running past the last frame (or stop early). Both tracks
    // now end on the same instant.
    const animSeconds = animationSeconds(sticker);
    await run(ffmpegBin, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-stream_loop', '-1', '-i', input,
      '-vn', '-map', '0:a:0', '-t', String(animSeconds),
      '-af', AUDIO_LOUDNESS,
      '-c:a', 'libopus', '-b:a', '48k', '-ar', '48000', '-ac', '1',
      '-f', 'ogg', sound,
    ]);
    const audio = await readFile(sound);
    return {
      sticker,
      audio,
      mimetype: 'audio/ogg; codecs=opus',
      seconds: animSeconds,
      animated: countAnimationFrames(sticker) > 1,
      frames: countAnimationFrames(sticker),
      fps: used.fps,
      size: used.size,
      bytes: sticker.length,
      animationSeconds: animSeconds,
      audioSeconds: oggOpusSeconds(audio),
    };
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
