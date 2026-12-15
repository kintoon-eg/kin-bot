import test from 'node:test';
import assert from 'node:assert/strict';
import { insideWindow, keepAliveConfigFromEnv, parseWindow, startKeepAlive } from '../src/keepalive.js';

const logger = { log() {}, warn() {} };

test('keepalive is off unless it is switched on', () => {
  assert.equal(keepAliveConfigFromEnv({}), null);
  assert.equal(keepAliveConfigFromEnv({ KEEPALIVE_ENABLED: '0', RENDER_EXTERNAL_URL: 'https://x.onrender.com' }), null);
  assert.equal(keepAliveConfigFromEnv({ KEEPALIVE_ENABLED: '1' }), null, 'no url, nothing to ping');
});

test('keepalive derives the health url and the awake window from the environment', () => {
  const config = keepAliveConfigFromEnv({
    KEEPALIVE_ENABLED: '1',
    RENDER_EXTERNAL_URL: 'https://kin-bot-3tv9.onrender.com/',
    KEEPALIVE_HOURS: '8-24',
    KEEPALIVE_MINUTES: '5',
  });
  assert.deepEqual(config, {
    url: 'https://kin-bot-3tv9.onrender.com/health',
    minutes: 5,
    tz: 'Africa/Cairo',
    hours: { from: 8, to: 24 },
  });
});

test('the awake window is read in Cairo time and can wrap past midnight', () => {
  const day = parseWindow('8-24');
  assert.equal(insideWindow(day, { now: new Date('2026-12-15T09:00:00+02:00') }), true);
  assert.equal(insideWindow(day, { now: new Date('2026-12-15T02:00:00+02:00') }), false);
  assert.equal(insideWindow(parseWindow('22-6'), { now: new Date('2026-12-15T23:30:00+02:00') }), true);
  assert.equal(insideWindow(parseWindow('22-6'), { now: new Date('2026-12-15T12:00:00+02:00') }), false);
  assert.equal(insideWindow(null, { now: new Date() }), true, 'no window means always');
  assert.equal(parseWindow('nonsense'), null);
});

test('a ping actually goes out, and stops when the timer is stopped', async () => {
  const calls = [];
  const stop = startKeepAlive({
    url: 'https://example.test/health',
    minutes: 10,
    logger,
    fetchImpl: async (url) => {
      calls.push(url);
      return { status: 200 };
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.length, 1, 'the first ping goes out immediately');
  stop();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.length, 1, 'no ping after stop');
});

test('a ping outside the awake window is skipped, not sent', async () => {
  const calls = [];
  const stop = startKeepAlive({
    url: 'https://example.test/health',
    minutes: 10,
    hours: { from: 8, to: 24 },
    tz: 'Africa/Cairo',
    logger,
    fetchImpl: async (url) => {
      calls.push(url);
      return { status: 200 };
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  stop();
  const cairoHour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Africa/Cairo' }).format(new Date()),
  );
  assert.equal(calls.length, cairoHour >= 8 ? 1 : 0);
});
