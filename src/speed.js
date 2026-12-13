// ".بطء" and ".تسريع": change the speed of a song, a voice note or a video.
//
// Two sounds, because this is the choice that decides whether he likes it:
//   - "same": the tempo changes, the pitch stays. atempo only.
//   - "tape": the tape slows down, so the pitch drops with the speed. That is
//     what most slowed funk edits use: resample the rate by the speed factor and
//     let the pitch follow. asetrate + aresample, no atempo, so the ratio is exact.
// Audio comes back as an audio file, never as a re-encoded video.

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const SPEED_MIN = 0.25;
export const SPEED_MAX = 4;
export const AUDIO_MAX_SECONDS = 600;
export const VIDEO_MAX_SECONDS = 30;

// The words he is likely to type, in the order a person thinks of them.
export const SPEED_WORDS = {
  'نص': 0.5,
  'نصف': 0.5,
  'ربع': 0.25,
  'تلات تربع': 0.75,
  'تمانين': 0.8,
  'تسعين': 0.9,
  'واحد ونص': 1.5,
  'ضعف': 2,
};

export function speedFromWord(word) {
  const said = String(word || '').trim().toLowerCase().replace(/[أإآٱ]/g, 'ا');
  if (!said) return null;
  if (SPEED_WORDS[said]) return SPEED_WORDS[said];
  const numeric = Number(said.replace(',', '.'));
  if (Number.isFinite(numeric) && numeric >= SPEED_MIN && numeric <= SPEED_MAX) return numeric;
  return null;
}

// "غويط" / "عميق" / "tape" asks for the deeper sound.
export function modeFromWords(words = []) {
  const said = words.join(' ');
  if (/غويط|غامق|عميق|بيت|tape|pitch/i.test(said)) return 'tape';
  return 'same';
}

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${bin} exit ${code} ${stderr.replace(/\s+/g, ' ').slice(0, 200)}`))));
  });
}

// atempo only accepts 0.5 to 2, so a harder slowdown is chained.
function atempoChain(speed) {
  const parts = [];
  let left = speed;
  while (left < 0.5) {
    parts.push('atempo=0.5');
    left /= 0.5;
  }
  while (left > 2) {
    parts.push('atempo=2');
    left /= 2;
  }
  parts.push(`atempo=${left.toFixed(4)}`);
  return parts.join(',');
}

export async function changeSpeed(buffer, { speed, mode = 'same', isVideo = false, ffmpegBin = 'ffmpeg', maxSeconds = null } = {}) {
  if (!buffer || !buffer.length) throw new Error('no media');
  const ratio = Number(speed);
  if (!Number.isFinite(ratio) || ratio < SPEED_MIN || ratio > SPEED_MAX) throw new Error('speed out of range');
  const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-speed-'));
  const input = path.join(dir, isVideo ? 'in.mp4' : 'in.bin');
  const output = path.join(dir, isVideo ? 'out.mp4' : 'out.mp3');
  const limit = maxSeconds || (isVideo ? VIDEO_MAX_SECONDS : AUDIO_MAX_SECONDS);
  try {
    await writeFile(input, buffer);
    const audioFilter = mode === 'tape'
      // The rate change moves pitch and tempo together, which is the tape sound.
      ? `asetrate=48000*${ratio},aresample=48000`
      : atempoChain(ratio);
    if (isVideo) {
      const encode = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p'];
      const withAudio = [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-t', String(limit), '-i', input,
        '-filter_complex', `[0:v]setpts=PTS/${ratio}[v];[0:a]${audioFilter}[a]`,
        '-map', '[v]', '-map', '[a]',
        ...encode, '-c:a', 'aac', '-b:a', '96k',
        '-movflags', '+faststart', output,
      ];
      try {
        await run(ffmpegBin, withAudio);
      } catch (err) {
        // A video with no audio track has nothing to filter, so the audio pass
        // fails on the stream map. Retry on the picture alone rather than
        // failing a clip that only needed its speed changed.
        await run(ffmpegBin, [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-t', String(limit), '-i', input,
          '-filter_complex', `[0:v]setpts=PTS/${ratio}[v]`,
          '-map', '[v]', '-an',
          ...encode,
          '-movflags', '+faststart', output,
        ]);
      }
      return { buffer: await readFile(output), mimetype: 'video/mp4', kind: 'video', speed: ratio, mode };
    }
    // mp3 is what a song wants in WhatsApp, but the encoder has to be in the
    // image; opus is the fallback because the voice path already proves it.
    try {
      await run(ffmpegBin, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-t', String(limit), '-i', input,
        '-vn', '-af', audioFilter,
        '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100',
        '-f', 'mp3', output,
      ]);
      return { buffer: await readFile(output), mimetype: 'audio/mpeg', kind: 'audio', speed: ratio, mode };
    } catch (err) {
      const opusOut = path.join(dir, 'out.ogg');
      await run(ffmpegBin, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-t', String(limit), '-i', input,
        '-vn', '-af', audioFilter,
        '-c:a', 'libopus', '-b:a', '64k', '-ar', '48000',
        '-f', 'ogg', opusOut,
      ]);
      return {
        buffer: await readFile(opusOut),
        mimetype: 'audio/ogg; codecs=opus',
        kind: 'audio',
        speed: ratio,
        mode,
      };
    }
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
