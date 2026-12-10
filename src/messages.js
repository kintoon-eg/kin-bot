// Every reply the bot can send, in Egyptian Arabic. One place to edit the wording.

export const help = () =>
  [
    'KIN BOT',
    '',
    'الأوامر:',
    '.اوامر — تعرض الأوامر',
    '.تحميل رابط — ينزّل الفيديو ويبعتهولك',
    '',
    'بيدعم: تيك توك، يوتيوب، انستجرام',
    'أقصى حجم للفيديو 16 ميجا، والأكبر من كده بيتبعت كملف',
  ].join('\n');

export const acknowledge = () => 'بنزّل الفيديو، استنى شوية...';

export const sentAsDocument = () =>
  'الفيديو أكبر من 16 ميجا، فبعتّهولك كملف. نزّله وافتحه من الملفات.';

export const textOnly = () =>
  'أنا بفهم رسايل مكتوبة بس. ابعت .اوامر عشان تشوف الأوامر.';

export const missingUrl = () =>
  'ابعت الأمر ومعاه الرابط كده:\n.تحميل https://vm.tiktok.com/xxxx';

export const busy = () => 'في فيديو بيتنزّل دلوقتي. استنى يخلص وابعت تاني.';

export const unsupportedPlatform = () =>
  'الرابط ده مش مدعوم. بيدعم تيك توك ويوتيوب وانستجرام بس.';

export const tooLarge = (megabytes = 16) =>
  `الفيديو أكبر من ${megabytes} ميجا، وده أكبر حجم واتساب بيقبل يتبعت هنا. جرب مقطع أقصر أو رابط تاني.`;

export const rateLimited = () =>
  'استنى شوية. الحد 3 تحميلات كل 10 دقايق عشان الرقم ميتقفلش.';

export const dailyLimit = () =>
  'وصلت لحد التحميلات النهاردة. جرب تاني بكرة.';

export const blocked = () =>
  'الموقع رفض التحميل دلوقتي. يوتيوب بيعمل كده كتير مع السيرفرات. جرب تاني بعد شوية أو ابعت رابط تيك توك.';

export const privateVideo = () =>
  'الفيديو ده خاص أو محتاج تسجيل دخول، فمش هقدر أوصله.';

export const unavailable = () =>
  'الفيديو مش موجود أو اتحذف. اتأكد من الرابط.';

export const noVideoFound = () =>
  'مقدرتش ألاقي فيديو في الرابط ده.';

export const formatUnsupported = () =>
  'الفيديو نزل بصيغة واتساب مش بيقبلها. جرب رابط تاني.';

export const downloadFailed = () =>
  'حصلت مشكلة وأنا بنزّل الفيديو. جرب تاني.';

export const windowClosed = () =>
  'واتساب قفل المحادثة لأن عدّى 24 ساعة من غير رسالة منك. ابعتلي أي رسالة وأنا هكمل.';

export const notAllowed = () => 'الرقم ده مش مسموح له يستخدم البوت.';

export const unknown = () =>
  'مش فاهم الأمر. ابعت .اوامر عشان تشوف الأوامر المتاحة.';
