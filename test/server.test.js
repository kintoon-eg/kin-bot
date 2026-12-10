import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, createApp, extractMessages } from '../server.js';
import { DownloadError } from '../src/downloader.js';

const config = {
  verifyToken: 'test-verify-token',
  allowedNumbers: ['201125649962'],
  port: 0,
};

function fakes(overrides = {}) {
  const sent = [];
  const client = {
    sendText: async (to, body) => {
      sent.push({ to, body });
    },
    uploadMedia: async () => 'media-id',
    sendVideo: async (to) => {
      sent.push({ to, body: '[video]' });
    },
    ...overrides.client,
  };
  const downloads = [];
  const downloader = {
    download: async (url) => {
      downloads.push(url);
      return {
        filePath: '/tmp/kinbot-fake/video.mp4',
        sizeBytes: 1024 * 1024,
        mimeType: 'video/mp4',
        cleanup: async () => {},
      };
    },
    ...overrides.downloader,
  };
  const logger = { log() {}, warn() {}, error() {} };
  return { client, downloader, logger, sent, downloads };
}

test('extractMessages keeps messages and ignores statuses', () => {
  const payload = {
    entry: [
      {
        changes: [
          {
            value: {
              messages: [{ id: 'wamid.1', from: '201125649962', type: 'text', text: { body: '.اوامر' } }],
              statuses: [{ id: 'wamid.0', status: 'delivered' }],
            },
          },
        ],
      },
    ],
  };
  const messages = extractMessages(payload);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].id, 'wamid.1');
  assert.equal(messages[0].text, '.اوامر');
});

test('.اوامر replies with the command list', async () => {
  const { client, downloader, logger, sent } = fakes();
  const app = createApp({ config, client, downloader, logger });
  await app.handleMessage({ id: 'm1', from: '201125649962', type: 'text', text: '.اوامر' });
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /\.تحميل/);
});

test('a link downloads and sends the video', async () => {
  const { client, downloader, logger, sent, downloads } = fakes();
  const app = createApp({ config, client, downloader, logger });
  await app.handleMessage({
    id: 'm2',
    from: '201125649962',
    type: 'text',
    text: '.تحميل https://vm.tiktok.com/ZMabc123/',
  });
  assert.deepEqual(downloads, ['https://vm.tiktok.com/ZMabc123/']);
  assert.equal(sent.length, 2); // acknowledgement, then the video
  assert.equal(sent[1].body, '[video]');
});

test('a number that is not allowed gets nothing', async () => {
  const { client, downloader, logger, sent, downloads } = fakes();
  const app = createApp({ config, client, downloader, logger });
  await app.handleMessage({ id: 'm3', from: '201000000000', type: 'text', text: '.اوامر' });
  assert.equal(sent.length, 0);
  assert.equal(downloads.length, 0);
});

test('the same webhook delivered twice is handled once', async () => {
  const { client, downloader, logger, sent } = fakes();
  const app = createApp({ config, client, downloader, logger });
  const message = { id: 'm4', from: '201125649962', type: 'text', text: '.اوامر' };
  await app.handleMessage(message);
  await app.handleMessage(message);
  assert.equal(sent.length, 1);
});

test('a failed download still gets a readable Arabic reply', async () => {
  const { client, downloader, logger, sent } = fakes({
    downloader: {
      download: async () => {
        throw new DownloadError('blocked');
      },
    },
  });
  const app = createApp({ config, client, downloader, logger });
  await app.handleMessage({
    id: 'm5',
    from: '201125649962',
    type: 'text',
    text: '.تحميل https://youtu.be/abc',
  });
  assert.equal(sent.length, 2);
  assert.match(sent[1].body, /رفض التحميل/);
});

test('webhook verification echoes the challenge, and rejects a wrong token', async () => {
  const { client, downloader, logger } = fakes();
  const server = createServer({ config, client, downloader, logger });
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();

  const ok = await fetch(
    `http://127.0.0.1:${port}/webhook?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=12345`,
  );
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '12345');

  const bad = await fetch(
    `http://127.0.0.1:${port}/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=12345`,
  );
  assert.equal(bad.status, 403);

  const health = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(await health.text(), 'ok');

  await new Promise((resolve) => server.close(resolve));
});

test('a webhook POST is answered with 200 even before the work finishes', async () => {
  const { client, downloader, logger } = fakes();
  const server = createServer({ config, client, downloader, logger });
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();

  const response = await fetch(`http://127.0.0.1:${port}/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [{ id: 'm6', from: '201125649962', type: 'text', text: '.اوامر' }],
              },
            },
          ],
        },
      ],
    }),
  });
  assert.equal(response.status, 200);

  await new Promise((resolve) => setTimeout(resolve, 50));
  await new Promise((resolve) => server.close(resolve));
});
