// Command parsing. He types Arabic with a leading dot: ".اوامر" and ".تحميل <link>".
// Parsing is forgiving: extra spaces, missing dot, and the common Arabic letter
// variants all resolve to the same command.

const HELP_WORDS = ['اوامر', 'الاوامر', 'مساعده', 'help', 'commands'];

// The single source of truth for what the bot offers. The menu, the command
// count and the tests all read this list, so adding a command in one place is
// enough. `usage` is what a person types.
export const COMMANDS = [
  {
    id: 'help',
    usage: '.اوامر',
    description: 'تعرض القائمة دي',
  },
  {
    id: 'download',
    usage: '.تحميل <رابط>',
    description: 'تنزّل الفيديو من تيك توك أو يوتيوب أو انستجرام',
  },
];
const DOWNLOAD_WORD = 'تحميل';

const SUPPORTED_HOSTS = [
  { platform: 'tiktok', hosts: ['tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'] },
  { platform: 'youtube', hosts: ['youtube.com', 'youtu.be', 'm.youtube.com', 'music.youtube.com'] },
  { platform: 'instagram', hosts: ['instagram.com', 'instagr.am'] },
];

export function normalize(text) {
  return String(text || '')
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '') // invisible marks
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/^[\s.،,!:؛]+/, '') // leading dot(s) and punctuation
    .replace(/[.،,!:؛]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function parseCommand(text) {
  const raw = String(text || '');
  const normalized = normalize(raw);

  if (!normalized) return { type: 'empty' };

  const words = normalized.split(' ');
  if (HELP_WORDS.includes(words[0])) return { type: 'help' };

  if (words[0] === DOWNLOAD_WORD) {
    const url = extractUrl(raw);
    return url ? { type: 'download', url, explicit: true } : { type: 'download_missing_url' };
  }

  // A bare link is treated as a download too, but only where it is wanted:
  // in a group a pasted link is just a link, so `explicit` stays false.
  const bare = extractUrl(raw);
  if (bare && normalize(raw.replace(bare, '')) === '') {
    return { type: 'download', url: bare, explicit: false };
  }

  return { type: 'unknown' };
}

export function extractUrl(text) {
  const raw = String(text || '');
  const full = raw.match(/https?:\/\/[^\s<>"']+/i);
  if (full) return trimTrailing(full[0]);

  // Links pasted without a scheme: vm.tiktok.com/abc, youtu.be/xyz
  const hostPattern = SUPPORTED_HOSTS.flatMap((entry) => entry.hosts)
    .map((host) => host.replace(/\./g, '\\.'))
    .join('|');
  const bare = raw.match(new RegExp(`(?:^|\\s)((?:www\\.)?(?:${hostPattern})/[^\\s<>"']+)`, 'i'));
  if (bare) return trimTrailing(`https://${bare[1]}`);
  return null;
}

function trimTrailing(url) {
  return url.replace(/[.,;:!?)\]]+$/, '');
}

export function platformOf(url) {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'unsupported';
  }
  for (const entry of SUPPORTED_HOSTS) {
    if (entry.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return entry.platform;
  }
  return 'unsupported';
}
