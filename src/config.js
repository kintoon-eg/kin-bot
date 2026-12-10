// All settings come from environment variables. Nothing secret lives in the repo.

const DEFAULTS = {
  port: 3000,
  graphVersion: 'v26.0',
  downloadConcurrency: 2,
  downloadTimeoutMs: 180000,
};

export function loadConfig(env = process.env) {
  const missing = [];
  const token = String(env.WHATSAPP_TOKEN || '').trim();
  const phoneNumberId = String(env.PHONE_NUMBER_ID || '').trim();
  const verifyToken = String(env.VERIFY_TOKEN || '').trim();

  if (!token) missing.push('WHATSAPP_TOKEN');
  if (!phoneNumberId) missing.push('PHONE_NUMBER_ID');
  if (!verifyToken) missing.push('VERIFY_TOKEN');
  if (missing.length) {
    throw new Error(`missing environment variables: ${missing.join(', ')}`);
  }

  const allowedNumbers = parseNumbers(env.ALLOWED_NUMBERS || '');
  if (allowedNumbers.length === 0) {
    throw new Error('ALLOWED_NUMBERS is empty: add at least one number, e.g. 201125649962');
  }

  return {
    token,
    phoneNumberId,
    verifyToken,
    allowedNumbers,
    port: Number(env.PORT || DEFAULTS.port),
    graphVersion: String(env.GRAPH_VERSION || DEFAULTS.graphVersion),
    cookiesFile: String(env.YTDLP_COOKIES_FILE || '').trim(),
    ytdlpBin: String(env.YTDLP_BIN || 'yt-dlp').trim(),
    downloadConcurrency: Number(env.DOWNLOAD_CONCURRENCY || DEFAULTS.downloadConcurrency),
    downloadTimeoutMs: Number(env.DOWNLOAD_TIMEOUT_MS || DEFAULTS.downloadTimeoutMs),
  };
}

// "201125649962, 201000000000" -> ["201125649962", "201000000000"]
export function parseNumbers(raw) {
  return String(raw)
    .split(/[,\s]+/)
    .map((part) => part.replace(/[^\d]/g, ''))
    .filter(Boolean);
}

// WhatsApp sends `from` as digits only, no plus sign. Compare the same way.
export function isAllowed(from, allowedNumbers) {
  const digits = String(from || '').replace(/[^\d]/g, '');
  if (!digits) return false;
  return allowedNumbers.includes(digits);
}
