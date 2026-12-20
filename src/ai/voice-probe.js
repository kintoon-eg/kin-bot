// One live voice round trip, so the assistant's voice can be heard from this
// server before any app ships it.
//
// Gemini 3.8 TTS is called through the Interactions API, not generateContent:
// the text is spoken verbatim, the delivery instructions travel in
// speech_metadata.style (they are never read aloud), and a unary call comes back
// as a complete WAV. Nothing in the bot's own replies uses this yet.

export const VOICE_PROBE_MODEL = 'gemini-3.8-flash-tts';
export const VOICE_PROBE_BASE = 'https://generativelanguage.googleapis.com/v1beta';

// The audio sits in steps[].content[] of the model output; older TTS models put
// it in candidates[].content.parts[].inlineData. Both are read, newest last.
function audioFrom(payload) {
  const steps = Array.isArray(payload?.steps) ? payload.steps : [];
  let found = null;
  for (const step of steps) {
    const content = Array.isArray(step?.content) ? step.content : [];
    for (const item of content) {
      if (item?.type === 'audio' && item?.data) {
        found = { data: item.data, mime: String(item.mime_type || item.mimeType || 'audio/wav') };
      }
    }
  }
  if (found) return found;
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  const inline = parts.find((part) => part?.inlineData?.data);
  if (inline) {
    return {
      data: inline.inlineData.data,
      mime: String(inline.inlineData.mimeType || 'audio/l16;rate=24000'),
    };
  }
  return null;
}

// Headerless 16-bit mono PCM into a WAV, for the older shape only. The 3.8
// models already answer with a RIFF header, and wrapping that again would put a
// burst of noise at the front.
function wavFromPcm(pcm, rate) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function probeVoice(
  {
    text,
    style = '',
    voice = 'Aoede',
    model = VOICE_PROBE_MODEL,
    apiKey,
    baseUrl = VOICE_PROBE_BASE,
    fetchImpl = fetch,
    timeoutMs = 30000,
  } = {},
) {
  const said = String(text || '').trim();
  if (!said) throw new Error('nothing to say');
  if (!apiKey) throw new Error('no key');
  const instructions = String(style || '').trim();
  const body = {
    model,
    input: [
      {
        type: 'user_input',
        content: [
          {
            type: 'text',
            text: said,
            ...(instructions ? { annotations: [{ type: 'speech_metadata', style: instructions }] } : {}),
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ voice }] },
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const response = await fetchImpl(`${String(baseUrl).replace(/\/+$/, '')}/interactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const upstreamMs = Date.now() - started;
    const raw = await response.text();
    if (!response.ok) {
      const err = new Error(`tts ${response.status} ${String(raw).replace(/\s+/g, ' ').slice(0, 400)}`.trim());
      err.status = response.status;
      err.upstreamMs = upstreamMs;
      throw err;
    }
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new Error('tts bad json');
    }
    const found = audioFrom(payload);
    if (!found) throw new Error('tts empty');
    let audio = Buffer.from(found.data, 'base64');
    let mime = found.mime;
    const rate = Number((mime.match(/rate=(\d+)/) || [])[1] || 24000);
    if (!/wav/i.test(mime) && !(audio[0] === 0x52 && audio[1] === 0x49)) {
      audio = wavFromPcm(audio, rate);
      mime = 'audio/wav';
    }
    // 16-bit mono: the seconds of speech that actually came back.
    const seconds = Math.max(0, (audio.length - (mime === 'audio/wav' ? 44 : 0)) / (2 * rate));
    return {
      audio,
      mime,
      sampleRate: rate,
      seconds,
      upstreamMs,
      bytes: audio.length,
      model,
      voice,
      styleChars: instructions.length,
      textChars: said.length,
      voiceId: String(payload?.generation_config?.speech_config?.[0]?.voice || voice),
    };
  } finally {
    clearTimeout(timer);
  }
}

// Streaming probe: same request with stream:true, but nothing is played back.
// It answers the only question that decides whether this can feel like a person
// talking: how long until the first audio arrives, not how long the whole file
// takes. Chunks are counted and thrown away.
export async function probeVoiceStream(
  {
    text,
    style = '',
    voice = 'Aoede',
    model = VOICE_PROBE_MODEL,
    apiKey,
    baseUrl = VOICE_PROBE_BASE,
    fetchImpl = fetch,
    timeoutMs = 45000,
  } = {},
) {
  const said = String(text || '').trim();
  if (!said) throw new Error('nothing to say');
  if (!apiKey) throw new Error('no key');
  const instructions = String(style || '').trim();
  const body = {
    model,
    input: [
      {
        type: 'user_input',
        content: [
          {
            type: 'text',
            text: said,
            ...(instructions ? { annotations: [{ type: 'speech_metadata', style: instructions }] } : {}),
          },
        ],
      },
    ],
    response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: 24000 },
    generation_config: { speech_config: [{ voice }] },
    stream: true,
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const response = await fetchImpl(`${String(baseUrl).replace(/\/+$/, '')}/interactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      const raw = await response.text().catch(() => '');
      const err = new Error(`tts ${response.status} ${String(raw).replace(/\s+/g, ' ').slice(0, 300)}`.trim());
      err.status = response.status;
      throw err;
    }
    let buffer = '';
    let chunks = 0;
    let bytes = 0;
    let firstAudioMs = null;
    const decoder = new TextDecoder();
    for await (const piece of response.body) {
      buffer += decoder.decode(piece, { stream: true });
      let cut = buffer.indexOf('\n');
      while (cut !== -1) {
        const line = buffer.slice(0, cut).trim();
        buffer = buffer.slice(cut + 1);
        cut = buffer.indexOf('\n');
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        let event;
        try {
          event = JSON.parse(payload);
        } catch {
          continue;
        }
        const delta = event?.delta || event?.event?.delta;
        if (delta?.type === 'audio' && delta?.data) {
          chunks += 1;
          bytes += Buffer.byteLength(delta.data, 'base64');
          if (firstAudioMs === null) firstAudioMs = Date.now() - started;
        }
      }
    }
    return {
      firstAudioMs,
      totalMs: Date.now() - started,
      chunks,
      bytes,
      seconds: bytes / (2 * 24000),
      model,
      voice,
    };
  } finally {
    clearTimeout(timer);
  }
}
