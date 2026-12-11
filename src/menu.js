// The ".اوامر" menu. Everything a human might want to change lives in this file:
// the decorative characters, the wording, and the order of the blocks. The
// command count and the uptime are computed, never typed.
//
// It is sent as one message: the image with this text as its caption. WhatsApp
// caps a media caption at 1,024 characters, so buildMenu keeps the layout under
// that and the caller falls back to a plain text message if it ever grows past it.

export const MENU_CAPTION_LIMIT = 1024;

// The menu caption, fixed by Kin line by line. It is NOT generated from the
// command list any more: short lines only, no English words, no bullet
// characters, no emoji, no decorative separators. If a command is added, add one
// short line in the right section and keep it under the same width.
export const MENU_TEXT = [
  'KIN TON',
  '',
  '*الأوامر*',
  '.تحميل : نزّل فيديو من لينك',
  '.احزر : لعبة الشخصيات',
  '.نقاطي : نقاطك',
  '',
  '*الجروب*',
  '.قفل : يقفل الجروب',
  '.فتح : يفتح الجروب',
  '.منشن : نبه الأدمنز',
  '.كتم : امنع غير الأدمنز',
  '.ترحيب : ترحيب ووداع',
  '',
  '*أدوات*',
  '.صور : ست صور من كلمة',
  '.مانهوا : مانهوا بالاسم',
  '.ترشيح : ترشيح بنوع',
  '.مفضلة : اللي حفظته',
  '.اذان : مواقيت الصلاة',
  '.ملصق : رد على صورة',
  '.جيتهاب : نزّل ريبو',
  '.المطور : كلم المطور',
  '',
  '*معلومات*',
  'الوضع: عام · البادئة: .',
].join('\n');

export function buildMenu() {
  return MENU_TEXT;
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
