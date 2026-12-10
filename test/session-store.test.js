import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createSessionStore,
  decryptPayload,
  encryptPayload,
} from '../src/session-store.js';

const silent = { log() {}, warn() {}, error() {} };

test('the session payload survives a round trip and stays unreadable', () => {
  const secret = 'a-long-enough-session-secret';
  const plain = JSON.stringify({ 'creds.json': 'eyJtZSI6IngifQ==' });
  const blob = encryptPayload(plain, secret);

  assert.ok(!blob.includes('creds.json'));
  assert.equal(decryptPayload(blob, secret), plain);
});

test('a different secret cannot decrypt it', () => {
  const blob = encryptPayload('{"a":1}', 'secret-one-long-enough');
  assert.throws(() => decryptPayload(blob, 'secret-two-long-enough'));
});

test('a tampered payload is rejected rather than half-read', () => {
  const blob = JSON.parse(encryptPayload('{"a":1}', 'secret-one-long-enough'));
  blob.data = Buffer.from('{"a":2}').toString('base64');
  assert.throws(() => decryptPayload(JSON.stringify(blob), 'secret-one-long-enough'));
});

test('save encrypts to the store and load puts the files back', async () => {
  const stored = new Map();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const command = String(url).split('/').slice(3).join('/');
    if (command.startsWith('set/')) {
      stored.set(decodeURIComponent(command.slice(4)), init.body);
      return { ok: true, json: async () => ({ result: 'OK' }) };
    }
    if (command.startsWith('get/')) {
      return { ok: true, json: async () => ({ result: stored.get(decodeURIComponent(command.slice(4))) ?? null }) };
    }
    if (command.startsWith('del/')) {
      stored.delete(decodeURIComponent(command.slice(4)));
      return { ok: true, json: async () => ({ result: 1 }) };
    }
    throw new Error(`unexpected command ${command}`);
  };

  try {
    const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-session-'));
    await writeFile(path.join(dir, 'creds.json'), '{"me":"x"}');
    await mkdir(path.join(dir, 'sub'), { recursive: true });

    const store = createSessionStore({
      url: 'https://example.upstash.io',
      token: 't',
      key: 'kinbot:session',
      secret: 'a-long-enough-session-secret',
    });
    assert.equal(store.enabled, true);
    assert.equal(await store.save(dir), true);
    assert.equal(stored.size, 1);
    assert.ok(!String([...stored.values()][0]).includes('creds'));

    const restoreDir = await mkdtemp(path.join(tmpdir(), 'kinbot-restore-'));
    const result = await store.load(restoreDir);
    assert.equal(result.restored, true);
    assert.equal(await readFile(path.join(restoreDir, 'creds.json'), 'utf8'), '{"me":"x"}');

    await store.clear();
    assert.equal(stored.size, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('without a store it stays local and says so instead of crashing', async () => {
  const store = createSessionStore({ url: '', token: '', key: 'k', secret: '' }, silent);
  assert.equal(store.enabled, false);
  const loaded = await store.load('/tmp/whatever');
  assert.equal(loaded.restored, false);
  assert.equal(await store.save('/tmp/whatever'), false);
  assert.equal(await store.clear(), false);
});

test('a store outage is reported, not thrown', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => 'boom' });
  try {
    const store = createSessionStore(
      { url: 'https://example.upstash.io', token: 't', key: 'k', secret: 'a-long-enough-secret' },
      silent,
    );
    const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-outage-'));
    await writeFile(path.join(dir, 'creds.json'), '{}');
    assert.equal(await store.save(dir), false);
    assert.equal((await store.load(dir)).restored, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('the flusher coalesces bursts into one save', async () => {
  const originalFetch = globalThis.fetch;
  let sets = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/set/')) sets += 1;
    return { ok: true, json: async () => ({ result: 'OK' }) };
  };
  try {
    const store = createSessionStore(
      { url: 'https://example.upstash.io', token: 't', key: 'k', secret: 'a-long-enough-secret' },
      silent,
    );
    const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-flush-'));
    await writeFile(path.join(dir, 'creds.json'), '{}');
    const flusher = store.createFlusher(dir, { delayMs: 20 });
    flusher.schedule();
    flusher.schedule();
    flusher.schedule();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(sets, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
