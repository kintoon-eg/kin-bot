// Raw PCM from the TTS model to a WhatsApp voice note: 48 kHz mono opus in an
// Ogg container, which is the only thing WhatsApp plays as a voice note.
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export function pcmToVoiceNote({ pcm, sampleRate = 24000, mime = '' }, { ffmpegPath = 'ffmpeg' } = {}) {
  return new Promise(async (resolve, reject) => {
    let dir;
    try {
      dir = await mkdtemp(path.join(tmpdir(), 'kin-voice-'));
      // Gemini returns a WAV container (audio/wav), not bare PCM, and the Edge
      // voices return mp3. Reading a container header as samples puts a burst of
      // noise at the front of the note, so the input format is decided from the
      // bytes themselves and only bare PCM gets an explicit -f s16le.
      const head = pcm.slice(0, 4);
      const isWav = head.toString('ascii') === 'RIFF' || /wav/i.test(String(mime));
      const isOgg = head.toString('ascii') === 'OggS' || /ogg/i.test(String(mime));
      const isMp3 = head.toString('ascii').startsWith('ID3') || (pcm[0] === 0xff && (pcm[1] & 0xe0) === 0xe0) || /mpeg|mp3/i.test(String(mime));
      const isContainer = isWav || isOgg || isMp3;
      const ext = isWav ? 'wav' : (isOgg ? 'ogg' : (isMp3 ? 'mp3' : 'pcm'));
      const input = path.join(dir, `in.${ext}`);
      const output = path.join(dir, 'out.ogg');
      await writeFile(input, pcm);
      const ff = spawn(ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-y',
        ...(isContainer ? [] : ['-f', 's16le', '-ar', String(sampleRate), '-ac', '1']), '-i', input,
        '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1',
        '-f', 'ogg', output,
      ]);
      let stderr = '';
      ff.stderr.on('data', (chunk) => { stderr += String(chunk); });
      ff.on('error', (err) => reject(new Error(`ffmpeg: ${err.message}`)));
      ff.on('close', async (code) => {
        try {
          if (code !== 0) {
            reject(new Error(`ffmpeg exit ${code} ${stderr.slice(0, 120)}`));
            return;
          }
          const buffer = await readFile(output);
          resolve({ buffer, mimetype: 'audio/ogg; codecs=opus' });
        } catch (err) {
          reject(err);
        } finally {
          rm(dir, { recursive: true, force: true }).catch(() => {});
        }
      });
    } catch (err) {
      if (dir) rm(dir, { recursive: true, force: true }).catch(() => {});
      reject(err);
    }
  });
}
