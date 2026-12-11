// A text document the bot writes itself. Arabic is safe here: WhatsApp takes
// .txt as a document and the bytes are UTF-8 with a BOM so Windows notepad
// shows it correctly too.
import { writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export function textDocument({ body, title = 'kin-ton' }) {
  const stamp = new Date().toISOString().slice(0, 10);
  const safe = String(title || 'kin-ton').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40) || 'kin-ton';
  return {
    fileName: `${safe}-${stamp}.txt`,
    mimeType: 'text/plain',
    buffer: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(String(body || ''), 'utf8')]),
  };
}

// WhatsApp wants a path, so the buffer lands in a throwaway directory and is
// removed by the caller after the send.
export async function writeTempDocument(doc) {
  const dir = await mkdtemp(path.join(tmpdir(), 'kin-doc-'));
  const filePath = path.join(dir, doc.fileName);
  await writeFile(filePath, doc.buffer);
  return { filePath, dir };
}
