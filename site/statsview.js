// The 數據 page: submission stats from the tells table + Instagram stats saved by the stats function.
import { tellStats, followerSeries, dayLabel } from './stats.js';

const SVG = 'http://www.w3.org/2000/svg';
const COLORS = { received: 'var(--series-1)', published: 'var(--series-2)' };

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c != null) node.append(c);
  return node;
}
function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}
const fmtNum = (n) => (n == null ? '—' : Number(n).toLocaleString('zh-TW'));
const shortDay = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
function fmtWait(ms) {
  if (ms == null) return '—';
  const h = ms / 3600_000;
  if (h < 1) return `${Math.max(1, Math.round(ms / 60_000))} 分鐘`;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0)} 小時`;
  return `${(h / 24).toFixed(1)} 天`;
}

/** Bar with a 4px rounded top anchored on the baseline. */
function barPath(x, y, w, h) {
  if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/**
 * Small bar chart: groups along x, one bar per series in each group. Hover (or tap) a group for its numbers.
 * @param {{label: string, tip: string, values: number[]}[]} groups
 * @param {{name: string, color: string}[]} series
 */
function barChart(groups, series, { labelEvery = 1 } = {}) {
  const W = 600, H = 190, top = 22, bottom = 26, left = 4, right = 4;
  const max = Math.max(1, ...groups.flatMap((g) => g.values));
  const plotH = H - top - bottom;
  const slot = (W - left - right) / groups.length;
  const gap = 2;
  const barW = Math.max(2, (slot * 0.7 - gap * (series.length - 1)) / series.length);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img' });
  root.append(
    svg('line', { x1: left, x2: W - right, y1: top + plotH, y2: top + plotH, class: 'axis' }),
    svg('text', { x: left, y: 15, class: 'tick' }, `最高 ${fmtNum(max)}`),
  );
  const tip = el('div', { class: 'tip', hidden: true });
  groups.forEach((g, i) => {
    const x0 = left + i * slot + (slot - (barW * series.length + gap * (series.length - 1))) / 2;
    const cell = svg('g', { class: 'cell', tabindex: '0' });
    cell.append(svg('rect', { x: left + i * slot, y: top, width: slot, height: plotH + bottom, class: 'hit' }));
    g.values.forEach((v, s) => {
      const h = (v / max) * plotH;
      cell.append(svg('path', { d: barPath(x0 + s * (barW + gap), top + plotH - h, barW, h), fill: series[s].color }));
    });
    if ((groups.length - 1 - i) % labelEvery === 0) { // counted back from the newest, so labels never collide
      cell.append(svg('text', { x: left + i * slot + slot / 2, y: H - 5, class: 'tick', 'text-anchor': 'middle' }, g.label));
    }
    const showTip = () => {
      tip.replaceChildren(el('b', {}, g.tip), ...series.map((s, k) => el('div', {}, el('i', { style: `background:${s.color}` }), `${s.name} ${fmtNum(g.values[k])}`)));
      tip.style.left = `${((left + (i + 0.5) * slot) / W) * 100}%`;
      tip.hidden = false;
    };
    cell.addEventListener('pointerenter', showTip);
    cell.addEventListener('focus', showTip);
    cell.addEventListener('pointerleave', () => { tip.hidden = true; });
    cell.addEventListener('blur', () => { tip.hidden = true; });
    root.append(cell);
  });
  root.setAttribute('aria-label', groups.map((g) => `${g.tip}：${series.map((s, k) => `${s.name} ${g.values[k]}`).join('、')}`).join('；'));
  const legend = series.length > 1
    ? el('div', { class: 'legend' }, ...series.map((s) => el('span', {}, el('i', { style: `background:${s.color}` }), s.name)))
    : null;
  return el('div', { class: 'chart-wrap' }, legend, el('div', { class: 'chart-box' }, root, tip));
}

/** Line of follower totals per day (from our daily snapshots). */
function lineChart(points) {
  const W = 600, H = 170, top = 22, bottom = 26, left = 4, right = 4;
  const vals = points.map((p) => p.followers);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = Math.max(1, hi - lo);
  const x = (i) => left + (points.length === 1 ? (W - left - right) / 2 : (i / (points.length - 1)) * (W - left - right));
  const y = (v) => top + (1 - (v - lo) / span) * (H - top - bottom);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img',
    'aria-label': points.map((p) => `${shortDay(p.day)} ${p.followers}`).join('、') });
  root.append(
    svg('text', { x: left, y: 15, class: 'tick' }, `${fmtNum(lo)} – ${fmtNum(hi)}`),
    svg('polyline', { points: points.map((p, i) => `${x(i)},${y(p.followers)}`).join(' '), class: 'line' }),
    svg('text', { x: left, y: H - 5, class: 'tick' }, shortDay(points[0].day)),
    svg('text', { x: W - right, y: H - 5, class: 'tick', 'text-anchor': 'end' }, shortDay(points.at(-1).day)),
  );
  const last = points.at(-1);
  root.append(svg('circle', { cx: x(points.length - 1), cy: y(last.followers), r: 4, class: 'dot' }));
  return el('div', { class: 'chart-box' }, root);
}

const tile = (label, value, sub) => el('div', { class: 'tile' }, el('div', { class: 'tile-label' }, label), el('div', { class: 'tile-value' }, value), sub ? el('div', { class: 'tile-sub' }, sub) : null);
const section = (title, ...body) => el('section', { class: 'panel stats-panel' }, el('h2', {}, title), ...body);

async function loadTells(sb) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('tells').select('status,received_at,published_at,updated_at').range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

function tellsSection(s) {
  const row = (name, w) => el('tr', {}, el('th', {}, name), el('td', {}, fmtNum(w.received)), el('td', {}, fmtNum(w.published)), el('td', {}, fmtNum(w.skipped)));
  const table = el('table', { class: 'nums' },
    el('thead', {}, el('tr', {}, el('th', {}), el('th', {}, '收到'), el('th', {}, '發布'), el('th', {}, '略過'))),
    el('tbody', {}, row('今天', s.today), row('近 7 天', s.week), row('近 30 天', s.month)));
  const daily = barChart(
    s.daily.map((d) => ({ label: shortDay(d.day), tip: shortDay(d.day), values: [d.received, d.published] })),
    [{ name: '收到', color: COLORS.received }, { name: '發布', color: COLORS.published }],
    { labelEvery: 3 },
  );
  const hours = barChart(
    s.hours.map((n, h) => ({ label: String(h), tip: `${h}:00–${h}:59`, values: [n] })),
    [{ name: '投稿', color: COLORS.received }],
    { labelEvery: 6 },
  );
  return section('投稿',
    el('div', { class: 'tiles' },
      tile('待處理', fmtNum(s.pending)),
      tile('總投稿', fmtNum(s.total)),
      tile('等多久發布', fmtWait(s.medianWaitMs), '中位數')),
    table,
    el('h3', {}, '最近 14 天'), daily,
    el('h3', {}, '一天中哪些時段投稿最多'), hours,
    el('p', { class: 'hint' }, '時間都是台灣時間。略過的日期以最後一次變更的時間計算。'));
}

function igSection(snaps, status, onRefresh) {
  const latest = snaps.at(-1);
  const btn = el('button', { type: 'button', class: 'ghost', onclick: onRefresh }, '更新 IG 數據');
  const when = latest ? `更新時間：${new Date(latest.fetched_at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : '還沒有 IG 數據';
  const head = el('div', { class: 'stats-head' }, el('span', { class: 'hint' }, when), btn);
  const err = status?.last_stats_error ? el('p', { class: 'bad' }, `上次更新的問題：${status.last_stats_error}`) : null;
  if (!latest) return section('Instagram', head, err, el('p', { class: 'hint' }, '按「更新 IG 數據」抓第一次；之後每天下午 3:50 會自動記錄一次。'));

  const d = latest.data;
  const body = [head, err, el('div', { class: 'tiles' },
    tile('粉絲', fmtNum(d.followers)),
    tile('追蹤中', fmtNum(d.follows)),
    tile('貼文', fmtNum(d.mediaCount)))];

  // IG's own totals from the insights API (period: day; IG splits days on US Pacific time).
  const ins = d.insights ?? {};
  const known = (v) => v != null;
  if (Object.values(ins).some(known)) {
    body.push(el('h3', {}, 'IG 近期統計'), el('div', { class: 'tiles' },
      tile('觸及人數', fmtNum(ins.reach)),
      tile('有互動的帳號', fmtNum(ins.accounts_engaged)),
      tile('總互動', fmtNum(ins.total_interactions))),
    el('table', { class: 'nums' },
      el('thead', {}, el('tr', {}, el('th', {}), el('th', {}, '讚'), el('th', {}, '留言'), el('th', {}, '收藏'), el('th', {}, '分享'))),
      el('tbody', {}, el('tr', {}, el('th', {}, '次數'), ...['likes', 'comments', 'saves', 'shares'].map((k) => el('td', {}, fmtNum(ins[k])))))));
  }

  // Reach per day, from our own daily snapshots.
  const reach = snaps.filter((s) => known(s.data?.insights?.reach)).map((s) => ({ day: s.day, value: s.data.insights.reach }));
  if (reach.length >= 2) {
    body.push(el('h3', {}, '每次記錄的觸及人數'),
      barChart(reach.slice(-30).map((p) => ({ label: shortDay(p.day), tip: shortDay(p.day), values: [p.value] })),
        [{ name: '觸及人數', color: COLORS.received }], { labelEvery: 7 }));
  }

  const history = followerSeries(snaps);
  body.push(el('h3', {}, '粉絲數變化'), history.length >= 2
    ? lineChart(history)
    : el('p', { class: 'hint' }, '從今天開始每天記錄，過幾天就會有曲線。'));

  const top = [...(d.media ?? [])].sort((a, b) => (b.likes + b.comments) - (a.likes + a.comments)).slice(0, 5);
  if (top.length) {
    body.push(el('h3', {}, `最近 ${d.media.length} 篇中互動最多的 5 篇`), el('table', { class: 'nums' },
      el('thead', {}, el('tr', {}, el('th', {}, '發布'), el('th', {}, '讚'), el('th', {}, '留言'), el('th', {}))),
      el('tbody', {}, ...top.map((m) => el('tr', {},
        el('th', {}, new Date(m.timestamp).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })),
        el('td', {}, fmtNum(m.likes)), el('td', {}, fmtNum(m.comments)),
        el('td', {}, m.permalink ? el('a', { href: m.permalink, target: '_blank', rel: 'noopener' }, '看貼文') : ''))))));
  }
  body.push(el('p', { class: 'hint' }, 'IG 只提供人數，看不到是誰追蹤。粉絲數和觸及每天下午自動記錄一次，記得越久圖越完整。'));
  return section('Instagram', ...body);
}

/** Draw the whole page into `root`. */
export async function renderStats(sb, root) {
  root.replaceChildren(el('p', { class: 'hint' }, '讀取中…'));
  let tells, snaps, status;
  try {
    const [t, ig, st] = await Promise.all([
      loadTells(sb),
      sb.from('ig_stats').select('day,followers,data,fetched_at').order('day').limit(400),
      sb.from('app_status').select('last_stats_at,last_stats_error').eq('id', 1).maybeSingle(),
    ]);
    if (ig.error) throw ig.error;
    tells = t; snaps = ig.data; status = st.data;
  } catch (e) {
    root.replaceChildren(el('p', { class: 'bad' }, `讀取失敗：${e.message}`));
    return;
  }
  const onRefresh = async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.textContent = '更新中…';
    const { data, error } = await sb.functions.invoke('stats', { method: 'POST' });
    if (data?.skipped === 'throttled') {
      btn.textContent = '20 分鐘內剛更新過';
      return;
    }
    // On failure the function saves its reason in app_status; the redraw shows it.
    if (error && !data) console.warn('stats', error);
    await renderStats(sb, root);
  };
  root.replaceChildren(tellsSection(tellStats(tells)), igSection(snaps, status, onRefresh));
}

// ---- 已發布: the panel above the posts ----
const DAYS_STEP = 7;
const panel = { root: null, key: '', shown: DAYS_STEP, more: false }; // what the user opened stays open across redraws

/**
 * Posts per day (press a day to see only its posts) and a few more numbers.
 * @param {ReturnType<import('./stats.js').publishStats>} s
 * @param {{day: string|null, error: string|null, onPick: (day: string|null) => void}} view
 */
export function renderPublished(root, s, { day, error, onPick }) {
  const key = JSON.stringify([s, day, error, panel.shown]);
  if (panel.root === root && panel.key === key) return; // nothing changed: keep focus and open charts
  Object.assign(panel, { root, key });
  const again = () => renderPublished(root, s, { day, error, onPick });

  const max = Math.max(1, ...s.days.map((d) => d.n));
  const rows = s.days.slice(0, panel.shown).map((d) => {
    const body = [
      el('span', { class: 'day-name' }, dayLabel(d.day)),
      el('span', { class: 'day-track' }, el('i', { style: `width:${(d.n / max) * 100}%` })),
      el('span', { class: 'day-n' }, `${fmtNum(d.n)} 篇`)];
    if (!d.n) return el('div', { class: 'day-row none' }, ...body);
    return el('button', { type: 'button', class: 'day-row', 'aria-pressed': String(d.day === day), onclick: () => onPick(d.day === day ? null : d.day) }, ...body);
  });
  const older = s.days.length - panel.shown;

  const more = el('details', { open: panel.more, ontoggle: (e) => { panel.more = e.target.open; } },
    el('summary', {}, '更多統計'),
    el('h3', {}, '每月發文'),
    el('table', { class: 'nums' },
      el('thead', {}, el('tr', {}, el('th', {}, '月份'), el('th', {}, '篇數'), el('th', {}, '有發文的天數'))),
      el('tbody', {}, ...s.months.map((m) => el('tr', {}, el('th', {}, `${m.month.slice(0, 4)} 年 ${Number(m.month.slice(5))} 月`), el('td', {}, fmtNum(m.n)), el('td', {}, fmtNum(m.days)))))),
    el('h3', {}, '都在幾點發文'),
    barChart(s.hours.map((n, h) => ({ label: String(h), tip: `${h}:00–${h}:59`, values: [n] })), [{ name: '發文', color: COLORS.published }], { labelEvery: 6 }),
    el('h3', {}, '發布和略過'),
    el('p', {}, s.share == null ? '—' : `處理過的投稿有 ${Math.round(s.share * 100)}% 發布（發布 ${fmtNum(s.total)}、略過 ${fmtNum(s.skipped)}）`));

  root.replaceChildren(el('section', { class: 'panel pub-panel' },
    el('h2', {}, '發文統計'),
    error ? el('p', { class: 'bad' }, `統計讀取失敗，數字可能不完整：${error}`) : null,
    el('div', { class: 'tiles' },
      tile('今天', `${fmtNum(s.today)} 篇`, `昨天 ${fmtNum(s.yesterday)} 篇`),
      tile('近 7 天', `${fmtNum(s.week)} 篇`, '含今天'),
      tile('全部', `${fmtNum(s.total)} 篇`, `${fmtNum(s.activeDays)} 天有發文`),
      tile('平均一天', s.perActiveDay == null ? '—' : `${fmtNum(Math.round(s.perActiveDay))} 篇`, '只算有發文的日子'),
      tile('最多的一天', s.best ? `${fmtNum(s.best.n)} 篇` : '—', s.best ? dayLabel(s.best.day) : null),
      tile('等多久發布', fmtWait(s.medianWaitMs), '中位數')),
    el('h3', {}, '每天發文數'),
    el('p', { class: 'hint' }, '按日期可以只看那天的貼文。'),
    el('div', { class: 'day-list' }, ...rows),
    older > 0 ? el('button', { type: 'button', class: 'ghost', onclick: () => { panel.shown += DAYS_STEP * 2; again(); } }, `看更早的日子（還有 ${older} 天）`) : null,
    more));
}
