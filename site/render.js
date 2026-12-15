import { IMAGE_MIME, IMAGE_QUALITY } from './logic.js';

// Lays out submission text on the CPSH_1992 template and draws it to JPEG.
// layoutPages and helpers are pure (tested in Node); loadAssets/drawPage/renderImages need a browser.

export const LAYOUT = {
  size: 1080,
  maxWidth: 640,
  top: 312,          // text box 480px tall, centred on the white box
  bottom: 792,
  centerX: 540,      // centre of the template's white box (x 97–983, y 109–994)
  centerY: 551.5,
  maxFont: 56,       // measured from the account's existing posts
  oneLineMaxFont: 70, // short one-liners are bigger in those posts (measured)
  minFont: 24,
  step: 2,
  lineHeight: 1.2,
  color: '#111',
  maxPages: 10,
  pageHeight: 1350,     // 4:5 portrait, the tallest ratio the IG publishing API accepts
  background: '#f1efeb', // the template's edge colour, used for the padding above and below
};

/** Page geometry: the square template centred vertically on a 4:5 page. */
export function pageFrame(opts = LAYOUT) {
  const templateY = (opts.pageHeight - opts.size) / 2;
  return {
    width: opts.size,
    height: opts.pageHeight,
    templateY,
    background: opts.background,
    textCenterY: opts.centerY + templateY,
  };
}

// Matches the account's posts (IG story text): heavy serif Latin, bold sans Chinese.
// index.html loads Noto Serif only at 900 and Noto Sans TC only at 700; requesting 900
// therefore draws Latin at 900 and Chinese at 700 (nearest loaded weight, no fake bold).
export const FONT_STACK = '"Noto Serif", "Noto Sans TC", sans-serif';
export const FONT_WEIGHT = 900;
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
    // Prefer breaking at the last space inside the line (a pause in the submission), as long as
    // that doesn't leave a short first part on its own.
    const sp = cur.search(/\s\S+$/u);
    if (sp > 0) {
      const head = cur.slice(0, sp).trimEnd();
      const tail = cur.slice(sp).trimStart();
      if (measure(head) >= maxWidth * 0.4 && measure(tail + unit) <= maxWidth) {
        lines.push(head);
        cur = tail + unit;
        return;
      }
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

  // A short one-liner gets the bigger size, shrinking only while it still fits on one line.
  const single = paragraphs.length === 1 ? paragraphs[0].trim() : null;
  if (single) {
    for (let f = opts.oneLineMaxFont; f > opts.maxFont; f -= opts.step) {
      if (measure(single, f) <= opts.maxWidth) return { pages: [{ fontSize: f, lines: [single] }], tooLong: false };
    }
  }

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

const fontFor = (size) => `${FONT_WEIGHT} ${size}px ${FONT_STACK}`;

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
    document.fonts.load('900 56px "Noto Serif"', sample || 'A'),
    document.fonts.load('700 56px "Noto Sans TC"', sample || '中'),
  ]).then(([assets]) => assets);
}

/**
 * Positions lines so the drawn ink (not the font's advance boxes) is centred on (cx, cy).
 * metrics[i] = {left, right, ascent, descent}: ink extents from the draw point
 * (canvas actualBoundingBox* with textAlign 'left', textBaseline 'alphabetic').
 * Returns the draw point {x, y} for each line; baselines are `lh` apart.
 */
export function placeLines(metrics, lh, cx, cy) {
  const inked = metrics.map((m, i) => ({ m, i })).filter(({ m }) => m.ascent + m.descent > 0);
  const rows = inked.length ? inked : metrics.map((m, i) => ({ m, i }));
  const top = Math.min(...rows.map(({ m, i }) => i * lh - m.ascent));
  const bottom = Math.max(...rows.map(({ m, i }) => i * lh + m.descent));
  const base = cy - (top + bottom) / 2;
  return metrics.map((m, i) => ({ x: cx - (m.right - m.left) / 2, y: base + i * lh }));
}

/** Draws one page (template + text whose ink is centred on the white box) onto a 1080×1350 context. */
export function drawPage(ctx, template, page, opts = LAYOUT) {
  const frame = pageFrame(opts);
  ctx.fillStyle = frame.background;
  ctx.fillRect(0, 0, frame.width, frame.height);
  ctx.drawImage(template, 0, frame.templateY, opts.size, opts.size);
  ctx.fillStyle = opts.color;
  ctx.font = fontFor(page.fontSize);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const metrics = page.lines.map((line) => {
    const t = ctx.measureText(line);
    return { left: t.actualBoundingBoxLeft, right: t.actualBoundingBoxRight, ascent: t.actualBoundingBoxAscent, descent: t.actualBoundingBoxDescent };
  });
  const pos = placeLines(metrics, page.fontSize * opts.lineHeight, opts.centerX, frame.textCenterY);
  page.lines.forEach((line, i) => ctx.fillText(line, pos[i].x, pos[i].y));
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
  const frame = pageFrame();
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext('2d');
  const { pages, tooLong } = layoutPages(text, canvasMeasure(ctx));
  const blobs = [];
  for (const page of pages) {
    drawPage(ctx, template, page);
    blobs.push(await new Promise((r) => canvas.toBlob(r, IMAGE_MIME, IMAGE_QUALITY)));
  }
  return { blobs, tooLong, pageCount: pages.length };
}
