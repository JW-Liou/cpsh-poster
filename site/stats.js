// Submission statistics from the tells table (pure: no DOM, no network, tested in Node).
// Days and hours are Taipei time (UTC+8, no daylight saving).

const TZ_OFFSET_MS = 8 * 3600_000;
const DAY_MS = 86400_000;

/** 'YYYY-MM-DD' of an ISO time (or ms) in Taipei. */
export function taipeiDay(t) {
  return new Date(new Date(t).getTime() + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

const taipeiHour = (t) => new Date(new Date(t).getTime() + TZ_OFFSET_MS).getUTCHours();
const PENDING = new Set(['new', 'publishing', 'failed']);

/**
 * @param {{status: string, received_at?: string|null, published_at?: string|null, updated_at?: string|null}[]} rows
 * @param {number} now ms
 */
export function tellStats(rows, now = Date.now()) {
  const days = [];
  for (let i = 13; i >= 0; i--) days.push(taipeiDay(now - i * DAY_MS));
  const today = days.at(-1);
  const since = (n) => taipeiDay(now - (n - 1) * DAY_MS); // first day of the last n days
  const windows = { today: today, week: since(7), month: since(30) };
  const empty = () => ({ received: 0, published: 0, skipped: 0 });
  const out = { today: empty(), week: empty(), month: empty() };
  const daily = new Map(days.map((day) => [day, { day, received: 0, published: 0 }]));
  const hours = Array(24).fill(0);
  const waits = [];
  let pending = 0;

  const bump = (kind, t) => {
    if (!t) return;
    const day = taipeiDay(t);
    for (const [name, first] of Object.entries(windows)) if (day >= first && day <= today) out[name][kind]++;
    if (kind !== 'skipped' && daily.has(day)) daily.get(day)[kind]++;
  };

  for (const r of rows) {
    if (PENDING.has(r.status)) pending++;
    bump('received', r.received_at);
    if (r.received_at) hours[taipeiHour(r.received_at)]++;
    if (r.status === 'published') {
      bump('published', r.published_at);
      if (r.received_at && r.published_at) waits.push(Date.parse(r.published_at) - Date.parse(r.received_at));
    }
    if (r.status === 'skipped') bump('skipped', r.updated_at); // no skipped_at column: last change ≈ when skipped
  }

  waits.sort((a, b) => a - b);
  return {
    ...out,
    pending,
    total: rows.length,
    daily: [...daily.values()],
    hours,
    medianWaitMs: waits.length ? waits[(waits.length - 1) >> 1] : null,
  };
}

/** Follower count per day from the daily IG snapshots, oldest first; days without a count are left out. */
export function followerSeries(snapshots) {
  return snapshots
    .filter((s) => Number.isFinite(s.followers))
    .map(({ day, followers }) => ({ day, followers }))
    .sort((a, b) => (a.day < b.day ? -1 : 1));
}

// ---- 已發布: posts per day ----

/** Rows for the statistics with the list's own (newer) copy of a post in place of the older one. */
export const latestRows = (rows, tells) => [...new Map([...rows, ...tells].map((t) => [t.id, t])).values()];

/** First and last moment [from, to) of a Taipei day, as ISO times. */
export function dayBounds(day) {
  const from = Date.parse(`${day}T00:00:00+08:00`);
  return [new Date(from).toISOString(), new Date(from + DAY_MS).toISOString()];
}

/** '2026-12-26' → '12/26（六）' */
export function dayLabel(day) {
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}（${'日一二三四五六'[new Date(`${day}T00:00:00Z`).getUTCDay()]}）`;
}

/** Published posts in groups by the day they went out, newest day and newest post first. */
export function groupByDay(tells) {
  const groups = new Map();
  const time = (t) => Date.parse(t.published_at) || 0;
  for (const t of [...tells].sort((a, b) => time(b) - time(a))) {
    const day = t.published_at ? taipeiDay(t.published_at) : '';
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(t);
  }
  return [...groups].map(([day, list]) => ({ day, tells: list }));
}

/** How many posts went out per day, and what follows from that. */
export function publishStats(rows, now = Date.now()) {
  const byDay = new Map();
  const hours = Array(24).fill(0);
  const waits = [];
  let total = 0, skipped = 0;
  for (const r of rows) {
    if (r.status === 'skipped') skipped++;
    if (r.status !== 'published') continue;
    total++;
    if (!r.published_at) continue;
    const day = taipeiDay(r.published_at);
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
    hours[taipeiHour(r.published_at)]++;
    if (r.received_at) waits.push(Date.parse(r.published_at) - Date.parse(r.received_at));
  }
  waits.sort((a, b) => a - b);

  const active = [...byDay.keys()].sort();
  const days = []; // today back to the first post, days without posts included
  for (let t = now; active.length && taipeiDay(t) >= active[0]; t -= DAY_MS) days.push({ day: taipeiDay(t), n: byDay.get(taipeiDay(t)) ?? 0 });

  const months = new Map();
  let best = null;
  for (const day of active.reverse()) {
    const n = byDay.get(day);
    const m = months.get(day.slice(0, 7)) ?? { month: day.slice(0, 7), n: 0, days: 0 };
    m.n += n;
    m.days++;
    months.set(m.month, m);
    if (!best || n > best.n) best = { day, n };
  }
  const dated = [...byDay.values()].reduce((a, b) => a + b, 0);
  return {
    total, skipped, days, hours, best,
    share: total + skipped ? total / (total + skipped) : null,
    today: byDay.get(taipeiDay(now)) ?? 0,
    yesterday: byDay.get(taipeiDay(now - DAY_MS)) ?? 0,
    week: days.slice(0, 7).reduce((a, d) => a + d.n, 0),
    activeDays: byDay.size,
    perActiveDay: byDay.size ? dated / byDay.size : null,
    months: [...months.values()],
    medianWaitMs: waits.length ? waits[(waits.length - 1) >> 1] : null,
  };
}
