import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkText, flagTells, parseWords, activeWords, extendedExpiry } from '../site/rules.js';

const rules = (text) => checkText(text).map((f) => f.rule);
const hitsOf = (text, rule) => checkText(text).find((f) => f.rule === rule)?.hits;
const CLEAN = '今天福利社的雞排好像變小了，有人也這樣覺得嗎？';

test('an ordinary submission raises nothing', () => {
  assert.deepEqual(checkText(CLEAN), []);
  assert.deepEqual(checkText('學生會幹部真的很認真，辛苦了'), []); // 幹部 is not a swear word
  assert.deepEqual(checkText('靠北竹北的小編辛苦了'), []); // the account's own name
});

test('4-5: fewer than 5 characters, punctuation and emoji not counted', () => {
  assert.deepEqual(rules('好耶'), ['4-5']);
  assert.deepEqual(rules('好耶！！！😂😂'), ['4-5']);
  assert.ok(!rules('今天好冷喔').includes('4-5'));
});

test('4-6: links in any form', () => {
  assert.deepEqual(hitsOf('快來看 https://example.com/x 超好笑', '4-6'), ['https://example.com/x']);
  assert.ok(rules('加入群組 line.me/ti/g/abc').includes('4-6'));
  assert.ok(rules('去 www.abc.tw 看').includes('4-6'));
  assert.ok(!rules('考試考了 1.5 小時').includes('4-6'));
});

test('4-9: game friend requests, asking for likes or comments', () => {
  assert.ok(rules('傳說缺一 有人要加我嗎').includes('4-9'));
  assert.ok(rules('求讚求留言拜託').includes('4-9'));
  assert.ok(rules('原神好友碼 812345678 互加').includes('4-9'));
});

test('4-12: top-N beauty rankings, any N', () => {
  assert.ok(rules('來票選竹北十大美女').includes('4-12'));
  assert.ok(rules('我心中的7大帥哥是').includes('4-12'));
  assert.ok(rules('校花排名出爐').includes('4-12'));
  assert.ok(!rules('十大建設是國中考題').includes('4-12'));
});

test('4-1: swear words are listed so they can be masked', () => {
  assert.deepEqual(hitsOf('幹 這次段考也太難', '4-1'), ['幹']);
  assert.ok(rules('他是白癡吧').includes('4-1'));
  assert.ok(rules('what the fuck').includes('4-1'));
  assert.ok(!rules('你在幹嘛').includes('4-1'));
  assert.ok(!rules('shuttlecock').includes('4-1')); // English matches whole words only
});

test('4-2: sexual or violent wording, including AV codes', () => {
  assert.ok(rules('有人有番號嗎').includes('4-2'));
  assert.ok(rules('SSIS-123 好看').includes('4-2'));
  assert.ok(rules('再吵我就砍死你').includes('4-2'));
});

test('4-10: zhuyin writing', () => {
  assert.ok(rules('ㄨㄛˇ ㄐㄩㄝˊ ㄉㄜ˙ ㄏㄠˇ ㄌㄟˋ').includes('4-10'));
  assert.ok(!rules('今天好累ㄛ，明天見').includes('4-10')); // one stray zhuyin is normal
});

test('4-8: another school named next to a put-down', () => {
  assert.ok(rules('隔壁六家高中的都是廢物，竹北屌打').includes('4-8'));
  assert.ok(!rules('下週要跟六家高中辦聯合音樂會').includes('4-8'));
  assert.ok(!rules('竹北高中最爛的就是福利社').includes('4-8')); // our own school
});

test('7-1: unmasked full names and class numbers', () => {
  assert.ok(rules('王小明同學可以不要在走廊大叫嗎').includes('7-1'));
  assert.ok(rules('312班的那個男生').includes('7-1'));
  assert.ok(!rules('王X明同學可以不要在走廊大叫嗎').includes('7-1'));
  assert.ok(!rules('3X2班的那個男生').includes('7-1'));
});

const tell = (id, text, over = {}) => ({ id, status: 'new', original_text: text, edited_text: null, received_at: `2026-12-2${id}T00:00:00Z`, ...over });

test('flagTells: the later copy of a repeated submission is flagged, the first is not', () => {
  const flags = flagTells([
    tell(1, '請問有人在圖書館撿到一支黑色的 iPhone 嗎'),
    tell(2, '請問有人在圖書館撿到一支黑色的iPhone嗎？？'),
    tell(3, CLEAN),
  ]);
  assert.deepEqual(flags.get(1), []);
  assert.deepEqual(flags.get(2).map((f) => f.rule), ['第9條']);
  assert.equal(flags.get(2)[0].dupOf, 1);
  assert.deepEqual(flags.get(3), []);
});

test('flagTells: checks the edited text, so masking a name clears the flag', () => {
  const flags = flagTells([tell(1, '王小明同學很吵', { edited_text: '王X明同學很吵' })]);
  assert.deepEqual(flags.get(1), []);
});

// ---- tuned on real submissions (examples below are made up) ----
test('4-1: more spellings, without flagging ordinary words', () => {
  for (const s of ['你他媽在說什麼啦', '真的是傻逼一個', '這什麼弱智問題']) assert.ok(rules(s).includes('4-1'), s);
  assert.ok(!rules('他媽媽今天來學校送便當').includes('4-1'));
});

test('4-2: sexual content about students is marked serious', () => {
  const serious = (s) => checkText(s).some((f) => f.rule === '4-2' && f.serious);
  assert.ok(serious('聽說高一學妹在教室打火包'));
  assert.ok(serious('那個被插的女生是哪班的'));
  assert.ok(!serious('廁所地上有保險套'));
  assert.ok(rules('廁所地上有保險套').includes('4-2'));
  assert.ok(!rules('學妹跳舞好可愛').includes('4-2'));
});

test('4-7: offering or asking for footage of students, and IG handles', () => {
  assert.ok(rules('有人想要那兩個學弟妹的影片嗎').includes('4-7'));
  assert.ok(rules('ab_cd12有女朋友嗎').includes('4-7'));
  assert.ok(!rules('老師上課一直放影片').includes('4-7'));
  assert.ok(!rules('看 https://example.com/?a=x_y_z').includes('4-7')); // part of a link, not a handle
});

test('4-8: short school names count too', () => {
  assert.ok(rules('竹中排球也就那樣').includes('4-8'));
  assert.ok(rules('附中的都很爛').includes('4-8'));
  assert.ok(!rules('我朋友讀竹中').includes('4-8'));
});

test('4-9: looking for people to game with', () => {
  assert.ok(rules('有人要跟我去打pubg嗎').includes('4-9'));
  assert.ok(!rules('有人要打掃教室嗎').includes('4-9'));
});

test('7-1: names without a title, classes followed by 的 or a name; grades are not names', () => {
  for (const s of ['我是陳大文', '林小美長得很像明星', '105周xx好可愛', '202的那個女生']) assert.ok(rules(s).includes('7-1'), s);
  for (const s of ['高一的老師人很好', '高二的學姊好漂亮', '曾經在這裡讀書', '康輔社是不是在招人', '林同學可以小聲一點嗎', '花了200元買飲料']) assert.ok(!rules(s).includes('7-1'), s);
});

test('flagTells: a slightly longer resend of the same text is a repeat', () => {
  const flags = flagTells([tell(1, '在教室吃泡麵不用問嗎'), tell(2, '在教室吃泡麵不用問嗎是不是')]);
  assert.equal(flags.get(2)[0].dupOf, 1);
});

test('flagTells: posts of only symbols are not repeats of each other', () => {
  const flags = flagTells([tell(1, '???'), tell(2, '😂😂')]);
  assert.deepEqual(flags.get(2).map((f) => f.rule), ['4-5']);
});

// ---- 第6條 臨時板規: the editor's own words, with an end date ----
const NOW = Date.parse('2026-12-23T00:00:00Z');
const day = 86_400_000;

test('parseWords: splits on 、 commas and spaces, drops blanks and repeats', () => {
  assert.deepEqual(parseWords(' 校慶、抽獎，抽獎  Party '), ['校慶', '抽獎', 'Party']);
  assert.deepEqual(parseWords(' 、， '), []);
});

test('activeWords: only rules that have not expired', () => {
  const rows = [
    { words: ['校慶', '抽獎'], expires_at: new Date(NOW + 1000).toISOString() },
    { words: ['抽獎'], expires_at: new Date(NOW + day).toISOString() },
    { words: ['舊事件'], expires_at: new Date(NOW).toISOString() },
  ];
  assert.deepEqual(activeWords(rows, NOW), ['校慶', '抽獎']);
});

test('extendedExpiry: adds to the time left, or starts from now once expired', () => {
  assert.equal(extendedExpiry(new Date(NOW + 2 * day).toISOString(), 7, NOW), new Date(NOW + 9 * day).toISOString());
  assert.equal(extendedExpiry(new Date(NOW - 2 * day).toISOString(), 7, NOW), new Date(NOW + 7 * day).toISOString());
});

test('flagTells: temporary words are flagged as 第6條, also when split up or in another case', () => {
  const rule6 = (text, words) => flagTells([tell(1, text)], words).get(1).find((f) => f.rule === '第6條')?.hits;
  assert.deepEqual(rule6('大家覺得校慶辦得怎麼樣', ['校慶', '抽獎']), ['校慶']);
  assert.deepEqual(rule6('大家覺得校 . 慶辦得怎麼樣', ['校慶']), ['校慶']);
  assert.deepEqual(rule6('下週要去 PARTY 的舉手', ['party']), ['party']);
  assert.deepEqual(rule6('聽說🎁盒很好笑對吧', ['🎁盒']), ['🎁盒']);
  assert.equal(rule6('今天便當盒忘記帶回家', ['🎁盒']), undefined); // the emoji is part of the word
  assert.equal(rule6('大家覺得校慶辦得怎麼樣', []), undefined);
});
