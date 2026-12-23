// Free first pass over a submission against the 板規 (highlight on the IG profile).
// Only rules a computer can see in the wording are here; the editor decides every post.
// 4-3 空泛政治、4-11 小編個資 and most of 4-7 隱私 need understanding and are left to the editor.

const SURNAMES = '陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴周徐蘇葉莊呂江何蕭羅高簡朱鍾施游詹沈彭胡余盧潘顏梁趙柯翁魏方孫戴范宋鄧杜侯曹薛傅丁溫紀蔣歐藍連唐馬董石卓程姚康馮古姜湯汪白田涂鄒巫尤鐘龔嚴韓袁黎金阮陶俞夏童葛';
// Words that start with a surname character but are not names (高一的…, 曾經…).
const NOT_NAME = /^(?:高[一二三中]|曾經|康輔|康樂|溫度|白天|方便|方法|方式|連[他她我你老這那]|何[必時況]|余下|黃[色牌金]|石頭|田徑|馬上|馬路|江湖|唐突|程度|程式|古代|安全|金[錢牌]|葉子|童年|夏[天令]|高興|簡[單直])|同學|老師|學[長姐姊弟妹]/;
const PUT_DOWN = /廢物|垃圾|爛|屌打|輸給|贏過|比不上|智障|弱智|白癡|白痴|低能|很廢|好廢|笑死|雜碎|也?就(?:這|那)樣|沒很強|不如|聖戰|滾回去|老二|素質/;
const SEXUAL = /番號|做愛|打[砲炮]|約[砲炮]|自慰|打手槍|尻|性愛|性福|裸照|裸體|私密照|內射|無套|保險套|套子|口交|雞雞|雞巴|陰莖|陰道|謎片|A片|色情|奶子|被插|打火包|🔥包|在.{0,6}做的(?=學[妹弟]|女生|男生)|強姦|強暴/g;
// Pupils here are mostly minors: sexual content about one is the most serious thing to catch.
const STUDENT = /學[妹弟姐姊長]|同學|女生|男生|[一二三]年級|高[一二三]|\d[\dXx*]{2}|班/;

const LINK = /(?:https?:\/\/|www\.)[^\s，。！？、]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|tw|cc|io|me|gg|ly|co|app|xyz|link|to)\b(?:\/[^\s，。！？、]*)?/gi;
const NAME = `[${SURNAMES}][\\u4e00-\\u9fff]{2}`;
const EDGE = '[\\s，。！？、,.!?~]';

/** Each rule: its number in the 板規, a short label, and a function returning the words that tripped it. */
const RULES = [
  {
    rule: '4-1', label: '不雅字眼（輕微的可打碼後再發）',
    find: (t) => [
      ...matches(t, /(?<![樹主骨能才苦實精軀基])幹(?![部嘛麼事線練活勁道])|操你|[幹干]你|肏|他媽(?!媽)的?|去你媽|(?<!他)媽的|雞掰|機掰|靠腰|白癡|白痴|智障|腦殘|弱智|傻[逼缺]|煞筆|狗叫|北七|低能|三小|婊子|賤人|屌|王八蛋|去死/g),
      ...matches(t, /\b(?:fuck\w*|shit|bitch|wtf|asshole|dick|cnm|nmsl)\b/gi),
    ],
  },
  {
    rule: '4-2', label: '色情、暴力',
    find: (t) => [
      ...matches(t, SEXUAL),
      ...matches(t, /砍死|打死你|揍死|弄死|殺了你|殺死你|捅死/g),
      ...matches(t, /\b[A-Z]{2,5}-\d{3,5}\b/g), // AV codes such as SSIS-123
    ],
    serious: (t) => t.search(SEXUAL) >= 0 && STUDENT.test(t),
  },
  {
    rule: '4-5', label: '字數過少（少於 5 字）',
    find: (t) => ((t.match(/[\p{L}\p{N}]/gu) ?? []).length < 5 ? ['字數不足'] : []),
  },
  {
    rule: '4-6', label: '含連結',
    find: (t) => matches(t, LINK),
  },
  {
    rule: '4-7', label: '他人影像或 IG 帳號（隱私）',
    find: (t) => [
      ...(STUDENT.test(t) ? matches(t, /(?:想要|有沒有|誰有|求|傳|流出|外流).{0,14}(?:影片|照片)|(?:影片|照片).{0,6}(?:外流|流出)/g) : []),
      ...matches(t.replace(LINK, ' '), /@[A-Za-z0-9_.]{3,}|[A-Za-z0-9.]*[A-Za-z0-9]_[A-Za-z0-9_.]+/g),
    ],
  },
  {
    rule: '4-8', label: '疑似戰校',
    find: (t) => {
      const schools = matches(t, /[\u4e00-\u9fff]{2}(?:高中|高工|高商|高職|中學|女中|國中)|竹中|竹女|附中|陽交|實中/g).filter((s) => !s.startsWith('竹北'));
      const put = t.match(PUT_DOWN);
      return schools.length && put ? [...schools, put[0]] : [];
    },
  },
  {
    rule: '4-9', label: '加好友、求讚、求留言',
    find: (t) => matches(t, /加我|加好友|好友碼|互加|互追|互粉|求讚|求留言|求追蹤|幫我按讚|幫按讚|缺[一二三123](?!點)|揪團|代打|(?:有人|誰)要.{0,10}(?:打|玩)(?!掃|球|工|包).{1,10}嗎|\buid\b/gi),
  },
  {
    rule: '4-10', label: '注音文',
    find: (t) => ((t.match(/[\u3105-\u312F\u31A0-\u31BF]/g) ?? []).length >= 4 ? ['注音'] : []),
  },
  {
    rule: '4-12', label: '十大美女、帥哥類排名',
    find: (t) => matches(t, /(?:[0-9０-９]+|[一二三四五六七八九十百]+)\s*大\s*(?:美女|帥哥|正妹|校花|校草|男神|女神|型男)|(?:美女|帥哥|正妹|校花|校草|男神|女神).{0,6}?(?:排名|排行|票選|榜)/g),
  },
  {
    rule: '7-1', label: '人名或班級沒打碼',
    find: (t) => [
      ...[
        ...matches(t, new RegExp(`${NAME}(?=同學|老師|學長|學姐|學姊|學弟|學妹|主任|教官|校長)`, 'g')),
        ...matches(t, new RegExp(`(?<=^|${EDGE}|我是|那個|叫)${NAME}(?=$|${EDGE}|長得|[好是很超真你妳的在都我]|可以|一直|喜歡)`, 'g')),
      ].filter((n, i, all) => !NOT_NAME.test(n) && all.indexOf(n) === i),
      ...matches(t, /(?<![\dXx.])[1-3](?:0[1-9]|1\d|2[0-5])(?=\s*(?:班|的|[\u4e00-\u9fff][xX*○]))/g),
    ],
  },
];

function matches(text, re) {
  return [...new Set(text.match(re) ?? [])];
}

/**
 * The 板規 a submission seems to break, in rule order.
 * `serious`: sexual content about a pupil, which should not go out at all.
 * @returns {{rule: string, label: string, hits: string[], serious?: true}[]}
 */
export function checkText(text) {
  const out = [];
  for (const { rule, label, find, serious } of RULES) {
    const hits = find(text ?? '');
    if (hits.length) out.push({ rule, label, hits, ...(serious?.(text) && { serious: true }) });
  }
  return out;
}

const normalize = (s) => (s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function bigrams(s) {
  const set = new Set();
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}
function similar(a, b) {
  if (!a.n || !b.n) return false;
  if (a.n === b.n) return true;
  if (a.n.length < 6 || b.n.length < 6) return false;
  const [short, long] = a.n.length < b.n.length ? [a.n, b.n] : [b.n, a.n];
  if (long.includes(short) && short.length / long.length >= 0.6) return true;
  if (Math.min(a.n.length, b.n.length) / Math.max(a.n.length, b.n.length) < 0.8) return false;
  let common = 0;
  for (const g of a.g) if (b.g.has(g)) common++;
  return common / (a.g.size + b.g.size - common) >= 0.8;
}

// 第6條 臨時板規: words the editor adds in 設定, each set with an end date.
/** What was typed in the box → the separate words (split on 、 commas and spaces). */
export const parseWords = (input) => [...new Set(input.split(/[\s、,，;；]+/).filter(Boolean))];

/** The words of every temporary rule still in force. */
export const activeWords = (rows, now = Date.now()) =>
  [...new Set(rows.filter((r) => Date.parse(r.expires_at) > now).flatMap((r) => r.words))];

/** New end date after adding `days`: counted from the current end, or from now if it is already over. */
export const extendedExpiry = (expiresAt, days, now = Date.now()) =>
  new Date(Math.max(Date.parse(expiresAt), now) + days * 86_400_000).toISOString();

function hasWord(text, word) {
  if (text.toLowerCase().includes(word.toLowerCase())) return true;
  const n = normalize(word); // also finds 校.慶 for 校慶; a word holding an emoji must match as typed
  return n === word.toLowerCase() && normalize(text).includes(n);
}

/**
 * Flags for every tell (edited text wins over the original, so masking a name clears its flag).
 * A submission that repeats an earlier one (第9條: 勿再次投稿相同內容) also gets `dupOf`: the earlier tell's id.
 * `tempWords`: the words of the temporary rules in force (第6條).
 * @returns {Map<any, {rule: string, label: string, hits: string[], dupOf?: any}[]>}
 */
export function flagTells(tells, tempWords = []) {
  const flags = new Map();
  const seen = [];
  const ordered = [...tells].sort((x, y) => String(x.received_at ?? '').localeCompare(String(y.received_at ?? '')) || (x.id > y.id ? 1 : -1));
  for (const t of ordered) {
    const text = t.edited_text ?? t.original_text ?? '';
    const list = checkText(text);
    const temp = tempWords.filter((w) => hasWord(text, w));
    if (temp.length) list.unshift({ rule: '第6條', label: '臨時板規', hits: temp });
    const me = { id: t.id, n: normalize(text) };
    me.g = bigrams(me.n);
    const earlier = seen.find((o) => similar(me, o));
    if (earlier) list.push({ rule: '第9條', label: '重複投稿', hits: ['和之前的投稿幾乎一樣'], dupOf: earlier.id });
    seen.push(me);
    flags.set(t.id, list);
  }
  return flags;
}
