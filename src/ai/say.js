// ".صوت <text> .رجل" and ".صوت <text> .ست": the text in, a real WhatsApp voice
// note out.
//
// Engines are tried in order and the first one that returns audio wins:
//   1. Microsoft Edge neural voices (ar-EG-ShakirNeural / ar-EG-SalmaNeural).
//      The most natural Egyptian Arabic with no key and no bill. The endpoint is
//      undocumented and it answers 403 to some datacenter addresses, so it is
//      never the only way to speak.
//   2. Groq's Arabic voice model, which has one voice and it is a woman's, so it
//      is only used for ".ست".
//   3. Gemini's speech model, which has both a man's and a woman's voice.
// If every engine fails, the caller says so in Arabic. It never sends a voice of
// the wrong gender or a robotic substitute while a better one might be coming.

import { EDGE_VOICES, synthesizeEdge } from './edge-tts.js';
import { speak, speakWithGroq, DEFAULT_TTS_MODEL, GROQ_TTS_MODEL } from './speech.js';
import { pcmToVoiceNote } from '../voice.js';

export const SAY_MAX_CHARS = 300;

// Gemini prebuilt voices, one of each gender, both of which speak Arabic.
export const GEMINI_SAY_VOICES = {
  male: process.env.AI_SAY_MALE_VOICE || 'Charon',
  female: process.env.AI_SAY_FEMALE_VOICE || 'Kore',
};

// The word at the end decides the voice. Anything unrecognised is not a gender,
// so the caller can ask instead of guessing.
export function genderFromWord(word) {
  const folded = String(word || '')
    .trim()
    .replace(/^[.،,!:؛\s]+/, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
  if (!folded) return null;
  if (['رجل', 'ولد', 'شاب', 'male', 'man'].includes(folded)) return 'male';
  if (['ست', 'بنت', 'انثى', 'امراه', 'female', 'woman'].includes(folded)) return 'female';
  return null;
}

// The speech keys are read here, not through providerFromEnv: that one answers
// "off" whenever AI_ENABLED=0, and the bot's text chat being off has nothing to
// do with whether it may speak.
export function geminiFromEnv(env = process.env) {
  const apiKey = String(env.AI_API_KEY || '').trim();
  if (!apiKey) return null;
  return {
    enabled: true,
    apiKey,
    baseUrl: String(env.AI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, ''),
    model: String(env.AI_SAY_MODEL || DEFAULT_TTS_MODEL),
  };
}

export function groqFromEnv(env = process.env) {
  const apiKey = String(env.GROQ_API_KEY || '').trim();
  if (!apiKey) return null;
  return {
    enabled: true,
    apiKey,
    baseUrl: String(env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
    model: String(env.GROQ_TTS_MODEL || GROQ_TTS_MODEL),
    voice: String(env.GROQ_TTS_VOICE || 'tara'),
  };
}

export async function sayArabic(
  { text, gender = 'male' },
  {
    synthesize = synthesizeEdge,
    toNote = pcmToVoiceNote,
    gemini = geminiFromEnv(),
    groq = groqFromEnv(),
    logger = console,
  } = {},
) {
  const said = String(text || '').trim();
  if (!said) throw new Error('nothing to say');
  const started = Date.now();
  const failures = [];

  const attempts = [
    {
      engine: 'edge',
      voice: EDGE_VOICES[gender] || EDGE_VOICES.male,
      run: async (voice) => {
        const speech = await synthesize({ text: said, voice });
        const note = await toNote({ buffer: speech.audio, mime: speech.mimetype });
        return note.buffer;
      },
    },
  ];

  // Groq's Arabic model has a woman's voice only, so it can only serve ".ست".
  if (groq?.enabled && gender === 'female') {
    attempts.push({
      engine: 'groq',
      voice: groq.voice || 'tara',
      run: async (voice) => {
        const speech = await speakWithGroq(groq, { text: said, model: groq.model || GROQ_TTS_MODEL, voice });
        const note = await toNote({ buffer: speech.pcm, sampleRate: speech.sampleRate, mime: speech.mime });
        return note.buffer;
      },
    });
  }

  if (gemini?.enabled) {
    attempts.push({
      engine: 'gemini',
      voice: GEMINI_SAY_VOICES[gender] || GEMINI_SAY_VOICES.male,
      run: async (voice) => {
        const speech = await speak(gemini, { text: said, model: gemini.model || DEFAULT_TTS_MODEL, voice });
        const note = await toNote({ buffer: speech.pcm, sampleRate: speech.sampleRate, mime: speech.mime });
        return note.buffer;
      },
    });
  }

  for (const attempt of attempts) {
    try {
      const buffer = await attempt.run(attempt.voice);
      if (!buffer || buffer.length < 1000) throw new Error(`tiny audio (${buffer ? buffer.length : 0} bytes)`);
      logger.log(
        `say: engine=${attempt.engine} voice=${attempt.voice} gender=${gender} chars=${said.length} ` +
          `opus=${buffer.length} ms=${Date.now() - started}`,
      );
      return { buffer, mimetype: 'audio/ogg; codecs=opus', engine: attempt.engine, voice: attempt.voice, gender };
    } catch (err) {
      failures.push(`${attempt.engine}: ${err.message}`);
      logger.warn(`say: ${attempt.engine} failed (${err.message})`);
    }
  }
  throw new Error(`no voice available (${failures.join('; ')})`);
}
