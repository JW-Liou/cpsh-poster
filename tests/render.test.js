import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutPages, LAYOUT, FONT_STACK } from '../site/render.js';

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

test('short text uses the largest font on one line', () => {
  const r = layoutPages('Hiu 三小啦', measure);
  assert.equal(r.pages.length, 1);
  assert.equal(r.pages[0].fontSize, 44);
  assert.deepEqual(r.pages[0].lines, ['Hiu 三小啦']);
  assert.equal(r.tooLong, false);
});

test('explicit newlines are kept', () => {
  assert.equal(layoutPages('a\nb', measure).pages[0].lines.length, 2);
});

test('200 Chinese chars fit one page at a smaller font', () => {
  const r = layoutPages('我'.repeat(200), measure);
  assert.equal(r.pages.length, 1);
  assert.ok(r.pages[0].fontSize < 44);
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

test('one serif family for Chinese and Latin (no Gravitas One)', () => {
  assert.equal(FONT_STACK, '"Noto Serif TC", serif');
});
