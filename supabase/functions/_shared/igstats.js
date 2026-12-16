// Instagram account statistics, read through the Make.com scenario's "統計" route:
//   Custom webhook {action: "stats"} → (filter action = stats) → Get user insights (period day, total value)
//   → Text aggregator → Get public user info → List posts (30) → Text aggregator → Webhook response:
//   {"insights":{"reach":"…",…},"account":{"followers":"…","follows":"…","media":"…","username":"…"},
//    "posts":[{"id":"…","t":"…","likes":"…","comments":"…","url":"…"},…]}
// Every value arrives as a string, empty when IG gave none.
// Plain JS (fetch injected) so Deno functions and Node tests share it.

import { MakeError } from './make.js';

/**
 * Ask the scenario's stats route for the account's numbers; returns the parsed reply.
 * @param {{fetchFn: typeof fetch, webhookUrl: string, timeoutMs?: number}} p
 */
export async function statsViaMake({ fetchFn, webhookUrl, timeoutMs = 60000 }) {
  const scrub = (m) => String(m).split(webhookUrl).join('(Make webhook)');
  let res;
  try {
    res = await fetchFn(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'stats' }),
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

/** '' or anything not a number → null (unknown), never 0. */
function num(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Turn the scenario's string-valued reply into what the site stores and shows. */
export function normalizeIgStats(body) {
  const acct = body?.account;
  if (!acct || typeof acct !== 'object') throw new MakeError('Make 的回覆裡沒有 IG 帳號資料');
  const insights = {};
  for (const [name, v] of Object.entries(body.insights ?? {})) insights[name] = num(v);
  return {
    username: acct.username || null,
    followers: num(acct.followers),
    follows: num(acct.follows),
    mediaCount: num(acct.media),
    insights,
    media: (Array.isArray(body.posts) ? body.posts : []).map((p) => ({
      id: p.id, timestamp: p.t, likes: num(p.likes) ?? 0, comments: num(p.comments) ?? 0, permalink: p.url || null,
    })),
  };
}
