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
  const r = layoutPages('我'.repeat(10), measure); // 10em: 70→640/10 = 64px fits one line
  assert.equal(r.pages[0].fontSize, 64);
  assert.deepEqual(r.pages[0].lines, ['我'.repeat(10)]);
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
