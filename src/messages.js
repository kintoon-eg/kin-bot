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

export const downloadOff = () =>
  'التحميل مش شغال دلوقتي. باقي الأوامر كلها شغالة.';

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

// The old "مش فاهم الأمر" reply is deliberately gone (Kin, 11 Dec): anything
// that is not a real command gets no reply at all. Do not bring it back.

// --- .ايه ده (أنمي من صورة) ---

export const sceneNeedsPhoto = () =>
  ['ابعت الصورة ومعاها .ايه ده، أو رد على صورة واكتب .ايه ده.', 'وأنا أقولك الأنمي والحلقة والدقيقة.'].join('\n');

export const sceneWorking = () => 'بدوّر على الأنمي...';

export const sceneNoMatch = () =>
  ['مش لاقي الصورة دي في أي أنمي.', 'جرب صورة أوضح، من غير قص أو كتابة كبيرة عليها.'].join('\n');

export const sceneQuota = () =>
  'خلص حد البحث عن الأنمي النهاردة (100 بحث). البحث بيرجع تاني بكرة.';

export const sceneFailed = () => 'البحث مش راضي يشتغل دلوقتي. جرب تاني بعد شوية.';

// The card, in the order Kin asked for: which anime, which episode, which minute.
export const sceneCard = ({ title, episode, at, similarity, link = '', likely = false }) => {
  const percent = Math.round((Number(similarity) || 0) * 100);
  const lines = [
    likely ? `غالباً: *${title}*` : `🎌 *${title}*`,
    `الحلقة: ${episode || 'مش معروف'} · الدقيقة: ${at}`,
    `الاحتمال: ${percent}%`,
  ];
  if (link) lines.push(link);
  return lines.join('\n');
};

export const sceneUnsure = ({ title, episode, at, similarity }) => {
  const percent = Math.round((Number(similarity) || 0) * 100);
  return [
    'مش متأكد من الصورة دي.',
    `أقرب حاجة: ${title || 'بدون اسم'} · الحلقة: ${episode || 'مش معروفة'} · الدقيقة: ${at}`,
    `الاحتمال ${percent}% بس، فخدها كتلميح مش كإجابة.`,
  ].join('\n');
};

// --- .مود (مودات ماين كرافت) ---

// The mods list as the caption of the clip: one message, so it has to fit
// WhatsApp's 1,024-unit caption limit. Lines are only "number. name" to keep
// each one as short as it can be.
export const MODS_CAPTION_LIMIT = 1024;
export const modsCaptionHeader = (count) => `🧱 *مودات ماين كرافت* — ${count} مود`;
export const modsCaptionFooter = () => 'رد برقم المود اللي عايزه';

export const modsLine = ({ number, ar }) => `${number}. ${ar}`;

// The whole caption for a set of items, or null when even the smallest set does
// not fit (which would mean the header alone is too long).
export const modsCaption = ({ items }) => {
  const header = modsCaptionHeader(items.length);
  const footer = modsCaptionFooter();
  return [header, '', ...items.map((item) => modsLine(item)), '', footer].join('\n');
};

// The maps list has its own look on purpose: Kin wants maps to read as a
// separate, polished section, not a second mods list.
// The maps list is a plain text message, not a caption, so the 1,024 limit does
// not apply to it; it is only kept short enough to stay readable on a phone.
export const MAPS_TEXT_LIMIT = 3500;
export const mapsListHeader = (count) => `🗺️ *مابات ماين كرافت* — ${count} ماب`;
export const mapsListRule = () => '━━━━━━━━━━━━';
// One line at the top instead of a tag on every map: the names stay clean and
// the whole catalogue fits.
export const mapsVersionNote = () =>
  'كل المابات دي مضمونة على 1.21.90، ما عدا اللي مكتوب على اسمه 1.26.';
export const mapsLine = ({ number, ar }) => `${number}. ${ar}`;
export const mapsListFooter = () => '🎯 رد برقم الماب وأنا أبعتهولك ملف جاهز';

export const mapsList = ({ items, part = null }) => {
  const header = mapsListHeader(items.length);
  const rule = mapsListRule();
  const lines = [header];
  if (!part || part.index === 1) lines.push(mapsVersionNote());
  if (part && part.total > 1) lines.push(`(الجزء ${part.index} من ${part.total})`);
  lines.push(rule, ...items.map((item) => mapsLine(item)), rule, mapsListFooter());
  return lines.join('\n');
};

export const mapsWorking = ({ ar }) => `بجهز ماب ${ar}...`;

// ".بحث": a public profile, read from the platform's own page. Only the fields
// that platform publishes are shown, and the gap line says what is missing.
export function formatCount(value) {
  if (!Number.isFinite(value)) return '—';
  const short = (n) => String(Number(n.toFixed(1)));
  if (value >= 1e9) return `${short(value / 1e9)}B`;
  if (value >= 1e6) return `${short(value / 1e6)}M`;
  if (value >= 1e3) return `${short(value / 1e3)}K`;
  return String(value);
}

const clip = (text, max) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

export const socialUsage = () => 'ابعت اللينك أو الاسم مع الأمر:\n.بحث @username أو .بحث https://...';

export const socialSearching = (query) => `🔎 ببحث عن ${clip(query, 60)}...`;

export const socialNotFound = (query) =>
  [`مش لاقي حساب بالاسم أو اللينك ده: ${clip(query, 60)}`, 'ابعت اللينك كامل، أو @اسم المستخدم.'].join('\n');

// The video itself: the report has already gone out, so these are the only
// lines that follow it.
// ".ايديت"
// ".اقرا" — the chapter reader. Empty until a work arrives with permission.
export const readerEmpty = () =>
  '📚 مفيش أعمال متاحة لسه. أول ما ييجي عمل بموافقة صاحبه هتلاقيه هنا.';

export const readerList = (works) =>
  [
    '📚 *الأعمال المتاحة*',
    // A finished work can say how many chapters it has. One still arriving cannot:
    // the catalogue range is a ceiling, not a count, and the list must not claim
    // chapters that are not in the store yet.
    ...works.map((work, index) =>
      work.complete
        ? `${index + 1}. ${work.ar} — ${work.chapters.length} فصل (مكتمل)`
        : `${index + 1}. ${work.ar} — لسه بيتنزل`,
    ),
    '',
    'رد برقم العمل عشان تبدأ من الفصل الأول.',
  ].join('\n');

export const readerNoPick = () => 'مفيش قايمة مفتوحة. اكتب .اقرا الأول.';

export const readerSending = ({ ar, chapter }) => `📖 ${ar} — الفصل ${chapter}، بجهزه...`;

export const readerChapterCaption = ({ ar, chapter, hasNext, credit }) =>
  [
    `📖 ${ar} — الفصل ${chapter}`,
    credit || '',
    hasNext ? 'لما تخلصه اكتب .بعدين' : 'ده آخر فصل متاح دلوقتي',
  ]
    .filter(Boolean)
    .join('\n');

export const readerNoProgress = () => 'لسه مفتحتش أي عمل. اكتب .اقرا واختار عمل.';

export const readerWhere = ({ ar, chapter }) => `📖 انت في ${ar} — الفصل ${chapter}.`;

export const readerNoMore = () => 'مفيش فصل بعد كده دلوقتي.';

export const readerNoEarlier = () => 'ده أول فصل، مفيش قبله.';

export const readerUnavailable = () => 'الفصل ده مش موجود في المخزن دلوقتي.';

// A chapter that is not in the catalogue, or not uploaded yet, answers plainly
// and says where he is, because silence is what confused the last run.
export const readerChapterNeedsNumber = () => 'اكتب رقم الفصل بعد .فصل، مثلا .فصل 13';

export const readerPickWorkFirst = () => 'اكتب .اقرا واختار العمل الأول، وبعدها رقم الفصل.';

export const readerNotAvailable = ({ chapter, last, current }) =>
  [
    `📖 الفصل ${chapter} مش موجود لوحده، غالبًا جوه الفصل اللي قبله.`,
    last ? `المتاح لحد الفصل ${last}.` : '',
    current ? `انت واقف عند الفصل ${current}.` : '',
  ]
    .filter(Boolean)
    .join('\n');

export const readerFailed = () => 'مش قادر أبعت الفصل دلوقتي. جرّب تاني.';

export const editUsage = () =>
  ['ابعت لينك الإيديت مع الأمر: .ايديت https://www.tiktok.com/@user/video/123', 'أو ابعت اسم الشخصية لوحدها: .ايديت لوفي'].join('\n');

export const editSearching = (name) => `🎬 بدور على إيديت ${clip(name, 40)}...`;

export const editNoSearch = () =>
  'عشان ألاقي الإيديت بنفسي محتاج مفتاح بحث (Brave Search API) — مش موجود دلوقتي. ابعتلي لينك الإيديت وأنا أنزّله وأبعتهولك فيديو.';

export const editNotFound = (name) =>
  `مش لاقي إيديت ${clip(name, 40)} ينزّل دلوقتي. ابعتلي لينك الإيديت اللي عاجبك وأنا أبعتهولك ملف.`;

export const editNoFunk = (name) =>
  `مش لاقي إيديت ${clip(name, 40)} مكتوب عليه funk أو phonk. جرّب اسم تاني أو ابعتلي لينك الإيديت.`;

export const editFailed = () => 'الإيديت مش راضي ينزل من السيرفر. ابعتليني لينك تاني وأنا أجرب.';

export const editWorking = () => 'بنزّل الإيديت، استنى شوية...';

export const socialVideoBlocked = () =>
  'الفيديو نفسه مش راضي ينزل من السيرفر — يوتيوب بيطلب تسجيل دخول. اللينك فوق بيشغّله عندك.';

export const socialVideoTooBig = (limitMb) =>
  `الفيديو أكبر من حد واتساب (${limitMb} ميجا)، فاللينك فوق هو الطريق.`;

export const socialReport = ({ profile, gap }) => {
  const platform = profile.platform === 'youtube' ? 'يوتيوب' : 'تيك توك';
  const heading = profile.name && profile.handle ? `${profile.name} (${profile.handle})` : profile.name || profile.handle || '';
  const lines = [`🔎 *${clip(heading, 60)}*`, `📱 ${platform}`];
  const row = (label, value) => {
    if (value === null || value === undefined) return;
    lines.push(`${label}: ${formatCount(value)}`);
  };
  row('👥 متابعين', profile.followers);
  row('➡️ بيتابع', profile.following);
  row('❤️ لايكات', profile.likes);
  row('🎬 فيديوهات', profile.videos);
  // The content line: from the videos when the platform ships them, from the
  // name and bio when it does not, and when neither says anything, something the
  // person can act on instead of a shrug.
  if (profile.contentLine) lines.push(`🧩 محتواه: ${profile.contentLine}`);
  else if (Number.isFinite(profile.videos) && profile.videos > 0) {
    lines.push(
      `🧩 محتواه: مش قادر أقرا الفيديوهات (المنصة مش بتبعت عناوينها)، والبايوه مش بيقول المجال — عندك ${formatCount(profile.videos)} فيديو، ابعتلي لينك واحد منهم.`,
    );
  } else lines.push('🧩 محتواه: مش واضح');
  if (profile.about) lines.push(`📝 ${clip(profile.about, 140)}`);
  if (profile.topVideo) {
    // YouTube's popular sort is the videos tab, not the channel's whole archive,
    // so the line says what it is instead of claiming the all-time top video.
    lines.push(`🔥 أعلى فيديو في القايمة: ${clip(profile.topVideo.title, 60)} — ${formatCount(profile.topVideo.views)} مشاهدة`);
    if (profile.topVideo.about) lines.push(`🎯 بيتكلم عن: ${clip(profile.topVideo.about, 110)}`);
    if (profile.topVideo.url) lines.push(`🔗 ${profile.topVideo.url}`);
  }
  if (Array.isArray(profile.advice) && profile.advice.length) {
    lines.push(`📈 ناقصك: ${profile.advice[0]}`);
    for (const extra of profile.advice.slice(1)) lines.push(`• ${extra}`);
  } else if (profile.adviceChecked) {
    // Enough numbers to judge, and none of them looked like a problem: say that
    // instead of inventing advice.
    lines.push('📈 ناقصك: الأرقام اللي في الصفحة ماشية كويس، مفيش إشارة ضعف واضحة.');
  } else {
    lines.push('📈 ناقصك: البيانات اللي في الصفحة مش كفاية أقول حاجة حقيقية.');
  }
  if (gap) lines.push(`ℹ️ ${gap}`);
  return lines.join('\n');
};

// Some maps are the creator's own file on their own site, and their terms do not
// allow us to serve it. Then the bot sends the official page instead of a file,
// and says so plainly.
export const mapsOfficialLink = ({ ar, label, link }) =>
  [
    `🗺️ *${ar}*${label ? ` — ${label}` : ''}`,
    'الماب ده مش من حقنا نبعته ملف، فده لينك التحميل الرسمي من صاحبه:',
    link,
  ].join('\n');

export const mapsFailed = ({ ar, link }) =>
  [`مش قادر أنزّل ماب ${ar} دلوقتي.`, `اللينك لو حبيت: ${link}`].join('\n');

export const modsNoList = () =>
  'مفيش قايمة مفتوحة. اكتب .مود وأنا أبعتلك القايمة.';

export const modsWorking = ({ ar }) => `بجهز ملف ${ar}...`;

export const modsFile = ({ ar, title }) => `🧱 ${ar}\n${title}`;

export const modsLinkOnly = ({ ar, link, why = '' }) =>
  [`🧱 ${ar}`, why ? `${why}` : '', `الملف مش راضي ينزل عندي دلوقتي، فده اللينك المباشر:`, link]
    .filter(Boolean)
    .join('\n');

export const modsFailed = ({ ar, link }) =>
  [`مش قادر أنزّل ${ar} دلوقتي.`, `اللينك لو حبيت تجرب بنفسك: ${link}`].join('\n');

// --- .بطء / .تسريع (سرعة الصوت) ---

export const speedUsage = () =>
  [
    'رد على أغنية أو فويس أو فيديو واكتب السرعة:',
    '.بطء نص · .تسريع ضعف',
    'ولو عايز الصوت أعمق زي الشريط زوّد: غويط',
    'مثال: .بطء نص غويط',
  ].join('\n');

export const speedWorking = ({ speed, mode } = {}) =>
  `بغيّر السرعة لـ ${Number(speed) || 1}x${mode === 'tape' ? ' وصوت أعمق' : ''}...`;

export const speedFailed = () =>
  'مش قادر أغير سرعة الملف ده. جرب ملف تاني أو أقصر.';

export const speedVideoTooLong = (max = 30) =>
  `الفيديو طويل. خليه ${max} ثانية أو أقل وأنا هغير سرعته.`;

// --- .ريموف (خلفية خضرا) ---

export const cutoutNeedsPhoto = () =>
  ['رد على صورة واكتب .ريموف، وأنا أحطها على خلفية خضرا.', 'ولو عايز خلفية شفافة اكتب: .ريموف شفاف'].join('\n');

export const cutoutWorking = () => 'بشيل الخلفية...';

export const cutoutNoKey = () =>
  'قص الخلفية محتاج مفتاح خدمة، والمفتاح لسه مش متسجل في البوت.';

export const cutoutCredits = () =>
  'حد خدمة قص الخلفية خلص. هيرجع لما يتجدد.';

export const cutoutFailed = () =>
  'مش قادر أشيل خلفية الصورة دي. جرب صورة أوضح وخلفيتها بسيطة.';

export const cutoutDone = ({ mode = 'green', color = '' } = {}) =>
  mode === 'transparent' ? 'خلفية شفافة (PNG)' : `خلفية خضرا #${color}`;

// --- .صوت (كلام بصوت) ---

export const sayNeedText = () =>
  [
    'ابعت الكلام اللي عايزه بصوت بعد الأمر، وفي الآخر حدد الصوت:',
    '.صوت الكلام اللي عايزه .رجل',
    '.صوت الكلام اللي عايزه .ست',
  ].join('\n');

export const sayNeedGender = () =>
  ['حدد الصوت في آخر الرسالة: .رجل أو .ست', 'مثال: .صوت أهلاً بيك يا كين .رجل'].join('\n');

export const sayTooLong = (max = 300) =>
  `الكلام طويل أوي. خليه ${max} حرف أو أقل وأنا هعمله بصوت.`;

export const sayWorking = () => 'بجهز الصوت...';

export const sayFailed = () =>
  'الصوت مش راضي يتعمل دلوقتي. جرب تاني بعد شوية.';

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

export const guessInteractiveBody = ({ seconds = 60, attempts = 2 }) =>
  [
    'مين الشخصية دي؟',
    '',
    `عندك ${seconds} ثانية و${attempts === 2 ? 'تجربتين' : `${attempts} محاولات`}.`,
  ].join('\n');

export const guessInteractiveFooter = () => 'KIN TON — دوس على الاسم، أو ابعت رقم الإجابة.';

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

// The two texts, in one place. Change the wording here and nothing else.
// {mention} becomes the real WhatsApp mention, {group} the group's subject at
// that moment.
export const WELCOME_TEXT = [
  '✦ ━━━━━━〔 ✨ 〕━━━━━━ ✦',
  '        أهلاً وسهلاً 🖤',
  '✦ ━━━━━━〔 ✨ 〕━━━━━━ ✦',
  '',
  'نوّرت يا @{mention} 🌟',
  '',
  'إزيك يا صاحبي؟ إن شاء الله بخير وبأحسن حال 🤍',
  'شكراً إنك نوّرت *{group}*، وجودك بيفرق والجروب بقى أحلى بيك ✨',
  '',
  'اتكلم، شارك، اضحك، وخد راحتك خالص 🎈',
  'لو احتجت أي حاجة، إحنا كلنا هنا 🫂',
  '',
  'منوّر يا نجم ⭐',
].join('\n');

export const GOODBYE_TEXT = [
  '✦ ━━━━━━〔 🥀 〕━━━━━━ ✦',
  '          وداعاً 💔',
  '✦ ━━━━━━〔 🥀 〕━━━━━━ ✦',
  '',
  '@{mention} سابنا 🥀',
  '',
  'شكراً على كل وقت قعدته معانا، وعلى كل كلمة وضحكة شاركتها 🤍',
  'مكانك هيفضل فاضي، والجروب مش هيبقى زي الأول 🥺',
  '',
  'ربنا يوفقك في اللي جاي يا صاحبي،',
  'والباب مفتوح لو حبيت ترجع في أي وقت 🚪✨',
  '',
  'نوّرتنا ولو لفترة 🖤',
].join('\n');

// An optional KIN TON banner for the welcome and goodbye. It must be OUR image,
// not a member's: a profile photo can be restricted to contacts, and reposting
// one would widen someone's visibility without their say. Empty until Kin gives
// or approves a banner; when it is set the text goes out as its caption.
export const WELCOME_BANNER_URL = '';

const fillNotice = (template, { mention, group }) =>
  template.split('{mention}').join(mention).split('{group}').join(group);

export const groupWelcome = ({ mention, group }) => fillNotice(WELCOME_TEXT, { mention, group });

export const groupGoodbye = ({ mention, group }) => fillNotice(GOODBYE_TEXT, { mention, group });

export const welcomeOn = () => 'تمام، رسايل الترحيب والوداع شغالة في الجروب ده.';

export const welcomeOff = () => 'تمام، رسايل الترحيب والوداع اتوقفت في الجروب ده.';

export const welcomeStatus = ({ enabled }) =>
  enabled
    ? 'رسايل الترحيب والوداع شغالة هنا. عايز توقفها؟ اكتب .ترحيب إيقاف'
    : 'رسايل الترحيب والوداع متوقفة هنا. عايز تشغّلها؟ اكتب .ترحيب تشغيل';

export const welcomeOnlyGroups = () => 'الأمر ده للجروبات بس.';

// --- مواعيد الصلاة ---

export const prayerTimes = ({ city, date, timings, next }) =>
  [
    `KIN TON — مواعيد الصلاة في ${city}`,
    date ? `${date}` : '',
    '',
    ...timings.map((entry) => `• ${entry.label}: ${entry.time}`),
    '',
    next ? `الصلاة الجاية: ${next.label} الساعة ${next.time}` : 'خلصت مواعيد النهاردة.',
  ]
    .filter((line) => line !== '')
    .join('\n');

export const prayerFailed = () =>
  'مش قادر أجيب مواعيد الصلاة دلوقتي. جرب تاني بعد شوية.';

export const cityChanged = ({ city }) =>
  `تمام، المدينة بقت ${city}. ابعت .اذان تشوف المواعيد.`;

// --- الملصقات ---

export const stickerNeedsPhoto = () =>
  'رد على صورة واكتب .ملصق، وأنا أحوّلها لملصق.';

export const stickerWorking = () => 'بحوّل الصورة لملصق...';

export const stickerFailed = () => 'مقدرتش أحوّل الصورة. جرب صورة تانية.';

export const stickerTooBig = () => 'الصورة كبيرة أوي. جرب صورة أصغر.';

// --- الملصق الصوتي ---

export const voiceStickerUsage = () =>
  'رد على فيديو واكتب .ملصق صوتي، وأنا أعملك ملصق بصوت الفيديو.';

export const voiceStickerWorking = () => 'بجهز الملصق الصوتي... استنى شوية.';

export const voiceStickerSent = () => 'الملصق الصوتي جاهز.';

export const voiceStickerFailed = () =>
  'مقدرتش أعملك الملصق الصوتي من الفيديو ده. جرب فيديو تاني، ويكون فيه صوت.';

// --- إدارة الجروب ---

export const notAdmin = () => 'الأمر ده للأدمنز بس.';

export const botNotAdmin = () =>
  'لازم تخلّيني أدمن في الجروب الأول عشان أقدر أعمل ده.';

export const groupLocked = () => 'تمام، الجروب اتقفل. الأدمنز بس اللي يكتبوا.';

export const groupUnlocked = () => 'تمام، الجروب اتفتح للكل تاني.';

export const groupSettingFailed = () => 'مقدرتش أغيّر إعدادات الجروب. جرب تاني.';

export const mentionLine = ({ count }) =>
  `تنبيه للأدمنز (${count}) — فيه حاجة محتاجة رأيكم.`;

export const mentionNoAdmins = () => 'مفيش أدمنز أعرفهم في الجروب ده.';

export const muteOn = () => 'تمام، الأوامر بقت للأدمنز بس في الجروب ده.';

export const muteOff = () => 'تمام، الكل يقدر يستخدم الأوامر تاني.';

export const muteStatus = ({ enabled }) =>
  enabled
    ? 'الأوامر هنا للأدمنز بس. عايز تفتحها للكل؟ اكتب .كتم إيقاف'
    : 'الأوامر هنا مفتوحة للكل. عايز تقفلها على الأدمنز؟ اكتب .كتم تشغيل';

export const groupOnly = () => 'الأمر ده في الجروبات بس.';

// --- جيتهاب ---

export const githubUsage = () =>
  'ابعت الأمر ومعاه اسم الريبو كده:\n.جيتهاب owner/repo';

export const githubWorking = () => 'بنزّل الريبو، استنى شوية...';

export const githubNotFound = () =>
  'مش لاقي الريبو ده. اتأكد إنه عام والاسم مكتوب صح (owner/repo).';

export const githubTooLarge = () =>
  'الريبو كبير أوي عشان أبعته على واتساب. جرب ريبو أصغر.';

export const githubFailed = () => 'حصلت مشكلة وأنا بنزّل الريبو. جرب تاني.';

// --- بينتريست ---

export const pinterestUsage = () =>
  'ابعت الأمر ومعاه لينك البينتريست كده:\n.بينتريست https://www.pinterest.com/pin/1234/';

export const pinterestCaption = () => 'KIN TON — بينتريست';

export const pinterestNotFound = () =>
  'مفيش صورة في اللينك ده. اتأكد إنه لينك بينتريست مظبوط.';

export const pinterestFailed = () => 'حصلت مشكلة وأنا بجيب الصورة. جرب تاني.';

// --- صور ---

export const imagesUsage = () => 'اكتب الكلمة بعد الأمر كده:\n.صور قطة';

export const imagesCaption = ({ query }) => `KIN TON — ${query}`;

export const imagesEmpty = ({ query }) => `مفيش صور لـ«${query}». جرب كلمة تانية.`;

export const imagesFailed = () => 'حصلت مشكلة وأنا بجيب الصور. جرب تاني.';

// --- مانهوا ---

const score = (value) => (value ? `${value}/100` : 'مش معروف');

const statusWords = {
  FINISHED: 'خلصت',
  RELEASING: 'بتنزل',
  HIATUS: 'متوقفة مؤقتًا',
  CANCELLED: 'اتلغت',
  NOT_YET_RELEASED: 'لسه مانزلتش',
};

export const drawUsage = () =>
  'اكتب وصف الصورة بعد الأمر كده:\n.ارسم لوفي بيضحك في البحر';

export const drawBusy = ({ seconds }) =>
  `استنى شوية، الرسمة اللي قبل دي لسه بتطلع. جرب تاني بعد ${seconds} ثانية.`;

export const drawFailed = () => 'مقدرتش أرسم دلوقتي. جرب تاني بعد شوية.';

export const drawCaption = ({ text }) => `🎨 ${String(text || '').slice(0, 120)}`;

export const addonLink = ({ name, kind, url }) =>
  [
    `KIN TON — أدون ${kind}: ${name}`,
    'نزّل الملف من اللينك وافتحه، ماينكرافت هيسألك توافق على الباكين.',
    url,
    'اللينك عام لأي حد معاه، وبيتشال بعد حوالي ٦ أيام.',
  ].join('\n');

export const addonCaption = ({ name, identifier }) =>
  [
    `*${name}*`,
    'أدون ماينكرافت بيدروك: سيف واحد جوه باك سلوك وباك موارد.',
    `المعرّف: ${identifier}`,
    'نزّل الملف وافتحه، ماينكرافت هيسألك توافق على الباكين.',
  ].join('\n');

export const addonFailed = () => 'مقدرتش أجهز الأدون. جرب تاني.';

export const fileUsage = () => 'اكتب النص بعد الأمر كده:\n.ملف أي كلام تحبه وأنا أبعتهولك ملف.';

export const fileSent = () => 'اتفضل، الملف جاهز.';

export const fileFailed = () => 'مقدرتش أجهز الملف. جرب تاني.';

export const gameLink = (url) =>
  ['لعبة KIN TON جاهزة 🎮', 'افتح اللينك من المتصفح:', url, 'اللينك عام لأي حد معاه، وبيتشال بعد حوالي ٦ أيام.'].join('\n');

export const gameFailed = () => 'مقدرتش أجهز اللعبة. جرب تاني.';

export const voiceOn = () => 'تمام، من هنا ورايح هرد عليك بصوت.';

export const voiceOff = () => 'تمام، هرجع أرد كتابة.';

export const voiceStatus = (on) => (on ? 'الصوت شغال. عايز ترجعه كتابة؟ اكتب .صوت ايقاف' : 'الصوت مقفول. عايز أشغل الصوت؟ اكتب .صوت تشغيل');

export const aiBusy = () =>
  'معلش، أنا رديت كتير في الشات ده دلوقتي. جرب تاني بعد شوية.';

export const aiFailed = (build = '') =>
  `مش قادر أرد دلوقتي${build ? ` · ${build}` : ''}. جرب تاني بعد شوية.`;

export const manhwaUsage = () => 'اكتب اسم المانهوا بعد الأمر كده:\n.مانهوا solo leveling';

// Never tell someone to try English when they already typed English.
export const manhwaNotFound = ({ name }) => {
  const latin = /[a-z]/i.test(String(name || ''));
  const hint = latin
    ? 'جرب الاسم الرومانجي أو العربي اللي تعرفه.'
    : 'جرب الاسم بالإنجليزي أو بالرومانجي.';
  return `مفيش نتيجة لـ«${name}». ${hint}`;
};

// A title that exists but is not Korean says so before the card.
const ORIGIN_WORDS = {
  JP: 'مانجا يابانية مش مانهوا',
  CN: 'مانجا صينية مش مانهوا',
  TW: 'مانجا تايوانية مش مانهوا',
};

export const manhwaOrigin = ({ country }) => ORIGIN_WORDS[country] || 'مش مانهوا كورية';

export const manhwaFailed = () => 'حصلت مشكلة وأنا بجيب المانهوا. جرب تاني.';

export const manhwaCard = ({ title, score: points, genres, chapters, status, description }) => {
  const lines = [`*${title}*`];
  const facts = [`التقييم: ${score(points)}`];
  if (chapters) facts.push(`الفصول: ${chapters}`);
  if (statusWords[status]) facts.push(`الحالة: ${statusWords[status]}`);
  lines.push(facts.join(' · '));
  if (genres?.length) lines.push(genres.slice(0, 5).join(' · '));
  if (description) lines.push('', description);
  return lines.join('\n');
};

// The official links are the payoff of the card: a title someone liked has a
// place to read it, run by whoever publishes it. Nothing is hosted here.
const FREE_CHAPTER_SITES = [
  'webtoon',
  'tapas',
  'kakaopage',
  'tappytoon',
  'webnovel',
  'wuxiaworld',
  'mangaplus',
  'naver',
  'lezhin',
  'kakao',
];

export const manhwaLinks = ({ links }) => {
  if (!links.length) return '';
  const lines = links.map((link) => {
    const site = String(link.site || '');
    const free = FREE_CHAPTER_SITES.some((name) => site.toLowerCase().includes(name));
    return `${site}${free ? ' (فيها فصول مجانية)' : ''}: ${link.url}`;
  });
  return ['', '*اقرأها من الناشر*', 'دي لينكات الناشر الرسمية، وكتير منها فيه فصول مجانية.', ...lines].join('\n');
};

// --- الأنمي ---

export const animeUsage = () => 'اكتب اسم الأنمي بعد الأمر كده:\n.انمي one piece';

export const animeNotFound = ({ name }) => {
  const latin = /[a-z]/i.test(String(name || ''));
  const hint = latin ? 'جرب الاسم الرومانجي أو العربي اللي تعرفه.' : 'جرب الاسم بالإنجليزي أو بالعربي المشهور.';
  return `مفيش نتيجة لـ«${name}». ${hint}`;
};

export const animeFailed = () => 'حصلت مشكلة وأنا بجيب الأنمي. جرب تاني.';

export const animeCard = ({ title, english, native, score: points, episodes, status, year, format, genres, description, translated }) => {
  const lines = [`*${title}*`];
  const original = [english && english !== title ? english : '', native && native !== title ? native : ''].filter(Boolean);
  if (original.length) lines.push(original.join(' · '));
  const facts = [`التقييم: ${score(points)}`];
  if (episodes) facts.push(`الحلقات: ${episodes}`);
  if (statusWords[status]) facts.push(`الحالة: ${statusWords[status]}`);
  lines.push(facts.join(' · '));
  const extra = [year ? String(year) : '', format || ''].filter(Boolean).join(' · ');
  if (extra) lines.push(extra);
  if (genres?.length) lines.push(genres.slice(0, 5).join(' · '));
  if (description) {
    lines.push('', description.slice(0, 500));
    if (!translated) lines.push('', '(الترجمة العربي مش متاحة دلوقتي، دي الحكاية بالإنجليزي)');
  }
  return lines.join('\n');
};

// Where to watch it legally, from the links AniList itself lists. Nothing is
// streamed or downloaded here.
export const animeLinks = ({ links, siteUrl }) => {
  const rows = (links || []).filter((link) => link?.site && link?.url);
  if (!rows.length) {
    return siteUrl ? `\n*الصفحة على AniList*\n${siteUrl}` : '';
  }
  const lines = rows.map((link) => `${link.site}: ${link.url}`);
  return ['', '*اتفرج عليه قانوني*', 'دي لينكات المنصات الرسمية.', ...lines].join('\n');
};

export const recommendUsage = () => 'قولي نوع وأنا أرشحلك:\n.ترشيح اكشن\n.ترشيح فانتازيا\n.ترشيح رومانسية';

export const recommendEmpty = ({ genre }) => `مفيش ترشيحات لـ«${genre}» دلوقتي. جرب نوع تاني.`;

export const recommendCaption = ({ title, score: points, chapters }) =>
  `*${title}*\n${score(points)}${chapters ? ` · ${chapters} فصل` : ''}`;

export const favoritesEmpty = () =>
  'مفضلتك فاضية. افتح مانهوا بـ.مانهوا وبعدين اكتب .مفضلة اضف <الاسم>.';

export const favoritesSaved = ({ title }) => `حفظت *${title}* في مفضلتك.`;

export const favoritesNotShown = () =>
  'مفيش مانهوا مفتوحة دلوقتي. افتحها الأول بـ.مانهوا <الاسم> وبعدين احفظها.';

export const favoritesList = ({ items }) =>
  ['*مفضلتك*', ...items.map((item, index) => `${index + 1}. ${item.title}${item.chapter ? ` — وقفت عند الفصل ${item.chapter}` : ''}`)].join('\n');

export const favoritesChapterSaved = ({ title, chapter }) =>
  `سجلت إنك وقفت عند الفصل ${chapter} من *${title}*.`;

export const favoritesChapterNeedsNumber = () =>
  'اكتب رقم الفصل كده:\n.مفضلة فصل 12';

export const favoritesFull = () => 'مفضلتك وصلت الحد (١٠). امسح واحدة الأول.';

// --- المطور ---

export const developerIntro = () => 'المطور: KIN TON';
export const developerFailed = () => 'مقدرتش أبعت بيانات المطور دلوقتي. جرب تاني.';
