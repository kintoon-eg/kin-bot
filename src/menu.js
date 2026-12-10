// The ".اوامر" menu. Everything a human might want to change lives in this file:
// the decorative characters, the wording, and the order of the blocks. The
// command count and the uptime are computed, never typed.
//
// It is sent as one message: the image with this text as its caption. WhatsApp
// caps a media caption at 1,024 characters, so buildMenu keeps the layout under
// that and the caller falls back to a plain text message if it ever grows past it.

export const MENU_CAPTION_LIMIT = 1024;

// Replace these with his exact decorative characters when the artwork arrives.
export const DECOR = {
  rule: '━━━━━━━━━━━━━━━━━━',
  bullet: '•',
  mainMenu: '◆ MAIN MENU ◆',
  quickView: '◈ QUICK VIEW ◈',
};

export const TEXT = {
  brand: 'KIN TON',
  welcomeGroup: (name) => `أهلاً بيكم في ${name}`,
  welcomePerson: (name) => `أهلاً بيك${name ? ` يا ${name}` : ''}`,
  footer: 'ابعت الأمر ومعاه الرابط وأنا هبعتلك الفيديو.',
};

export function formatUptime(ms) {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  return `${minutes}m`;
}

export function buildMenu({
  commands,
  uptimeMs = 0,
  recipientName = '',
  isGroup = false,
  mode = 'Public',
  prefix = '.',
}) {
  const welcome = isGroup
    ? TEXT.welcomeGroup(recipientName || 'الجروب')
    : TEXT.welcomePerson(recipientName);

  const commandLines = commands.map(
    (command) => `${DECOR.bullet} ${command.usage} — ${command.description}`,
  );

  return [
    TEXT.brand,
    DECOR.rule,
    welcome,
    DECOR.rule,
    DECOR.mainMenu,
    ...commandLines,
    '',
    DECOR.quickView,
    `Mode: ${mode}`,
    `Prefix: ${prefix}`,
    `Commands: ${commands.length}`,
    `Uptime: ${formatUptime(uptimeMs)}`,
    DECOR.rule,
    TEXT.footer,
  ].join('\n');
}

// The body of the interactive menu: the branding and the quick view, without the
// command lines, because the commands live in the tappable list underneath.
export function buildMenuSummary({
  uptimeMs = 0,
  recipientName = '',
  isGroup = false,
  commandCount = 0,
  mode = 'Public',
  prefix = '.',
}) {
  const welcome = isGroup
    ? TEXT.welcomeGroup(recipientName || 'الجروب')
    : TEXT.welcomePerson(recipientName);

  return [
    TEXT.brand,
    DECOR.rule,
    welcome,
    DECOR.rule,
    'اختار الأمر من القايمة اللي تحت.',
    '',
    DECOR.quickView,
    `Mode: ${mode}`,
    `Prefix: ${prefix}`,
    `Commands: ${commandCount}`,
    `Uptime: ${formatUptime(uptimeMs)}`,
    DECOR.rule,
    TEXT.footer,
  ].join('\n');
}
