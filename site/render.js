import { IMAGE_MIME, IMAGE_QUALITY } from './logic.js';

// Lays out submission text on the CPSH_1992 template and draws it to JPEG.
// layoutPages and helpers are pure (tested in Node); loadAssets/drawPage/renderImages need a browser.

export const LAYOUT = {
  size: 1080,
  maxWidth: 760,     // the widest lines in the account's long posts
  top: 312,          // text box 480px tall, centred on the white box
  bottom: 792,
  centerX: 540,      // centre of the template's white box (x 97–983, y 109–994)
  centerY: 551.5,
  maxFont: 56,       // measured from the account's existing posts
  oneLineMaxFont: 70, // short one-liners are bigger in those posts (measured)
  minPageFont: 44,  // below this a single page gets hard to read on a phone: use more pages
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

const CLOSING = /^[，。、！？；：」』）)\]】》〉”’!?,.…~～]/;
const OPENING = /^[「『（(\[【《〈“‘]+$/;
// Single-character particles belong to the word before: a line never starts with 的 / 了 / 嗎 ….
const PARTICLE = /^[的了嗎呢吧啊啦喔囉耶]$/;
// Masking characters in names (張○敏) join the characters on both sides.
const MASK = /^[○●◯〇◎□■＊*×✕Ｘ]+$/u;
// A clause ends after pause punctuation (optionally followed by closing quotes) or a space.
const CLAUSE_END = /(?:[，。、！？；：,.!?;:…~～][」』）)\]】》〉”’]*|\s)\s*$/u;
const SENTENCE_END = /[，。、！？；：,.!?;:…~～][」』）)\]】》〉”’]*\s*$/u;
const graphemeSeg = new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' });
const wordSeg = new Intl.Segmenter('zh-Hant', { granularity: 'word' });
const graphemes = (s) => Array.from(graphemeSeg.segment(s), (x) => x.segment);

/**
 * Words (dictionary-based for Chinese), never to be split across lines. Spaces and closing
 * punctuation stick to the word before, opening punctuation to the word after.
 */
export function wordUnits(text) {
  const units = [];
  let open = '';
  let glueNext = false;
  for (const { segment } of wordSeg.segment(text)) {
    const last = units.length - 1;
    const mask = MASK.test(segment);
    if (!open && last >= 0 && (glueNext || mask || /^\s+$/.test(segment) || CLOSING.test(segment) || (PARTICLE.test(segment) && !/\s$/.test(units[last])))) {
      units[last] += segment;
      glueNext = mask;
    } else if (OPENING.test(segment)) {
      open += segment;
    } else {
      units.push(open + segment);
      open = '';
      glueNext = mask;
    }
  }
  if (open) units.push(open);
  return units;
}

const CJK = /^\p{Script=Han}$/u;
/** True when the last character before a break and the first after it make one word (出|現在). */
function splitsWord(before, after) {
  const a = Array.from(before.trimEnd()).pop() ?? '';
  const b = Array.from(after)[0] ?? '';
  if (!CJK.test(a) || !CJK.test(b)) return false;
  return Array.from(wordSeg.segment(a + b)).length === 1;
}

function clausesOf(units) {
  const out = [];
  let cur = [];
  for (const u of units) {
    cur.push(u);
    if (CLAUSE_END.test(u)) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Word-by-word fill of `units` at width `w` (graphemes only for a word wider than a line). */
function wrapWords(units, w, measure) {
  const lines = [];
  let cur = '';
  const fits = (s) => measure(s.trimEnd()) <= w;
  const flush = () => {
    lines.push(cur.trimEnd());
    cur = '';
  };
  const placeGrapheme = (g) => {
    if (cur === '' || fits(cur + g)) {
      cur += g;
    } else if (CLOSING.test(g)) {
      // Never start a line with closing punctuation: carry the previous grapheme down with it.
      const gs = graphemes(cur.trimEnd());
      const carry = gs.pop();
      cur = gs.join('');
      flush();
      cur = carry + g;
    } else {
      flush();
      cur = g.trimStart();
    }
  };
  for (const u of units) {
    if (fits(cur + u)) {
      cur += u;
      continue;
    }
    if (cur !== '') flush();
    if (fits(u)) cur = u;
    else for (const g of graphemes(u)) placeGrapheme(g);
  }
  lines.push(cur); // the last line keeps a trailing space: the next clause may join it
  return lines;
}

// Words that start a new thought: a good place for a line to begin.
const JOINERS = new Set(['還有', '除了', '但是', '可是', '不過', '因為', '所以', '然後', '而且', '結果', '如果',
  '就是', '只是', '或是', '還是', '甚至', '其實', '一直', '有點', '雖然', '然而', '於是', '接著', '我是', '他是', '她是',
  '向', '在', '對', '跟', '和', '把', '被', '從', '給']);
// A line ending in 的 / 之 / 地 cuts a modifier off from the word it describes.
const CLINGS = /[的之地]\s*$/;

/**
 * A clause that needs several lines, split between words into the fewest lines, choosing
 * among those the most even split, avoiding breaks after 的 and preferring breaks before
 * joining words (還有, 但是 …).
 */
function wrapClauseNaturally(units, w, measure) {
  const greedy = wrapWords(units, w, measure);
  const n = units.length;
  const L = greedy.length;
  // Only a clause of a few lines needs this; a wall of text (hundreds of words) is filled greedily.
  if (L < 2 || L > 4 || n > 120 || units.some((u) => measure(u.trimEnd()) > w)) return greedy;
  const width = (i, j) => measure(units.slice(i, j).join('').trimEnd());
  const lineCost = (i, j) => {
    const wd = width(i, j);
    if (wd > w) return Infinity;
    // The clause's last line may be short: the next clause can fill it up.
    let c = ((w - wd) / w) ** 2 * (j === n ? 0.5 : 1);
    if (j < n && CLINGS.test(units[j - 1])) c += 0.3;
    if (j < n && JOINERS.has(units[j].trim())) c -= 0.2;
    // The dictionary sometimes splits a word (出現在 → 出|現在): don't break inside it.
    if (j < n && splitsWord(units[j - 1], units[j])) c += 0.4;
    // A lone character starting a line was usually cut from the word before (41秒|內).
    if (j < n && CJK.test(units[j].trim()) && !JOINERS.has(units[j].trim())) c += 0.15;
    return c;
  };
  // best[k][i]: cheapest way to put units[0..i) on k lines; from[k][i]: where line k starts.
  const best = Array.from({ length: L + 1 }, () => new Array(n + 1).fill(Infinity));
  const from = Array.from({ length: L + 1 }, () => new Array(n + 1).fill(-1));
  best[0][0] = 0;
  for (let k = 1; k <= L; k++) {
    for (let j = 1; j <= n; j++) {
      // Walk the line's start back from j only while the line still fits.
      for (let i = j - 1; i >= k - 1; i--) {
        const lc = lineCost(i, j);
        if (lc === Infinity) break;
        if (best[k - 1][i] === Infinity) continue;
        const c = best[k - 1][i] + lc;
        if (c < best[k][j]) {
          best[k][j] = c;
          from[k][j] = i;
        }
      }
    }
  }
  if (best[L][n] === Infinity) return greedy;
  const lines = [];
  for (let k = L, j = n; k > 0; j = from[k][j], k--) lines.unshift(units.slice(from[k][j], j).join(''));
  return lines.map((l, i) => (i < lines.length - 1 ? l.trimEnd() : l));
}

/**
 * Breaks one paragraph the way the account's posts do: whole clauses per line (short ones may
 * share a line), a clause too long for one line split evenly between words, never inside a word.
 * @param {string} text one paragraph (no newlines)
 * @param {number} maxWidth
 * @param {(s: string) => number} measure width at the current font size
 * @returns {string[]}
 */
export function wrapParagraph(text, maxWidth, measure) {
  const stub = maxWidth * 0.15; // a line part shorter than this (~2 characters) isn't left alone
  const fits = (s) => measure(s.trimEnd()) <= maxWidth;
  const lines = [];
  let cur = '';
  for (const clause of clausesOf(wordUnits(text))) {
    const s = clause.join('');
    if (fits(cur + s)) {
      cur += s;
      continue;
    }
    if (cur !== '' && measure(cur.trimEnd()) >= stub) {
      lines.push(cur.trimEnd());
      cur = '';
    }
    if (cur === '' && fits(s)) {
      cur = s;
      continue;
    }
    // Too long for one line (or continuing a short stub): split between words.
    const parts = wrapClauseNaturally(cur === '' ? clause : [cur, ...clause], maxWidth, measure);
    lines.push(...parts.slice(0, -1));
    cur = parts[parts.length - 1];
  }
  if (cur !== '' || lines.length === 0) lines.push(cur.trimEnd());
  return lines;
}

/**
 * @param {string} text
 * @param {(s: string, fontSize: number) => number} measure
 * @returns {{pages: Array<{fontSize: number, lines: string[]}>, tooLong: boolean}}
 */
export function layoutPages(text, rawMeasure, opts = LAYOUT, { fontSize = null } = {}) {
  const paragraphs = text.replace(/\r\n?/g, '\n').trim().split('\n');
  const boxH = opts.bottom - opts.top;
  // Measuring is the slow part in a browser: each piece of text is measured once per size,
  // and each size is wrapped once.
  const widths = new Map();
  const measure = (s, f) => {
    const k = `${f}|${s}`;
    let w = widths.get(k);
    if (w === undefined) widths.set(k, (w = rawMeasure(s, f)));
    return w;
  };
  const wrapped = new Map();
  const wrapAll = (f) => {
    if (!wrapped.has(f)) {
      wrapped.set(f, paragraphs.map((p) => (p.trim() === '' ? [''] : wrapParagraph(p, opts.maxWidth, (s) => measure(s, f)))));
    }
    return wrapped.get(f);
  };
  const perPageAt = (f) => Math.max(1, Math.floor(boxH / (f * opts.lineHeight)));
  // Text width scales with the font size, so one measurement per paragraph gives a quick lower
  // bound on the lines needed at any size: sizes that can't fit one page are skipped unwrapped.
  const natural = paragraphs.map((p) => measure(p.trim(), opts.maxFont));
  const widthAt = (i, f) => (natural[i] * f) / opts.maxFont;
  const minLines = (f) => natural.reduce((n, _, i) => n + Math.max(1, Math.ceil((widthAt(i, f) * 0.97) / opts.maxWidth)), 0);
  const onePage = (f) => {
    if (minLines(f) > perPageAt(f)) return null;
    const lines = wrapAll(f).flat();
    return lines.length <= perPageAt(f) ? [{ fontSize: f, lines }] : null;
  };
  const result = (pages) => ({
    pages, tooLong: false, shrunk: Boolean(fontSize) && pages[0].fontSize !== fontSize,
  });
  const fitsCarousel = (f) => {
    const pages = paginate(wrapAll(f), perPageAt(f), f);
    return pages.length <= opts.maxPages ? pages : null;
  };

  if (fontSize) {
    // A size chosen in the editor is kept: one page if it fits, else more pages at that size,
    // shrinking only if even 10 pages aren't enough.
    const single = onePage(fontSize);
    if (single) return result(single);
    for (let f = fontSize; f >= opts.minFont; f -= opts.step) {
      const pages = fitsCarousel(f);
      if (pages) return result(pages);
    }
  } else {
    // A short one-liner gets the bigger size, shrinking only while it still fits on one line.
    const single = paragraphs.length === 1 ? paragraphs[0].trim() : null;
    if (single) {
      for (let f = opts.oneLineMaxFont; f > opts.maxFont; f -= opts.step) {
        if (widthAt(0, f) * 0.97 > opts.maxWidth) continue; // clearly too wide at this size
        if (measure(single, f) <= opts.maxWidth) return result([{ fontSize: f, lines: [single] }]);
      }
    }
    // One page, shrinking down to a size still readable on a phone…
    for (let f = opts.maxFont; f >= opts.minPageFont; f -= opts.step) {
      const page = onePage(f);
      if (page) return result(page);
    }
    // …past that, several pages at the normal size (smaller only if 10 pages aren't enough).
    for (let f = opts.maxFont; f >= opts.minFont; f -= opts.step) {
      const pages = fitsCarousel(f);
      if (pages) return result(pages);
    }
  }
  const f = opts.minFont;
  const pages = paginate(wrapAll(f), perPageAt(f), f);
  return { pages: pages.slice(0, opts.maxPages), tooLong: true, shrunk: Boolean(fontSize) };
}

/**
 * Splits wrapped paragraphs into pages of at most `perPage` lines, as few pages as possible
 * with the lines spread evenly over them. A paragraph that fits on one page is not split
 * across two when it can be avoided.
 */
function paginate(paras, perPage, f) {
  const total = paras.reduce((n, p) => n + p.length, 0);
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const base = Math.floor(total / pageCount);
  const extra = total % pageCount;
  for (let slack = 0; ; slack++) {
    const cap = (i) => Math.min(perPage, base + (i < extra ? 1 : 0) + slack);
    const pages = [];
    let page = []; // { line, end }: `end` = the line finishes a sentence or paragraph
    const flush = () => {
      while (page.length && page[page.length - 1].line === '') page.pop();
      if (page.length) pages.push({ fontSize: f, lines: page.map((x) => x.line) });
      page = [];
    };
    // A full page ends at the end of a sentence: up to 3 lines move on to the next page.
    const flushAtSentenceEnd = () => {
      let k = page.length;
      while (k > 0 && !page[k - 1].end && page.length - k < 3) k--;
      if (k === 0 || !page[k - 1].end) return flush();
      const carry = page.splice(k);
      flush();
      page = carry;
    };
    for (const para of paras) {
      // Start a short paragraph on a new page rather than splitting it.
      if (page.length && para.length <= cap(pages.length) && page.length + para.length > cap(pages.length)) flush();
      for (const [i, line] of para.entries()) {
        if (page.length === 0 && line === '') continue;
        page.push({ line, end: i === para.length - 1 || SENTENCE_END.test(line) });
        if (page.length >= cap(pages.length)) flushAtSentenceEnd();
      }
    }
    flush();
    if (pages.length <= pageCount || base + slack >= perPage) return pages;
  }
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

/**
 * Renders every page of `text` to JPEG blobs (Instagram accepts JPEG only).
 * `fontSize` is the size chosen in the editor (null = automatic).
 */
export function renderImages(text, options = {}) {
  // One post at a time on one shared canvas: a phone stays responsive between posts and never
  // holds dozens of 1080×1350 canvases at once (that crashed the page). The queue moves on as
  // soon as a post is drawn; its JPEGs encode in the background.
  const drawn = renderQueue.then(() => drawNow(text, options));
  renderQueue = drawn.catch(() => {});
  return drawn.then(async ({ blobs, ...rest }) => ({ ...rest, blobs: await Promise.all(blobs) }));
}
let renderQueue = Promise.resolve();
// A new task, so whatever is waiting (taps, scrolling, other work) runs first. setTimeout would
// be throttled to 1s in background pages.
const yieldToPage = () => new Promise((r) => {
  const c = new MessageChannel();
  c.port1.onmessage = () => r();
  c.port2.postMessage(0);
});
let sharedCanvas;

async function drawNow(text, { fontSize = null } = {}) {
  const { template } = await loadAssets(text);
  await yieldToPage(); // let taps and scrolling through first
  const frame = pageFrame();
  if (!sharedCanvas) {
    sharedCanvas = document.createElement('canvas');
    sharedCanvas.width = frame.width;
    sharedCanvas.height = frame.height;
  }
  const canvas = sharedCanvas;
  const ctx = canvas.getContext('2d');
  const { pages, tooLong, shrunk } = layoutPages(text, canvasMeasure(ctx), LAYOUT, { fontSize });
  // toBlob copies the canvas when called, so the next page can be drawn right away.
  const blobs = pages.map((page) => {
    drawPage(ctx, template, page);
    return new Promise((resolve, reject) => canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('圖片產生失敗'))), IMAGE_MIME, IMAGE_QUALITY));
  });
  return { blobs, tooLong, shrunk, pageCount: pages.length, usedFontSize: pages[0]?.fontSize ?? null };
}
