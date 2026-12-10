// Image to WhatsApp sticker: WhatsApp wants a webp, so ffmpeg (already in the
// image for the downloader) does the conversion, padded to a square with a
// transparent border instead of cropping the picture.

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const MAX_STICKER_BYTES = 1024 * 1024;

export async function imageToSticker(buffer, { ffmpegBin = 'ffmpeg', size = 512 } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-sticker-'));
  const input = path.join(dir, 'in.img');
  const output = path.join(dir, 'out.webp');
  await writeFile(input, buffer);

  const args = [
    '-hide_banner',
    '-loglevel', 'error',
    '-y',
    '-i', input,
    '-vf',
    `scale=${size}:${size}:force_original_aspect_ratio=decrease,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`,
    '-c:v', 'libwebp',
    '-quality', '80',
    '-an',
    output,
  ];

  try {
    await new Promise((resolve, reject) => {
      const child = spawn(ffmpegBin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(0, 200)}`));
      });
    });

    const webp = await readFile(output);
    return { webp, cleanup: () => rm(dir, { recursive: true, force: true }) };
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
}
