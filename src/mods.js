// The paging and the pick behind ".مود".
//
// The catalogue itself is a hand-written table in mod-catalog.js: Arabic names,
// MCPEDL slugs and the file each submission serves. This file only turns that
// table into numbered pages, remembers which page a chat was shown, and fetches
// the file so the bot sends bytes instead of a link that might be dead.

import { MOD_CATALOG, MOD_PAGE_SIZE, MCPEDL_PAGE } from './mod-catalog.js';

export { MOD_CATALOG, MOD_PAGE_SIZE, MCPEDL_PAGE };

export function pageCount(catalog = MOD_CATALOG) {
  return Math.max(1, Math.ceil(catalog.length / MOD_PAGE_SIZE));
}

// The items on one page, numbered the way the list shows them, so a reply of 6
// means the sixth line he was looking at.
export function pageItems(page = 1, catalog = MOD_CATALOG) {
  const total = pageCount(catalog);
  const wanted = Math.min(Math.max(1, Number(page) || 1), total);
  const start = (wanted - 1) * MOD_PAGE_SIZE;
  return {
    page: wanted,
    total,
    items: catalog.slice(start, start + MOD_PAGE_SIZE).map((item, index) => ({
      ...item,
      number: start + index + 1,
    })),
  };
}

export function catalogItem(slug, catalog = MOD_CATALOG) {
  return catalog.find((item) => item.slug === slug) || null;
}

export function pageLink(slug) {
  return `${MCPEDL_PAGE}/${slug}/`;
}

export function sizeText(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} ميجا`;
  return `${Math.max(1, Math.round(value / 1024))} كيلو`;
}

// A Minecraft addon is a zip, so the first two bytes say whether what came back
// is the file or an error page wearing a 200.
export function looksLikeArchive(buffer) {
  return Boolean(buffer && buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b);
}

export async function fetchModFile(url, { fetchImpl = fetch, timeoutMs = 60000, maxBytes = 100 * 1024 * 1024 } = {}) {
  if (!url) return { error: 'no-url' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'KINBOT/1.0 (+whatsapp bot)' },
      redirect: 'follow',
    });
    if (!response.ok) return { error: 'http', status: response.status };
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) return { error: 'empty' };
    if (buffer.length > maxBytes) return { error: 'too-big', bytes: buffer.length };
    if (!looksLikeArchive(buffer)) return { error: 'not-a-file', bytes: buffer.length };
    return { buffer, bytes: buffer.length };
  } catch (err) {
    return { error: err.name === 'AbortError' ? 'timeout' : 'network', message: err.message };
  } finally {
    clearTimeout(timer);
  }
}

// What the chat was last shown: the page number and the slug behind each
// numbered line. Stored in the bot's own key-value store so a pick still works
// after a restart or a redeploy.
export function stateKey(chatId) {
  return `kinbot:mods:${chatId}`;
}

// The numbers on the list are absolute (page two starts at 11), so the page's
// first number is stored with it and a reply of 15 resolves inside that page.
export function stateFor(page) {
  return {
    page: page.page,
    total: page.total,
    at: new Date().toISOString(),
    first: page.items[0]?.number || 1,
    slugs: page.items.map((item) => item.slug),
  };
}

export function itemFromState(state, number) {
  const slugs = Array.isArray(state?.slugs) ? state.slugs : [];
  const first = Number(state?.first) || 1;
  const index = Number(number) - first;
  if (!Number.isInteger(index) || index < 0 || index >= slugs.length) return null;
  return catalogItem(slugs[index]);
}
