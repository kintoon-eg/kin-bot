// ".ريموف": cut the subject out of a photo and put it on a flat chroma green,
// which is what Kin asked for: not transparency, a green he can drop straight
// into an editor.
//
// The cutout itself is the only part that needs a paid-or-signed-up service, so
// it sits behind one function and one env key. Everything after it (the green,
// the flat background, the PNG) happens here with ffmpeg, so swapping the
// provider later changes one request and nothing else.

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const GREEN_HEX = '00B140'; // the standard chroma green used for keying
export const CUTOUT_PROVIDERS = ['removebg'];

export function cutoutKeyFromEnv(env = process.env) {
  return String(env.CUTOUT_API_KEY || '').trim();
}

export function cutoutProviderFromEnv(env = process.env) {
  const said = String(env.CUTOUT_PROVIDER || 'removebg').trim().toLowerCase();
  return CUTOUT_PROVIDERS.includes(said) ? said : 'removebg';
}

// Free keys are limited to preview size, so the default is what a free plan can
// actually return; CUTOUT_SIZE=auto asks for full resolution when the plan has it.
export function cutoutSizeFromEnv(env = process.env) {
  return String(env.CUTOUT_SIZE || 'preview').trim();
}

async function removeBg(image, { apiKey, size, fetchImpl, timeoutMs }) {
  const form = new FormData();
  form.append('image_file', new Blob([image], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('size', size);
  form.append('format', 'png');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl('https://api.remove.bg/v1.0/removebg', {
      method: 'POST',
      headers: { 'X-Api-Key': apiKey },
      body: form,
      signal: controller.signal,
    });
    if (response.status === 402) return { error: 'credits', status: 402 };
    if (response.status === 401 || response.status === 403) return { error: 'bad-key', status: response.status };
    if (response.status === 429) return { error: 'rate', status: 429 };
    if (!response.ok) return { error: 'http', status: response.status };
    const png = Buffer.from(await response.arrayBuffer());
    if (!png.length) return { error: 'empty' };
    return { png };
  } catch (err) {
    return { error: err.name === 'AbortError' ? 'timeout' : 'network', message: err.message };
  } finally {
    clearTimeout(timer);
  }
}

// The cutout: a PNG with an alpha channel, subject opaque, background clear.
export async function cutout(image, { provider = 'removebg', apiKey, size = 'preview', fetchImpl = fetch, timeoutMs = 45000 } = {}) {
  if (!image || !image.length) return { error: 'no-image' };
  if (!apiKey) return { error: 'no-key' };
  if (provider !== 'removebg') return { error: 'unknown-provider', provider };
  return removeBg(image, { apiKey, size, fetchImpl, timeoutMs });
}

// PNG width and height live in the IHDR chunk at a fixed offset, so no ffprobe
// call is needed to size the green behind the cutout.
export function pngSize(buffer) {
  if (!buffer || buffer.length < 24) return null;
  const signature = buffer.subarray(0, 8).toString('hex');
  if (signature !== '89504e470d0a1a0a') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0
      ? resolve()
      : reject(new Error(`${bin} exit ${code} ${stderr.replace(/\s+/g, ' ').slice(0, 200)}`))));
  });
}

// The cutout on a flat green: the green is generated at the cutout's own size
// and the cutout is laid over it, so the alpha decides what shows.
export async function onGreen(png, { color = GREEN_HEX, ffmpegBin = 'ffmpeg', quality = 3 } = {}) {
  if (!png || !png.length) throw new Error('no cutout');
  const size = pngSize(png);
  if (!size) throw new Error('cutout is not a png');
  const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-green-'));
  const input = path.join(dir, 'cut.png');
  const output = path.join(dir, 'out.jpg');
  try {
    await writeFile(input, png);
    await run(ffmpegBin, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', `color=c=0x${color}:s=${size.width}x${size.height}:r=1`,
      '-i', input,
      '-filter_complex', '[0:v][1:v]overlay=0:0:format=auto',
      '-frames:v', '1', '-q:v', String(quality),
      '-pix_fmt', 'yuvj420p', output,
    ]);
    return {
      buffer: await readFile(output),
      mimetype: 'image/jpeg',
      width: size.width,
      height: size.height,
      color,
    };
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// What the handler calls: cutout, then either the green or the plain PNG.
export async function removeBackground(image, { mode = 'green', provider, apiKey, size, ffmpegBin = 'ffmpeg' } = {}) {
  const cut = await cutout(image, { provider, apiKey, size });
  if (cut.error) return cut;
  if (mode === 'transparent') {
    const size2 = pngSize(cut.png);
    return {
      buffer: cut.png,
      mimetype: 'image/png',
      width: size2?.width || null,
      height: size2?.height || null,
      mode: 'transparent',
    };
  }
  const green = await onGreen(cut.png, { ffmpegBin });
  return { ...green, mode: 'green' };
}
