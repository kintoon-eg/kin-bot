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

// --- لعبة احزر ---

export const guessQuestion = ({ options, seconds = 60, attempts = 2 }) =>
  [
    'KIN TON — احزر الشخصية',
    'مين الشخصية دي؟',
    '',
    ...options.map((option, index) => `${index + 1}. ${option.name}`),
    '',
    `عندك ${seconds} ثانية و${attempts === 2 ? 'تجربتين' : `${attempts} محاولات`}.`,
    'ابعت رقم الإجابة، أو اكتب .جوابي 1',
  ].join('\n');

export const guessBusy = () =>
  'في لعبة شغالة هنا دلوقتي. خلّصها الأول وبعدين ابدأ واحدة تانية.';

export const guessCorrect = ({ name, anime, points, total }) =>
  [
    `صح! ${name}${anime ? ` من ${anime}` : ''}`,
    total === null || total === undefined
      ? `+${points} نقطة`
      : `+${points} نقطة — مجموعك بقى ${total}`,
    'ابعت .احزر لو عايز لعبة جديدة.',
  ].join('\n');

export const guessWrong = ({ attemptsLeft }) =>
  attemptsLeft === 1
    ? 'غلط. فاضل لك محاولة واحدة بس.'
    : `غلط. فاضل لك ${attemptsLeft} محاولات.`;

export const guessReveal = ({ name, anime }) =>
  `خلصت المحاولات. الإجابة كانت ${name}${anime ? ` من ${anime}` : ''}.`;

export const guessTimeout = ({ name, anime }) =>
  `الوقت خلص. الإجابة كانت ${name}${anime ? ` من ${anime}` : ''}.`;

export const guessNeedNumber = () => 'ابعت رقم من 1 لـ 4، زي: .جوابي 2';

export const guessNoGame = () => 'مفيش لعبة شغالة دلوقتي. ابعت .احزر تبدأ واحدة.';

export const scoreLine = ({ points }) =>
  [`نقاطك: ${points}`, 'ابعت .احزر عشان تزوّدها.'].join('\n');

export const scoreNotSaved = () =>
  'نقاطك اتسجلت بس مخزون النقاط مش راضي يستجيب دلوقتي. جرب .نقاطي تاني بعد شوية.';

export const gameImageFailed = () => 'مقدرتش أبعت صورة الشخصية. جرب .احزر تاني.';

// --- ترحيب ووداع الجروبات ---

export const groupWelcome = ({ name, group }) =>
  [
    'KIN TON',
    `أهلاً ${name} في ${group}`,
    'نوّرت الجروب. اكتب .اوامر عشان تشوف اللي البوت بيعمله.',
  ].join('\n');

export const groupGoodbye = ({ name, group }) =>
  ['KIN TON', `${name} ساب ${group}.`, 'بالتوفيق في اللي جاي.'].join('\n');

export const welcomeOn = () => 'تمام، رسايل الترحيب والوداع شغالة في الجروب ده.';

export const welcomeOff = () => 'تمام، رسايل الترحيب والوداع اتوقفت في الجروب ده.';

export const welcomeStatus = ({ enabled }) =>
  enabled
    ? 'رسايل الترحيب والوداع شغالة هنا. عايز توقفها؟ اكتب .ترحيب إيقاف'
    : 'رسايل الترحيب والوداع متوقفة هنا. عايز تشغّلها؟ اكتب .ترحيب تشغيل';

export const welcomeOnlyGroups = () => 'الأمر ده للجروبات بس.';
