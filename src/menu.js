// The ".اوامر" menu, exactly as Kin wrote it. The alignment is the design, so
// nothing here is generated, wrapped or re-ordered: his characters, spacing and
// emoji are kept as they are. Change a line here and the menu changes; there is
// no second copy anywhere.
//
// It goes out as one plain text message. The block stays under
// WhatsApp's 1,024-character media caption limit, but a caption re-wraps long
// RTL lines and would break the boxes, so the text is sent on its own.

export const MENU_TEXT = [
  '🖤💎╔═══════════════════════╗💎🖤',
  '        👑 𝗞𝗜𝗡 𝗧𝗢𝗡 👑',
  '      ✨ 𝗥𝗢𝗬𝗔𝗟 𝗕𝗢𝗧 ✨',
  '🖤💎╚═══════════════════════╝💎🖤',
  '',
  '╭━━━〔 ⚜️ ⚡ الأوامر ⚡ ⚜️ 〕━━━╮',
  '┃ 💠 .تحميل ➤ نزّل فيديو من لينك',
  '┃ 💠 .احزر ➤ لعبة الشخصيات',
  '┃ 💠 .نقاطي ➤ نقاطك',
  '╰━━━━━━━━━━━━╯',
  '╭━━━〔 ⚜️ 🛡️ الجروب 🛡️ ⚜️ 〕━━━╮',
  '┃ 🔱 .قفل ➤ يقفل الجروب',
  '┃ 🔱 .فتح ➤ يفتح الجروب',
  '┃ 🔱 .منشن ➤ نبه الأدمنز',
  '┃ 🔱 .كتم ➤ امنع غير الأدمنز',
  '┃ 🔱 .ترحيب ➤ ترحيب ووداع',
  '╰━━━━━━━━━━━━╯',
  '╭━━━〔 🎌 قسم الأنمي 🎌 〕━━━╮',
  '┃ 🎌 .انمي ➤ معلومات أنمي',
  '╰━━━━━━━━━━━━╯',
  '╭━━━〔 🧱 مودات ماين كرافت 🧱 〕━━━╮',
  '┃ 🧱 .مود ➤ مودات للتحميل',
  '┃ 🗺️ .مابات ➤ مابات وتدريب',
  '╰━━━━━━━━━━━━╯',
  '╭━━━〔 ⚜️ 🧰 أدوات 🧰 ⚜️ 〕━━━╮',
  '┃ 🪄 .صور ➤ ست صور من كلمة',
  '┃ 🪄 .مانهوا ➤ مانهوا بالاسم',
  '┃ 🪄 .ترشيح ➤ ترشيح بنوع',
  '┃ 🪄 .مفضلة ➤ اللي حفظته',
  '┃ 🪄 .اذان ➤ مواقيت الصلاة',
  '┃ 🪄 .ملصق ➤ رد على صورة',
  '┃ 🪄 .ملصق صوتي ➤ من فيديو',
  '┃ 🪄 .صوت ➤ كلام بصوت .رجل / .ست',
  '┃ 🪄 .بطء / .تسريع ➤ سرعة الفيديو',
  '┃ 🪄 .جيتهاب ➤ نزّل ريبو',
  '┃ 🪄 .المطور ➤ كلم المطور',
  '┃ 👑 الوضع ➤ عام',
  '┃ 👑 البادئة ➤ .',
  '╰━━━━━━━━━━━━╯',
  '',
  '💎✨ 𝗞𝗜𝗡 𝗧𝗢𝗡 • 𝗧𝗛𝗘 𝗞𝗜𝗡𝗚 ✨💎',
].join('\n');

// Kin asked for a new section below his block rather than cutting any of his
// lines: "قسم الانبهار", holding the two commands that arrived after the menu was
// full. The block above is untouched and still goes out as it always has; this
// one follows it as its own short message, drawn in his shape (the same box, the
// same "┃ command ➤ what it does" lines).
export const MENU_EXTRA_TEXT = [
  '╭━━━〔 ✨ ⚡ قسم الانبهار ⚡ ✨ 〕━━━╮',
  '┃ 🔎 .بحث ➤ متابعين ولايكات أي حساب',
  '┃ 🎬 .ايديت ➤ إيديت شخصية فيديو جاهز',
  '╰━━━━━━━━━━━━╯',
].join('\n');

export function buildMenuExtra() {
  return MENU_EXTRA_TEXT;
}

export const MENU_CAPTION_LIMIT = 1024;

export function buildMenu() {
  return MENU_TEXT;
}

// How the menu goes out. Kin wants the video with the block as its caption, one
// message. If the block ever grows past the caption limit, the video goes first
// and the block follows as its own message; the design is never truncated.
// units are UTF-16 units, which is what WhatsApp counts.
export function menuPlan({ units, hasMedia }) {
  if (!hasMedia) return 'text';
  return units <= MENU_CAPTION_LIMIT ? 'caption' : 'media-then-text';
}

// Kept for the tests and for anything that still wants a duration in words.
export function formatUptime(ms) {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  return `${minutes}m`;
}
