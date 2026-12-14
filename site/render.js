import { IMAGE_MIME, IMAGE_QUALITY } from './logic.js';

// Lays out submission text on the CPSH_1992 template and draws it to PNG.
// layoutPages and helpers are pure (tested in Node); loadAssets/drawPage/renderImages need a browser.

export const LAYOUT = {
  size: 1080,
  maxWidth: 700,
  top: 250,
  bottom: 930,
  maxFont: 64,
  minFont: 30,
  step: 2,
  lineHeight: 1.5,
  color: '#111',
  maxPages: 10,
};

// IG "Poster"-style look: heavy serif. Gravitas One has Latin only; Noto Serif TC (900) covers Chinese.
export const FONT_STACK = '"Gravitas One", "Noto Serif TC", serif';
export const TEMPLATE_URL = new URL('./assets/template.png', import.meta.url).href;

const CLOSING = /^[，。、！？；：」』）)!?,.…]/;
const WORDISH = /^[A-Za-z0-9'’\-_.:/@#%&?=+~]$/;
const segmenter = new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' });
const graphemes = (s) => Array.from(segmenter.segment(s), (x) => x.segment);

/** Graphemes, with runs of Latin word characters kept together and spaces attached to the unit before. */
export function segmentUnits(text) {
  const units = [];
  for (const g of graphemes(text)) {
    const last = units[units.length - 1];
    if (last !== undefined && /^\s+$/.test(g)) {
      units[units.length - 1] = last + g;
    } else if (last !== undefined && WORDISH.test(g) && /[A-Za-z0-9'’\-_.:/@#%&?=+~]$/.test(last)) {
      units[units.length - 1] = last + g;
    } else {
      units.push(g);
    }
  }
  return units;
}

/**
 * @param {string} text one paragraph (no newlines)
 * @param {number} maxWidth
 * @param {(s: string) => number} measure width at the current font size
 * @returns {string[]}
 */
export function wrapParagraph(text, maxWidth, measure) {
  const lines = [];
  let cur = '';
  const place = (unit) => {
    if (measure(cur + unit) <= maxWidth || cur === '') {
      cur += unit;
      return;
    }
    if (CLOSING.test(unit)) {
      // Never start a line with closing punctuation: carry the previous grapheme down with it.
      const gs = graphemes(cur);
      const carry = gs.pop();
      lines.push(gs.join('').trimEnd());
      cur = carry + unit;
      return;
    }
    lines.push(cur.trimEnd());
    cur = unit.trimStart();
  };
  for (const unit of segmentUnits(text)) {
    if (measure(unit.trimEnd()) > maxWidth) {
      for (const g of graphemes(unit)) place(g);
    } else {
      place(unit);
    }
  }
  lines.push(cur.trimEnd());
  return lines;
}

/**
 * @param {string} text
 * @param {(s: string, fontSize: number) => number} measure
 * @returns {{pages: Array<{fontSize: number, lines: string[]}>, tooLong: boolean}}
 */
export function layoutPages(text, measure, opts = LAYOUT) {
  const paragraphs = text.replace(/\r\n?/g, '\n').trim().split('\n');
  const boxH = opts.bottom - opts.top;
  const wrapAll = (f) =>
    paragraphs.map((p) => (p.trim() === '' ? [''] : wrapParagraph(p, opts.maxWidth, (s) => measure(s, f))));

  for (let f = opts.maxFont; f >= opts.minFont; f -= opts.step) {
    const lines = wrapAll(f).flat();
    if (lines.length * f * opts.lineHeight <= boxH) {
      return { pages: [{ fontSize: f, lines }], tooLong: false };
    }
  }

  // Carousel at the minimum size, breaking at paragraph boundaries where possible.
  const f = opts.minFont;
  const perPage = Math.max(1, Math.floor(boxH / (f * opts.lineHeight)));
  const pages = [];
  let page = [];
  const flush = () => {
    while (page.length && page[page.length - 1] === '') page.pop();
    if (page.length) pages.push({ fontSize: f, lines: page });
    page = [];
  };
  for (const para of wrapAll(f)) {
    if (page.length && page.length + para.length > perPage) flush();
    for (const line of para) {
      if (page.length === 0 && line === '') continue;
      page.push(line);
      if (page.length === perPage) flush();
    }
  }
  flush();
  const tooLong = pages.length > opts.maxPages;
  return { pages: pages.slice(0, opts.maxPages), tooLong };
}

const fontFor = (size) => `${size}px ${FONT_STACK}`;

let assetsPromise;
/** Loads the template image and the web fonts (for the characters in `sample`). */
export function loadAssets(sample = '') {
  assetsPromise ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ template: img });
    img.onerror = () => reject(new Error('template failed to load'));
    img.src = TEMPLATE_URL;
  });
  return Promise.all([
    assetsPromise,
    document.fonts.load('64px "Gravitas One"', sample || 'A'),
    document.fonts.load('64px "Noto Serif TC"', sample || '中'),
  ]).then(([assets]) => assets);
}

/** Draws one page (template + centred text block) onto a 1080×1080 context. */
export function drawPage(ctx, template, page, opts = LAYOUT) {
  ctx.drawImage(template, 0, 0, opts.size, opts.size);
  ctx.fillStyle = opts.color;
  ctx.font = fontFor(page.fontSize);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lh = page.fontSize * opts.lineHeight;
  const blockH = page.lines.length * lh;
  let y = opts.top + (opts.bottom - opts.top - blockH) / 2 + lh / 2;
  for (const line of page.lines) {
    ctx.fillText(line, opts.size / 2, y);
    y += lh;
  }
}

function canvasMeasure(ctx) {
  return (s, size) => {
    ctx.font = fontFor(size);
    return ctx.measureText(s).width;
  };
}

/** Renders every page of `text` to JPEG blobs (Instagram accepts JPEG only). */
export async function renderImages(text) {
  const { template } = await loadAssets(text);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = LAYOUT.size;
  const ctx = canvas.getContext('2d');
  const { pages, tooLong } = layoutPages(text, canvasMeasure(ctx));
  const blobs = [];
  for (const page of pages) {
    drawPage(ctx, template, page);
    blobs.push(await new Promise((r) => canvas.toBlob(r, IMAGE_MIME, IMAGE_QUALITY)));
  }
  return { blobs, tooLong, pageCount: pages.length };
}
