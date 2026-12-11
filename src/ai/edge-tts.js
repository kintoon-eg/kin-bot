// Microsoft Edge's neural voices, the same endpoint the Edge browser's read-aloud
// uses. No API key: a public trusted-client token plus a time-based hash. It is an
// undocumented endpoint, which is the honest risk: it can change or refuse a
// datacenter IP at any time, so it never gets to be the only way to speak.
import { createHash, randomUUID } from 'node:crypto';
import WebSocket from 'ws';

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const ENDPOINT = 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';
const GEC_VERSION = '1-131.0.2903.112';

export const EDGE_VOICES = {
  male: 'ar-EG-ShakirNeural',
  female: 'ar-EG-SalmaNeural',
};

// The token is a SHA-256 over the current 5-minute window and the client token,
// which is how the Edge client proves the request is fresh.
export function securityToken(now = Date.now()) {
  const ticks = Math.floor((now / 1000 + 11644473600) / 300) * 300 * 1e7;
  return createHash('sha256').update(`${Math.round(ticks)}${TRUSTED_CLIENT_TOKEN}`, 'ascii').digest('hex').toUpperCase();
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// One sentence in, one mp3 out. Resolves with the audio bytes.
export function synthesizeEdge({ text, voice = EDGE_VOICES.male, timeoutMs = 15000, now = Date.now() }) {
  const said = String(text || '').trim();
  if (!said) return Promise.reject(new Error('nothing to say'));
  const url = `${ENDPOINT}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${securityToken(now)}` +
    `&Sec-MS-GEC-Version=${GEC_VERSION}&ConnectionId=${randomUUID().replace(/-/g, '')}`;

  return new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;
    const ws = new WebSocket(url, {
      headers: {
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      },
    });
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* already gone */ }
      if (err) reject(err);
      else resolve({ audio: Buffer.concat(chunks), mimetype: 'audio/mpeg' });
    };
    const timer = setTimeout(() => finish(new Error('edge tts timeout')), timeoutMs);

    ws.on('unexpected-response', (_req, res) => finish(new Error(`edge tts http ${res.statusCode}`)));
    ws.on('error', (err) => finish(new Error(`edge tts ${err.message}`)));
    ws.on('open', () => {
      const stamp = new Date(now).toISOString();
      ws.send(
        `X-Timestamp:${stamp}\r\nContent-Type:application/json; charset=utf-8\r\nPath:ssml\r\n\r\n` +
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
              },
            },
          },
        }),
      );
      ws.send(
        `X-RequestId:${randomUUID().replace(/-/g, '')}\r\nContent-Type:application/ssml+xml\r\n` +
        `X-Timestamp:${stamp}Z\r\nPath:ssml\r\n\r\n` +
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='ar-EG'>` +
        `<voice name='${voice}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${escapeXml(said)}</prosody></voice></speak>`,
      );
    });
    ws.on('message', (data) => {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (buf.length < 2) return;
      const headerLength = buf.readUInt16BE(0);
      const header = buf.slice(2, 2 + headerLength).toString('utf8');
      if (header.includes('Path:turn.end')) {
        finish(null);
        return;
      }
      if (header.includes('Path:audio')) chunks.push(buf.slice(2 + headerLength));
    });
    ws.on('close', () => {
      if (chunks.length) finish(null);
      else finish(new Error('edge tts closed with no audio'));
    });
  });
}
