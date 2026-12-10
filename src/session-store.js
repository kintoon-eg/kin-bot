// The Baileys auth state lives on the disk of a host that wipes the disk when it
// sleeps. This keeps a copy in Upstash Redis (free, no card) so a restart or a
// wake reconnects from the saved session instead of asking for a new QR.
//
// The copy is encrypted with SESSION_SECRET before it leaves the process: the
// session grants full access to the WhatsApp account, so it must not sit in
// readable form in someone else's database.

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;

export function deriveKey(secret) {
  return scryptSync(String(secret), 'kinbot-session-store', 32);
}

export function encryptPayload(text, secret) {
  const key = deriveKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  });
}

export function decryptPayload(blob, secret) {
  const parsed = JSON.parse(blob);
  if (parsed.v !== 1) throw new Error('unknown session payload version');
  const key = deriveKey(secret);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(parsed.data, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export function createSessionStore({ url, token, key, secret }, logger = console) {
  const enabled = Boolean(url && token && secret);

  async function redis(command, body) {
    const endpoint = body === undefined ? `${url}/${command}` : `${url}/${command}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'text/plain' }),
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`session store ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const json = await res.json();
    return json.result;
  }

  async function load(dir) {
    if (!enabled) return { restored: false, reason: 'store not configured' };
    try {
      const blob = await redis(`get/${encodeURIComponent(key)}`);
      if (!blob) return { restored: false, reason: 'no saved session' };
      const files = JSON.parse(decryptPayload(blob, secret));
      await mkdir(dir, { recursive: true });
      let count = 0;
      for (const [name, base64] of Object.entries(files)) {
        if (!/^[A-Za-z0-9._-]+$/.test(name)) continue;
        await writeFile(path.join(dir, name), Buffer.from(base64, 'base64'));
        count += 1;
      }
      logger.log(`session restored from store: ${count} files`);
      return { restored: true, files: count };
    } catch (err) {
      logger.error(`session restore failed: ${err.message}`);
      return { restored: false, reason: err.message };
    }
  }

  async function save(dir) {
    if (!enabled) return false;
    try {
      const entries = await readdir(dir, { withFileTypes: true });
      const files = {};
      let total = 0;
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const name = entry.name;
        if (!/^[A-Za-z0-9._-]+$/.test(name)) continue;
        const full = path.join(dir, name);
        let buffer;
        try {
          buffer = await readFile(full);
        } catch {
          continue; // a file that vanished mid-scan is not worth failing the save
        }
        if (buffer.length > MAX_FILE_BYTES) continue;
        total += buffer.length;
        if (total > MAX_TOTAL_BYTES) {
          logger.warn('session snapshot over the size cap, skipped the rest');
          break;
        }
        files[name] = buffer.toString('base64');
      }
      await redis(`set/${encodeURIComponent(key)}`, encryptPayload(JSON.stringify(files), secret));
      return true;
    } catch (err) {
      logger.error(`session save failed: ${err.message}`);
      return false;
    }
  }

  async function clear() {
    if (!enabled) return false;
    try {
      await redis(`del/${encodeURIComponent(key)}`);
      return true;
    } catch (err) {
      logger.error(`session clear failed: ${err.message}`);
      return false;
    }
  }

  // Debounced: Baileys writes creds and keys often, and every save is a network call.
  function createFlusher(dir, { delayMs = 2000 } = {}) {
    let timer = null;
    let running = false;
    let pending = false;

    async function run() {
      if (running) {
        pending = true;
        return;
      }
      running = true;
      await save(dir);
      running = false;
      if (pending) {
        pending = false;
        schedule();
      }
    }

    function schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        run().catch(() => {});
      }, delayMs);
      if (typeof timer.unref === 'function') timer.unref();
    }

    return { schedule, flushNow: run };
  }

  return { enabled, load, save, clear, createFlusher };
}
