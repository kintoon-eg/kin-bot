// Thin wrapper over the WhatsApp Cloud API. Uses global fetch, no SDK.

export class WhatsAppError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = 'WhatsAppError';
    this.status = info.status || 0;
    this.code = info.code || 0;
    this.subcode = info.subcode || 0;
    this.type = info.type || '';
  }
}

export function createClient({ token, phoneNumberId, graphVersion }, logger = console) {
  const base = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}`;

  async function request(url, init) {
    const res = await fetch(url, init);
    const text = await res.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { raw: text };
    }
    if (!res.ok) {
      const error = body?.error || {};
      throw new WhatsAppError(error.message || `HTTP ${res.status}`, {
        status: res.status,
        code: error.code,
        subcode: error.error_subcode,
        type: error.type,
      });
    }
    return body;
  }

  async function sendText(to, body) {
    return request(`${base}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { preview_url: false, body },
      }),
    });
  }

  // Upload first, then send by media id. This avoids needing a public file host.
  async function uploadMedia(filePath, mimeType, fileName) {
    const { readFile } = await import('node:fs/promises');
    const bytes = await readFile(filePath);
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType.startsWith('video/') ? 'video' : 'document');
    form.append('file', new Blob([bytes], { type: mimeType }), fileName);

    const body = await request(`${base}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    if (!body?.id) throw new WhatsAppError('media upload returned no id');
    return body.id;
  }

  async function sendVideo(to, mediaId, caption) {
    return request(`${base}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'video',
        video: { id: mediaId, caption: caption || undefined },
      }),
    });
  }

  async function sendDocument(to, mediaId, fileName, caption) {
    return request(`${base}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'document',
        document: { id: mediaId, filename: fileName, caption: caption || undefined },
      }),
    });
  }

  return { sendText, uploadMedia, sendVideo, sendDocument, logger };
}

// 131047: the 24-hour customer service window is closed, so a free-form reply is
// not allowed. 131030: the number is not on the test number's allowed list.
export function isWindowClosed(err) {
  return err instanceof WhatsAppError && (err.code === 131047 || err.code === 470);
}

export function isNotAllowedRecipient(err) {
  return err instanceof WhatsAppError && err.code === 131030;
}
