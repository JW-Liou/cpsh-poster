// Instagram account statistics, read straight from the IG API with the same token used for publishing.
// Account info and the latest 30 posts are required; insights need an extra permission, so a refusal
// there is kept as insightsError instead of failing the whole refresh.
// Plain JS (fetch injected) so Deno functions and Node tests share it.

import { igGet } from './ig.js';

export const INSIGHT_METRICS = ['reach', 'accounts_engaged', 'total_interactions', 'likes', 'comments', 'saves', 'shares'];

/** Missing or non-numeric → null (unknown), never 0. */
function num(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {{fetchFn: typeof fetch, igUserId: string, token: string}} p
 * @returns {Promise<{username: string|null, followers: number|null, follows: number|null, mediaCount: number|null,
 *   insights: Record<string, number|null>, media: {id: string, timestamp: string, likes: number, comments: number, permalink: string|null}[],
 *   insightsError: string|null}>}
 */
export async function statsFromIg({ fetchFn, igUserId, token }) {
  const get = (path, params) => igGet(fetchFn, token, path, params);
  const [account, media, insightsResult] = await Promise.all([
    get(`/${igUserId}`, { fields: 'username,followers_count,follows_count,media_count' }),
    get(`/${igUserId}/media`, { fields: 'id,timestamp,like_count,comments_count,permalink', limit: '30' }),
    get(`/${igUserId}/insights`, { metric: INSIGHT_METRICS.join(','), period: 'day', metric_type: 'total_value' })
      .then((r) => ({ r }), (e) => ({ e })),
  ]);

  const insights = {};
  for (const m of insightsResult.r?.data ?? []) insights[m.name] = num(m.total_value?.value);

  return {
    username: account?.username || null,
    followers: num(account?.followers_count),
    follows: num(account?.follows_count),
    mediaCount: num(account?.media_count),
    insights,
    media: (Array.isArray(media?.data) ? media.data : []).map((p) => ({
      id: p.id, timestamp: p.timestamp, likes: num(p.like_count) ?? 0, comments: num(p.comments_count) ?? 0, permalink: p.permalink || null,
    })),
    insightsError: insightsResult.e ? String(insightsResult.e.message ?? insightsResult.e) : null,
  };
}
