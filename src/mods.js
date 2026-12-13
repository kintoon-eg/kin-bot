// The paging and the pick behind ".مود".
//
// The catalogue itself is a hand-written table in mod-catalog.js: Arabic names,
// MCPEDL slugs and the file each submission serves. This file only turns that
// table into numbered pages, remembers which page a chat was shown, and fetches
// the file so the bot sends bytes instead of a link that might be dead.

import { MOD_CATALOG, MCPEDL_PAGE } from './mod-catalog.js';

export { MOD_CATALOG, MCPEDL_PAGE };

// The whole catalogue, numbered from one. Kin does not want pages: the list goes
// out as a single text message he scrolls, and a reply of 57 means line 57.
export function numberedItems(catalog = MOD_CATALOG) {
  return catalog.map((item, index) => ({ ...item, number: index + 1 }));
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

// As many entries as fit the message, in catalogue order. `build` renders the
// whole message for a set of items, so whatever furniture it has (rules, footer,
// emoji) is counted too. The list is cut, never squeezed.
export function fitList({ limit, catalog = MOD_CATALOG, build }) {
  const shown = [];
  const dropped = [];
  for (const item of catalog) {
    const candidate = [...shown, { ...item, number: shown.length + 1 }];
    if (build(candidate).length <= limit) shown.push(candidate.at(-1));
    else dropped.push(item);
  }
  return { items: shown, dropped };
}

// Split a numbered list into as many messages as it needs, in order, without
// dropping anything: the numbers keep running across the parts.
export function splitList({ limit, catalog = MOD_CATALOG, build }) {
  const numbered = catalog.map((item, index) => ({ ...item, number: index + 1 }));
  const parts = [];
  let current = [];
  for (const item of numbered) {
    const candidate = [...current, item];
    if (current.length && build(candidate, { index: parts.length + 1, total: 1 }).length > limit) {
      parts.push(current);
      current = [item];
    } else {
      current = candidate;
    }
  }
  if (current.length) parts.push(current);
  return parts;
}

// What the chat was last shown, kept in the bot's own key-value store so a pick
// still resolves after a restart or a redeploy.
export function stateKey(chatId) {
  return `kinbot:mods:${chatId}`;
}

export function stateFor(items, kind = 'mods') {
  return {
    kind,
    at: new Date().toISOString(),
    count: items.length,
    slugs: items.map((item) => item.slug),
  };
}

export function itemFromState(state, number, catalog = MOD_CATALOG) {
  const slugs = Array.isArray(state?.slugs) ? state.slugs : [];
  const index = Number(number) - 1;
  if (!Number.isInteger(index) || index < 0 || index >= slugs.length) return null;
  return catalogItem(slugs[index], catalog);
}
