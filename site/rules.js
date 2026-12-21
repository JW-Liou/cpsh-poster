// Free first pass over a submission against the 板規 (highlight on the IG profile).
// Only rules a computer can see in the wording are here; the editor decides every post.
// 4-3 空泛政治、4-7 隱私、4-11 小編個資 need understanding and are left to the editor.

const SURNAMES = '陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴周徐蘇葉莊呂江何蕭羅高簡朱鍾施游詹沈彭胡余盧潘顏梁趙柯翁魏方孫戴范宋鄧杜侯曹薛傅丁溫紀蔣歐藍連唐馬董石卓程姚康馮古姜湯汪白田涂鄒巫尤鐘龔嚴韓袁黎金阮陶俞夏童葛';
const PUT_DOWN = /廢物|垃圾|爛|屌打|輸給|贏過|比不上|智障|白癡|白痴|低能|很廢|好廢|笑死|雜碎/;

/** Each rule: its number in the 板規, a short label, and a function returning the words that tripped it. */
const RULES = [
  {
    rule: '4-1', label: '不雅字眼（輕微的可打碼後再發）',
    find: (t) => [
      ...matches(t, /(?<![樹主骨能才苦實精軀基])幹(?![部嘛麼事線練活勁道])|操你|肏|他媽的|媽的|雞掰|機掰|靠腰|白癡|白痴|智障|腦殘|北七|低能|三小|婊子|賤人|屌|王八蛋|去死/g),
      ...matches(t, /\b(?:fuck\w*|shit|bitch|wtf|asshole|dick|cnm|nmsl)\b/gi),
    ],
  },
  {
    rule: '4-2', label: '色情、暴力',
    find: (t) => [
      ...matches(t, /番號|做愛|打[砲炮]|約[砲炮]|自慰|打手槍|尻槍|性愛|裸照|裸體|內射|口交|雞雞|陰莖|陰道|謎片|A片|色情|奶子|強姦|強暴|砍死|打死你|揍死|弄死|殺了你|殺死你|捅死/g),
      ...matches(t, /\b[A-Z]{2,5}-\d{3,5}\b/g), // AV codes such as SSIS-123
    ],
  },
  {
    rule: '4-5', label: '字數過少（少於 5 字）',
    find: (t) => ((t.match(/[\p{L}\p{N}]/gu) ?? []).length < 5 ? ['字數不足'] : []),
  },
  {
    rule: '4-6', label: '含連結',
    find: (t) => matches(t, /(?:https?:\/\/|www\.)[^\s，。！？、]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|tw|cc|io|me|gg|ly|co|app|xyz|link|to)\b(?:\/[^\s，。！？、]*)?/gi),
  },
  {
    rule: '4-8', label: '疑似戰校',
    find: (t) => {
      const schools = matches(t, /[\u4e00-\u9fff]{2}(?:高中|高工|高商|高職|中學|女中|國中)/g).filter((s) => !s.startsWith('竹北'));
      const put = t.match(PUT_DOWN);
      return schools.length && put ? [...schools, put[0]] : [];
    },
  },
  {
    rule: '4-9', label: '加好友、求讚、求留言',
    find: (t) => matches(t, /加我|加好友|好友碼|互加|互追|互粉|求讚|求留言|求追蹤|幫我按讚|幫按讚|缺[一二三123](?!點)|揪團|\buid\b/gi),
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
      ...matches(t, new RegExp(`[${SURNAMES}][\\u4e00-\\u9fff]{2}(?=同學|老師|學長|學姐|學姊|學弟|學妹|主任|教官|校長)`, 'g')),
      ...matches(t, /(?<![\dXx])[1-3][0-2]\d(?=\s*班)/g),
    ],
  },
];

function matches(text, re) {
  return [...new Set(text.match(re) ?? [])];
}

/**
 * The 板規 a submission seems to break, in rule order.
 * @returns {{rule: string, label: string, hits: string[]}[]}
 */
export function checkText(text) {
  const out = [];
  for (const { rule, label, find } of RULES) {
    const hits = find(text ?? '');
    if (hits.length) out.push({ rule, label, hits });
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
  if (a.n === b.n) return true;
  if (a.n.length < 6 || b.n.length < 6) return false;
  if (Math.min(a.n.length, b.n.length) / Math.max(a.n.length, b.n.length) < 0.8) return false;
  let common = 0;
  for (const g of a.g) if (b.g.has(g)) common++;
  return common / (a.g.size + b.g.size - common) >= 0.8;
}

/**
 * Flags for every tell (edited text wins over the original, so masking a name clears its flag).
 * A submission that repeats an earlier one (第9條: 勿再次投稿相同內容) also gets `dupOf`: the earlier tell's id.
 * @returns {Map<any, {rule: string, label: string, hits: string[], dupOf?: any}[]>}
 */
export function flagTells(tells) {
  const flags = new Map();
  const seen = [];
  const ordered = [...tells].sort((x, y) => String(x.received_at ?? '').localeCompare(String(y.received_at ?? '')) || (x.id > y.id ? 1 : -1));
  for (const t of ordered) {
    const text = t.edited_text ?? t.original_text ?? '';
    const list = checkText(text);
    const me = { id: t.id, n: normalize(text) };
    me.g = bigrams(me.n);
    const earlier = seen.find((o) => similar(me, o));
    if (earlier) list.push({ rule: '第9條', label: '重複投稿', hits: ['和之前的投稿幾乎一樣'], dupOf: earlier.id });
    seen.push(me);
    flags.set(t.id, list);
  }
  return flags;
}
