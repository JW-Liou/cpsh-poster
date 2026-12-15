import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutPages, LAYOUT, FONT_STACK, FONT_WEIGHT, placeLines, pageFrame } from '../site/render.js';

const seg = new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' });
// Fake text metrics: ASCII letters/digits/space are 0.6em, everything else 1em.
const measure = (s, f) =>
  [...seg.segment(s)].reduce((w, { segment }) => w + (/^[\x20-\x7e]$/.test(segment) ? 0.6 : 1) * f, 0);

const allLines = (r) => r.pages.flatMap((p) => p.lines.map((line) => ({ line, f: p.fontSize })));
const assertFits = (r) => {
  for (const { line, f } of allLines(r)) {
    assert.ok(measure(line, f) <= LAYOUT.maxWidth, `line too wide at ${f}px: ${line}`);
  }
};

test('a short one-liner is drawn bigger, like the existing posts (70px)', () => {
  const r = layoutPages('Hiu 三小啦', measure);
  assert.equal(r.pages.length, 1);
  assert.equal(r.pages[0].fontSize, 70);
  assert.deepEqual(r.pages[0].lines, ['Hiu 三小啦']);
  assert.equal(r.tooLong, false);
});

test('explicit newlines are kept', () => {
  assert.equal(layoutPages('a\nb', measure).pages[0].lines.length, 2);
});

test('200 Chinese chars fit one page at a smaller font', () => {
  const r = layoutPages('我'.repeat(200), measure);
  assert.equal(r.pages.length, 1);
  assert.ok(r.pages[0].fontSize < 56);
  assertFits(r);
});

test('long unbroken laughter wraps within the box', () => {
  assertFits(layoutPages('哈'.repeat(300), measure));
});

test('long URL wraps within the box', () => {
  assertFits(layoutPages('https://example.com/' + 'a'.repeat(200), measure));
});

test('no line starts with closing punctuation', () => {
  for (let n = 1; n <= 40; n++) {
    const r = layoutPages('一'.repeat(n) + '，好。', measure);
    for (const { line } of allLines(r)) {
      assert.ok(!/^[，。、！？；：」』）)!?,.]/.test(line), `line starts with punctuation: ${line}`);
    }
  }
});

test('emoji are never split into lone surrogates', () => {
  const text = '😂🙏'.repeat(100);
  const r = layoutPages(text, measure);
  assert.equal(r.pages.flatMap((p) => p.lines).join(''), text);
  for (const { line } of allLines(r)) {
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(line));
  }
});

test('text beyond 10 pages is flagged tooLong and capped at 10 pages', () => {
  const r = layoutPages('測'.repeat(6000), measure);
  assert.equal(r.tooLong, true);
  assert.equal(r.pages.length, 10);
});

test('medium-long text splits into a carousel at the minimum font', () => {
  const r = layoutPages('長'.repeat(900), measure);
  assert.ok(r.pages.length >= 2 && r.pages.length <= 10);
  assert.equal(r.tooLong, false);
  for (const p of r.pages) assert.equal(p.fontSize, LAYOUT.minFont);
  assert.equal(r.pages.flatMap((p) => p.lines).join(''), '長'.repeat(900));
  assertFits(r);
});

test('matches the IG posts: heavy serif for Latin, bold sans for Chinese', () => {
  // index.html loads Noto Serif only at 900 and Noto Sans TC only at 700, so asking for 900
  // gives Latin 900 and Chinese 700 (nearest loaded weight, no synthetic bold).
  assert.equal(FONT_STACK, '"Noto Serif", "Noto Sans TC", sans-serif');
  assert.equal(FONT_WEIGHT, 900);
});

test('size and spacing measured from the existing posts: 56px, line height 1.2', () => {
  assert.equal(LAYOUT.maxFont, 56);
  assert.equal(LAYOUT.lineHeight, 1.2);
});

test('text block is centred on the template white box (x 97–983, y 109–994)', () => {
  assert.equal(LAYOUT.centerX, 540);
  assert.equal(LAYOUT.centerY, 551.5);
});

// Ink-based centring: whatever the glyph shapes, the drawn ink's bounding box is centred.
const inkBox = (metrics, pos) => ({
  left: Math.min(...metrics.map((m, i) => pos[i].x - m.left)),
  right: Math.max(...metrics.map((m, i) => pos[i].x + m.right)),
  top: Math.min(...metrics.map((m, i) => pos[i].y - m.ascent)),
  bottom: Math.max(...metrics.map((m, i) => pos[i].y + m.descent)),
});

test('one line with lopsided ink (trailing 。) is centred by its ink, not its advance box', () => {
  const metrics = [{ left: 100, right: 160, ascent: 40, descent: 8 }];
  const pos = placeLines(metrics, 66, 540, 551.5);
  const b = inkBox(metrics, pos);
  assert.equal((b.left + b.right) / 2, 540);
  assert.equal((b.top + b.bottom) / 2, 551.5);
});

test('several lines: the whole ink block is centred both ways, lines spaced by line height', () => {
  const metrics = [
    { left: 200, right: 200, ascent: 40, descent: 6 },
    { left: 120, right: 140, ascent: 38, descent: 12 },
    { left: 60, right: 60, ascent: 30, descent: 2 },
  ];
  const pos = placeLines(metrics, 66, 540, 551.5);
  assert.equal(pos[1].y - pos[0].y, 66);
  assert.equal(pos[2].y - pos[1].y, 66);
  const b = inkBox(metrics, pos);
  assert.equal((b.top + b.bottom) / 2, 551.5);
  for (const [i, m] of metrics.entries()) assert.equal(pos[i].x + (m.right - m.left) / 2, 540);
});

test('a one-liner too wide for 70px shrinks only as far as it still fits on one line', () => {
  const r = layoutPages('我'.repeat(12), measure); // 12em: 70→760/12 = 62px fits one line
  assert.equal(r.pages[0].fontSize, 62);
  assert.deepEqual(r.pages[0].lines, ['我'.repeat(12)]);
});

test('text that needs more than one line uses the normal size (max 56px)', () => {
  assert.equal(layoutPages('我'.repeat(16), measure).pages[0].fontSize, 56);
  assert.equal(layoutPages('我謹代表陽交附中，\n向竹北高中開戰', measure).pages[0].fontSize, 56);
});

// IG's grid shows posts as 3:4 tiles; a square image gets its sides cut and the card looks too big.
// The account's older posts are portrait with beige above and below. The IG publishing API only
// accepts aspect ratios from 4:5 to 1.91:1, so 4:5 (1080×1350) is the tallest we can post.
test('pages are 4:5 portrait with the square template centred on template-coloured padding', () => {
  const f = pageFrame();
  assert.equal(f.width, 1080);
  assert.equal(f.height, 1350);
  assert.ok(f.width / f.height >= 0.8, 'IG API rejects anything taller than 4:5');
  assert.equal(f.templateY, 135);
  assert.equal(f.templateY * 2 + LAYOUT.size, f.height);
  assert.equal(f.background, '#f1efeb'); // the template's edge colour
  assert.equal(f.textCenterY, LAYOUT.centerY + 135);
});

// Submissions use a space as a pause ("下學期上家政課有福了 除了…"); the account's posts break the
// line there instead of carrying the next character up onto the line.
test('when a line overflows, it breaks at the last space instead of mid-phrase', () => {
  const r = layoutPages('一二三四五六七八九 十十十十十十十十十十', measure);
  assert.equal(r.pages[0].fontSize, 56);
  assert.deepEqual(r.pages[0].lines, ['一二三四五六七八九', '十十十十十十十十十十']);
});

test('a space very early in the line does not leave a lonely first word', () => {
  const r = layoutPages('好 ' + '一'.repeat(30), measure);
  assert.ok(r.pages[0].lines[0].startsWith('好 一'), r.pages[0].lines[0]);
  assertFits(r);
});

// Line breaking learned from the account's own posts (edited by hand by the account owner):
// whole clauses per line, never inside a word, lines reasonably even.
const words = new Intl.Segmenter('zh-Hant', { granularity: 'word' });
const wordBoundaries = (text) => {
  const b = new Set([0]);
  let i = 0;
  for (const { segment } of words.segment(text)) { i += segment.length; b.add(i); }
  return b;
};
const assertNoWordSplit = (text, lines) => {
  const ok = wordBoundaries(text);
  let i = 0;
  for (const line of lines.slice(0, -1)) {
    i = text.indexOf(line, i) + line.length;
    while (/\s/.test(text[i] ?? '')) i++;
    assert.ok(ok.has(i) || ok.has(i - 1) && /\s/.test(text[i - 1]), `line break inside a word after: ${line}`);
  }
};

test('lines go up to the width the account uses for long posts (760px)', () => {
  assert.equal(LAYOUT.maxWidth, 760);
});

test('no punctuation: breaks between words, with even lines', () => {
  const text = '班上比較特殊的同學上課一直發言有點繃不住怎麼辦';
  const r = layoutPages(text, measure);
  assert.deepEqual(r.pages[0].lines, ['班上比較特殊的同學上課', '一直發言有點繃不住怎麼辦']);
});

test('clauses stay whole: short ones share a line, each line ends at punctuation', () => {
  const r = layoutPages('想起來了，我全都想起來了，我根本不是學測電神，我不是分科戰士，我不是追逐繁星的孩子', measure);
  assert.deepEqual(r.pages[0].lines, ['想起來了，我全都想起來了，', '我根本不是學測電神，', '我不是分科戰士，', '我不是追逐繁星的孩子']);
});

test('a list separated by 、 breaks after the 、', () => {
  const r = layoutPages('新竹高中、建功高中、新竹女中、六家高中、竹東高中、成功國中、東興國中、勝利國中選戰', measure);
  assert.deepEqual(r.pages[0].lines, ['新竹高中、建功高中、', '新竹女中、六家高中、', '竹東高中、成功國中、', '東興國中、勝利國中選戰']);
});

test('a clause too long for one line is split between words, never inside one', () => {
  const texts = [
    '同學明白自己再也沒有任何機會阻止生涯課的誕生了，張○敏的魔音如同核爆一般在竹北發起邪惡的光芒，學生們的耐心在拖堂中灰飛煙滅',
    '今日莊嚴宣誓國立陽明交通大學附屬高級中學向新竹高中、建功高中宣戰',
  ];
  for (const text of texts) {
    const r = layoutPages(text, measure);
    assertFits(r);
    assertNoWordSplit(text, r.pages.flatMap((p) => p.lines));
  }
});

// The editor can pin a font size per post (A− / A+); null means automatic.
test('a chosen font size is used instead of the automatic one', () => {
  const r = layoutPages('Hiu 三小啦', measure, LAYOUT, { fontSize: 40 });
  assert.equal(r.pages[0].fontSize, 40);
  assert.equal(r.shrunk, false);
  const long = layoutPages('我'.repeat(30), measure, LAYOUT, { fontSize: 64 });
  assert.equal(long.pages[0].fontSize, 64);
  assertFits(long);
});

test('a chosen size too big for the box shrinks until it fits and says so', () => {
  const r = layoutPages('我'.repeat(200), measure, LAYOUT, { fontSize: 80 });
  assert.equal(r.pages.length, 1);
  assert.ok(r.pages[0].fontSize < 80);
  assert.equal(r.shrunk, true);
  assertFits(r);
});

test('automatic size is unchanged when no size is chosen', () => {
  assert.equal(layoutPages('Hiu 三小啦', measure, LAYOUT, { fontSize: null }).pages[0].fontSize, 70);
  assert.equal(layoutPages('Hiu 三小啦', measure).shrunk, false);
});

test('balancing never splits a clause that fits on a line', () => {
  // 13 characters fit a 760px line at 56px; evening out the long clause after it must not
  // narrow this one.
  const text = '在生涯課鐘聲響完四十秒內，' + '同學明白自己再也沒有任何機會阻止生涯課的誕生了';
  const lines = layoutPages(text, measure).pages.flatMap((p) => p.lines);
  assert.equal(lines[0], '在生涯課鐘聲響完四十秒內，', lines.join(' / '));
});

test('a line never starts with a particle like 的 / 了', () => {
  const r = layoutPages('我不是追逐繁星的孩子我是炮灰', measure);
  for (const { line } of allLines(r)) assert.ok(!/^[的了嗎呢吧啊啦]/.test(line), line);
});

test('the space between a word and the next clause is kept', () => {
  const lines = layoutPages('下學期上家政課有福了 除了狗屎換裝狗屎菜單外還有muse 🙌🙌', measure).pages[0].lines;
  assert.ok(lines.some((l) => l.includes('muse 🙌🙌')), lines.join(' / '));
});

test('a long clause is not broken right after 的 (it belongs with the next word)', () => {
  const lines = layoutPages('我不是追逐繁星的孩子我是炮灰', measure).pages[0].lines;
  assert.deepEqual(lines, ['我不是追逐繁星的孩子', '我是炮灰']);
});

test('a long clause prefers a break before a joining word like 還有 / 但是', () => {
  const lines = layoutPages('除了狗屎換裝狗屎菜單外還有好吃的', measure).pages[0].lines;
  assert.deepEqual(lines, ['除了狗屎換裝狗屎菜單外', '還有好吃的']);
});

test('a clause may end on a short line, so the list after it still pairs up', () => {
  const lines = layoutPages('今日莊嚴宣誓國立陽明交通大學附屬高級中學向新竹高中、建功高中、新竹女中、六家高中、竹東高中、成功國中', measure).pages[0].lines;
  assert.ok(lines.includes('新竹女中、六家高中、'), lines.join(' / '));
  assert.ok(lines.includes('竹東高中、成功國中'), lines.join(' / '));
});
