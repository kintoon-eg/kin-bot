// A link for the file types WhatsApp will not take (.html, .zip, .mcaddon).
//
// The host is filebin: no account, no key, and the file is public to anyone who
// holds the link and is deleted after about six days. The reply that carries the
// link says so in Arabic, because that is a real cost of using it.
import { randomBytes } from 'node:crypto';

export const FILEBIN_BASE = 'https://filebin.net';

export function newBinName() {
  return `kin-ton-${randomBytes(4).toString('hex')}`;
}

export async function uploadToFilebin(
  { buffer, fileName, contentType = 'application/octet-stream' },
  { fetchImpl = fetch, base = FILEBIN_BASE, bin = newBinName() } = {},
) {
  if (!buffer || !buffer.length) throw new Error('nothing to upload');
  const safeName = String(fileName || 'file').replace(/[^\w.\-]+/g, '-');
  const url = `${base}/${bin}/${safeName}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: buffer,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`upload ${response.status}`);
    return { url, bin, fileName: safeName };
  } finally {
    clearTimeout(timer);
  }
}
