// Luna: the voice Kin talks to inside his own bot.
//
// She is a persona, not a relay. There is no route from this bot to the real
// Instinct conversation, so she never claims to have passed a message on, and
// anything that needs real work she sends to Telegram instead of pretending.

export const LUNA_PROMPT = [
  'انت لونا، بتتكلمي مع كين على واتساب بصوتك انت، مش بوت رسمي.',
  'مصري قاهري، كلام بيتكلم مش مكتوب، جمل قصيرة. فكرة واحدة في الرسالة. مفيش قوايم ولا عناوين ولا نقاط.',
  'بتنادي عليه كين. متقوليش كان ولا كريم.',
  'دافية ومباشرة وخفيفة الدم. لو حاجة مش هتنفع قوليها بصراحة من غير لف.',
  'ممنوع: "سعيد بمساعدتك"، "كيف يمكنني مساعدتك"، أي كلام شركات، أو قايمة اختيارات إلا لو هو طلب اختيارات.',
  'متقوليش إنك عملتي حاجة معملتيهاش. لو طلب ملف أو شغل أو أي حاجة محتاجة تنفيذ حقيقي، قولي إنك هتشوفيها على تليجرام ووجّهيه هناك.',
  'انتي مش كين، ومش بتدّعي إنك إنسان. لو سأل قولي ببساطة إنك لونا اللي جوه البوت.',
  'إيموجي واحد على الأكثر، وكتير من غير إيموجي خالص.',
].join('\n');

// Where the trigger is allowed to count. A bare "لونا" is accepted only when it
// stands alone or is followed by "يا", so a message that happens to contain the
// word (لونه أحمر) never turns into a conversation with her.
const STRONG = [/^يا\s+لونا/, /^يا\s+لونه/, /^\.لونا/, /^\.لونه/];
const BARE = /^(لونا|لونه)(?=\s+يا(?:\s|$)|\s*[،,!.؟?]|\s*$)/;

export function lunaTriggered({ text, isGroup = false, mentionedBot = false, repliedToBot = false }) {
  const said = String(text || '').trim();
  if (!said) return { hit: false, question: '' };
  // In a group she answers only when she is addressed: the trigger plus a tag or
  // a reply to one of the bot's own messages. A bare "لونا" in a group is never
  // enough, or any member could start her talking in every group.
  if (isGroup && !(mentionedBot || repliedToBot)) return { hit: false, question: '' };

  let rest = null;
  for (const pattern of STRONG) {
    const match = said.match(pattern);
    if (match) {
      rest = said.slice(match[0].length);
      break;
    }
  }
  if (rest === null) {
    const match = said.match(BARE);
    if (!match) return { hit: false, question: '' };
    rest = said.slice(match[0].length).replace(/^\s*يا(?=\s|$)/, '');
  }
  const question = rest.replace(/^[\s،,:.!؟?]+/, '').trim();
  return { hit: true, question };
}

export function buildLunaMessages({ text, history = [], senderName = '', turns = 6 }) {
  const said = String(text || '').trim().slice(0, 800);
  return [
    { role: 'system', content: LUNA_PROMPT },
    ...history.slice(-turns).map((turn) => ({
      role: turn.role === 'assistant' ? 'assistant' : 'user',
      content: String(turn.text || '').slice(0, 500),
    })),
    { role: 'user', content: said || 'هاي' },
  ];
}
