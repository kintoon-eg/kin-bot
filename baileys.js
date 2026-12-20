// Entry point for the linked-device build (Baileys).
// Pairs once by QR or pairing code, keeps the WhatsApp Business app untouched,
// and stores the session in Upstash Redis so a restart does not need a new QR.

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import qrcodeTerminal from 'qrcode-terminal';
import { loadBaileysConfig } from './src/config-baileys.js';
import { createSessionStore } from './src/session-store.js';
import { createScoreStore } from './src/score-store.js';
import { createGroupSettings } from './src/group-settings.js';
import { createRateLimiter } from './src/rate-limit.js';
import { createDownloader } from './src/downloader.js';
import { createHandler } from './src/handler.js';
import { mediaById, popularByGenre, searchAnyManga, searchManhwa, genreFor } from './src/anilist.js';
import { preload as preloadManhwaIndex, search as searchManhwaIndex } from './src/manhwa-index.js';
import { createImageCache, loadPool } from './src/character-pool.js';
import { createBaileysBot, createResponder } from './src/baileys-client.js';
import { searchImages } from './src/images.js';
import { providerFromEnv, providerChainFromEnv } from './src/ai/provider.js';
import { videoToVoiceSticker, VOICE_STICKER_SECONDS } from './src/voice-sticker.js';
import { keepAliveConfigFromEnv, startKeepAlive } from './src/keepalive.js';
import { probeVoice, probeVoiceStream } from './src/ai/voice-probe.js';
import { pcmToVoiceNote } from './src/voice.js';
import { READER_CATALOG, createChapterStoreFromEnv } from './src/reader.js';
import { handleReaderPublic } from './src/reader-public.js';
import { clientIpOf, createOpenMetrics } from './src/metrics.js';

export function createStatusServer({ config, state, responder }) {
  function authorised(url) {
    if (!config.pairToken) return false; // no token set: never expose the QR
    return url.searchParams.get('key') === config.pairToken;
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');

    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }

    // Temporary, token-guarded proof for the voice sticker: build one from the
    // menu clip and send it once to his own chat, exactly as the command would.
    if (req.method === 'POST' && url.pathname === '/vstest') {
      const expected = String(process.env.AI_SELFTEST || '');
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given !== expected) {
        console.log(
          `selftest: refused ${url.pathname} env=${expected ? `len ${expected.length}` : 'unset'} header=${given ? `len ${given.length}` : 'missing'}`,
        );
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      try {
        const fs = await import('node:fs/promises');
        const path = await import('node:path');
        const here = path.dirname(fileURLToPath(import.meta.url));
        const video = await fs.readFile(path.join(here, 'assets', 'menu.mp4'));
        const asked = Number(url.searchParams.get('seconds'));
        const seconds = Number.isFinite(asked) && asked > 0 ? Math.min(30, asked) : VOICE_STICKER_SECONDS;
        const built = await videoToVoiceSticker(video, { seconds });
        const id = await responder.sendVoiceSticker({
          chatId: '201125649962@s.whatsapp.net',
          sticker: built.sticker,
          audio: built.audio,
          mimetype: built.mimetype,
          seconds: built.seconds,
          animated: built.animated,
        });
        console.log(
          `voice-sticker: test sent id=${id || 'none'} webp=${built.sticker.length} frames=${built.frames} ` +
          `fps=${built.fps} anim=${built.animationSeconds}s opus=${built.audio.length} seconds=${built.seconds}`,
        );
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          id: id || null,
          webp: built.sticker.length,
          frames: built.frames,
          fps: built.fps,
          animationSeconds: built.animationSeconds,
          animated: built.animated,
          opus: built.audio.length,
          seconds: built.seconds,
        }));
      } catch (err) {
        console.log(`voice-sticker: test failed (${err.message})`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    // One-off, token-guarded personal delivery: Kin's three Bed Wars worlds, sent
    // from the bot's own session to his DM. Not a catalogue entry.
    if (req.method === 'POST' && url.pathname === '/sendworlds') {
      const expected = String(process.env.AI_SELFTEST || '');
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given !== expected) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      const set = String(url.searchParams.get('set') || 'sp');
      let out;
      try {
        out = { ok: true, set, sent: await state.sendWorlds(set) };
      } catch (err) {
        out = { ok: false, error: err.message };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
      return;
    }

    // Temporary, token-guarded probe: can this instance reach a URL at all, and
    // is what comes back the file or an error page? Used to check a catalogue
    // source from the host's own network before pointing a command at it.
    if ((req.method === 'GET' || req.method === 'POST') && url.pathname === '/srctest') {
      const expected = String(process.env.AI_SELFTEST || '');
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given !== expected) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      const target = url.searchParams.get('url') || '';
      let out;
      try {
        const started = Date.now();
        const response = await fetch(target, {
          headers: { 'User-Agent': 'KINBOT/1.0 (+whatsapp bot)' },
          redirect: 'follow',
          signal: AbortSignal.timeout(45000),
        });
        const buffer = Buffer.from(await response.arrayBuffer());
        out = {
          url: target,
          status: response.status,
          contentType: response.headers.get('content-type') || '',
          bytes: buffer.length,
          pk: buffer.length > 1 ? buffer.subarray(0, 2).toString('hex') : '',
          ms: Date.now() - started,
        };
      } catch (err) {
        out = { url: target, error: err.name === 'TimeoutError' ? 'timeout' : err.message };
      }
      console.log(`srctest: status=${out.status || out.error} bytes=${out.bytes || 0} pk=${out.pk || '-'}`);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
      return;
    }

    // Temporary, token-guarded proof that a command answers: it runs the real
    // handler with a synthetic inbound message through state.cmdTest.
    if (req.method === 'POST' && url.pathname === '/cmdtest') {
      const expected = String(process.env.AI_SELFTEST || '');
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given !== expected) {
        console.log(
          `selftest: refused ${url.pathname} env=${expected ? `len ${expected.length}` : 'unset'} header=${given ? `len ${given.length}` : 'missing'}`,
        );
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      let out;
      try {
        out = await state.cmdTest({
          text: url.searchParams.get('text') || '',
          asset: url.searchParams.get('asset') || '',
          // self=1 runs the message as if it were typed on the bot's own phone
          // in the chat with itself, which is the only fromMe path that answers.
          self: url.searchParams.get('self') === '1',
          // group=1 runs it through the group path, which answers a different
          // set of questions than a DM (mute, admin, explicit dot).
          group: url.searchParams.get('group') === '1',
        });
      } catch (err) {
        out = { ok: false, error: err.message };
      }
      // No body here either: the caller gets the reply text back in the
      // response, the log keeps only its size and whether it worked.
      console.log(
        `cmdtest: chars=${String(out.text || '').length} sent=${Array.isArray(out.sent) ? out.sent.length : 0} id=${out.id || 'none'} ok=${out.ok}${out.error ? ` error=${out.error}` : ''}`,
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
      return;
    }

    // Token-guarded loader for the chapter reader: a chapter PDF goes in, the
    // pages land in the store (never the repo), nothing is served back here.
    if (req.method === 'POST' && url.pathname === '/reader-put') {
      const expected = String(process.env.AI_SELFTEST || '');
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given !== expected) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      const workId = String(url.searchParams.get('work') || '');
      const chapter = Number(url.searchParams.get('chapter') || 0);
      const fileName = String(url.searchParams.get('name') || `${workId}-${chapter}.pdf`);
      const isPoster = url.searchParams.get('poster') === '1';
      // The work id becomes an object key, so it is held to the same rule as the
      // public path: a slug and nothing else. This route is token-guarded, but a
      // key built from an unvalidated string is how a prefix gets escaped.
      if (workId && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(workId)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'bad work id' }));
        return;
      }
      if (!workId || (!chapter && !isPoster)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'work and chapter are required' }));
        return;
      }
      const chunks = [];
      let total = 0;
      let tooBig = false;
      req.on('data', (piece) => {
        total += piece.length;
        if (total > 20 * 1024 * 1024) {
          tooBig = true;
          req.destroy();
          return;
        }
        chunks.push(piece);
      });
      req.on('end', async () => {
        if (tooBig) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'too big' }));
          return;
        }
        try {
          const buffer = Buffer.concat(chunks);
          // The cover is a chapter's neighbour, not a chapter: same route, same
          // store, one flag, and the reader is the only thing that reads it.
          if (isPoster) {
            const contentType = String(req.headers['content-type'] || 'image/jpeg');
            const stored = await state.readerPutPoster({ workId, buffer, contentType });
            console.log(`reader: poster stored work=${workId} bytes=${stored.bytes} type=${contentType}`);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, workId, poster: true, ...stored }));
            return;
          }
          const out = await state.readerPut({ workId, chapter, buffer, fileName });
          console.log(`reader: stored work=${workId} chapter=${chapter} bytes=${out.bytes} chunks=${out.chunks}`);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, workId, chapter, ...out }));
        } catch (err) {
          console.log(`reader: store failed (${err.message})`);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // The public read API the Android app uses: chapters, covers, catalog.json
    // and episodes.json. No token, by design, and every path segment is checked
    // inside the handler so nothing can escape the reader prefix of the bucket.
    const publicReader = {
      getChapter: (args) => state.readerChapter(args),
      getPoster: (args) => state.readerPoster(args),
      listChapters: (args) => state.readerList(args),
    };
    if (
      await handleReaderPublic({
        req,
        res,
        url,
        store: publicReader,
        base: `https://${req.headers.host || 'localhost'}`,
        metrics: state.openMetrics,
        clientIp: clientIpOf(req),
      })
    ) {
      return;
    }

    // Token-guarded probe: one real text-to-audio round trip, so the voice the
    // app will speak in can be heard from this server before any app ships it.
    // Read-only: it calls the model and hands the audio back, nothing is stored.
    if ((req.method === 'GET' || req.method === 'POST') && url.pathname === '/voice-test') {
      const expected = String(process.env.AI_SELFTEST || '');
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given.length !== expected.length || given !== expected) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      const key = String(process.env.AI_API_KEY || '').trim();
      const text = String(url.searchParams.get('text') || '').trim();
      const style = String(url.searchParams.get('style') || '').trim();
      const voice = String(url.searchParams.get('voice') || 'Aoede').trim();
      const model = String(url.searchParams.get('model') || '').trim();
      const format = String(url.searchParams.get('format') || 'wav').toLowerCase();
      if (!key) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'AI_API_KEY is not set on this service' }));
        return;
      }
      if (!text) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'text is required' }));
        return;
      }
      const started = Date.now();
      try {
        // stream=1 answers the latency question only: when does the first audio
        // arrive. Nothing is returned to play, and nothing is stored.
        if (url.searchParams.get('stream') === '1') {
          const out = await probeVoiceStream({ text, style, voice, apiKey: key, ...(model ? { model } : {}) });
          console.log(
            `voice-test: stream model=${out.model} voice=${out.voice} firstAudio=${out.firstAudioMs}ms ` +
              `total=${out.totalMs}ms chunks=${out.chunks} bytes=${out.bytes}`,
          );
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: true, ...out }));
          return;
        }
        const out = await probeVoice({ text, style, voice, apiKey: key, ...(model ? { model } : {}) });
        let audio = out.audio;
        let mime = out.mime;
        let encodeMs = 0;
        if (format === 'ogg') {
          const at = Date.now();
          const note = await pcmToVoiceNote({ pcm: out.audio, sampleRate: out.sampleRate, mime: out.mime });
          audio = note.buffer;
          mime = note.mimetype;
          encodeMs = Date.now() - at;
        }
        // The log keeps sizes and timings only: the text he speaks and the reply
        // are not written down.
        console.log(
          `voice-test: model=${out.model} voice=${out.voice} text=${out.textChars}ch style=${out.styleChars}ch ` +
            `upstream=${out.upstreamMs}ms encode=${encodeMs}ms bytes=${audio.length} seconds=${out.seconds.toFixed(2)}`,
        );
        res.writeHead(200, {
          'Content-Type': mime,
          'Content-Length': String(audio.length),
          'Cache-Control': 'no-store',
          'X-Voice-Id': out.voiceId,
          'X-Model': out.model,
          'X-Text-Chars': String(out.textChars),
          'X-Style-Chars': String(out.styleChars),
          'X-Upstream-Ms': String(out.upstreamMs),
          'X-Encode-Ms': String(encodeMs),
          'X-Total-Ms': String(Date.now() - started),
          'X-Audio-Bytes': String(audio.length),
          'X-Audio-Seconds': out.seconds.toFixed(2),
        });
        res.end(audio);
      } catch (err) {
        console.log(`voice-test: failed ${String(err.message).slice(0, 200)}`);
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: false,
            error: String(err.message || 'failed'),
            status: err.status || null,
            upstreamMs: err.upstreamMs || null,
            totalMs: Date.now() - started,
          }),
        );
      }
      return;
    }

    // Token-guarded: how many people opened the app, per day.
    if (req.method === 'GET' && url.pathname === '/metrics/opens') {
      const expected = String(process.env.AI_SELFTEST || '');
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given !== expected) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      try {
        const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days') || 14)));
        const out = await state.openMetrics.report({ days });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(out));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    // Token-guarded, read-only: which chapters the store actually holds, so an
    // upload run can be verified chapter by chapter instead of assumed.
    if (req.method === 'GET' && url.pathname === '/reader-check') {
      const expected = String(process.env.AI_SELFTEST || '');
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given !== expected) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      try {
        const out = await state.readerCheck(String(url.searchParams.get('work') || 'greatest-estate'));
        console.log(
          `reader: check store=${out.store} work=${out.work} present=${out.present}/${out.declared} missing=${out.missing}`,
        );
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    // Token-guarded, read-only: which store is live and how much is in it.
    if (req.method === 'GET' && url.pathname === '/reader-stats') {
      const expected = String(process.env.AI_SELFTEST || '');
      const given = String(req.headers['x-selftest'] || '');
      if (!expected || given !== expected) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      try {
        const out = await state.readerStats();
        console.log(`reader: stats store=${out.store} chapters=${out.chapters} bytes=${out.bytes || 0}`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...out }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if (url.pathname === '/status') {
      if (!authorised(url)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          connected: state.connection === 'open',
          hasQr: Boolean(state.qr),
          pairCode: state.pairCode || null,
          lastStatus: state.lastStatus || null,
        }),
      );
      return;
    }

    if (url.pathname === '/qr') {
      if (!authorised(url)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      if (!state.qr) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('no qr right now');
        return;
      }
      const svg = await QRCode.toString(state.qr, { type: 'svg', margin: 1 });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      res.end(svg);
      return;
    }

    if (url.pathname === '/clear-sessions') {
      if (!authorised(url)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      try {
        const cleared = await state.clearSessions();
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`cleared ${cleared} session files; reconnecting`);
      } catch (err) {
        res.writeHead(500).end(`clear failed: ${err.message}`);
      }
      return;
    }

    // Proves the picture search works from this machine: it runs the same code
    // the command runs, but sends nothing to anyone.
    if (url.pathname === '/images-test') {
      if (!authorised(url)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const query = url.searchParams.get('q') || 'قطة';
      try {
        const images = await searchImages({ query, count: 6 });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            query,
            count: images.length,
            bytes: images.map((image) => image.buffer.length),
            mimes: images.map((image) => image.mimetype),
          }),
        );
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ query, error: err.message }));
      }
      return;
    }

    if (url.pathname === '/interactive-test') {
      if (!authorised(url)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const digits = String(url.searchParams.get('to') || '').replace(/\D/g, '');
      if (!digits) {
        res.writeHead(400).end('to is required');
        return;
      }
      const chatId = `${digits}@s.whatsapp.net`;
      const out = {};
      try {
        await state.interactiveTest(chatId, out);
      } catch (err) {
        out.error = err.message;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
      return;
    }

    if (url.pathname === '/pair') {
      if (!authorised(url)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const phone = url.searchParams.get('phone');
      if (!state.pairCode && phone) {
        const digits = String(phone).replace(/\D/g, '');
        if (!digits) {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('pairing request failed: no phone number');
          return;
        }
        try {
          // Ask on the live socket when it can take it; otherwise start a fresh
          // socket with the number set, so the first qr event requests the code.
          let code = null;
          try {
            code = await state.requestPairCode(digits);
          } catch (err) {
            console.log(`pairing code on the live socket failed: ${err.message}`);
          }
          if (!code) {
            config.pairPhone = digits;
            state.pairCode = null;
            await state.restartBot();
            const deadline = Date.now() + 25000;
            while (!state.pairCode && Date.now() < deadline) {
              await new Promise((r) => setTimeout(r, 500));
            }
            code = state.pairCode;
          }
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(code || 'pairing request failed: no code after restart');
        } catch (err) {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(`pairing request failed: ${err.message}`);
        }
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(state.pairCode || 'no pairing code right now');
      return;
    }

    res.writeHead(404).end('not found');
  });
}

async function main() {
  const config = loadBaileysConfig();
  const state = { connection: 'starting', qr: null, pairCode: null, lastStatus: null };

  const store = createSessionStore(config.store);
  if (!store.enabled) {
    console.warn(
      'no session store configured: the session lives only on this host and a restart will need a new QR',
    );
  } else {
    await store.load(config.authDir);
  }
  const flusher = store.createFlusher(config.authDir);

  const downloader = createDownloader({ ...config, downloadConcurrency: 1 });
  const limiter = createRateLimiter(config.rateLimit);

  const bot = createBaileysBot({
    config,
    onIncoming: (message) => handler(message).catch((err) => console.error(err.message)),
    onGroupParticipants: (event) =>
      handler.groupParticipants(event).catch((err) => console.error(err.message)),
    onQr: (qr) => {
      state.qr = qr;
      if (qr) {
        console.log('scan this QR in WhatsApp > Linked devices > Link a device');
        qrcodeTerminal.generate(qr, { small: true });
      }
    },
    onPairCode: (code) => {
      state.pairCode = code;
    },
    onStatus: (status) => {
      state.lastStatus = status;
      state.connection = status.state;
      if (status.loggedOut) {
        state.qr = null;
        store.clear();
        console.error('logged out: the session was removed, a new pairing is required');
      }
    },
    onCredsSaved: () => flusher.schedule(),
  });

  state.requestPairCode = (phone) => bot.requestPairingCode(phone);
  state.restartBot = () => bot.restart();

  const responder = createResponder({ getSocket: bot.getSocket });

  // Group subjects are fetched once and cached, so a busy group does not turn
  // every menu request into an extra API call.
  const nameCache = new Map();
  const NAME_TTL_MS = 10 * 60 * 1000;
  async function nameResolver({ chatId, isGroup, senderName }) {
    if (!isGroup) return senderName || '';
    const hit = nameCache.get(chatId);
    if (hit && Date.now() - hit.at < NAME_TTL_MS) return hit.name;
    const sock = bot.getSocket();
    if (!sock) return '';
    try {
      const meta = await sock.groupMetadata(chatId);
      nameCache.set(chatId, { name: meta.subject, at: Date.now() });
      return meta.subject;
    } catch {
      return '';
    }
  }

  const scoreStore = createScoreStore(config.store);
  const groupSettings = createGroupSettings(config.store);
  // Where a chapter's pages live: the bot's own key-value store by default, or
  // a bucket when READER_STORE=b2. One store for the process, shared by the
  // reader and the token-guarded loader route below.
  const chapterStore = createChapterStoreFromEnv({ kv: groupSettings });
  console.log(`reader: store=${chapterStore.kind} wanted=${String(process.env.READER_STORE || 'kv').trim().toLowerCase()}`);

  // The pool is an index of Kitsu portraits now: the picture a round needs is
  // fetched then, and the last few hundred stay in memory.
  const characters = await loadPool(console);
  const characterImages = createImageCache();

  let manhwaCount = 0; // logged by preload()
  try {
    manhwaCount = await preloadManhwaIndex(console);
  } catch (err) {
    console.warn(`manhwa index failed: ${err.message}`);
  }

  // One-shot escape hatch for a poisoned signal session: set
  // CLEAR_SESSIONS_ON_BOOT=1, deploy, and the stored per-contact sessions are
  // dropped before the socket connects. The pairing stays. Remove the variable
  // afterwards; it is not a switch to leave on.
  if (process.env.CLEAR_SESSIONS_ON_BOOT === '1') {
    try {
      const { readdir, unlink } = await import('node:fs/promises');
      const path = await import('node:path');
      const files = await readdir(config.authDir).catch(() => []);
      let cleared = 0;
      for (const file of files) {
        if (!file.startsWith('session-')) continue;
        await unlink(path.join(config.authDir, file)).catch(() => {});
        cleared += 1;
      }
      console.log(`sessions cleared on boot: ${cleared}`);
    } catch (err) {
      console.warn(`clear on boot failed: ${err.message}`);
    }
  }

  const bootChain = providerChainFromEnv();
  const bootAi = bootChain[0] || providerFromEnv();
  console.log(
    `ai: chain ${bootChain.map((item) => `${item.name}:${item.model}`).join(' -> ') || 'off'} (enabled ${Boolean(bootChain.length)})`,
  );
  console.log(
    `voice: in ${String(process.env.VOICE_ENABLED || '1') !== '0'} reply ${String(process.env.VOICE_REPLY_ENABLED || '1') !== '0'} ` +
    `tts ${process.env.AI_TTS_MODEL || 'gemini-3.8-flash-tts'} voice ${process.env.AI_TTS_VOICE || 'Charon'}`,
  );
  // One line, no value: tells whoever is on duty whether the guarded test
  // routes have a token at all, and how long it is, without printing it.
  console.log(`selftest: ${process.env.AI_SELFTEST ? `set len=${process.env.AI_SELFTEST.length}` : 'unset'}`);

  const handler = createHandler({
    config,
    responder,
    manhwaApi: {
      searchManhwa,
      searchAnyManga,
      mediaById,
      popularByGenre,
      genreFor,
      searchIndex: (query) => searchManhwaIndex(query),
    },
    downloader,
    limiter,
    nameResolver,
    startedAt: Date.now(),
    characters,
    characterImages,
    scoreStore,
    groupSettings,
    kv: groupSettings,
    readerStore: chapterStore,
    guess: config.guess,
  });

  // Where a chapter's pages go: whatever store READER_STORE selected, behind the
  // reader's four-method interface, so the switch is an env var and not a deploy.
  state.readerPut = async ({ workId, chapter, buffer, fileName }) =>
    chapterStore.putChapter({ workId, chapter, buffer, fileName });
  // What the store actually holds, so a switch from kv to b2 can be checked from
  // outside instead of assumed.
  // Opens are counted on the server, so nothing has to change inside the app.
  // The salt is the existing self-test secret: a salt in the public repo would be
  // no salt at all, and this one is already set on the service.
  state.openMetrics = createOpenMetrics({
    url: config.store?.url,
    token: config.store?.token,
    salt: process.env.AI_SELFTEST || '',
  });
  // The stop: the app's diagnostic POST stores nothing now, and the lines it
  // stored before came from other people's phones, so they go. One DEL on boot,
  // and no secret has to leave the service to do it.
  Promise.resolve(state.openMetrics.diagPurge())
    .then((done) => { if (done) console.log('diag: stored payloads purged'); })
    .catch(() => {});
  state.readerChapter = async ({ workId, chapter }) => chapterStore.getChapter({ workId, chapter });
  state.readerPoster = async ({ workId }) => chapterStore.getPoster({ workId });
  state.readerList = async ({ workId, declared }) => chapterStore.listChapters({ workId, declared });
  state.readerPutPoster = async ({ workId, buffer, contentType }) =>
    chapterStore.putPoster({ workId, buffer, contentType });
  state.readerStats = async () => ({ store: chapterStore.kind, ...(await chapterStore.stats()) });

  // Which chapters the store really holds, chapter by chapter, so an upload run
  // can be checked against the catalogue instead of trusted. Twenty at a time:
  // the key-value store answers one manifest per request.
  state.readerCheck = async (workId) => {
    const work = READER_CATALOG.find((candidate) => candidate.id === workId) || null;
    if (!work) return { ok: false, error: `unknown work ${workId}` };
    const present = [];
    const missing = [];
    let bytes = 0;
    for (let i = 0; i < work.chapters.length; i += 20) {
      const slice = work.chapters.slice(i, i + 20);
      const done = await Promise.all(
        slice.map(async (chapter) => ({
          chapter: chapter.n,
          described: await chapterStore
            .describeChapter({ workId: work.id, chapter: chapter.n })
            .catch(() => null),
        })),
      );
      for (const row of done) {
        if (row.described) {
          present.push(row.chapter);
          bytes += row.described.bytes || 0;
        } else {
          missing.push(row.chapter);
        }
      }
    }
    return {
      ok: true,
      store: chapterStore.kind,
      work: work.id,
      declared: work.chapters.length,
      present: present.length,
      missing: missing.length,
      missingChapters: missing,
      bytes,
    };
  };

  // Drops the per-contact signal sessions and reconnects. A stale session is
  // what makes inbound messages fail with BadMac; the credentials stay, so no
  // new pairing is needed.
  state.clearSessions = async () => {
    const { readdir, unlink } = await import('node:fs/promises');
    const path = await import('node:path');
    const files = await readdir(config.authDir).catch(() => []);
    let cleared = 0;
    for (const file of files) {
      if (!file.startsWith('session-')) continue;
      await unlink(path.join(config.authDir, file)).catch(() => {});
      cleared += 1;
    }
    flusher.schedule();
    await bot.restart();
    return cleared;
  };

  // Used once to prove a real interactive message is accepted by WhatsApp.
  state.interactiveTest = async (chatId, out) => {
    const base = {
      chatId,
      senderId: chatId,
      isGroup: false,
      quoted: null,
      fromMe: false,
      senderName: '',
    };
    try {
      await handler({ ...base, text: '.احزر' });
      out.gameMessageId = responder.lastSentId();
    } catch (err) {
      out.gameError = err.message;
    }
    try {
      await handler({ ...base, text: '.اوامر' });
      out.menuMessageId = responder.lastSentId();
    } catch (err) {
      out.menuError = err.message;
    }
  };

  // The Bed Wars worlds Kin asked for, sent to his own DM only. 'sp' is the
  // three single-player arenas, 'mp' the multiplayer one he asked to play.
  state.sendWorlds = async (set = 'sp') => {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const here = path.dirname(fileURLToPath(import.meta.url));
    const chatId = '201125649962@s.whatsapp.net';
    const worlds = set === 'mp'
      ? [['BEDWARS-IXBOB-v1.3.0.1.mcworld', 'بيد وورز ملتي: IXBOB — 4 مابات و2 مود 🎮 لـ 1.21.90']]
      : [
        ['NC-SP-BedWars-BigWood-v1-1.21.23.mcworld', 'بيد وورز: بيج وود 🎮 لـ 1.21.90'],
        ['NC-SP-BedWars-Lighthouse-v1-1.21.23.mcworld', 'بيد وورز: لايتهاوس 🎮 لـ 1.21.90'],
        ['NC-SP-BedWars-Acropolis-v1-1.21.23.mcworld', 'بيد وورز: أكروبوليس 🎮 لـ 1.21.90'],
      ];
    const sent = [];
    for (const [file, caption] of worlds) {
      const filePath = path.join(here, 'assets', 'worlds', file);
      const stat = await fs.stat(filePath);
      const result = await responder.sendFile({
        chatId,
        filePath,
        delivery: {
          kind: 'document',
          mimeType: 'application/octet-stream',
          fileName: file,
          caption,
        },
      });
      const id = result?.key?.id || null;
      sent.push({ file, bytes: stat.size, id });
      console.log(`worlds: sent file=${file} bytes=${stat.size} id=${id || 'none'}`);
    }
    return sent;
  };

  // Temporary: runs one command through the real handler for the probe route,
  // stubbing only the download of the media the command replies to.
  state.cmdTest = async ({ text = '', asset = '', self = false, group = false }) => {
    const out = { ok: true, text, sent: [] };
    const hasMedia = responder.hasMedia;
    const downloadMedia = responder.downloadMedia;
    const wrapped = [];
    for (const name of ['sendText', 'sendImage', 'sendImageBuffer', 'sendVideo', 'sendVideoBuffer', 'sendAudio', 'sendFile', 'sendSticker', 'sendVoiceSticker', 'sendVoice']) {
      const original = responder[name];
      if (typeof original !== 'function') continue;
      wrapped.push([name, original]);
      // Some senders take an object ({ chatId, caption, ... }) and some take
      // positional arguments (sendText(chatId, body, quoted)). Forward every
      // argument: passing only the first one made a text reply go out with no
      // body, which Baileys refused with "Invalid media type" while this probe
      // still reported it as sent.
      responder[name] = async (...args) => {
        const first = args[0];
        const payload = first && typeof first === 'object' ? first : { chatId: first, body: args[1] };
        out.sent.push({
          kind: name,
          chatId: payload.chatId,
          caption: typeof payload.caption === 'string' ? payload.caption : undefined,
          body: typeof payload.body === 'string' ? payload.body : undefined,
          stickerBytes: payload.sticker ? payload.sticker.length : undefined,
          audioBytes: payload.audio ? payload.audio.length : undefined,
          videoBytes: payload.video ? payload.video.length : undefined,
          seconds: payload.seconds,
        });
        try {
          const result = await original(...args);
          out.sent[out.sent.length - 1].ok = true;
          return result;
        } catch (err) {
          out.sent[out.sent.length - 1].ok = false;
          out.sent[out.sent.length - 1].error = err.message;
          throw err;
        }
      };
    }
    try {
      const fs = await import('node:fs/promises');
      const path = await import('node:path');
      const here = path.dirname(fileURLToPath(import.meta.url));
      const media = asset ? await fs.readFile(path.join(here, 'assets', asset)) : null;
      const fake = media
        ? {
          key: { id: 'cmdtest', remoteJid: '201125649962@s.whatsapp.net', fromMe: false },
          message: asset.endsWith('.png')
            ? { imageMessage: { mimetype: 'image/png', fileLength: media.length } }
            : /\.(ogg|opus|mp3|m4a)$/i.test(asset)
              ? { audioMessage: { mimetype: asset.endsWith('.ogg') ? 'audio/ogg; codecs=opus' : 'audio/mpeg', fileLength: media.length, seconds: 6, ptt: asset.endsWith('.ogg') } }
              : { videoMessage: { mimetype: 'video/mp4', fileLength: media.length, seconds: 14 } },
        }
        : null;
      responder.hasMedia = (m) => (m === fake ? true : hasMedia(m));
      responder.downloadMedia = async (m) => (media && (m === fake || (m && m.key && m.key.id === 'cmdtest')) ? media : downloadMedia(m));
      const testChatId = group ? '120363000000000001@g.us' : '201125649962@s.whatsapp.net';
      await handler({
        chatId: testChatId,
        senderId: '201125649962@s.whatsapp.net',
        isGroup: group,
        quoted: fake,
        fromMe: Boolean(self),
        selfChat: Boolean(self),
        senderName: '',
        text,
      });
      out.id = responder.lastSentId();
    } catch (err) {
      out.ok = false;
      out.error = err.message;
    } finally {
      responder.hasMedia = hasMedia;
      responder.downloadMedia = downloadMedia;
      for (const [name, original] of wrapped) responder[name] = original;
    }
    return out;
  };

  const server = createStatusServer({ config, state, responder });
  server.listen(config.port, () => {
    console.log(`KIN BOT (linked device) status server on port ${config.port}`);
    if (!config.pairToken) {
      console.warn('PAIR_TOKEN is not set: /qr and /pair are disabled on purpose');
    }
  });

  // A free instance that nobody talks to spins down, and a spun-down bot has no
  // WhatsApp socket to answer with. Off unless KEEPALIVE_ENABLED is set.
  const keepAliveSetup = keepAliveConfigFromEnv();
  if (keepAliveSetup) {
    const window = keepAliveSetup.hours ? ` ${keepAliveSetup.hours.from}-${keepAliveSetup.hours.to} ${keepAliveSetup.tz}` : ' 24h';
    console.log(`keepalive: on, every ${keepAliveSetup.minutes}m to ${keepAliveSetup.url}${window}`);
    startKeepAlive(keepAliveSetup);
  } else {
    console.log('keepalive: off');
  }

  await bot.start();

  const keepAlive = setInterval(() => flusher.schedule(), 5 * 60 * 1000);
  keepAlive.unref();

  const shutdown = async () => {
    console.log('shutting down, saving session');
    clearInterval(keepAlive);
    await flusher.flushNow();
    bot.stop();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  main().catch((err) => {
    console.error(`fatal: ${err.message}`);
    process.exit(1);
  });
}
