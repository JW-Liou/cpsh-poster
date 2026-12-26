import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { renderImages } from './render.js';
import { renderStats, renderPublished } from './statsview.js';
import { publishStats, latestRows, groupByDay, dayBounds, dayLabel } from './stats.js';
import { flagTells, parseWords, activeWords, extendedExpiry } from './rules.js';
import { IMAGE_MIME, imagePath, textToPublish, cardActions, isMakeWebhookUrl, nextFontSize, visiblePage, cardKey, syncChildren, mergeTells } from './logic.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (id) => document.getElementById(id);

const TABS = [
  { id: 'queue', label: '待處理', match: (t) => t.status === 'new' || t.status === 'publishing' },
  { id: 'published', label: '已發布', match: (t) => t.status === 'published' },
  { id: 'skipped', label: '已略過', match: (t) => t.status === 'skipped' },
  { id: 'failed', label: '失敗', match: (t) => t.status === 'failed' },
];

const state = { session: null, tells: [], tab: 'queue', status: null, flags: new Map(), check: 'all', tempRules: [],
  history: [], historyError: null, day: null, dayError: null }; // 已發布: rows for the statistics, and the day picked
// Sub-filter of 待處理 by the free 板規 check (rules.js). Nothing is skipped automatically.
const CHECKS = [
  { id: 'all', label: '全部', match: () => true },
  { id: 'ok', label: '看起來沒問題', match: (t) => !state.flags.get(t.id)?.length },
  { id: 'flagged', label: '⚠ 疑似不符板規', match: (t) => state.flags.get(t.id)?.length > 0 },
];
const STATUS_NAME = { new: '待處理', publishing: '發布中', published: '已發布', skipped: '已略過', failed: '失敗' };
// tell id -> {key, node}: a reload keeps every card whose row did not change, open editors included.
const cards = new Map();
const previewCache = new Map(); // size|text -> Promise<{urls, pageCount, tooLong, shrunk, usedFontSize}>

// ---------- helpers ----------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c != null) node.append(c); // strings become text nodes (never HTML)
  return node;
}
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const textOf = (t) => t.edited_text ?? t.original_text;

const PREVIEW_CACHE_MAX = 60;
function preview(text, fontSize = null) {
  const key = `${fontSize ?? 'auto'}|${text}`;
  const hit = previewCache.get(key);
  if (hit) {
    previewCache.delete(key); // most recently used goes last
    previewCache.set(key, hit);
    return hit;
  }
  const job = renderImages(text, { fontSize }).then(({ blobs, tooLong, pageCount, shrunk, usedFontSize }) => ({
    urls: blobs.map((b) => URL.createObjectURL(b)), pageCount, tooLong, shrunk, usedFontSize,
  }));
  previewCache.set(key, job);
  // Free the oldest previews (editing makes a new one every few keystrokes).
  while (previewCache.size > PREVIEW_CACHE_MAX) {
    const [oldKey, old] = previewCache.entries().next().value;
    previewCache.delete(oldKey);
    old.then(({ urls }) => setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 10000), () => {});
  }
  return job;
}

// Previews are drawn only for cards on (or near) the screen: 已發布 can hold a hundred posts.
const lazyPaint = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    lazyPaint.unobserve(e.target);
    e.target.painted = true;
    e.target.paintPreview?.();
  }
}, { rootMargin: '400px 0px' });

// ---------- routing ----------
function show(view) {
  for (const v of ['login', 'queue', 'settings', 'stats']) $(`view-${v}`).hidden = v !== view;
  $('topnav').hidden = view === 'login';
  $('settingsLink').hidden = view === 'settings';
  $('statsLink').hidden = view === 'stats';
  $('queueLink').hidden = view === 'queue';
  $('fetchBtn').hidden = view !== 'queue';
}

async function route() {
  if (!state.session) return show('login');
  const view = { '#settings': 'settings', '#stats': 'stats' }[location.hash] ?? 'queue';
  show(view);
  if (view === 'settings') await loadSettings();
  else if (view === 'stats') await renderStats(sb, $('statsRoot'));
  else await loadQueue();
}

// ---------- data ----------
async function loadStatus() {
  const { data } = await sb.from('app_status').select('*').eq('id', 1).maybeSingle();
  state.status = data;
}

/** Loads the temporary rules; returns the error, if any, so the list still shows without them. */
async function loadTempRules() {
  const { data, error } = await sb.from('temp_rules').select('*').order('expires_at', { ascending: false });
  if (!error) state.tempRules = data;
  return error;
}

/** Every finished post, as light rows: the list itself only holds the latest ones. */
async function loadHistory() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('tells').select('id,status,received_at,published_at')
      .in('status', ['published', 'skipped']).order('id').range(from, from + 999);
    if (error) { state.historyError = error.message; return; } // keep the numbers we had
    rows.push(...data);
    if (data.length < 1000) break;
  }
  state.history = rows;
  state.historyError = null;
}

/** All posts published on one day, however old. */
async function loadDay(day) {
  if (!day) return [];
  const [from, to] = dayBounds(day);
  const { data, error } = await sb.from('tells').select('*').eq('status', 'published').gte('published_at', from).lt('published_at', to).limit(1000);
  if (state.day === day) state.dayError = error?.message ?? null;
  return data ?? [];
}

const RECENT_MAX = 500;
async function loadQueue() {
  // Finished posts: the latest 500. Posts still waiting for a decision: all, however old.
  const latest = () => sb.from('tells').select('*').order('received_at', { ascending: false, nullsFirst: false });
  const [recent, waiting, dayRows, tempError] = await Promise.all([
    latest().limit(RECENT_MAX),
    latest().in('status', ['new', 'publishing', 'failed']).limit(1000),
    loadDay(state.day),
    loadTempRules(),
    loadHistory(),
    loadStatus(),
  ]);
  const error = recent.error ?? waiting.error;
  if (error) {
    $('statusLine').replaceChildren(el('span', { class: 'bad' }, `讀取失敗：${error.message}`));
    return;
  }
  state.tells = mergeTells(mergeTells(recent.data, waiting.data), dayRows);
  state.more = recent.data.length === RECENT_MAX; // older 已發布／已略過 are not loaded
  renderQueue();
  if (tempError) alertInline(`臨時板規讀取失敗，這次沒有檢查：${tempError.message}`);
}

async function updateTell(id, patch) {
  const { error } = await sb.from('tells').update(patch).eq('id', id);
  if (error) throw error;
  Object.assign(state.tells.find((t) => t.id === id), patch);
}

// ---------- queue view ----------
function renderStatusLine() {
  const s = state.status;
  const parts = [`上次抓取：${s?.last_fetch_at ? fmtTime(s.last_fetch_at) : '尚未'}`];
  const line = [parts.join('')];
  if (s?.last_fetch_error) line.push(' · ', el('span', { class: 'bad' }, `抓取錯誤：${s.last_fetch_error}`));
  $('statusLine').replaceChildren(...line);
}

function renderTabs() {
  $('tabs').replaceChildren(...TABS.map((tab) => {
    const list = state.tells.filter(tab.match);
    const flagged = tab.id === 'queue' ? list.filter(CHECKS[2].match).length : 0;
    return el('button', {
      type: 'button', role: 'tab', 'aria-selected': String(tab.id === state.tab),
      onclick: () => { state.tab = tab.id; renderQueue(); },
    }, `${tab.label} ${tabCount(tab, list)}`, flagged ? el('span', { class: 'warn-count' }, ` ⚠${flagged}`) : null);
  }));
}

/** 已發布 and 已略過 are counted over all posts, not just the loaded ones. */
function tabCount(tab, list) {
  if (!['published', 'skipped'].includes(tab.id)) return list.length;
  if (state.history.length) return latestRows(state.history, state.tells).filter(tab.match).length;
  return `${list.length}${state.more ? '+' : ''}`;
}

/** Show only one day's posts (null = all days). */
async function pickDay(day) {
  state.day = day;
  state.dayError = null;
  renderQueue();
  $('grid').querySelector('.day-head')?.scrollIntoView({ block: 'start' });
  if (!day) return;
  const rows = await loadDay(day);
  if (state.day !== day) return; // another day was picked meanwhile
  state.tells = mergeTells(state.tells, rows);
  renderQueue();
}

const heads = new Map(); // day -> {key, node}, kept like the cards so a redraw does not lose the focus
/** 已發布 under date headings; the cards themselves are made by `node`. */
function publishedNodes(list, stats, node) {
  let groups = groupByDay(list);
  if (state.day) {
    groups = groups.filter((g) => g.day === state.day);
    if (!groups.length) groups = [{ day: state.day, tells: [] }];
  }
  return groups.flatMap(({ day, tells }) => {
    const n = stats.days.find((d) => d.day === day)?.n ?? tells.length;
    const missing = n > tells.length;
    const key = JSON.stringify([day, n, tells.length, state.day, state.dayError]);
    let head = heads.get(day);
    if (head?.key !== key) {
      head = { key, node: el('h3', { class: 'day-head' },
        `${day ? dayLabel(day) : '日期不明'} ${n} 篇`,
        missing ? el('span', { class: 'hint' }, state.day ? (state.dayError ? '' : '讀取中…') : `這裡先列出 ${tells.length} 篇`) : null,
        state.day && state.dayError ? el('span', { class: 'bad' }, `讀取失敗：${state.dayError}`) : null,
        state.day ? el('button', { type: 'button', class: 'ghost', onclick: () => pickDay(null) }, '看全部日期')
          : missing ? el('button', { type: 'button', class: 'ghost', onclick: () => pickDay(day) }, '看這天全部') : null) };
      heads.set(day, head);
    }
    return [head.node, ...tells.map(node)];
  });
}

function renderChecks(list) {
  const box = $('checks');
  box.hidden = state.tab !== 'queue';
  if (box.hidden) return;
  box.replaceChildren(...CHECKS.map((c) => el('button', {
    type: 'button', class: c.id === 'flagged' ? 'flag-chip' : '', 'aria-pressed': String(c.id === state.check),
    onclick: () => { state.check = c.id; renderQueue(); },
  }, `${c.label} ${list.filter(c.match).length}`)));
}

function renderQueue() {
  renderStatusLine();
  state.flags = flagTells(state.tells, activeWords(state.tempRules));
  renderTabs();
  const tab = TABS.find((t) => t.id === state.tab);
  let list = state.tells.filter(tab.match);
  renderChecks(list);
  if (tab.id === 'queue') list = list.filter(CHECKS.find((c) => c.id === state.check).match);
  $('empty').hidden = list.length > 0;
  const now = Date.now();
  const cardNode = (t) => {
    const flags = t.status === 'published' ? [] : state.flags.get(t.id) ?? []; // 已略過 and 失敗 can still be published
    const key = cardKey(t, now) + JSON.stringify(flags);
    let c = cards.get(t.id);
    if (!c || c.key !== key) {
      c = { key, node: card(t, flags) };
      cards.set(t.id, c);
    }
    return c.node;
  };
  const published = tab.id === 'published';
  const stats = published ? publishStats(latestRows(state.history, state.tells), now) : null;
  $('pubStats').hidden = !published;
  if (published) renderPublished($('pubStats'), stats, { day: state.day, error: state.historyError, onPick: pickDay });
  const nodes = published ? publishedNodes(list, stats, cardNode) : list.map(cardNode);
  for (const gone of syncChildren($('grid'), nodes)) {
    const thumb = gone.querySelector('.thumb'); // a date heading has none
    if (thumb) lazyPaint.unobserve(thumb);
  }
  for (const n of nodes) {
    const thumb = n.querySelector('.thumb');
    if (thumb && !thumb.painted) lazyPaint.observe(thumb); // e.g. a card back from another tab
  }
  const ids = new Set(state.tells.map((t) => t.id));
  for (const id of cards.keys()) if (!ids.has(id)) cards.delete(id);
}

/** Rebuild one card on the next render (closes its editor). */
const redraw = (id) => { cards.delete(id); renderQueue(); };

/** The warning box on a card: which 板規 the free check thinks the post breaks, and why. */
function flagBox(flags) {
  const items = flags.map((f) => {
    let why = f.hits.join('、');
    if (f.dupOf != null) {
      const o = state.tells.find((x) => x.id === f.dupOf);
      why = `和 ${fmtTime(o?.received_at)} 的投稿幾乎一樣（${STATUS_NAME[o?.status] ?? '?'}）`;
    }
    return el('li', {}, el('b', {}, f.rule), ` ${f.label}：${why}`);
  });
  const serious = flags.some((f) => f.serious);
  return el('div', { class: serious ? 'flags serious' : 'flags', role: 'note' },
    el('div', { class: 'flags-title' }, serious ? '⛔ 涉及學生的性相關內容，建議不要發布' : '⚠ 疑似不符板規（電腦初篩，請你判斷）'), el('ul', {}, ...items));
}

function card(t, flags = []) {
  // Every image of the post, side by side: swipe on a phone, ‹ › on a computer.
  const strip = el('div', { class: 'strip' }, el('img', { alt: '貼文預覽' }));
  const badge = el('span', { class: 'pages', hidden: true });
  let goal = null; // the image an arrow is sliding to (clicks during the slide add up)
  const go = (dir) => {
    const from = goal ?? visiblePage(strip.scrollLeft, strip.clientWidth, pageCount);
    goal = Math.min(pageCount - 1, Math.max(0, from + dir));
    strip.scrollTo({ left: goal * strip.clientWidth, behavior: 'smooth' });
  };
  const prev = el('button', { type: 'button', class: 'nav prev', 'aria-label': '上一張', hidden: true, onclick: () => go(-1) }, '‹');
  const next = el('button', { type: 'button', class: 'nav next', 'aria-label': '下一張', hidden: true, onclick: () => go(1) }, '›');
  const thumb = el('div', { class: 'thumb' }, strip, badge, prev, next);
  let pageCount = 1;
  const showPage = () => {
    const i = visiblePage(strip.scrollLeft, strip.clientWidth, pageCount);
    if (goal !== null && Math.abs(strip.scrollLeft - goal * strip.clientWidth) < 2) goal = null;
    badge.textContent = `${i + 1}/${pageCount}`;
    prev.hidden = pageCount < 2 || i === 0;
    next.hidden = pageCount < 2 || i === pageCount - 1;
  };
  strip.addEventListener('scroll', showPage, { passive: true });
  strip.addEventListener('scrollend', () => { goal = null; });
  strip.addEventListener('pointerdown', () => { goal = null; }, { passive: true }); // a swipe takes over
  const meta = el('div', { class: 'meta' },
    el('span', {}, fmtTime(t.received_at)),
    t.edited_text != null ? el('span', {}, '已編輯') : null,
    t.font_size != null ? el('span', {}, `字 ${t.font_size}px`) : null);
  const note = el('div', { class: 'note' });
  const actions = el('div', { class: 'actions' });
  const node = el('article', { class: `card${flags.length ? ' flagged' : ''}${flags.some((f) => f.serious) ? ' serious' : ''}` }, thumb, flags.length ? flagBox(flags) : null, meta, note, actions);

  let draftSize; // the editor's chosen size while it is open (null = automatic)
  let shown = { usedFontSize: null, shrunk: false };
  const paint = (text, size = t.font_size ?? null) => preview(text, size).then(({ urls, pageCount: n, tooLong, shrunk, usedFontSize }) => {
    const at = visiblePage(strip.scrollLeft, strip.clientWidth, n); // keep the image in view while editing
    strip.replaceChildren(...urls.map((src, i) => el('img', { src, alt: `貼文預覽 第 ${i + 1} 張，共 ${n} 張` })));
    strip.scrollLeft = at * strip.clientWidth;
    pageCount = n;
    shown = { usedFontSize, shrunk };
    node.querySelector('.size-label')?.replaceChildren(sizeText(size, usedFontSize, shrunk));
    badge.hidden = n < 2;
    showPage();
    node.dataset.tooLong = tooLong ? '1' : '';
    const pub = actions.querySelector('[data-act="publish"]');
    if (pub && pub.textContent !== '發布中…' && !pub.dataset.confirm) {
      pub.disabled = tooLong;
      pub.textContent = tooLong ? '太長，請編輯' : (t.status === 'new' || t.status === 'skipped' ? '發布' : '重試');
    }
  });
  thumb.paintPreview = () => paint(textOf(t));

  const can = cardActions(t);
  if (t.status === 'published') {
    note.append(el('span', { class: 'good' }, `已發布 ✓ ${fmtTime(t.published_at)} `));
    if (t.ig_permalink) note.append(el('a', { href: t.ig_permalink, target: '_blank', rel: 'noopener' }, '在 IG 查看'));
    return node;
  }
  if (t.status === 'failed') {
    note.append(el('span', { class: 'bad' }, `失敗：${t.error ?? '未知原因'}`), el('br'),
      el('span', { class: 'hint' }, '請先到 IG 確認是否已發出，再按重試。'));
  }
  if (t.status === 'publishing') {
    note.append(can.publish === 'retry'
      ? el('span', { class: 'bad' }, '發布中斷了？請先到 IG 確認是否已發出，沒有再按重試。')
      : el('span', {}, '發布中…'));
  }

  const editor = () => node.querySelector('.editor textarea');
  if (can.edit) actions.append(el('button', { type: 'button', class: 'ghost', onclick: () => openEditor() }, '編輯'));
  if (can.skip === 'skip') actions.append(el('button', { type: 'button', class: 'ghost', onclick: () => act(t.id, () => updateTell(t.id, { status: 'skipped' })) }, '略過'));
  if (can.skip === 'restore') actions.append(el('button', { type: 'button', class: 'ghost', onclick: () => act(t.id, () => updateTell(t.id, { status: 'new' })) }, '還原'));
  const pubBtn = el('button', {
    type: 'button', 'data-act': 'publish', disabled: can.publish === 'busy',
    onclick: () => {
      // A flagged post takes a second press, so a warning is never published by accident.
      if (flags.length && !pubBtn.dataset.confirm) {
        pubBtn.dataset.confirm = '1';
        pubBtn.textContent = '確定仍要發布';
        note.replaceChildren(el('span', { class: 'warn' }, '這篇被標記為疑似不符板規，確定要發布就再按一次。'));
        return;
      }
      delete pubBtn.dataset.confirm;
      publishTell(t, pubBtn, note, editor()?.value, editor() ? draftSize : undefined);
    },
  }, { publish: '發布', retry: '重試', busy: '發布中…' }[can.publish]);
  actions.append(pubBtn);

  function openEditor() {
    if (node.querySelector('.editor')) return;
    const ta = el('textarea', { 'aria-label': '投稿文字' });
    ta.value = textOf(t);
    draftSize = t.font_size ?? null;
    let timer;
    const repaint = () => paint(ta.value, draftSize);
    ta.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(repaint, 300); });
    const setSize = (size) => { draftSize = size; repaint(); };
    const sizeRow = el('div', { class: 'size-row' },
      el('div', {}, '字體大小：', el('span', { class: 'size-label' }, sizeText(draftSize, shown.usedFontSize, shown.shrunk))),
      el('div', { class: 'size-btns' },
        el('button', { type: 'button', class: 'ghost', 'aria-label': '字變小', onclick: () => setSize(nextFontSize(draftSize, shown.usedFontSize, -1)) }, 'A−'),
        el('button', { type: 'button', class: 'ghost', 'aria-label': '字變大', onclick: () => setSize(nextFontSize(draftSize, shown.usedFontSize, +1)) }, 'A+'),
        el('button', { type: 'button', class: 'ghost', onclick: () => setSize(null) }, '自動')));
    const hint = el('p', { class: 'hint' }, '按 Enter 換行；按兩次 Enter 會空一行。沒有手動換行的地方，會自動在標點或詞語之間換行。');
    const save = el('button', {
      type: 'button',
      onclick: () => act(t.id, async () => {
        if (ta.value.trim() === '') throw new Error('內容不能是空的');
        await updateTell(t.id, { edited_text: ta.value === t.original_text ? null : ta.value, font_size: draftSize });
      }),
    }, '儲存');
    const reset = el('button', { type: 'button', class: 'ghost', onclick: () => act(t.id, () => updateTell(t.id, { edited_text: null, font_size: null })) }, '還原原文');
    const cancel = el('button', { type: 'button', class: 'ghost', onclick: () => redraw(t.id) }, '取消');
    node.insertBefore(el('div', { class: 'editor' }, ta, hint, sizeRow, el('div', { class: 'actions' }, save, reset, cancel)), meta);
    repaint();
    ta.focus();
  }
  return node;
}

function sizeText(chosen, used, shrunk) {
  if (used == null) return chosen ? `${chosen}px` : '自動';
  if (chosen == null) return `自動（${used}px）`;
  return shrunk ? `${used}px（${chosen}px 放不下，已縮小）` : `${used}px`;
}

async function act(id, fn) {
  let failure = null;
  try { await fn(); } catch (e) { failure = e; }
  redraw(id);
  if (failure) alertInline(`操作失敗：${failure.message}`);
}

function alertInline(msg) {
  $('statusLine').replaceChildren(el('span', { class: 'bad' }, msg));
}

// Render → upload JPEGs (public bucket, IG fetches them) → ask the publish function to post.
// `editorValue` is the open editor's text: what the preview shows is what gets posted.
async function publishTell(t, btn, note, editorValue, editorSize) {
  const text = textToPublish(t, editorValue);
  const fontSize = editorSize !== undefined ? editorSize : t.font_size ?? null;
  if (text === null) {
    note.replaceChildren(el('span', { class: 'bad' }, '內容是空的，不能發布'));
    return;
  }
  btn.disabled = true;
  btn.textContent = '發布中…';
  note.replaceChildren(el('span', {}, '產生圖片並上傳 IG 中，請勿關閉頁面…'));
  try {
    if (editorValue !== undefined && (text !== textOf(t) || fontSize !== (t.font_size ?? null))) {
      await updateTell(t.id, { edited_text: text === t.original_text ? null : text, font_size: fontSize });
    }
    const { blobs, tooLong } = await renderImages(text, { fontSize });
    if (tooLong) throw new Error('太長，請先編輯縮短');
    const stamp = Date.now(); // fresh paths so IG never gets a cached older image
    const paths = [];
    for (const [i, blob] of blobs.entries()) {
      const path = imagePath(t.id, stamp, i);
      const { error } = await sb.storage.from('posts').upload(path, blob, { contentType: IMAGE_MIME, upsert: true });
      if (error) throw new Error(`圖片上傳失敗：${error.message}`);
      paths.push(path);
    }
    const { data, error } = await sb.functions.invoke('publish', { body: { tellId: t.id, imagePaths: paths } });
    if (error) {
      const status = error.context?.status;
      const detail = await error.context?.json?.().catch(() => null);
      if (status === 409) throw new Error('這則已經在發布中或已經發布過了');
      throw new Error(detail?.message ?? error.message);
    }
    await loadQueue(); // stay on the current tab: the next submission is right there
    $('statusLine').replaceChildren(el('span', { class: 'good' }, '已發布 ✓ '),
      data?.permalink ? el('a', { href: data.permalink, target: '_blank', rel: 'noopener' }, '在 IG 查看') : '');
  } catch (e) {
    await loadQueue(); // a server-side failure moves the card to 失敗 with its reason
    alertInline(`發布失敗：${e.message}`);
  }
}

// ---------- settings ----------
async function loadSettings() {
  const [{ data: keys }, tempError] = await Promise.all([sb.rpc('secret_keys_set'), loadTempRules(), loadStatus()]);
  renderTempRules();
  if (tempError) tempMsg(`讀取失敗：${tempError.message}`, true);
  const set = new Set(keys ?? []);
  for (const form of document.querySelectorAll('form.secret')) {
    const s = form.querySelector('.state');
    s.textContent = set.has(form.dataset.key) ? '已設定 ✓' : '未設定';
    s.className = `state ${set.has(form.dataset.key) ? 'good' : 'bad'}`;
  }
  const exp = state.status?.ig_token_expires_at;
  const viaMake = set.has('make_webhook_url');
  $('igExpiry').replaceChildren(
    viaMake ? '目前透過 Make.com 發文' : exp ? `IG 授權有效到 ${new Date(exp).toLocaleDateString('zh-TW')}（系統每週自動更新）` : 'IG 授權：Meta 系統用戶權杖不會過期（若是 Instagram 登入的權杖，隔天會顯示到期日）',
    state.status?.ig_refresh_error ? el('span', { class: 'bad' }, ` · 自動更新失敗：${state.status.ig_refresh_error}`) : '',
    state.status?.last_fetch_error ? el('span', { class: 'bad' }, ` · Tellonym 抓取錯誤：${state.status.last_fetch_error}`) : '',
  );
}

// 臨時板規 (第6條): words that flag a post until a date. Flags only; nothing is skipped by itself.
function tempMsg(text, bad = false) {
  $('tempMsg').textContent = text;
  $('tempMsg').className = `msg ${bad ? 'bad' : 'good'}`;
}

function renderTempRules() {
  const now = Date.now();
  $('tempList').replaceChildren(...state.tempRules.map((r) => {
    const over = Date.parse(r.expires_at) <= now;
    return el('li', { class: over ? 'over' : '' },
      el('div', {}, el('b', {}, r.words.join('、')), el('div', { class: 'hint' }, over ? `已在 ${fmtTime(r.expires_at)} 到期，不再標記` : `標記到 ${fmtTime(r.expires_at)}`)),
      el('div', { class: 'temp-btns' },
        el('button', { type: 'button', class: 'ghost', onclick: (e) => changeTemp(e.target, () => sb.from('temp_rules').update({ expires_at: extendedExpiry(r.expires_at, 7) }).eq('id', r.id), '已延長一週') }, over ? '再用一週' : '延長一週'),
        el('button', { type: 'button', class: 'ghost', onclick: (e) => changeTemp(e.target, () => sb.from('temp_rules').delete().eq('id', r.id), '已移除') }, '移除')));
  }));
  $('tempEmpty').hidden = state.tempRules.length > 0;
}

async function changeTemp(btn, run, done) {
  btn.disabled = true; // a double tap must not add or extend twice
  const { error } = await run();
  btn.disabled = false;
  if (error) { tempMsg(`沒有存成功：${error.message}`, true); return false; }
  tempMsg(done);
  const loadError = await loadTempRules();
  if (loadError) tempMsg(`${done}，但清單讀取失敗：${loadError.message}`, true);
  renderTempRules();
  return true;
}

$('tempForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const words = parseWords($('tempWords').value);
  if (!words.length) return tempMsg('請先填關鍵字', true);
  const expires_at = extendedExpiry(new Date().toISOString(), Number($('tempDays').value));
  if (await changeTemp(e.submitter ?? e.target.querySelector('button'), () => sb.from('temp_rules').insert({ words, expires_at }), '已加入，待處理的相關投稿會被標記')) $('tempWords').value = '';
});

for (const form of document.querySelectorAll('form.secret')) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = form.querySelector('input');
    const value = input.value.trim().replace(/^Bearer\s+/i, '');
    if (!value) return;
    if (form.dataset.key === 'make_webhook_url' && !isMakeWebhookUrl(value)) {
      $('settingsMsg').textContent = '這不像 Make 的 Webhook 網址（應該是 https://hook.….make.com/… 開頭），沒有儲存';
      $('settingsMsg').className = 'msg bad';
      return;
    }
    const { error } = await sb.rpc('set_secret', { p_key: form.dataset.key, p_value: value });
    input.value = '';
    $('settingsMsg').textContent = error ? `儲存失敗：${error.message}` : '已儲存';
    $('settingsMsg').className = `msg ${error ? 'bad' : 'good'}`;
    await loadSettings();
  });
}

// ---------- top bar ----------
// The title goes home from anywhere: 待處理, unfiltered, at the top. Open editors are kept.
$('homeLink').addEventListener('click', () => {
  state.tab = 'queue';
  state.check = 'all';
  state.day = null;
  if (state.session && !$('view-queue').hidden) renderQueue(); // already on the list: no page change follows
  window.scrollTo(0, 0);
});
$('fetchBtn').addEventListener('click', async () => {
  const btn = $('fetchBtn');
  btn.disabled = true;
  btn.textContent = '抓取中…';
  const { data, error } = await sb.functions.invoke('fetch-tells', { method: 'POST' });
  btn.disabled = false;
  btn.textContent = '抓新投稿';
  await loadQueue();
  if (error) alertInline(`抓取失敗：${error.message}`);
  else if (data?.skipped === 'throttled') alertInline('一分鐘內剛抓過，稍後再試');
});

$('logoutBtn').addEventListener('click', () => sb.auth.signOut());

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginMsg').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
  if (error) {
    $('loginMsg').textContent = '登入失敗：帳號或密碼錯誤';
    $('loginMsg').className = 'msg bad';
  }
});

// ---------- boot ----------
sb.auth.onAuthStateChange((_event, session) => {
  const changed = !!state.session !== !!session;
  state.session = session;
  if (changed) route();
});
window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.session && !['#settings', '#stats'].includes(location.hash)) loadQueue(); });
const { data: { session } } = await sb.auth.getSession();
state.session = session;
route();
