// Keep-alive for the free Render plan.
//
// A free web service spins down after about fifteen minutes without an inbound
// HTTP request, and a spun-down instance has no WhatsApp socket: the bot is
// simply not there, so a command typed while it sleeps gets no answer, and the
// messages that were queued arrive on reconnect already too old to act on.
// This pings our own public /health on a timer, which is inbound traffic as far
// as the platform is concerned, so the socket stays up.
//
// Off unless KEEPALIVE_ENABLED is set, like every other capability here.

const DEFAULT_MINUTES = 10;

export function keepAliveConfigFromEnv(env = process.env) {
  const on = String(env.KEEPALIVE_ENABLED || '').trim();
  if (!on || on === '0' || on.toLowerCase() === 'false') return null;
  const base = String(env.KEEPALIVE_URL || env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  if (!base) return null;
  const url = /\/health$/.test(base) ? base : `${base}/health`;
  const minutes = Math.max(1, Number(env.KEEPALIVE_MINUTES || DEFAULT_MINUTES) || DEFAULT_MINUTES);
  const tz = String(env.KEEPALIVE_TZ || 'Africa/Cairo').trim();
  const hours = parseWindow(env.KEEPALIVE_HOURS);
  return { url, minutes, tz, hours };
}

// "8-24" means ping from 08:00 up to (not including) midnight, in the bot
// owner's own timezone. Nothing set means round the clock.
export function parseWindow(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const match = text.match(/^(\d{1,2})-(\d{1,2})$/);
  if (!match) return null;
  const from = Number(match[1]);
  const to = Number(match[2]);
  if (from < 0 || from > 24 || to < 0 || to > 24 || from === to) return null;
  return { from, to };
}

export function insideWindow(hours, { tz = 'Africa/Cairo', now = new Date() } = {}) {
  if (!hours) return true;
  let hour;
  try {
    hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: tz }).format(now));
  } catch {
    hour = now.getUTCHours();
  }
  const { from, to } = hours;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

// Returns a stop function. Pings are logged so the log itself shows the bot was
// awake at that hour, which is the only evidence that matters after the fact.
export function startKeepAlive({
  url,
  minutes = DEFAULT_MINUTES,
  tz = 'Africa/Cairo',
  hours = null,
  fetchImpl = fetch,
  logger = console,
} = {}) {
  if (!url) return () => {};
  let stopped = false;
  let timer = null;
  let quiet = null;

  const ping = async () => {
    if (stopped) return;
    if (!insideWindow(hours, { tz })) {
      // Outside the hours we keep it awake: say so once, not every ten minutes.
      if (quiet !== 'out') {
        quiet = 'out';
        logger.log(`keepalive: outside the awake window (${hours.from}-${hours.to} ${tz}), sleeping on purpose`);
      }
      return;
    }
    quiet = null;
    const started = Date.now();
    try {
      const response = await fetchImpl(url, {
        headers: { 'User-Agent': 'KINBOT/1.0 (+keepalive)' },
        signal: AbortSignal.timeout(20000),
      });
      logger.log(`keepalive: ping status=${response.status} ms=${Date.now() - started}`);
    } catch (err) {
      logger.warn(`keepalive: ping failed (${err.name === 'TimeoutError' ? 'timeout' : err.message})`);
    }
  };

  const period = Math.max(1, minutes) * 60 * 1000;
  timer = setInterval(ping, period);
  if (typeof timer.unref === 'function') timer.unref();
  ping();

  return () => {
    stopped = true;
    if (timer) clearInterval(timer);
  };
}
