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
