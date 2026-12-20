// Settings for the unofficial (Baileys, linked-device) build. Separate from the
// official Cloud API settings so the two builds never read each other's variables.

const DEFAULTS = {
  port: 3000,
  authDir: '/tmp/kinbot-auth',
  downloadConcurrency: 1,
  downloadTimeoutMs: 240000,
  videoBytes: 64 * 1024 * 1024,
  documentBytes: 100 * 1024 * 1024,
  perUserWindowMs: 10 * 60 * 1000,
  perUserMax: 3,
  perUserDailyMax: 20,
  charactersPath: 'assets/characters',
  guessDurationMs: 60000,
  guessAttempts: 2,
};

export function loadBaileysConfig(env = process.env) {
  const sessionSecret = String(env.SESSION_SECRET || '').trim();
  const storeUrl = String(env.UPSTASH_REDIS_REST_URL || '').trim();
  const storeToken = String(env.UPSTASH_REDIS_REST_TOKEN || '').trim();

  if (storeUrl && storeToken && sessionSecret.length < 16) {
    throw new Error('SESSION_SECRET must be at least 16 characters when remote session storage is on');
  }

  return {
    port: Number(env.PORT || DEFAULTS.port),
    authDir: String(env.AUTH_DIR || DEFAULTS.authDir),
    pairPhone: String(env.PAIR_PHONE || '').replace(/[^\d]/g, ''),
    pairToken: String(env.PAIR_TOKEN || '').trim(),
    allowedGroups: parseList(env.ALLOWED_GROUPS || ''),
    allowedNumbers: parseList(env.ALLOWED_NUMBERS || ''),
    // The menu header can be a video or a still image; the extension decides.
    menuMediaPath: String(env.MENU_MEDIA_PATH || env.MENU_IMAGE_PATH || 'assets/menu.mp4'),
    modsMediaPath: String(env.MODS_MEDIA_PATH || 'assets/mods.mp4'),
    devSongPath: String(env.DEV_SONG_PATH || 'assets/dev-song.m4a'),
    ytdlpBin: String(env.YTDLP_BIN || 'yt-dlp').trim(),
    cookiesFile: String(env.YTDLP_COOKIES_FILE || '').trim(),
    downloadConcurrency: Number(env.DOWNLOAD_CONCURRENCY || DEFAULTS.downloadConcurrency),
    // 256 MB hosts cannot survive a yt-dlp download plus ffmpeg, so the command
    // can be switched off without touching code: DOWNLOAD_ENABLED=0.
    downloadEnabled: String(env.DOWNLOAD_ENABLED ?? '1') !== '0',
    downloadTimeoutMs: Number(env.DOWNLOAD_TIMEOUT_MS || DEFAULTS.downloadTimeoutMs),
    videoBytes: Number(env.VIDEO_MAX_BYTES || DEFAULTS.videoBytes),
    documentBytes: Number(env.DOCUMENT_MAX_BYTES || DEFAULTS.documentBytes),
    rateLimit: {
      windowMs: Number(env.RATE_WINDOW_MS || DEFAULTS.perUserWindowMs),
      max: Number(env.RATE_MAX || DEFAULTS.perUserMax),
      dailyMax: Number(env.RATE_DAILY_MAX || DEFAULTS.perUserDailyMax),
    },
    charactersPath: String(env.CHARACTERS_PATH || DEFAULTS.charactersPath),
    // Interactive buttons are off by default: WhatsApp answered the first real
    // ones with ack errors 405 and 473, so the plain shapes are the safe path
    // until a shape is confirmed to ack cleanly. INTERACTIVE=on turns them back on.
    interactive: String(env.INTERACTIVE || '').toLowerCase() === 'on',
    guess: {
      durationMs: Number(env.GUESS_SECONDS || 60) * 1000,
      attempts: Number(env.GUESS_ATTEMPTS || DEFAULTS.guessAttempts),
    },
    store: {
      url: storeUrl,
      token: storeToken,
      key: String(env.SESSION_KEY || 'kinbot:baileys-session'),
      secret: sessionSecret,
    },
  };
}

function parseList(raw) {
  return String(raw)
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}
