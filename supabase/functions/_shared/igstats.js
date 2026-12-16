// Instagram account statistics, read through the Make.com scenario's "統計" route:
//   Custom webhook {action: "graph", path} → (filter action = graph) → Instagram for Business
//   "Make an API Call" GET {{path}} → JSON "Create JSON"/"Transform to JSON" → Webhook response (the JSON).
// Plain JS (fetch injected) so Deno functions and Node tests share it.

import { MakeError } from './make.js';

/**
 * Ask the scenario for one Graph API GET path; returns the parsed Graph response body.
 * @param {{fetchFn: typeof fetch, webhookUrl: string, path: string, timeoutMs?: number}} p
 */
export async function graphViaMake({ fetchFn, webhookUrl, path, timeoutMs = 60000 }) {
  const scrub = (m) => String(m).split(webhookUrl).join('(Make webhook)');
  let res;
  try {
    res = await fetchFn(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'graph', path }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new MakeError(`連不上 Make：${scrub(e?.message ?? e)}`);
  }
  const text = await res.text().catch(() => '');
  if (!res.ok) throw new MakeError(`Make 回報錯誤 HTTP ${res.status}：${scrub(text).slice(0, 300)}`);
  let body;
  try { body = JSON.parse(text); } catch {
    throw new MakeError('Make 沒有回傳數據（情境裡的統計路線還沒設定好）');
  }
  if (body?.error) throw new MakeError(`IG 回報錯誤：${scrub(body.error.message ?? JSON.stringify(body.error))}`);
  return body;
}

const DAY_S = 86400;
const MEDIA_FIELDS = 'id,timestamp,like_count,comments_count,permalink';
const ACCOUNT_FIELDS = 'id,username,followers_count,follows_count,media_count';
// Daily time series; IG keeps follower_count for the last 30 days only.
const DAILY_METRICS = 'follower_count,reach';

/** One Graph path for everything: the IG account behind the user's pages, its recent posts and 30 days of daily insights. */
export function statsPath(now = Date.now()) {
  const until = Math.floor(now / 1000 / DAY_S) * DAY_S; // midnight UTC today
  const since = until - 30 * DAY_S;
  const insights = `insights.metric(${DAILY_METRICS}).period(day).since(${since}).until(${until})`;
  return `me/accounts?fields=instagram_business_account{${ACCOUNT_FIELDS},media.limit(50){${MEDIA_FIELDS}},${insights}}`;
}

/** The day (YYYY-MM-DD) a daily insight value counts: IG stamps it with the end of that day (Pacific time). */
const insightDay = (endTime) => new Date(Date.parse(endTime) - DAY_S * 1000).toISOString().slice(0, 10);

/** Flatten the statsPath() reply into what the site shows. */
export function normalizeIgStats(body) {
  const acct = (body?.data ?? []).map((p) => p.instagram_business_account).find(Boolean);
  if (!acct) throw new MakeError('找不到連到 Make 的 IG 商業帳號');
  const daily = {};
  for (const m of acct.insights?.data ?? []) {
    if (!Array.isArray(m.values)) continue;
    daily[m.name] = m.values.map((v) => ({ day: insightDay(v.end_time), value: Number(v.value) || 0 }));
  }
  return {
    username: acct.username ?? null,
    followers: acct.followers_count ?? null,
    follows: acct.follows_count ?? null,
    mediaCount: acct.media_count ?? null,
    media: (acct.media?.data ?? []).map((m) => ({
      id: m.id, timestamp: m.timestamp, likes: m.like_count ?? 0, comments: m.comments_count ?? 0, permalink: m.permalink ?? null,
    })),
    daily,
  };
}
