// HTTP server: webhook verification, inbound messages, command dispatch.
// Kept to plain node:http so it fits 512 MB and 0.1 CPU with room to spare.

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, isAllowed } from './src/config.js';
import { createClient, isWindowClosed, isNotAllowedRecipient } from './src/whatsapp.js';
import { createDownloader, decideDelivery } from './src/downloader.js';
import { parseCommand } from './src/commands.js';
import { messageForError } from './src/errors.js';
import * as M from './src/messages.js';

const MAX_BODY_BYTES = 1024 * 1024;
const SEEN_LIMIT = 1000;

// Flatten a webhook payload into the messages it carries. Status updates and
// other change types are ignored.
export function extractMessages(payload) {
  const messages = [];
  for (const entry of payload?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value || {};
      for (const message of value.messages || []) {
        messages.push({
          id: message.id || '',
          from: String(message.from || ''),
          type: message.type || '',
          text: message.text?.body || '',
          timestamp: message.timestamp || '',
        });
      }
    }
  }
  return messages;
}

function mask(number) {
  const digits = String(number || '');
  return digits.length <= 4 ? '****' : `****${digits.slice(-4)}`;
}

export function createApp({ config, client, downloader, logger = console }) {
  const seen = new Set();
  const busy = new Set();

  async function safeSend(to, body) {
    try {
      await client.sendText(to, body);
    } catch (err) {
      if (isWindowClosed(err)) {
        logger.warn(`cannot reply to ${mask(to)}: 24h window closed`);
      } else if (isNotAllowedRecipient(err)) {
        logger.warn(`cannot reply to ${mask(to)}: number not in allowed list`);
      } else {
        logger.error(`send failed: ${err.message}`);
      }
    }
  }

  function alreadyHandled(id) {
    if (!id) return false;
    if (seen.has(id)) return true;
    seen.add(id);
    if (seen.size > SEEN_LIMIT) {
      seen.delete(seen.values().next().value);
    }
    return false;
  }

  async function runDownload(to, url) {
    if (busy.has(to)) {
      await safeSend(to, M.busy());
      return;
    }
    busy.add(to);
    let cleanup = null;
    try {
      await safeSend(to, M.acknowledge());
      const result = await downloader.download(url);
      cleanup = result.cleanup;
      const delivery = decideDelivery(result.filePath, result.sizeBytes);
      if (delivery.kind !== 'video') {
        await safeSend(to, M.tooLarge());
        return;
      }
      const mediaId = await client.uploadMedia(
        result.filePath,
        delivery.mimeType,
        path.basename(result.filePath),
      );
      await client.sendVideo(to, mediaId, '');
    } catch (err) {
      logger.warn(`download for ${mask(to)} failed: ${err.message}`);
      await safeSend(to, messageForError(err));
    } finally {
      busy.delete(to);
      if (cleanup) await cleanup();
    }
  }

  async function handleMessage(message) {
    if (!isAllowed(message.from, config.allowedNumbers)) {
      logger.warn(`ignored message from unlisted number ${mask(message.from)}`);
      return;
    }
    if (alreadyHandled(message.id)) return; // Meta retries the same webhook

    if (message.type !== 'text') {
      await safeSend(message.from, M.textOnly());
      return;
    }

    const command = parseCommand(message.text);
    switch (command.type) {
      case 'help':
        await safeSend(message.from, M.help());
        return;
      case 'download_missing_url':
        await safeSend(message.from, M.missingUrl());
        return;
      case 'download':
        await runDownload(message.from, command.url);
        return;
      case 'empty':
        return;
      default:
        await safeSend(message.from, M.unknown());
    }
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw new Error('body too large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');

    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }

    if (req.method === 'GET' && url.pathname === '/webhook') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge') || '';
      if (mode === 'subscribe' && token === config.verifyToken) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(challenge);
      } else {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('forbidden');
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/webhook') {
      let body = '';
      try {
        body = await readBody(req);
      } catch {
        res.writeHead(413).end();
        return;
      }
      // Answer Meta immediately. Downloads take longer than Meta will wait.
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');

      let payload;
      try {
        payload = JSON.parse(body);
      } catch {
        logger.warn('webhook body was not JSON');
        return;
      }
      for (const message of extractMessages(payload)) {
        handleMessage(message).catch((err) => logger.error(`handler error: ${err.message}`));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }

  return { handle, handleMessage };
}

export function createServer(deps) {
  const app = createApp(deps);
  return http.createServer((req, res) => {
    app.handle(req, res).catch((err) => {
      (deps.logger || console).error(`request failed: ${err.message}`);
      try {
        res.writeHead(500).end();
      } catch {
        // response already sent
      }
    });
  });
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const config = loadConfig();
  const client = createClient(config);
  const downloader = createDownloader(config);
  const server = createServer({ config, client, downloader });
  server.listen(config.port, () => {
    console.log(`KIN BOT listening on port ${config.port}`);
    console.log(`allowed numbers: ${config.allowedNumbers.map(mask).join(', ')}`);
  });
}
