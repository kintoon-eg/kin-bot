import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/rate-limit.js';

function clock(start = 0) {
  let ts = start;
  return { now: () => ts, advance: (ms) => { ts += ms; } };
}

test('a user gets the allowed number of downloads, then is refused', () => {
  const c = clock();
  const limiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 3, dailyMax: 20, now: c.now });

  assert.equal(limiter.take('a').allowed, true);
  assert.equal(limiter.take('a').allowed, true);
  assert.equal(limiter.take('a').allowed, true);
  const refused = limiter.take('a');
  assert.equal(refused.allowed, false);
  assert.equal(refused.reason, 'window');
});

test('the window slides, so the limit frees up again', () => {
  const c = clock();
  const limiter = createRateLimiter({ windowMs: 1000, max: 1, dailyMax: 10, now: c.now });
  assert.equal(limiter.take('a').allowed, true);
  assert.equal(limiter.take('a').allowed, false);
  c.advance(1001);
  assert.equal(limiter.take('a').allowed, true);
});

test('the daily cap holds even when the window keeps clearing', () => {
  const c = clock();
  const limiter = createRateLimiter({ windowMs: 1000, max: 1, dailyMax: 3, now: c.now });
  for (let i = 0; i < 3; i += 1) {
    assert.equal(limiter.take('a').allowed, true);
    c.advance(1001);
  }
  const refused = limiter.take('a');
  assert.equal(refused.allowed, false);
  assert.equal(refused.reason, 'daily');
});

test('one user hitting the limit does not block another', () => {
  const c = clock();
  const limiter = createRateLimiter({ windowMs: 1000, max: 1, dailyMax: 10, now: c.now });
  assert.equal(limiter.take('a').allowed, true);
  assert.equal(limiter.take('a').allowed, false);
  assert.equal(limiter.take('b').allowed, true);
});

test('the "you are limited" reply is sent once, not on every attempt', () => {
  const c = clock();
  const limiter = createRateLimiter({ windowMs: 1000, max: 1, dailyMax: 10, now: c.now });
  limiter.take('a');
  assert.equal(limiter.shouldNotify('a'), true);
  assert.equal(limiter.shouldNotify('a'), false);
  c.advance(6 * 60 * 1000);
  assert.equal(limiter.shouldNotify('a'), true);
});
