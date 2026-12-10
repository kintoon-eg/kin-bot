import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.js';
import { createRateLimiter } from '../src/rate-limit.js';
import { parseCommand } from '../src/commands.js';
import { extractOgImage, findPinUrl, isPinUrl, sniffMime } from '../src/pinterest.js';

const PIN = 'https://www.pinterest.com/pin/650136896251543602/';

function harness(pinResult) {
  const sent = [];
  const responder = {
    async sendText(chatId, body) {
      sent.push({ kind: 'text', body });
    },
    async sendImageBuffer({ buffer, caption }) {
      sent.push({ kind: 'image', bytes: buffer.length, caption });
    },
  };
  const handler = createHandler({
    config: {},
    responder,
    downloader: {},
    limiter: createRateLimiter({ windowMs: 60000, max: 10, dailyMax: 100 }),
    logger: { log() {}, warn() {}, error() {} },
    pinterestApi: {
      findPinUrl,
      async fetchPinImage() {
        if (pinResult instanceof Error) throw pinResult;
        return pinResult;
      },
    },
  });
  return { handler, sent };
}

const dm = (text) => ({
  chatId: '201125649962@s.whatsapp.net',
  senderId: '201125649962@s.whatsapp.net',
  isGroup: false,
  text,
  quoted: null,
  fromMe: false,
  senderName: '',
});

test('a pin link is recognised and other links are not', () => {
  assert.equal(isPinUrl(PIN), true);
  assert.equal(isPinUrl('https://pin.it/abc123'), true);
  assert.equal(isPinUrl('https://vm.tiktok.com/x'), false);
  assert.equal(findPinUrl(`.بينتريست ${PIN}`), PIN);
  assert.equal(findPinUrl('.بينتريست https://example.com/x'), null);
});

test('og:image is read from a pin page', () => {
  const html = '<meta content="https://i.pinimg.com/736x/aa/bb/cc.jpg" name="og:image" property="og:image"/>';
  assert.equal(extractOgImage(html), 'https://i.pinimg.com/736x/aa/bb/cc.jpg');
  assert.equal(extractOgImage('<html></html>'), null);
});

test('the image type is sniffed, not trusted', () => {
  assert.equal(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(sniffMime(Buffer.from('<html>not an image</html>')), null);
});

test('.بينتريست sends the pin image with a short caption', async () => {
  const { handler, sent } = harness({ buffer: Buffer.alloc(1234), mimeType: 'image/jpeg' });
  await handler(dm(`.بينتريست ${PIN}`));
  assert.equal(sent[0].kind, 'image');
  assert.equal(sent[0].bytes, 1234);
  assert.equal(sent[0].caption, 'KIN TON — بينتريست');
});

test('.بينتريست without a pin link explains the format', async () => {
  const { handler, sent } = harness({ buffer: Buffer.alloc(10) });
  await handler(dm('.بينتريست'));
  assert.match(sent[0].body, /لينك البينتريست/);
});

test('.بينتريست says so when the pin has no image', async () => {
  const { handler, sent } = harness(new Error('no image on the pin'));
  await handler(dm(`.بينتريست ${PIN}`));
  assert.match(sent[0].body, /مفيش صورة/);
});

test('.بينتريست reports a network failure differently', async () => {
  const { handler, sent } = harness(new Error('pin page 500'));
  await handler(dm(`.بينتريست ${PIN}`));
  assert.match(sent[0].body, /حصلت مشكلة/);
});

test('the command parses the link out of the message', () => {
  const command = parseCommand(`.بينتريست ${PIN}`);
  assert.equal(command.type, 'pinterest');
  assert.equal(command.url, PIN);
});
